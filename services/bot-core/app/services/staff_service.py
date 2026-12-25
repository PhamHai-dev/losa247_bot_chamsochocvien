"""
Staff / Instructor / TA / CTV registry (stored in Redis hash `apa:config:staff_members`).
Used to:
1. Prevent the bot from ever triggering when GV / TG / CTV mentions @APA.ai in class groups.
2. Detect when GV / TG / CTV replies to a student -> immediately cancel any pending debounce buffer
   for that student and step back quietly so the bot never talks over teachers.
3. Track recent senders so admins can add GV / TG / CTV in 1 click without manually hunting UIDs.
"""

import json
from datetime import datetime, timezone
from uuid import uuid4
from redis.asyncio import Redis

STAFF_HASH_KEY = "apa:config:staff_members"
RECENT_SENDERS_KEY = "apa:recent_senders"


async def list_staff(redis: Redis) -> list[dict]:
    raw_map = await redis.hgetall(STAFF_HASH_KEY)
    items: list[dict] = []
    for raw in raw_map.values():
        try:
            items.append(json.loads(raw))
        except Exception:
            continue
    items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return items


async def upsert_staff(
    redis: Redis,
    platform: str,
    external_user_id: str,
    name: str,
    role: str = "Giảng viên",
    staff_id: str | None = None,
) -> dict:
    clean_uid = external_user_id.strip()
    clean_name = name.strip() or clean_uid
    clean_role = role.strip() or "Giảng viên"

    # If editing existing staff_id, reuse it; otherwise check if same (platform, external_user_id) already exists
    target_id = staff_id
    existing_created_at = None
    if not target_id:
        for item in await list_staff(redis):
            if item.get("platform") == platform and item.get("external_user_id") == clean_uid:
                target_id = item["staff_id"]
                existing_created_at = item.get("created_at")
                break
    else:
        old_raw = await redis.hget(STAFF_HASH_KEY, target_id)
        if old_raw:
            try:
                existing_created_at = json.loads(old_raw).get("created_at")
            except Exception:
                pass

    if not target_id:
        target_id = f"staff-{uuid4().hex[:8]}"

    record = {
        "staff_id": target_id,
        "platform": platform,
        "external_user_id": clean_uid,
        "name": clean_name,
        "role": clean_role,
        "created_at": existing_created_at or datetime.now(timezone.utc).isoformat(),
    }
    await redis.hset(STAFF_HASH_KEY, target_id, json.dumps(record, ensure_ascii=False))
    return record


async def delete_staff(redis: Redis, staff_id: str) -> bool:
    removed = await redis.hdel(STAFF_HASH_KEY, staff_id)
    return bool(removed)


async def is_staff_member(redis: Redis, platform: str, external_user_id: str) -> dict | None:
    clean_uid = (external_user_id or "").strip()
    if not clean_uid:
        return None
    for item in await list_staff(redis):
        if item.get("platform") == platform and item.get("external_user_id") == clean_uid:
            return item
    return None


async def record_message_owner(redis: Redis, platform: str, message_id: str, sender_id: str) -> None:
    if not message_id or not sender_id:
        return
    await redis.set(f"apa:msg_owner:{platform}:{message_id}", sender_id, ex=3600)


async def get_message_owner(redis: Redis, platform: str, message_id: str | None) -> str | None:
    if not message_id:
        return None
    return await redis.get(f"apa:msg_owner:{platform}:{message_id}")


async def mark_staff_handling_student(
    redis: Redis,
    platform: str,
    account_id: str,
    conversation_id: str,
    student_id: str,
    staff_name: str,
    ttl_seconds: int = 600,
) -> None:
    key = f"apa:staff_override:{platform}:{account_id}:{conversation_id}:{student_id}"
    await redis.set(key, staff_name or "GV/TG", ex=ttl_seconds)


async def get_active_staff_handler(
    redis: Redis,
    platform: str,
    account_id: str,
    conversation_id: str,
    student_id: str,
) -> str | None:
    key = f"apa:staff_override:{platform}:{account_id}:{conversation_id}:{student_id}"
    return await redis.get(key)


async def record_recent_sender(
    redis: Redis,
    platform: str,
    external_user_id: str,
    name: str | None,
    group_label: str | None = None,
) -> None:
    if not external_user_id:
        return
    entry_key = f"{platform}:{external_user_id}"
    payload = {
        "platform": platform,
        "external_user_id": external_user_id,
        "name": (name or external_user_id).strip(),
        "group_label": (group_label or "").strip(),
        "seen_at": datetime.now(timezone.utc).isoformat(),
    }
    await redis.hset(RECENT_SENDERS_KEY, entry_key, json.dumps(payload, ensure_ascii=False))


async def list_recent_senders(redis: Redis, limit: int = 25) -> list[dict]:
    raw_map = await redis.hgetall(RECENT_SENDERS_KEY)
    items: list[dict] = []
    for raw in raw_map.values():
        try:
            items.append(json.loads(raw))
        except Exception:
            continue
    items.sort(key=lambda x: x.get("seen_at", ""), reverse=True)
    return items[:limit]
