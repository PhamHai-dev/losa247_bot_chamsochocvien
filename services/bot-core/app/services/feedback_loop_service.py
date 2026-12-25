"""
Student -> Teacher Feedback Aggregation Service (Redis-backed on persisted volume).
Supports 2 inbound sources into one unified Teacher dashboard:
  1. `auto_chat`: Auto-captured from Zalo/Messenger when a student critiques/reports confusion about a bot reply.
  2. `form_upload`: Uploaded from Google Form / Excel (.xlsx / .csv) collected by Teachers.
  3. `manual`: Quick single-entry form on Web UI.

Auto-classifies sentiment (positive/neutral/negative), category, average rating (excluding NULL),
and summary aggregations by Category and by Class/Group so Teachers can review, self-fix Q&A,
or mark items to export & send to the AI team.
"""

import json
import re
import unicodedata
from datetime import datetime, timezone
from uuid import uuid4
from redis.asyncio import Redis

FEEDBACK_HASH_KEY = "apa:qa_feedback_loop"


def _norm(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", (text or "").lower())
    no_marks = "".join(c for c in nfkd if not unicodedata.combining(c))
    return no_marks.replace("đ", "d").strip()


def classify_sentiment(text: str, rating: float | None = None) -> str:
    if rating is not None:
        if rating <= 2.5:
            return "negative"
        if rating >= 4.0:
            return "positive"
        return "neutral"

    low = _norm(text)
    neg_words = [
        "sai", "kho hieu", "chua hieu", "khong hieu", "ko hieu", "te", "chan",
        "cham", "loi", "khong duoc", "ko duoc", "ko dc", "nham", "thieu",
        "khong dung", "ko dung", "buc xuc", "that vong",
    ]
    pos_words = [
        "tot", "hay", "de hieu", "nhanh", "nhiet tinh", "hai long",
        "tuyet voi", "ok", "chuan", "ro rang", "huu ich",
    ]
    if any(w in low for w in neg_words):
        return "negative"
    if any(w in low for w in pos_words):
        return "positive"
    return "neutral"


def classify_category(text: str, question: str = "") -> str:
    low = _norm(f"{question} {text}")
    if any(w in low for w in ["kho hieu", "chua hieu", "khong hieu", "ko hieu", "giai thich", "dai dong", "so sai", "chua ky"]):
        return "AI giải thích khó hiểu"
    if any(w in low for w in ["tra loi sai", "noi sai", "cho nay sai", "sai roi", "nham", "khong dung", "ko dung", "thieu thong tin"]):
        return "Bot trả lời sai / thiếu"
    if any(w in low for w in ["autocad", "cad", "photoshop", "pts", "sketchup", "revit", "3dsmax", "blender", "plugin", "font", "render", "file"]):
        return "Kỹ thuật / Phần mềm"
    if any(w in low for w in ["giang vien", "tro giang", "thay", "co", "lop hoc", "bai tap", "lich hoc", "chua bai"]):
        return "Chất lượng lớp / GV"
    return "Góp ý chung"


def parse_rating_value(raw) -> float | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    m = re.search(r"([1-5](?:[.,][0-9])?)", s)
    if not m:
        return None
    try:
        val = float(m.group(1).replace(",", "."))
        return round(val, 1) if 1.0 <= val <= 5.0 else None
    except Exception:
        return None


async def create_feedback_item(
    redis: Redis,
    *,
    source: str,
    platform: str,
    group_name: str,
    student_id: str,
    student_name: str,
    student_question: str,
    bot_answer: str,
    matched_qa_id: str | None,
    student_feedback: str,
    rating: float | None = None,
    category: str | None = None,
) -> dict:
    fid = f"fb-{uuid4().hex[:8]}"
    parsed_rating = parse_rating_value(rating)
    sentiment = classify_sentiment(student_feedback, parsed_rating)
    eff_category = (category or "").strip() or classify_category(student_feedback, student_question)
    record = {
        "feedback_id": fid,
        "source": source,  # auto_chat | form_upload | manual
        "platform": platform,
        "group_name": (group_name or "").strip() or "Chung",
        "student_id": student_id,
        "student_name": (student_name or student_id or "Học viên").strip(),
        "student_question": (student_question or "").strip(),
        "bot_answer": (bot_answer or "").strip(),
        "matched_qa_id": matched_qa_id or "",
        "student_feedback": (student_feedback or "").strip(),
        "rating": parsed_rating,
        "sentiment": sentiment,
        "category": eff_category,
        "stage": "pending_teacher",  # pending_teacher | teacher_fixed_qa | escalated_to_ai | ai_resolved
        "teacher_name": "",
        "teacher_note": "",
        "teacher_updated_answer": "",
        "reviewed_at": None,
        "ai_team_note": "",
        "resolved_at": None,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await redis.hset(FEEDBACK_HASH_KEY, fid, json.dumps(record, ensure_ascii=False))
    return record


async def list_feedback_items(redis: Redis) -> list[dict]:
    raw_map = await redis.hgetall(FEEDBACK_HASH_KEY)
    items: list[dict] = []
    for raw in raw_map.values():
        try:
            it = json.loads(raw)
            # Backfill derived fields for older records if missing
            if "sentiment" not in it:
                it["sentiment"] = classify_sentiment(it.get("student_feedback", ""), it.get("rating"))
            if "category" not in it:
                it["category"] = classify_category(it.get("student_feedback", ""), it.get("student_question", ""))
            items.append(it)
        except Exception:
            continue
    items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return items


async def get_feedback_item(redis: Redis, feedback_id: str) -> dict | None:
    raw = await redis.hget(FEEDBACK_HASH_KEY, feedback_id)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None


async def apply_teacher_review(
    redis: Redis,
    feedback_id: str,
    *,
    outcome: str,
    teacher_name: str,
    teacher_note: str,
    updated_answer: str | None = None,
) -> dict | None:
    item = await get_feedback_item(redis, feedback_id)
    if not item:
        return None
    item["stage"] = outcome
    item["teacher_name"] = (teacher_name or "Giảng viên").strip()
    item["teacher_note"] = (teacher_note or "").strip()
    if updated_answer:
        item["teacher_updated_answer"] = updated_answer.strip()
    item["reviewed_at"] = datetime.now(timezone.utc).isoformat()
    await redis.hset(FEEDBACK_HASH_KEY, feedback_id, json.dumps(item, ensure_ascii=False))
    return item


async def resolve_ai_feedback(redis: Redis, feedback_id: str, ai_team_note: str) -> dict | None:
    item = await get_feedback_item(redis, feedback_id)
    if not item:
        return None
    item["stage"] = "ai_resolved"
    item["ai_team_note"] = (ai_team_note or "").strip()
    item["resolved_at"] = datetime.now(timezone.utc).isoformat()
    await redis.hset(FEEDBACK_HASH_KEY, feedback_id, json.dumps(item, ensure_ascii=False))
    return item


async def delete_feedback_item(redis: Redis, feedback_id: str) -> bool:
    return bool(await redis.hdel(FEEDBACK_HASH_KEY, feedback_id))


def compute_feedback_stats(items: list[dict]) -> dict:
    total = len(items)
    ratings = [float(i["rating"]) for i in items if i.get("rating") is not None]
    avg_rating = round(sum(ratings) / len(ratings), 2) if ratings else None

    cat_map: dict[str, dict] = {}
    cls_map: dict[str, dict] = {}
    for it in items:
        cat = it.get("category") or "Góp ý chung"
        c_entry = cat_map.setdefault(cat, {"category": cat, "count": 0, "negative": 0})
        c_entry["count"] += 1
        if it.get("sentiment") == "negative":
            c_entry["negative"] += 1

        cls = (it.get("group_name") or "Chung").strip() or "Chung"
        g_entry = cls_map.setdefault(cls, {"group_name": cls, "count": 0, "negative": 0, "ratings": []})
        g_entry["count"] += 1
        if it.get("sentiment") == "negative":
            g_entry["negative"] += 1
        if it.get("rating") is not None:
            g_entry["ratings"].append(float(it["rating"]))

    by_category = sorted(
        [
            {
                "category": v["category"],
                "count": v["count"],
                "pct": round((v["count"] / total) * 100) if total else 0,
                "negative": v["negative"],
            }
            for v in cat_map.values()
        ],
        key=lambda x: x["count"],
        reverse=True,
    )

    by_class = sorted(
        [
            {
                "group_name": v["group_name"],
                "count": v["count"],
                "negative": v["negative"],
                "avg_rating": round(sum(v["ratings"]) / len(v["ratings"]), 2) if v["ratings"] else None,
            }
            for v in cls_map.values()
        ],
        key=lambda x: x["count"],
        reverse=True,
    )

    return {
        "total": total,
        "from_form": sum(1 for i in items if i.get("source") == "form_upload"),
        "from_chat": sum(1 for i in items if i.get("source") == "auto_chat"),
        "rated_count": len(ratings),
        "avg_rating": avg_rating,
        "positive": sum(1 for i in items if i.get("sentiment") == "positive"),
        "neutral": sum(1 for i in items if i.get("sentiment") == "neutral"),
        "negative": sum(1 for i in items if i.get("sentiment") == "negative"),
        "pending_teacher": sum(1 for i in items if i.get("stage") == "pending_teacher"),
        "teacher_fixed_qa": sum(1 for i in items if i.get("stage") == "teacher_fixed_qa"),
        "escalated_to_ai": sum(1 for i in items if i.get("stage") == "escalated_to_ai"),
        "ai_resolved": sum(1 for i in items if i.get("stage") == "ai_resolved"),
        "by_category": by_category,
        "by_class": by_class,
    }
