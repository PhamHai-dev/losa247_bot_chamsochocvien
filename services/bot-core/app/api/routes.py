"""
ARC-15 Internal & Admin API Routes:
- POST /events/messages
- POST /events/connection
- POST /messages/send
- GET /capabilities
- GET /health
- POST /admin/kill-switch
- POST /care/opt-out
- GET /tickets
- GET /feedback/stats
"""

import csv
from datetime import datetime, timezone
from io import BytesIO, StringIO
from pathlib import Path
from uuid import uuid4
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from openpyxl import Workbook, load_workbook
from redis.asyncio import Redis
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import get_db
from app.db.models import (
    AIResponse,
    ChannelAccount,
    ChatGroup,
    Conversation,
    Course,
    KnowledgeChunk,
    KnowledgeDocument,
    Message,
    StudentFeedback,
    SupportTicket,
    SystemLog,
    TicketHistory,
)
from app.schemas.events import (
    AIResolveRequest,
    ChannelGroupUpsertRequest,
    ConnectionEvent,
    DMConfigRequest,
    FeedbackLoopCreateRequest,
    InternalGroupConfigRequest,
    KillSwitchRequest,
    MatchThresholdRequest,
    MessageRetractEvent,
    NormalizedMessageEvent,
    OptOutRequest,
    QABulkImportRequest,
    QAPairCreate,
    QAPairUpdate,
    SendMessageRequest,
    StaffMemberUpsertRequest,
    TeacherReviewRequest,
)
from app.services.care_service import record_opt_out
from app.services.connector_client import ConnectorClient
from app.services.dedupe_buffer import DedupeAndDebounceService, has_valid_trigger
from app.services.feedback_loop_service import (
    apply_teacher_review,
    compute_feedback_stats,
    create_feedback_item,
    delete_feedback_item,
    get_feedback_item,
    list_feedback_items,
    resolve_ai_feedback,
)
from app.services.handoff_service import notify_telegram
from app.services.staff_service import (
    delete_staff,
    get_active_staff_handler,
    get_message_owner,
    is_staff_member,
    list_recent_senders,
    list_staff,
    mark_staff_handling_student,
    record_message_owner,
    record_recent_sender,
    upsert_staff,
)
from app.worker.tasks import flush_message_buffer

router = APIRouter()


def verify_service_token(x_service_token: str | None = Header(default=None)):
    settings = get_settings()
    if x_service_token != settings.internal_service_token:
        raise HTTPException(status_code=401, detail="Invalid or missing X-Service-Token")


async def get_redis():
    settings = get_settings()
    client = Redis.from_url(settings.redis_url, decode_responses=True)
    try:
        yield client
    finally:
        await client.aclose()


