import asyncio
import json
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool
from app.config import get_settings
from app.db.models import (
    AIResponse,
    CareCampaign,
    CareSchedule,
    ChatGroup,
    Conversation,
    LLMUsageLog,
    Message,
)
from app.schemas.events import SendMessageRequest
from app.services.care_service import can_send_care_message
from app.services.connector_client import ConnectorClient
from app.services.dedupe_buffer import DedupeAndDebounceService
from app.services.feedback_loop_service import create_feedback_item
from app.services.handoff_service import create_handoff_ticket
from app.services.intent_router import analyze_message, is_qa_answer_feedback, strip_trigger_tokens
from app.services.llm_gateway import LLMGateway
from app.services.rag_service import retrieve_approved_chunks
from app.worker.celery_app import celery_app


ATTACHMENT_LABELS = {
    "image": "Ảnh",
    "file": "File",
    "audio": "Tin nhắn thoại (Voice)",
    "video": "Video",
}


def _summarize_attachments(attachments: list[dict]) -> str:
    if not attachments:
        return ""
    parts: list[str] = []
    counts: dict[str, int] = {}
    named_files: list[str] = []
    for att in attachments:
        atype = str(att.get("type") or "file").lower()
        counts[atype] = counts.get(atype, 0) + 1
        fname = (att.get("file_name") or "").strip()
        if fname:
            named_files.append(fname)
    for atype, cnt in counts.items():
        label = ATTACHMENT_LABELS.get(atype, atype)
        parts.append(f"{cnt} {label}")
    summary = ", ".join(parts)
    if named_files:
        summary += f" ({', '.join(named_files[:4])})"
    return summary