@router.get("/health")
async def health():
    settings = get_settings()
    return {
        "status": "ok",
        "service": "apa-bot-core",
        "env": settings.app_env,
        "llm_configured": bool(settings.llm_api_key),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/capabilities", dependencies=[Depends(verify_service_token)])
async def get_all_capabilities(redis_client: Redis = Depends(get_redis)):
    client = ConnectorClient(redis_client)
    results = {}
    for platform in ("facebook", "zalo"):
        try:
            results[platform] = (await client.get_capabilities(platform)).model_dump()
        except Exception as exc:
            results[platform] = {"platform": platform, "status": "unreachable", "error": str(exc)}
    return results


@router.post("/events/messages", dependencies=[Depends(verify_service_token)])
async def ingest_message_event(
    event: NormalizedMessageEvent,
    redis_client: Redis = Depends(get_redis),
    db: AsyncSession = Depends(get_db),
):
    dedupe_svc = DedupeAndDebounceService(redis_client)

    # Privacy & safety gate: if DM 1-1 is disabled for this platform, ignore immediately without storing private chats
    if event.conversation_type == "dm" and not await dedupe_svc.is_dm_enabled(event.platform):
        return {
            "accepted": False,
            "reason": "dm_disabled",
            "flush_delay_seconds": 0,
        }

    # Record message owner & recent sender (for staff anti-clash detection and 1-click Staff UI picker)
    if not event.is_self:
        await record_message_owner(redis_client, event.platform, event.message_id, event.sender_id)
        await record_recent_sender(
            redis_client,
            event.platform,
            event.sender_id,
            event.sender_name,
            event.conversation_id,
        )

        # Staff guard (GV / TG / CTV):
        # 1. Never trigger bot when GV/TG mentions @APA.ai in class.
        # 2. If GV/TG replies directly to a student's message -> immediately cancel that student's pending buffer
        #    and step back for 10 minutes so bot never talks over the teacher!
        staff = await is_staff_member(redis_client, event.platform, event.sender_id)
        if staff:
            cancelled = False
            if event.reply_to_message_id:
                target_student = await get_message_owner(redis_client, event.platform, event.reply_to_message_id)
                if target_student and target_student != event.sender_id:
                    cancelled = await dedupe_svc.cancel_buffer(
                        event.platform, event.account_id, event.conversation_id, target_student
                    )
                    await mark_staff_handling_student(
                        redis_client,
                        event.platform,
                        event.account_id,
                        event.conversation_id,
                        target_student,
                        staff.get("name") or staff.get("role") or "GV/TG",
                        ttl_seconds=600,
                    )
            return {
                "accepted": False,
                "reason": "staff_message_ignored",
                "cancelled_student_buffer": cancelled,
                "flush_delay_seconds": 0,
            }

        # If GV/TG recently stepped in for this student in this group, step back unless student explicitly tags @APA.ai
        if event.conversation_type == "group":
            active_staff = await get_active_staff_handler(
                redis_client, event.platform, event.account_id, event.conversation_id, event.sender_id
            )
            if active_staff:
                settings = get_settings()
                content_lower = (event.content or "").lower()
                mentions_lower = [m.lower() for m in event.mentions]
                explicit_mention = any(
                    kw in content_lower or kw in mentions_lower for kw in settings.trigger_keywords
                )
                if not explicit_mention:
                    return {
                        "accepted": False,
                        "reason": "staff_actively_helping",
                        "flush_delay_seconds": 0,
                    }

    # Persist inbound message for chat timeline / simulator (idempotent by external_message_id)
    try:
        group = None
        if event.conversation_type == "group":
            group = (
                await db.execute(
                    select(ChatGroup).where(
                        ChatGroup.account_id == event.account_id,
                        ChatGroup.external_group_id == event.conversation_id,
                    )
                )
            ).scalar_one_or_none()
        conv = (
            await db.execute(
                select(Conversation).where(
                    Conversation.account_id == event.account_id,
                    Conversation.external_sender_id == event.sender_id,
                    Conversation.group_id == (group.group_id if group else None),
                )
            )
        ).scalar_one_or_none()
        if not conv:
            conv = Conversation(
                account_id=event.account_id,
                group_id=group.group_id if group else None,
                external_sender_id=event.sender_id,
                state="open",
                last_event_at=event.timestamp,
            )
            db.add(conv)
            await db.flush()

        existing_msg = (
            await db.execute(
                select(Message).where(
                    Message.platform == event.platform,
                    Message.account_id == event.account_id,
                    Message.external_message_id == event.message_id,
                )
            )
        ).scalar_one_or_none()
        if not existing_msg:
            sender_label = f"{event.sender_id}|{event.sender_name or event.sender_id}"
            db.add(
                Message(
                    platform=event.platform,
                    account_id=event.account_id,
                    external_message_id=event.message_id,
                    conversation_id=conv.conversation_id,
                    sender_id=sender_label[:128],
                    timestamp=event.timestamp,
                    content_ref=event.content,
                    direction="inbound",
                )
            )
            await db.commit()
    except Exception:
        await db.rollback()

    decision = await dedupe_svc.ingest_to_buffer(event)

    if decision.accepted and decision.should_schedule_flush and decision.buffer_key:
        flush_message_buffer.apply_async(
            args=[decision.buffer_key],
            countdown=max(1, decision.flush_delay_seconds) + 1,
        )

    return {
        "accepted": decision.accepted,
        "reason": decision.reason,
        "flush_delay_seconds": decision.flush_delay_seconds,
    }


@router.post("/events/messages/retract", dependencies=[Depends(verify_service_token)])
async def retract_message_event(
    event: MessageRetractEvent,
    redis_client: Redis = Depends(get_redis),
    db: AsyncSession = Depends(get_db),
):
    """Handle student unsend/recall on Zalo or Messenger during debounce or history."""
    dedupe_svc = DedupeAndDebounceService(redis_client)
    res = await dedupe_svc.retract_messages(
        event.platform,
        event.account_id,
        event.conversation_id,
        event.sender_id,
        event.message_ids,
    )
    try:
        await db.execute(
            delete(Message).where(
                Message.platform == event.platform,
                Message.account_id == event.account_id,
                Message.external_message_id.in_(event.message_ids),
            )
        )
        await db.commit()
    except Exception:
        await db.rollback()
    return {"retracted": True, **res}


@router.post("/events/connection", dependencies=[Depends(verify_service_token)])
async def ingest_connection_event(
    event: ConnectionEvent,
    db: AsyncSession = Depends(get_db),
):
    acc = (
        await db.execute(select(ChannelAccount).where(ChannelAccount.account_id == event.account_id))
    ).scalar_one_or_none()
    if acc:
        acc.connection_status = event.status

    db.add(
        SystemLog(
            service=f"{event.platform}-connector",
            event_type=f"connection_{event.status}",
            severity="critical" if event.status in ("session_expired", "web_conflict") else "info",
            detail={"account_id": event.account_id, "detail": event.detail or ""},
        )
    )
    await db.commit()

    if event.status in ("disconnected", "session_expired", "web_conflict", "rate_limited"):
        await notify_telegram(
            f"[CẢNH BÁO KẾT NỐI APA.AI]\nNền tảng: {event.platform.upper()}\n"
            f"Tài khoản: {event.account_id}\nTrạng thái: {event.status}\nChi tiết: {event.detail or '-'}"
        )

    return {"recorded": True, "status": event.status}


@router.post("/messages/send", dependencies=[Depends(verify_service_token)])
async def send_message(
    req: SendMessageRequest,
    redis_client: Redis = Depends(get_redis),
):
    client = ConnectorClient(redis_client)
    return await client.send_message(req)


@router.post("/admin/kill-switch", dependencies=[Depends(verify_service_token)])
async def set_kill_switch(
    req: KillSwitchRequest,
    redis_client: Redis = Depends(get_redis),
):
    key = (
        "apa:killswitch:global"
        if req.scope == "global"
        else f"apa:killswitch:{req.scope}:{req.target_id}"
    )
    if req.paused:
        await redis_client.set(key, "1")
    else:
        await redis_client.delete(key)
    return {"scope": req.scope, "target_id": req.target_id, "paused": req.paused}


@router.post("/care/opt-out", dependencies=[Depends(verify_service_token)])
async def student_opt_out(req: OptOutRequest, db: AsyncSession = Depends(get_db)):
    consent = await record_opt_out(
        db,
        student_id=req.student_id,
        channel=req.channel,
        purpose=req.purpose,
        evidence_ref=req.evidence_ref,
    )
    return {"consent_id": consent.consent_id, "state": consent.state}


@router.get("/tickets", dependencies=[Depends(verify_service_token)])
async def list_tickets(state: str | None = None, db: AsyncSession = Depends(get_db)):
    stmt = select(SupportTicket).order_by(SupportTicket.created_at.desc()).limit(200)
    if state:
        stmt = stmt.where(SupportTicket.state == state)
    tickets = (await db.execute(stmt)).scalars().all()
    return [
        {
            "ticket_id": t.ticket_id,
            "class_id": t.class_id,
            "assignee_id": t.assignee_id,
            "severity": t.severity,
            "state": t.state,
            "summary": t.summary,
            "created_at": t.created_at.isoformat() if t.created_at else None,
        }
        for t in tickets
    ]


@router.get("/feedback/stats", dependencies=[Depends(verify_service_token)])
async def feedback_stats(db: AsyncSession = Depends(get_db)):
    """DASH-05 / UAT-28: Average explicit_rating MUST exclude NULL values (never treat NULL as 0)."""
    total_count = (await db.execute(select(func.count(StudentFeedback.feedback_id)))).scalar_one()
    rated_count = (
        await db.execute(
            select(func.count(StudentFeedback.feedback_id)).where(
                StudentFeedback.explicit_rating.is_not(None)
            )
        )
    ).scalar_one()
    avg_rating = (
        await db.execute(
            select(func.avg(StudentFeedback.explicit_rating)).where(
                StudentFeedback.explicit_rating.is_not(None)
            )
        )
    ).scalar_one()
    alert_count = (
        await db.execute(
            select(func.count(StudentFeedback.feedback_id)).where(
                StudentFeedback.support_required.is_(True)
            )
        )
    ).scalar_one()

    return {
        "total_feedbacks": total_count,
        "rated_sample_size": rated_count,
        "average_explicit_rating": round(float(avg_rating), 2) if avg_rating is not None else None,
        "support_alerts": alert_count,
    }


@router.get("/ai-responses", dependencies=[Depends(verify_service_token)])
async def list_ai_responses(db: AsyncSession = Depends(get_db)):
    stmt = select(AIResponse).order_by(AIResponse.created_at.desc()).limit(100)
    rows = (await db.execute(stmt)).scalars().all()
    results = []
    for r in rows:
        meta = {}
        if isinstance(r.source_refs, list) and r.source_refs and isinstance(r.source_refs[0], dict):
            meta = r.source_refs[0]
        results.append(
            {
                "response_id": r.response_id,
                "intent": r.intent,
                "validation_status": r.validation_status,
                "model": r.model,
                "latency_ms": r.latency_ms,
                "match_score": meta.get("match_score"),
                "threshold": meta.get("threshold", get_settings().qa_match_threshold),
                "understood_question": meta.get("understood_question", ""),
                "sub_questions": meta.get("sub_questions", []),
                "matched_qa_ids": meta.get("matched_qa_ids", []),
                "handoff_reason": meta.get("handoff_reason", ""),
                "topic_relation": meta.get("topic_relation", "no_history"),
                "selected_history_turns": meta.get("selected_history_turns", []),
                "topic_gate_reason": meta.get("topic_gate_reason", ""),
                "raw_question": meta.get("raw_question", ""),
                "answer": r.output_ref,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
        )
    return results


@router.get("/config/threshold", dependencies=[Depends(verify_service_token)])
async def get_match_threshold(redis_client: Redis = Depends(get_redis)):
    raw = await redis_client.get("apa:config:qa_match_threshold")
    val = int(raw) if raw and raw.isdigit() else get_settings().qa_match_threshold
    return {"threshold": val}


@router.post("/config/threshold", dependencies=[Depends(verify_service_token)])
async def set_match_threshold(req: MatchThresholdRequest, redis_client: Redis = Depends(get_redis)):
    await redis_client.set("apa:config:qa_match_threshold", str(req.threshold))
    return {"threshold": req.threshold}


async def _ensure_course(db: AsyncSession, course_id: str) -> None:
    exists = (await db.execute(select(Course).where(Course.course_id == course_id))).scalar_one_or_none()
    if not exists:
        db.add(Course(course_id=course_id, title=course_id, version="v1", active=True))
        await db.flush()


async def _insert_qa_pair(db: AsyncSession, item: QAPairCreate, images: list[dict] | None = None) -> dict:
    await _ensure_course(db, item.course_id)
    doc_id = f"qa-{uuid4().hex[:10]}"
    doc = KnowledgeDocument(
        document_id=doc_id,
        course_id=item.course_id,
        title=item.question[:240],
        version="v1",
        source_ref=f"customer_qa/{item.course_id}/{doc_id}",
        approval_status="approved",
        effective_at=datetime.now(timezone.utc),
        access_level="student",
    )
    db.add(doc)
    await db.flush()

    final_images: list[dict] = list(images or [])
    for url in (item.image_urls or []):
        clean_u = (url or "").strip()
        if clean_u and not any(im.get("url") == clean_u for im in final_images):
            final_images.append({"filename": None, "path": None, "url": clean_u})

    chunk = KnowledgeChunk(
        document_id=doc_id,
        page_ref=item.topic,
        chunk_text=f"Câu hỏi: {item.question}\nTrả lời: {item.answer}",
        metadata_json={
            "type": "qa_pair",
            "topic": item.topic,
            "question": item.question,
            "answer": item.answer,
            "images": final_images,
        },
    )
    db.add(chunk)
    return {
        "document_id": doc_id,
        "course_id": item.course_id,
        "topic": item.topic,
        "question": item.question,
        "answer": item.answer,
        "images": final_images,
    }


@router.get("/kb/qa", dependencies=[Depends(verify_service_token)])
async def list_qa_pairs(course_id: str | None = None, db: AsyncSession = Depends(get_db)):
    stmt = (
        select(KnowledgeChunk, KnowledgeDocument)
        .join(KnowledgeDocument, KnowledgeChunk.document_id == KnowledgeDocument.document_id)
        .where(KnowledgeDocument.approval_status == "approved")
        .order_by(KnowledgeDocument.document_id.desc())
    )
    if course_id:
        stmt = stmt.where(KnowledgeDocument.course_id == course_id)
    rows = (await db.execute(stmt)).all()
    items = []
    for chunk, doc in rows:
        meta = chunk.metadata_json or {}
        items.append(
            {
                "document_id": doc.document_id,
                "course_id": doc.course_id,
                "type": meta.get("type", "document"),
                "topic": meta.get("topic") or chunk.page_ref or "Chung",
                "question": meta.get("question") or doc.title,
                "answer": meta.get("answer") or chunk.chunk_text,
                "images": meta.get("images") if isinstance(meta.get("images"), list) else [],
            }
        )
    return items


@router.post("/kb/qa", dependencies=[Depends(verify_service_token)])
async def create_qa_pair(req: QAPairCreate, db: AsyncSession = Depends(get_db)):
    created = await _insert_qa_pair(db, req)
    await db.commit()
    return created


@router.put("/kb/qa/{document_id}", dependencies=[Depends(verify_service_token)])
async def update_qa_pair(document_id: str, req: QAPairUpdate, db: AsyncSession = Depends(get_db)):
    doc = (await db.execute(select(KnowledgeDocument).where(KnowledgeDocument.document_id == document_id))).scalar_one_or_none()
    chunk = (await db.execute(select(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id).limit(1))).scalar_one_or_none()
    if not doc or not chunk:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục Q&A")

    meta = dict(chunk.metadata_json or {})
    new_q = req.question.strip() if req.question and req.question.strip() else (meta.get("question") or doc.title)
    new_a = req.answer.strip() if req.answer and req.answer.strip() else (meta.get("answer") or chunk.chunk_text)
    new_topic = req.topic.strip() if req.topic and req.topic.strip() else (meta.get("topic") or chunk.page_ref or "Chung")
    if req.course_id and req.course_id.strip():
        await _ensure_course(db, req.course_id.strip())
        doc.course_id = req.course_id.strip()

    doc.title = new_q[:240]
    chunk.page_ref = new_topic
    chunk.chunk_text = f"Câu hỏi: {new_q}\nTrả lời: {new_a}"
    meta["type"] = "qa_pair"
    meta["topic"] = new_topic
    meta["question"] = new_q
    meta["answer"] = new_a
    chunk.metadata_json = meta
    await db.commit()
    return {
        "updated": True,
        "document_id": doc.document_id,
        "course_id": doc.course_id,
        "topic": new_topic,
        "question": new_q,
        "answer": new_a,
        "images": meta.get("images") or [],
    }


@router.post("/kb/qa/{document_id}/image", dependencies=[Depends(verify_service_token)])
async def upload_qa_image(
    document_id: str,
    file: UploadFile | None = File(default=None),
    image_url: str | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
):
    chunk = (await db.execute(select(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id).limit(1))).scalar_one_or_none()
    if not chunk:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục Q&A")

    meta = dict(chunk.metadata_json or {})
    images: list[dict] = list(meta.get("images") or [])

    if file and file.filename:
        raw_bytes = await file.read()
        ext = Path(file.filename).suffix.lower().lstrip(".")
        if ext not in ("png", "jpg", "jpeg", "webp", "gif"):
            ext = "png"
        media_dir = Path(get_settings().qa_media_dir)
        media_dir.mkdir(parents=True, exist_ok=True)
        fname = f"qa_{uuid4().hex[:10]}.{ext}"
        fpath = media_dir / fname
        fpath.write_bytes(raw_bytes)
        images.append({"filename": fname, "path": str(fpath), "url": f"/api/qa/media/{fname}"})
    elif image_url and image_url.strip():
        images.append({"filename": None, "path": None, "url": image_url.strip()})
    else:
        raise HTTPException(status_code=400, detail="Vui lòng chọn file ảnh hoặc nhập URL ảnh.")

    meta["images"] = images
    chunk.metadata_json = meta
    await db.commit()
    return {"document_id": document_id, "images": images}


@router.delete("/kb/qa/{document_id}/image/{filename}", dependencies=[Depends(verify_service_token)])
async def delete_qa_image(document_id: str, filename: str, db: AsyncSession = Depends(get_db)):
    chunk = (await db.execute(select(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id).limit(1))).scalar_one_or_none()
    if not chunk:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục Q&A")

    meta = dict(chunk.metadata_json or {})
    images: list[dict] = list(meta.get("images") or [])
    kept = [im for im in images if im.get("filename") != filename and im.get("url") != filename]
    meta["images"] = kept
    chunk.metadata_json = meta
    await db.commit()
    return {"document_id": document_id, "images": kept}


@router.get("/kb/media/{filename}")
async def serve_qa_media(filename: str):
    safe_name = Path(filename).name
    fpath = Path(get_settings().qa_media_dir) / safe_name
    if not fpath.exists() or not fpath.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy file ảnh")
    return FileResponse(fpath)


@router.post("/kb/qa/bulk", dependencies=[Depends(verify_service_token)])
async def bulk_import_qa(req: QABulkImportRequest, db: AsyncSession = Depends(get_db)):
    to_insert: list[QAPairCreate] = list(req.items)
    if req.raw_text:
        for line in req.raw_text.splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            parts = [p.strip() for p in (line.split("\t") if "\t" in line else line.split("|"))]
            # Skip header row if pasted from Excel (STT | Câu hỏi | Câu trả lời | Chủ đề)
            if parts and parts[0].lower() in ("stt", "ma", "mã", "mã qa", "câu hỏi", "cau hoi"):
                continue
            # Auto-detect A=STT, B=Question, C=Answer, D=Topic when first col is numeric STT
            if len(parts) >= 3 and parts[0].isdigit():
                q = parts[1]
                a = parts[2]
                topic = parts[3] if len(parts) >= 4 and parts[3] else "Chung"
            elif len(parts) >= 2:
                q = parts[0]
                a = parts[1]
                topic = parts[2] if len(parts) >= 3 and parts[2] else "Chung"
            else:
                continue

            if len(q) >= 2 and len(a) >= 2:
                to_insert.append(
                    QAPairCreate(course_id=req.course_id, topic=topic, question=q, answer=a)
                )

    if not to_insert:
        raise HTTPException(
            status_code=400,
            detail="Không tìm thấy cặp Q&A hợp lệ. Dùng Excel cột A:STT | B:Câu hỏi | C:Câu trả lời | D:Chủ đề (từ hàng 2) hoặc Câu hỏi | Câu trả lời.",
        )

    created_items = []
    for item in to_insert:
        created_items.append(await _insert_qa_pair(db, item))
    await db.commit()
    return {"imported_count": len(created_items), "items": created_items}


@router.post("/kb/qa/upload-excel", dependencies=[Depends(verify_service_token)])
async def upload_qa_excel(
    file: UploadFile = File(...),
    course_id: str = Form(default="course-general"),
    db: AsyncSession = Depends(get_db),
):
    """
    Upload Excel (.xlsx) directly:
    - Row 1: Header (A: STT | B: Câu hỏi | C: Câu trả lời | D: Chủ đề | E: Hình ảnh)
    - Row 2+: Data rows (Col B = question, Col C = answer, Col D = topic, Col E = embedded image or image URL)
    """
    filename = (file.filename or "").lower()
    if not filename.endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="Vui lòng tải lên file Excel định dạng .xlsx")

    content = await file.read()
    try:
        # Note: read_only=False is required so openpyxl loads embedded images in ws._images!
        wb = load_workbook(filename=BytesIO(content), data_only=True, read_only=False)
        ws = wb.active
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Không đọc được file Excel (.xlsx): {exc}")

    # Extract embedded images anchored to rows (teacher pasted/cropped images into Col E!)
    media_dir = Path(get_settings().qa_media_dir)
    media_dir.mkdir(parents=True, exist_ok=True)
    row_images: dict[int, list[dict]] = {}
    for img in getattr(ws, "_images", []):
        try:
            anchor = getattr(img, "anchor", None)
            from_marker = getattr(anchor, "_from", None)
            row_idx = int(from_marker.row) + 1 if from_marker is not None else None
            if not row_idx or row_idx < 2:
                continue
            raw_img = img._data()
            ext = str(getattr(img, "format", None) or "png").lower().lstrip(".")
            if ext not in ("png", "jpg", "jpeg", "webp", "gif"):
                ext = "png"
            fname = f"qa_{uuid4().hex[:10]}.{ext}"
            fpath = media_dir / fname
            fpath.write_bytes(raw_img)
            row_images.setdefault(row_idx, []).append(
                {"filename": fname, "path": str(fpath), "url": f"/api/qa/media/{fname}"}
            )
        except Exception:
            continue

    created_items = []
    skipped_rows = 0
    extracted_image_count = 0
    for row_idx, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        if not row:
            continue
        q_val = str(row[1]).strip() if len(row) > 1 and row[1] is not None else ""
        a_val = str(row[2]).strip() if len(row) > 2 and row[2] is not None else ""
        topic_val = str(row[3]).strip() if len(row) > 3 and row[3] is not None else "Chung"
        img_col_val = str(row[4]).strip() if len(row) > 4 and row[4] is not None else ""
        if not topic_val:
            topic_val = "Chung"

        if len(q_val) < 2 or len(a_val) < 2:
            if q_val or a_val:
                skipped_rows += 1
            continue

        attached_imgs = list(row_images.get(row_idx, []))
        # Also support pasted image URL(s) in Column E (comma or newline separated)
        if img_col_val:
            for token in img_col_val.replace("\n", ",").split(","):
                u = token.strip()
                if u.lower().startswith(("http://", "https://")):
                    attached_imgs.append({"filename": None, "path": None, "url": u})
        extracted_image_count += len(attached_imgs)

        created_items.append(
            await _insert_qa_pair(
                db,
                QAPairCreate(
                    course_id=course_id,
                    topic=topic_val,
                    question=q_val,
                    answer=a_val,
                ),
                images=attached_imgs,
            )
        )
    wb.close()

    if not created_items:
        raise HTTPException(
            status_code=400,
            detail="Không tìm thấy dòng Q&A hợp lệ nào từ hàng 2 (B: Câu hỏi, C: Câu trả lời, D: Chủ đề, E: Hình ảnh).",
        )

    await db.commit()
    return {
        "filename": file.filename,
        "course_id": course_id,
        "imported_count": len(created_items),
        "extracted_image_count": extracted_image_count,
        "skipped_rows": skipped_rows,
        "items": created_items,
    }


@router.get("/kb/qa/template-excel", dependencies=[Depends(verify_service_token)])
async def download_qa_excel_template():
    """Download Excel template with A:STT, B:Câu hỏi, C:Câu trả lời, D:Chủ đề, E:Hình ảnh (data starts Row 2)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Bo_QA_Mau"
    ws.append(["STT", "Câu hỏi", "Câu trả lời", "Chủ đề", "Hình ảnh"])
    ws.append([
        1,
        "Làm sao sửa lỗi font chữ hiển thị dấu hỏi chấm (?) trong AutoCAD 2024?",
        "Em tải bộ font SHX chuẩn của APA, copy vào thư mục C:\\Program Files\\Autodesk\\AutoCAD 2024\\Fonts rồi tắt mở lại AutoCAD và gõ REGEN.",
        "AutoCAD",
        "",
    ])
    ws.append([
        2,
        "Nộp bài tập khóa học ở đâu và hạn chót là mấy giờ?",
        "Học viên nộp bài trực tiếp dưới bài đăng trong Nhóm Facebook của lớp trước 20h00 ngày hôm trước buổi học tiếp theo.",
        "Quy định lớp",
        "",
    ])
    ws.column_dimensions["A"].width = 8
    ws.column_dimensions["B"].width = 45
    ws.column_dimensions["C"].width = 60
    ws.column_dimensions["D"].width = 20
    ws.column_dimensions["E"].width = 32

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="Mau_Import_QA_APA.xlsx"'},
    )


@router.delete("/kb/qa/{document_id}", dependencies=[Depends(verify_service_token)])
async def delete_qa_pair(document_id: str, db: AsyncSession = Depends(get_db)):
    await db.execute(delete(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id))
    res = await db.execute(delete(KnowledgeDocument).where(KnowledgeDocument.document_id == document_id))
    await db.commit()
    if res.rowcount == 0:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục Q&A")
    return {"deleted": True, "document_id": document_id}


@router.post("/tickets/{ticket_id}/claim", dependencies=[Depends(verify_service_token)])
async def claim_ticket(ticket_id: str, db: AsyncSession = Depends(get_db)):
    """HAN-04: Engage handoff_lock when staff explicitly claims the ticket."""
    ticket = (
        await db.execute(select(SupportTicket).where(SupportTicket.ticket_id == ticket_id))
    ).scalar_one_or_none()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    ticket.state = "claimed"
    if ticket.conversation_id:
        await db.execute(
            update(Conversation)
            .where(Conversation.conversation_id == ticket.conversation_id)
            .values(handoff_lock=True)
        )
    db.add(TicketHistory(ticket_id=ticket.ticket_id, actor_id="staff-ui", action="claimed_and_locked_ai"))
    await db.commit()
    return {"claimed": True, "ticket_id": ticket_id}


@router.post("/tickets/{ticket_id}/resolve", dependencies=[Depends(verify_service_token)])
async def resolve_ticket(ticket_id: str, db: AsyncSession = Depends(get_db)):
    ticket = (
        await db.execute(select(SupportTicket).where(SupportTicket.ticket_id == ticket_id))
    ).scalar_one_or_none()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    ticket.state = "resolved"
    ticket.resolved_at = datetime.now(timezone.utc)
    if ticket.conversation_id:
        await db.execute(
            update(Conversation)
            .where(Conversation.conversation_id == ticket.conversation_id)
            .values(handoff_lock=False)
        )
    db.add(TicketHistory(ticket_id=ticket.ticket_id, actor_id="admin-ui", action="resolved_and_unlocked"))
    await db.commit()
    return {"resolved": True, "ticket_id": ticket_id}


@router.post("/conversations/unlock", dependencies=[Depends(verify_service_token)])
async def unlock_conversations(sender_id: str | None = None, db: AsyncSession = Depends(get_db)):
    stmt = update(Conversation).values(handoff_lock=False)
    if sender_id:
        stmt = stmt.where(Conversation.external_sender_id == sender_id)
    res = await db.execute(stmt)
    await db.commit()
    return {"unlocked_count": res.rowcount}


@router.get("/chat/messages", dependencies=[Depends(verify_service_token)])
async def get_chat_timeline(
    platform: str,
    conversation_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Fetch chronological inbound + outbound messages for a simulated group chat room."""
    group = (
        await db.execute(
            select(ChatGroup).where(ChatGroup.external_group_id == conversation_id).limit(1)
        )
    ).scalar_one_or_none()
    if not group:
        return []

    conv_ids = (
        await db.execute(select(Conversation.conversation_id).where(Conversation.group_id == group.group_id))
    ).scalars().all()
    if not conv_ids:
        return []

    msgs = (
        await db.execute(
            select(Message)
            .where(Message.platform == platform, Message.conversation_id.in_(conv_ids))
            .order_by(Message.timestamp.asc())
            .limit(100)
        )
    ).scalars().all()

    # Pre-fetch AI response metadata for outbound bot messages
    ai_ids = [
        m.external_message_id.split("bot:", 1)[1]
        for m in msgs
        if m.direction == "outbound" and m.external_message_id.startswith("bot:")
    ]
    ai_map: dict[str, dict] = {}
    if ai_ids:
        ai_rows = (
            await db.execute(select(AIResponse).where(AIResponse.response_id.in_(ai_ids)))
        ).scalars().all()
        for r in ai_rows:
            meta = r.source_refs[0] if isinstance(r.source_refs, list) and r.source_refs and isinstance(r.source_refs[0], dict) else {}
            ai_map[r.response_id] = {
                "validation_status": r.validation_status,
                "match_score": meta.get("match_score"),
                "threshold": meta.get("threshold", get_settings().qa_match_threshold),
                "understood_question": meta.get("understood_question", ""),
                "handoff_reason": meta.get("handoff_reason", ""),
                "topic_relation": meta.get("topic_relation", "no_history"),
                "selected_history_turns": meta.get("selected_history_turns", []),
                "topic_gate_reason": meta.get("topic_gate_reason", ""),
                "model": r.model,
                "latency_ms": r.latency_ms,
            }

    out = []
    for m in msgs:
        raw_sender = m.sender_id or ""
        if "|" in raw_sender:
            sid, sname = raw_sender.split("|", 1)
        else:
            sid, sname = raw_sender, ("APA.ai (Trợ lý AI)" if m.direction == "outbound" else raw_sender)

        ai_meta = None
        if m.direction == "outbound" and m.external_message_id.startswith("bot:"):
            rid = m.external_message_id.split("bot:", 1)[1]
            ai_meta = ai_map.get(rid)

        out.append(
            {
                "id": m.message_id_internal,
                "direction": m.direction,
                "sender_id": sid,
                "sender_name": sname,
                "content": m.content_ref,
                "timestamp": m.timestamp.isoformat() if m.timestamp else None,
                "ai_meta": ai_meta,
            }
        )
    return out


@router.delete("/chat/messages", dependencies=[Depends(verify_service_token)])
async def clear_chat_timeline(
    platform: str,
    conversation_id: str,
    db: AsyncSession = Depends(get_db),
):
    group = (
        await db.execute(
            select(ChatGroup).where(ChatGroup.external_group_id == conversation_id).limit(1)
        )
    ).scalar_one_or_none()
    if not group:
        return {"cleared": 0}
    conv_ids = (
        await db.execute(select(Conversation.conversation_id).where(Conversation.group_id == group.group_id))
    ).scalars().all()
    if not conv_ids:
        return {"cleared": 0}

    res = await db.execute(delete(Message).where(Message.platform == platform, Message.conversation_id.in_(conv_ids)))
    await db.commit()
    return {"cleared": res.rowcount}


@router.get("/channels/groups", dependencies=[Depends(verify_service_token)])
async def list_configured_groups(
    redis_client: Redis = Depends(get_redis),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    dedupe_svc = DedupeAndDebounceService(redis_client)
    rows = (await db.execute(select(ChatGroup, ChannelAccount).join(ChannelAccount, ChatGroup.account_id == ChannelAccount.account_id))).all()
    internal_zalo = (await redis_client.get("apa:config:internal_group:zalo")) or settings.internal_alert_group_zalo
    internal_fb = (await redis_client.get("apa:config:internal_group:facebook")) or settings.internal_alert_group_fb
    dm_zalo = await dedupe_svc.is_dm_enabled("zalo")
    dm_fb = await dedupe_svc.is_dm_enabled("facebook")
    return {
        "internal_groups": {
            "zalo": internal_zalo,
            "facebook": internal_fb,
        },
        "dm_enabled": {
            "zalo": dm_zalo,
            "facebook": dm_fb,
        },
        "groups": [
            {
                "group_id": g.group_id,
                "platform": acc.platform,
                "account_id": g.account_id,
                "external_group_id": g.external_group_id,
                "display_name": g.display_name,
                "course_id": g.course_id or "course-general",
                "enabled": g.enabled,
                "approved": g.approved,
            }
            for g, acc in rows
        ],
    }


@router.post("/channels/groups/upsert", dependencies=[Depends(verify_service_token)])
async def upsert_channel_group(req: ChannelGroupUpsertRequest, db: AsyncSession = Depends(get_db)):
    account_id = "dev-fb-01" if req.platform == "facebook" else "dev-zalo-01"
    await _ensure_course(db, req.course_id)
    grp = (
        await db.execute(
            select(ChatGroup).where(
                ChatGroup.account_id == account_id,
                ChatGroup.external_group_id == req.external_group_id,
            )
        )
    ).scalar_one_or_none()
    if grp:
        grp.display_name = req.display_name or grp.display_name
        grp.course_id = req.course_id
        grp.enabled = req.enabled
        grp.approved = req.approved
    else:
        grp = ChatGroup(
            account_id=account_id,
            external_group_id=req.external_group_id,
            course_id=req.course_id,
            display_name=req.display_name or req.external_group_id,
            enabled=req.enabled,
            approved=req.approved,
        )
        db.add(grp)
    await db.commit()
    return {
        "saved": True,
        "external_group_id": grp.external_group_id,
        "enabled": grp.enabled,
        "approved": grp.approved,
        "course_id": grp.course_id,
    }


@router.post("/channels/internal-group", dependencies=[Depends(verify_service_token)])
async def set_internal_alert_group(
    req: InternalGroupConfigRequest,
    redis_client: Redis = Depends(get_redis),
    db: AsyncSession = Depends(get_db),
):
    await redis_client.set(f"apa:config:internal_group:{req.platform}", req.external_group_id)
    account_id = "dev-fb-01" if req.platform == "facebook" else "dev-zalo-01"
    grp = (
        await db.execute(
            select(ChatGroup).where(
                ChatGroup.account_id == account_id,
                ChatGroup.external_group_id == req.external_group_id,
            )
        )
    ).scalar_one_or_none()
    if not grp:
        db.add(
            ChatGroup(
                account_id=account_id,
                external_group_id=req.external_group_id,
                display_name=req.display_name,
                enabled=False,  # Bot never replies inside the internal staff group, only pings into it
                approved=True,
            )
        )
        await db.commit()
    return {"platform": req.platform, "internal_group_id": req.external_group_id}


@router.post("/channels/dm-config", dependencies=[Depends(verify_service_token)])
async def set_dm_config(
    req: DMConfigRequest,
    redis_client: Redis = Depends(get_redis),
):
    await redis_client.set(f"apa:config:allow_dm:{req.platform}", "1" if req.enabled else "0")
    return {"platform": req.platform, "dm_enabled": req.enabled}


@router.get("/channels/staff", dependencies=[Depends(verify_service_token)])
async def get_staff_members(redis_client: Redis = Depends(get_redis)):
    return {
        "staff": await list_staff(redis_client),
        "recent_senders": await list_recent_senders(redis_client),
    }


@router.post("/channels/staff", dependencies=[Depends(verify_service_token)])
async def save_staff_member(
    req: StaffMemberUpsertRequest,
    redis_client: Redis = Depends(get_redis),
):
    saved = await upsert_staff(
        redis_client,
        platform=req.platform,
        external_user_id=req.external_user_id,
        name=req.name,
        role=req.role,
        staff_id=req.staff_id,
    )
    return {"saved": True, "staff": saved}


@router.delete("/channels/staff/{staff_id}", dependencies=[Depends(verify_service_token)])
async def remove_staff_member(
    staff_id: str,
    redis_client: Redis = Depends(get_redis),
):
    deleted = await delete_staff(redis_client, staff_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Không tìm thấy GV/TG/CTV này")
    return {"deleted": True, "staff_id": staff_id}


# ================= TWO-STAGE FEEDBACK LOOP (Student -> Teacher -> AI Team) =================

@router.get("/feedback-loop", dependencies=[Depends(verify_service_token)])
async def get_feedback_loop(redis_client: Redis = Depends(get_redis)):
    items = await list_feedback_items(redis_client)
    return {
        "stats": compute_feedback_stats(items),
        "items": items,
    }


@router.post("/feedback-loop", dependencies=[Depends(verify_service_token)])
async def add_feedback_loop_item(
    req: FeedbackLoopCreateRequest,
    redis_client: Redis = Depends(get_redis),
):
    item = await create_feedback_item(
        redis_client,
        source=req.source,
        platform=req.platform,
        group_name=req.group_name,
        student_id=req.student_id,
        student_name=req.student_name,
        student_question=req.student_question,
        bot_answer=req.bot_answer,
        matched_qa_id=req.matched_qa_id,
        student_feedback=req.student_feedback,
        rating=req.rating,
        category=req.category,
    )
    return {"created": True, "item": item}


@router.get("/feedback-loop/template-excel", dependencies=[Depends(verify_service_token)])
async def download_feedback_form_template():
    """Download Excel template for teachers to collect/upload student form feedback."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Form_Feedback_HV"
    ws.append(["STT", "Họ tên học viên", "Lớp / Bộ môn", "Điểm (1-5)", "Câu hỏi / Chủ đề", "Nội dung góp ý"])
    ws.append([1, "Nguyễn Văn A", "AutoCAD K98", 3, "Sửa lỗi font dấu hỏi chấm", "Bot trả lời hơi ngắn, em chưa rõ thư mục copy font."])
    ws.append([2, "Trần Thị B", "Photoshop K125", 5, "Xuất ảnh sai màu", "Bot hướng dẫn chuyển RGB sang sRGB rất dễ hiểu!"])
    ws.column_dimensions["A"].width = 8
    ws.column_dimensions["B"].width = 24
    ws.column_dimensions["C"].width = 22
    ws.column_dimensions["D"].width = 14
    ws.column_dimensions["E"].width = 30
    ws.column_dimensions["F"].width = 55

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="Mau_Form_Feedback_Hoc_Vien.xlsx"'},
    )


@router.post("/feedback-loop/upload-form", dependencies=[Depends(verify_service_token)])
async def upload_feedback_form(
    file: UploadFile = File(...),
    redis_client: Redis = Depends(get_redis),
):
    """
    Upload Google Form / Excel (.xlsx) or CSV (.csv) student feedback file.
    Auto-detects columns from header row OR falls back to standard template columns (A..F).
    """
    filename = (file.filename or "").lower()
    content = await file.read()
    rows: list[list[str]] = []

    if filename.endswith(".xlsx"):
        try:
            wb = load_workbook(filename=BytesIO(content), data_only=True, read_only=True)
            ws = wb.active
            for r in ws.iter_rows(values_only=True):
                rows.append(["" if c is None else str(c).strip() for c in r])
            wb.close()
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Không đọc được file Excel: {exc}")
    elif filename.endswith(".csv"):
        try:
            text = content.decode("utf-8-sig")
        except Exception:
            text = content.decode("latin-1", errors="ignore")
        for r in csv.reader(StringIO(text)):
            rows.append([c.strip() for c in r])
    else:
        raise HTTPException(status_code=400, detail="Vui lòng tải lên file .xlsx hoặc .csv (xuất từ Google Form / Excel)")

    if len(rows) < 2:
        raise HTTPException(status_code=400, detail="File không có dữ liệu từ hàng 2 trở đi.")

    from app.services.feedback_loop_service import _norm

    header = [_norm(h) for h in rows[0]]

    def _find_col(keywords: list[str], fallback: int | None) -> int | None:
        for idx, h in enumerate(header):
            if any(k in h for k in keywords):
                return idx
        return fallback

    col_student = _find_col(["hoc vien", "ho ten", "ten", "student", "name"], 1)
    col_group = _find_col(["lop", "khoa", "bo mon", "nhom", "class", "course"], 2)
    col_rating = _find_col(["diem", "sao", "danh gia", "rating", "score"], 3)
    col_question = _find_col(["cau hoi", "chu de", "van de", "topic", "question"], 4)
    col_feedback = _find_col(["gop y", "phan hoi", "nhan xet", "y kien", "feedback", "noi dung", "comment"], 5)
    col_bot_ans = _find_col(["bot tra loi", "cau tra loi", "bot answer"], None)

    def _cell(row: list[str], idx: int | None) -> str:
        if idx is None or idx >= len(row):
            return ""
        return row[idx].strip()

    imported = 0
    skipped = 0
    for r in rows[1:]:
        if not any(c.strip() for c in r):
            continue
        fb_text = _cell(r, col_feedback)
        q_text = _cell(r, col_question)
        rating_raw = _cell(r, col_rating)
        # If teacher's Google Form put feedback text in another column or student only left rating
        if not fb_text and not rating_raw:
            skipped += 1
            continue
        if not fb_text and rating_raw:
            fb_text = f"Đánh giá {rating_raw} sao"

        await create_feedback_item(
            redis_client,
            source="form_upload",
            platform="zalo",
            group_name=_cell(r, col_group) or "Form khảo sát",
            student_id="",
            student_name=_cell(r, col_student) or "Học viên",
            student_question=q_text,
            bot_answer=_cell(r, col_bot_ans),
            matched_qa_id=None,
            student_feedback=fb_text,
            rating=rating_raw or None,
        )
        imported += 1

    if imported == 0:
        raise HTTPException(status_code=400, detail="Không tìm thấy dòng phản hồi hợp lệ nào trong file.")

    items = await list_feedback_items(redis_client)
    return {
        "filename": file.filename,
        "imported_count": imported,
        "skipped_rows": skipped,
        "stats": compute_feedback_stats(items),
    }


@router.post("/feedback-loop/{feedback_id}/teacher-review", dependencies=[Depends(verify_service_token)])
async def teacher_review_feedback(
    feedback_id: str,
    req: TeacherReviewRequest,
    redis_client: Redis = Depends(get_redis),
    db: AsyncSession = Depends(get_db),
):
    existing = await get_feedback_item(redis_client, feedback_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục phản hồi")

    # TH1: Teacher's Q&A needed correction -> automatically update Postgres Q&A if matched_qa_id & updated_answer given!
    qa_updated = False
    if req.outcome == "teacher_fixed_qa" and existing.get("matched_qa_id") and req.updated_answer and req.updated_answer.strip():
        doc_id = existing["matched_qa_id"]
        doc = (await db.execute(select(KnowledgeDocument).where(KnowledgeDocument.document_id == doc_id))).scalar_one_or_none()
        chunk = (await db.execute(select(KnowledgeChunk).where(KnowledgeChunk.document_id == doc_id).limit(1))).scalar_one_or_none()
        if doc and chunk:
            meta = dict(chunk.metadata_json or {})
            new_q = (req.updated_question or "").strip() or meta.get("question") or doc.title
            new_a = req.updated_answer.strip()
            doc.title = new_q[:240]
            chunk.chunk_text = f"Câu hỏi: {new_q}\nTrả lời: {new_a}"
            meta["question"] = new_q
            meta["answer"] = new_a
            chunk.metadata_json = meta
            await db.commit()
            qa_updated = True

    updated = await apply_teacher_review(
        redis_client,
        feedback_id,
        outcome=req.outcome,
        teacher_name=req.teacher_name,
        teacher_note=req.teacher_note,
        updated_answer=req.updated_answer,
    )
    return {"updated": True, "qa_updated": qa_updated, "item": updated}


@router.post("/feedback-loop/{feedback_id}/ai-resolve", dependencies=[Depends(verify_service_token)])
async def ai_team_resolve_feedback(
    feedback_id: str,
    req: AIResolveRequest,
    redis_client: Redis = Depends(get_redis),
):
    updated = await resolve_ai_feedback(redis_client, feedback_id, req.ai_team_note)
    if not updated:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục phản hồi")
    return {"resolved": True, "item": updated}


@router.delete("/feedback-loop/{feedback_id}", dependencies=[Depends(verify_service_token)])
async def remove_feedback_loop_item(
    feedback_id: str,
    redis_client: Redis = Depends(get_redis),
):
    ok = await delete_feedback_item(redis_client, feedback_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục phản hồi")
    return {"deleted": True, "feedback_id": feedback_id}


@router.get("/feedback-loop/export-excel", dependencies=[Depends(verify_service_token)])
async def export_feedback_loop_excel(redis_client: Redis = Depends(get_redis)):
    items = await list_feedback_items(redis_client)
    stats = compute_feedback_stats(items)
    wb = Workbook()

    ws1 = wb.active
    ws1.title = "Tong_Hop_Thong_Ke"
    ws1.append(["BÁO CÁO TỔNG HỢP FEEDBACK HỌC VIÊN (GV GỬI TEAM AI)"])
    ws1.append(["Tổng số phản hồi", stats["total"]])
    ws1.append(["Từ Form tải lên", stats["from_form"]])
    ws1.append(["Từ Chat Zalo/Mess", stats["from_chat"]])
    ws1.append(["Điểm đánh giá trung bình", stats["avg_rating"] if stats["avg_rating"] is not None else "Chưa có"])
    ws1.append(["Tích cực / Trung tính / Tiêu cực", f"{stats['positive']} / {stats['neutral']} / {stats['negative']}"])
    ws1.append(["GV đã tự sửa Q&A (TH1)", stats["teacher_fixed_qa"]])
    ws1.append(["GV đánh dấu cần gửi Team AI (TH2)", stats["escalated_to_ai"]])
    ws1.append([])
    ws1.append(["TỔNG HỢP THEO NHÓM VẤN ĐỀ", "Số lượng", "Tỷ lệ (%)", "Số tiêu cực"])
    for c in stats["by_category"]:
        ws1.append([c["category"], c["count"], f"{c['pct']}%", c["negative"]])
    ws1.append([])
    ws1.append(["TỔNG HỢP THEO LỚP / NHÓM", "Số lượng", "Điểm TB", "Số tiêu cực"])
    for g in stats["by_class"]:
        ws1.append([g["group_name"], g["count"], g["avg_rating"] if g["avg_rating"] is not None else "-", g["negative"]])
    ws1.column_dimensions["A"].width = 36
    ws1.column_dimensions["B"].width = 18
    ws1.column_dimensions["C"].width = 18
    ws1.column_dimensions["D"].width = 18

    ws2 = wb.create_sheet("Chi_Tiet_Feedback_HV")
    ws2.append([
        "Mã", "Nguồn", "Thời gian", "Lớp / Nhóm", "Học viên", "Điểm", "Cảm xúc",
        "Nhóm vấn đề", "Câu hỏi / Chủ đề", "Nội dung góp ý", "Bot đã trả lời",
        "Kết luận GV", "Ghi chú GV gửi Team AI",
    ])
    stage_labels = {
        "pending_teacher": "Chờ GV kiểm tra",
        "teacher_fixed_qa": "TH1: GV đã tự sửa Q&A",
        "escalated_to_ai": "TH2: Cần gửi Team AI xử lý",
        "ai_resolved": "Team AI đã xử lý",
    }
    for it in items:
        ws2.append([
            it.get("feedback_id"),
            "Form" if it.get("source") == "form_upload" else ("Chat" if it.get("source") == "auto_chat" else "Nhập tay"),
            it.get("created_at"),
            it.get("group_name"),
            it.get("student_name"),
            it.get("rating") if it.get("rating") is not None else "",
            it.get("sentiment"),
            it.get("category"),
            it.get("student_question"),
            it.get("student_feedback"),
            it.get("bot_answer"),
            stage_labels.get(it.get("stage", ""), it.get("stage")),
            it.get("teacher_note"),
        ])

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="Bao_Cao_Tong_Hop_Feedback_APA.xlsx"'},
    )