async def _process_buffered_conversation(buffer_key: str) -> dict:
    settings = get_settings()
    redis_client = Redis.from_url(settings.redis_url, decode_responses=True)
    # NullPool prevents asyncpg connections from being reused across separate asyncio.run() event loops in Celery
    task_engine = create_async_engine(settings.database_url, poolclass=NullPool)
    TaskSessionLocal = async_sessionmaker(task_engine, class_=AsyncSession, expire_on_commit=False)
    try:
        dedupe_svc = DedupeAndDebounceService(redis_client)
        popped = await dedupe_svc.pop_buffer_if_ready(buffer_key)
        if not popped:
            return {"status": "waiting_debounce"}

        meta, messages = popped
        combined_text = "\n".join(m.get("content", "") for m in messages if m.get("content")).strip()
        current_msg_ids = {str(m.get("message_id", "")) for m in messages}
        platform = meta["platform"]
        account_id = meta["account_id"]
        conversation_id = meta["conversation_id"]
        conversation_type = meta["conversation_type"]
        sender_id = meta["sender_id"]
        sender_name = meta.get("sender_name") or sender_id
        last_msg_id = messages[-1]["message_id"]

        # Parse pre-trigger messages (up to 3 messages sent by this same student in the last 2 mins before tagging bot)
        pre_trigger_msgs: list[dict] = []
        try:
            raw_pre = json.loads(meta.get("pre_trigger_json") or "[]")
            if isinstance(raw_pre, list):
                pre_trigger_msgs = [m for m in raw_pre if isinstance(m, dict)]
        except Exception:
            pre_trigger_msgs = []
        pre_msg_ids = {str(m.get("message_id", "")) for m in pre_trigger_msgs}

        # Collect attachments in triggered burst (+ pre-trigger attachments sent within 45s right before tagging)
        all_attachments: list[dict] = []
        for m in messages:
            for att in (m.get("attachments") or []):
                if isinstance(att, dict):
                    all_attachments.append(att)

        first_trigger_epoch = int(meta.get("first_ts") or 0)
        for pm in pre_trigger_msgs:
            pm_epoch = int(pm.get("ts_epoch") or 0)
            if first_trigger_epoch and pm_epoch and (first_trigger_epoch - pm_epoch) <= 45:
                for att in (pm.get("attachments") or []):
                    if isinstance(att, dict):
                        all_attachments.append(att)

        # Collect quoted/replied messages (either quoting another person/own message, or quoting bot)
        non_bot_quotes: list[str] = []
        bot_quotes: list[str] = []
        for m in messages:
            q_txt = (m.get("quoted_text") or "").strip()
            if not q_txt:
                continue
            if m.get("reply_to_bot"):
                bot_quotes.append(q_txt)
            else:
                q_author = (m.get("quoted_sender_name") or "").strip()
                prefix = f"Tin nhắn được trích dẫn (của {q_author})" if q_author else "Tin nhắn được trích dẫn"
                non_bot_quotes.append(f'{prefix}: "{q_txt}"')

        pre_text_lines = [
            (pm.get("content") or "").strip()
            for pm in pre_trigger_msgs
            if (pm.get("content") or "").strip()
        ]
        has_quote_or_prebuf = bool(non_bot_quotes or pre_text_lines)

        decision = analyze_message(
            combined_text,
            conversation_type,
            settings.trigger_keywords,
            has_attachments=bool(all_attachments),
            has_quote_or_prebuf=has_quote_or_prebuf,
        )
        if decision.ignore_message:
            return {"status": f"ignored_{decision.intent}"}

        # Anti-spam per-student rate limit (e.g. max 5 bursts per 5 minutes)
        if not await dedupe_svc.check_and_increment_rate_limit(platform, account_id, conversation_id, sender_id):
            return {"status": "rate_limited_student", "sender_id": sender_id}

        cleaned_question = decision.cleaned_text or combined_text
        body_no_trigger = strip_trigger_tokens(cleaned_question, settings.trigger_keywords)
        # If student only sent "@APA.ai" (no extra text) right after typing their question or quoting a message
        if not body_no_trigger:
            if non_bot_quotes:
                cleaned_question = "\n".join(non_bot_quotes)
            elif pre_text_lines:
                cleaned_question = "\n".join(pre_text_lines)
        elif non_bot_quotes:
            cleaned_question = "\n".join(non_bot_quotes) + "\nCâu hỏi kèm theo của học viên: " + cleaned_question

        # Cap overly long paste/log messages before sending to OpenRouter
        if len(cleaned_question) > settings.max_student_message_chars:
            cleaned_question = (
                cleaned_question[: settings.max_student_message_chars]
                + "\n...[đã rút gọn do tin nhắn quá dài]"
            )

        attachment_summary = _summarize_attachments(all_attachments)
        connector = ConnectorClient(redis_client)

        async with TaskSessionLocal() as db:
            # Resolve group & course scope (CORE-01: strict allowlist for groups!)
            group = None
            if conversation_type == "group":
                group = (
                    await db.execute(
                        select(ChatGroup).where(
                            ChatGroup.account_id == account_id,
                            ChatGroup.external_group_id == conversation_id,
                        )
                    )
                ).scalar_one_or_none()
                if not group or not group.approved or not group.enabled:
                    return {"status": "group_not_allowed", "group_id": conversation_id}

            conv = (
                await db.execute(
                    select(Conversation).where(
                        Conversation.account_id == account_id,
                        Conversation.external_sender_id == sender_id,
                        Conversation.group_id == (group.group_id if group else None),
                    )
                )
            ).scalar_one_or_none()

            if not conv:
                conv = Conversation(
                    account_id=account_id,
                    group_id=group.group_id if group else None,
                    external_sender_id=sender_id,
                    state="open",
                    last_event_at=datetime.now(timezone.utc),
                )
                db.add(conv)
                await db.flush()

            # HAN-04: Do not answer while GV/TG holds handoff lock
            if conv.handoff_lock:
                return {"status": "skipped_handoff_lock"}

            # CORE-05: Load up to 18 recent messages (~6-9 Q&A turns within 30 minutes) for THIS student only.
            # Step 0 Topic Gate in LLMGateway will filter strictly to same-topic turns and discard unrelated topics!
            cutoff_ts = datetime.now(timezone.utc) - timedelta(minutes=30)
            hist_rows = (
                await db.execute(
                    select(Message)
                    .where(
                        Message.conversation_id == conv.conversation_id,
                        Message.timestamp >= cutoff_ts,
                    )
                    .order_by(Message.timestamp.desc())
                    .limit(24)
                )
            ).scalars().all()
            excluded_ids = current_msg_ids | pre_msg_ids
            conversation_history = [
                {"direction": h.direction, "content": h.content_ref}
                for h in reversed(hist_rows)
                if h.external_message_id not in excluded_ids and (h.content_ref or "").strip()
            ][-18:]

            # Ensure quoted bot reply is present in history (even if bot replied >30 mins ago)
            for bq in bot_quotes:
                if not any(t["direction"] == "outbound" and bq in t["content"] for t in conversation_history):
                    conversation_history.append({"direction": "outbound", "content": bq})

            # Append pre-trigger messages (when student typed question BEFORE tagging @APA.ai) so Step 0 Topic Gate
            # automatically keeps them if relevant and discards them if unrelated chatter!
            if body_no_trigger and pre_text_lines:
                for ptxt in pre_text_lines:
                    conversation_history.append(
                        {"direction": "inbound", "content": f"[Tin nhắn ngay trước khi tag bot] {ptxt}"}
                    )

            reply_text = decision.safe_reply
            needs_handoff = decision.requires_handoff
            handoff_summary = f"[{decision.intent}] {cleaned_question}"
            if decision.intent == "shared_link":
                understood_for_ping = f"Học viên gửi đường link cần kiểm tra trực tiếp ({', '.join(decision.detected_links)})"
            elif decision.intent == "attachment_media":
                extra_txt = f" — Nội dung kèm: {body_no_trigger}" if body_no_trigger else ""
                understood_for_ping = f"Học viên gửi đính kèm cần xem trực tiếp: {attachment_summary}{extra_txt}"
                handoff_summary = f"[attachment_media] {understood_for_ping}"
            else:
                understood_for_ping = cleaned_question
            created_ai_resp_id: str | None = None

            # Auto-detect Student Feedback about Bot's previous answer (e.g. "chỗ này sai", "khó hiểu", "chưa hiểu")
            # -> log to Stage 1 Feedback Queue (Student -> Teacher) AND handoff to CTV/GV immediately!
            recent_bot_turns = [t for t in conversation_history if t.get("direction") == "outbound"]
            if recent_bot_turns and is_qa_answer_feedback(body_no_trigger or cleaned_question):
                last_bot_ans = recent_bot_turns[-1]["content"]
                recent_stu_turns = [t for t in conversation_history if t.get("direction") == "inbound"]
                prev_stu_q = recent_stu_turns[-1]["content"] if recent_stu_turns else ""
                last_ai_row = (
                    await db.execute(
                        select(AIResponse)
                        .where(AIResponse.conversation_id == conv.conversation_id)
                        .order_by(AIResponse.created_at.desc())
                        .limit(1)
                    )
                ).scalar_one_or_none()
                last_qa_id = None
                if last_ai_row and isinstance(last_ai_row.source_refs, list) and last_ai_row.source_refs:
                    m_ids = last_ai_row.source_refs[0].get("matched_qa_ids") or []
                    if m_ids:
                        last_qa_id = str(m_ids[0])
                    if not prev_stu_q:
                        prev_stu_q = str(last_ai_row.source_refs[0].get("understood_question") or "")

                fb_rec = await create_feedback_item(
                    redis_client,
                    source="auto_chat",
                    platform=platform,
                    group_name=(group.display_name if group and group.display_name else "DM 1-1"),
                    student_id=sender_id,
                    student_name=sender_name,
                    student_question=prev_stu_q,
                    bot_answer=last_bot_ans,
                    matched_qa_id=last_qa_id,
                    student_feedback=combined_text,
                )
                needs_handoff = True
                understood_for_ping = f"[Feedback về câu trả lời của Bot #{fb_rec['feedback_id']}] {body_no_trigger or cleaned_question}"
                handoff_summary = f"[qa_feedback #{fb_rec['feedback_id']}] {combined_text}"

            matched_image_paths: list[str] = []
            matched_image_urls: list[str] = []

            if not needs_handoff and not reply_text:
                raw_threshold = await redis_client.get("apa:config:qa_match_threshold")
                match_threshold = int(raw_threshold) if raw_threshold and raw_threshold.isdigit() else settings.qa_match_threshold

                chunks = await retrieve_approved_chunks(
                    db,
                    course_id=group.course_id if group else "__all__",
                    query_embedding=None,
                    top_k=25,
                )
                llm = LLMGateway()
                llm_res = await llm.answer_grounded(
                    cleaned_question,
                    chunks,
                    threshold=match_threshold,
                    conversation_history=conversation_history,
                )
                understood_for_ping = llm_res.understood_question or cleaned_question
                eval_meta = [
                    {
                        "match_score": llm_res.match_score,
                        "threshold": llm_res.threshold,
                        "understood_question": llm_res.understood_question,
                        "sub_questions": llm_res.sub_questions,
                        "matched_qa_ids": llm_res.matched_qa_ids,
                        "handoff_reason": llm_res.handoff_reason,
                        "topic_relation": llm_res.topic_relation,
                        "selected_history_turns": llm_res.selected_history_turns,
                        "topic_gate_reason": llm_res.topic_gate_reason,
                        "raw_question": combined_text,
                        "cleaned_question": cleaned_question,
                        "history_turns_used": len(llm_res.selected_history_turns),
                    }
                ]
                ai_resp = AIResponse(
                    conversation_id=conv.conversation_id,
                    intent=decision.intent,
                    source_refs=eval_meta,
                    output_ref=llm_res.answer,
                    validation_status="handoff_ctv" if llm_res.needs_handoff else "grounded",
                    latency_ms=llm_res.latency_ms,
                    model=llm_res.model,
                )
                db.add(ai_resp)
                await db.flush()
                created_ai_resp_id = ai_resp.response_id
                db.add(
                    LLMUsageLog(
                        response_id=ai_resp.response_id,
                        model=llm_res.model,
                        input_tokens=llm_res.input_tokens,
                        output_tokens=llm_res.output_tokens,
                        latency_ms=llm_res.latency_ms,
                    )
                )
                await db.commit()

                if llm_res.needs_handoff or not llm_res.answer:
                    needs_handoff = True
                    handoff_summary = (
                        f"Câu hỏi: {understood_for_ping}"
                        + (f"\nLý do: {llm_res.handoff_reason}" if llm_res.handoff_reason else "")
                    )
                else:
                    reply_text = llm_res.answer
                    # Collect attached instruction images (Col E) from matched Q&A pair(s)!
                    matched_set = set(llm_res.matched_qa_ids or [])
                    for ch in chunks:
                        if ch.get("document_id") in matched_set:
                            for im in (ch.get("metadata") or {}).get("images") or []:
                                if not isinstance(im, dict):
                                    continue
                                if im.get("path") and im["path"] not in matched_image_paths:
                                    matched_image_paths.append(str(im["path"]))
                                elif im.get("url") and str(im["url"]).startswith(("http://", "https://")) and im["url"] not in matched_image_urls:
                                    matched_image_urls.append(str(im["url"]))

            if needs_handoff:
                ticket = await create_handoff_ticket(
                    db,
                    conversation=conv,
                    class_id=group.class_id if group else None,
                    summary=handoff_summary,
                    severity="high" if decision.intent in ("complaint", "privacy") else "normal",
                )

                # SILENT MODE IN STUDENT GROUP: Do NOT reply with robotic handoff text in student group!
                # Instead, ping the Internal CTV/GV group (Redis override -> .env default) with student ID, question & @All tag.
                redis_internal = await redis_client.get(f"apa:config:internal_group:{platform}")
                internal_ext_id = redis_internal or (
                    settings.internal_alert_group_zalo
                    if platform == "zalo"
                    else settings.internal_alert_group_fb
                )
                internal_group = (
                    await db.execute(
                        select(ChatGroup).where(
                            ChatGroup.account_id == account_id,
                            ChatGroup.external_group_id == internal_ext_id,
                        )
                    )
                ).scalar_one_or_none()
                if not internal_group:
                    internal_group = ChatGroup(
                        group_id=f"grp-internal-{platform}",
                        account_id=account_id,
                        external_group_id=internal_ext_id,
                        display_name="[NỘI BỘ] Đội ngũ CTV & GV APA",
                        enabled=False,
                        approved=True,
                    )
                    db.add(internal_group)
                    await db.flush()

                internal_conv = (
                    await db.execute(
                        select(Conversation).where(
                            Conversation.account_id == account_id,
                            Conversation.group_id == internal_group.group_id,
                            Conversation.external_sender_id == "apa-internal-alerts",
                        )
                    )
                ).scalar_one_or_none()
                if not internal_conv:
                    internal_conv = Conversation(
                        account_id=account_id,
                        group_id=internal_group.group_id,
                        external_sender_id="apa-internal-alerts",
                        state="open",
                        last_event_at=datetime.now(timezone.utc),
                    )
                    db.add(internal_conv)
                    await db.flush()

                if conversation_type == "dm":
                    channel_label = "[DM 1-1 MESSENGER] Tin nhắn riêng" if platform == "facebook" else "[DM 1-1 ZALO] Tin nhắn riêng"
                else:
                    group_label = group.display_name if group and group.display_name else conversation_id
                    channel_label = f"[MESSENGER] {group_label}" if platform == "facebook" else f"[ZALO] {group_label}"
                attachment_line = f"• Đính kèm học viên gửi: {attachment_summary}\n" if attachment_summary else ""
                quote_line = f"• Trích dẫn: {'; '.join(non_bot_quotes)}\n" if non_bot_quotes else ""
                student_msg_display = combined_text or (f"[{attachment_summary}]" if attachment_summary else understood_for_ping)
                if platform == "facebook":
                    internal_ping_text = (
                        f"@mọi người — Học viên cần hỗ trợ!\n"
                        f"• Học viên: {sender_name} (ID: {sender_id})\n"
                        f"• Kênh: {channel_label}\n"
                        f"• Vấn đề cần hỗ trợ: {understood_for_ping}\n"
                        f"{attachment_line}"
                        f"{quote_line}"
                        f"• Nội dung học viên nhắn:\n{student_msg_display}\n"
                        f"👉 Nhờ mọi người vào hỗ trợ giúp học viên này nhé! (Mã phiếu #{ticket.ticket_id[:8]})"
                    )
                else:
                    internal_ping_text = (
                        f"@All — Học viên cần hỗ trợ!\n"
                        f"• Học viên: {sender_name} (ID: {sender_id})\n"
                        f"• Kênh: {channel_label}\n"
                        f"• Vấn đề cần hỗ trợ: {understood_for_ping}\n"
                        f"{attachment_line}"
                        f"{quote_line}"
                        f"• Nội dung học viên nhắn:\n{student_msg_display}\n"
                        f"👉 Nhờ @All vào hỗ trợ giúp học viên này nhé! (Mã phiếu #{ticket.ticket_id[:8]})"
                    )

                ping_ext_id = f"bot:{created_ai_resp_id}" if created_ai_resp_id else f"bot:{uuid4().hex[:12]}"
                db.add(
                    Message(
                        platform=platform,
                        account_id=account_id,
                        external_message_id=ping_ext_id,
                        conversation_id=internal_conv.conversation_id,
                        sender_id="apa-ai-bot",
                        timestamp=datetime.now(timezone.utc),
                        content_ref=internal_ping_text,
                        direction="outbound",
                    )
                )
                await db.commit()

                send_result = await connector.send_message(
                    SendMessageRequest(
                        platform=platform,
                        account_id=account_id,
                        conversation_id=internal_ext_id,
                        conversation_type="group",
                        content=internal_ping_text,
                        mention_user_ids=["-1"],
                        idempotency_key=f"internal-ping:{platform}:{account_id}:{last_msg_id}",
                    )
                )
                return {
                    "status": "silent_handoff_internal_ping",
                    "intent": decision.intent,
                    "internal_group": internal_ext_id,
                    "send_result": send_result,
                }

            # Grounded answer (or safe opt-out/injection notice) -> prefix & tag questioner's name in group chats
            clean_sender_display = (sender_name or "").strip()
            mention_ids: list[str] = []
            mention_name: str | None = None
            if conversation_type == "group" and clean_sender_display and not reply_text.startswith(f"@{clean_sender_display}"):
                reply_text = f"@{clean_sender_display} {reply_text}"
                mention_ids = [sender_id]
                mention_name = clean_sender_display

            bot_ext_id = f"bot:{created_ai_resp_id}" if created_ai_resp_id else f"bot:{uuid4().hex[:12]}"
            db.add(
                Message(
                    platform=platform,
                    account_id=account_id,
                    external_message_id=bot_ext_id,
                    conversation_id=conv.conversation_id,
                    sender_id="apa-ai-bot",
                    timestamp=datetime.now(timezone.utc),
                    content_ref=reply_text,
                    direction="outbound",
                )
            )
            await db.commit()

        send_result = await connector.send_message(
            SendMessageRequest(
                platform=platform,
                account_id=account_id,
                conversation_id=conversation_id,
                conversation_type=conversation_type,
                content=reply_text,
                reply_to_message_id=last_msg_id,
                mention_user_ids=mention_ids,
                mention_user_name=mention_name,
                image_paths=matched_image_paths,
                image_urls=matched_image_urls,
                idempotency_key=f"reply:{platform}:{account_id}:{last_msg_id}",
            )
        )
        return {"status": "processed", "intent": decision.intent, "send_result": send_result}
    finally:
        await task_engine.dispose()
        await redis_client.aclose()


@celery_app.task(name="app.worker.tasks.flush_message_buffer")
def flush_message_buffer(buffer_key: str) -> dict:
    return asyncio.run(_process_buffered_conversation(buffer_key))


async def _dispatch_due_care() -> dict:
    """CARE-02 & CARE-03: Check due care schedules, enforce consent + verified DM capability."""
    settings = get_settings()
    redis_client = Redis.from_url(settings.redis_url, decode_responses=True)
    task_engine = create_async_engine(settings.database_url, poolclass=NullPool)
    TaskSessionLocal = async_sessionmaker(task_engine, class_=AsyncSession, expire_on_commit=False)
    connector = ConnectorClient(redis_client)
    dispatched = 0
    skipped = 0
    try:
        async with TaskSessionLocal() as db:
            now = datetime.now(timezone.utc)
            stmt = (
                select(CareSchedule, CareCampaign)
                .join(CareCampaign, CareSchedule.campaign_id == CareCampaign.campaign_id)
                .where(
                    CareSchedule.state == "scheduled",
                    CareSchedule.due_at <= now,
                    CareCampaign.enabled.is_(True),
                )
                .limit(20)
            )
            rows = (await db.execute(stmt)).all()
            for sched, camp in rows:
                try:
                    caps = (await connector.get_capabilities(sched.channel)).model_dump()
                except Exception:
                    caps = {"can_send_dm": False}

                allowed, reason = await can_send_care_message(
                    db,
                    student_id=sched.student_id,
                    channel=sched.channel,
                    purpose=camp.consent_purpose,
                    channel_capabilities=caps,
                )
                if not allowed:
                    sched.state = "skipped_opt_out" if "consent" in reason else "fallback_task"
                    skipped += 1
                    continue

                # Actual outbound send requires verified StudentIdentity (wired in V2)
                sched.send_id = f"care:{uuid4()}"
                sched.state = "sent"
                dispatched += 1
            await db.commit()
    finally:
        await task_engine.dispose()
        await redis_client.aclose()
    return {"dispatched": dispatched, "skipped": skipped}


@celery_app.task(name="app.worker.tasks.dispatch_due_care_campaigns")
def dispatch_due_care_campaigns() -> dict:
    return asyncio.run(_dispatch_due_care())
