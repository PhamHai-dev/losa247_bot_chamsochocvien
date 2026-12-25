"""
CORE-01, CORE-02, CORE-03, CORE-04:
- Idempotency deduplication by (platform, account_id, message_id)
- Trigger verification (@APA.ai / keyword / reply-to-bot / DM)
- Per-(platform, account_id, conversation_id, sender_id) debounce buffer (15s idle, 60s max)
"""

import json
import time
from dataclasses import dataclass
from redis.asyncio import Redis
from app.config import get_settings
from app.schemas.events import NormalizedMessageEvent


@dataclass
class BufferDecision:
    accepted: bool
    reason: str
    buffer_key: str | None = None
    should_schedule_flush: bool = False
    flush_delay_seconds: int = 0


def build_dedupe_key(platform: str, account_id: str, message_id: str) -> str:
    return f"apa:dedupe:{platform}:{account_id}:{message_id}"


def build_buffer_key(platform: str, account_id: str, conversation_id: str, sender_id: str) -> str:
    return f"apa:buf:{platform}:{account_id}:{conversation_id}:{sender_id}"


def build_prebuf_key(platform: str, account_id: str, conversation_id: str, sender_id: str) -> str:
    return f"apa:prebuf:{platform}:{account_id}:{conversation_id}:{sender_id}"


def has_valid_trigger(
    event: NormalizedMessageEvent,
    trigger_keywords: list[str],
    allow_dm: bool = False,
) -> bool:
    """CORE-02: Only respond when triggered by @APA.ai, keyword, reply to bot, or explicitly allowed DM."""
    if event.is_self:
        return False
    if event.conversation_type == "dm":
        return allow_dm
    if event.reply_to_bot:
        return True

    content_lower = (event.content or "").lower()
    mentions_lower = [m.lower() for m in event.mentions]
    for kw in trigger_keywords:
        if kw in content_lower or kw in mentions_lower:
            return True
    return False


class DedupeAndDebounceService:
    def __init__(self, redis_client: Redis):
        self.redis = redis_client
        self.settings = get_settings()

    async def is_dm_enabled(self, platform: str) -> bool:
        raw = await self.redis.get(f"apa:config:allow_dm:{platform}")
        if raw is not None:
            return raw.lower() in ("1", "true", "yes", "on")
        return self.settings.allow_zalo_dm if platform == "zalo" else self.settings.allow_fb_dm

    async def mark_and_check_duplicate(self, event: NormalizedMessageEvent, ttl_seconds: int = 86400) -> bool:
        """Returns True if message was already seen (duplicate)."""
        key = build_dedupe_key(event.platform, event.account_id, event.message_id)
        created = await self.redis.set(key, "1", nx=True, ex=ttl_seconds)
        return not bool(created)

    async def ingest_to_buffer(self, event: NormalizedMessageEvent) -> BufferDecision:
        if event.is_self:
            return BufferDecision(accepted=False, reason="self_message_ignored")

        if await self.mark_and_check_duplicate(event):
            return BufferDecision(accepted=False, reason="duplicate_message_id")

        allow_dm = await self.is_dm_enabled(event.platform) if event.conversation_type == "dm" else False
        if event.conversation_type == "dm" and not allow_dm:
            return BufferDecision(accepted=False, reason="dm_disabled")

        buf_key = build_buffer_key(
            event.platform, event.account_id, event.conversation_id, event.sender_id
        )
        prebuf_key = build_prebuf_key(
            event.platform, event.account_id, event.conversation_id, event.sender_id
        )
        meta_key = f"{buf_key}:meta"

        existing_meta = await self.redis.hgetall(meta_key)
        triggered_now = has_valid_trigger(event, self.settings.trigger_keywords, allow_dm=allow_dm)
        already_triggered = existing_meta.get("triggered") == "1"

        now_ts = int(time.time())
        msg_obj = {
            "message_id": event.message_id,
            "content": event.content,
            "attachments": [a.model_dump() for a in event.attachments],
            "timestamp": event.timestamp.isoformat(),
            "ts_epoch": now_ts,
            "reply_to_message_id": event.reply_to_message_id,
            "reply_to_bot": event.reply_to_bot,
            "quoted_text": event.quoted_text,
            "quoted_sender_name": event.quoted_sender_name,
        }
        payload = json.dumps(msg_obj, ensure_ascii=False)

        if not triggered_now and not already_triggered:
            # Keep a short 2-minute pre-trigger ring buffer (last 3 messages from this student)
            # so if they type the question first and tag @APA.ai in the next message, bot still catches it!
            if event.conversation_type == "group" and ((event.content or "").strip() or event.attachments):
                pre_pipe = self.redis.pipeline()
                pre_pipe.rpush(prebuf_key, payload)
                pre_pipe.ltrim(prebuf_key, -3, -1)
                pre_pipe.expire(prebuf_key, 120)
                await pre_pipe.execute()
            return BufferDecision(accepted=False, reason="no_valid_trigger")

        first_ts = int(existing_meta.get("first_ts", now_ts))

        # On first trigger of a burst, grab any pre-trigger messages sent by this student in the last 2 minutes
        pre_trigger_json = existing_meta.get("pre_trigger_json", "[]")
        if triggered_now and not already_triggered:
            grab_pipe = self.redis.pipeline()
            grab_pipe.lrange(prebuf_key, 0, -1)
            grab_pipe.delete(prebuf_key)
            raw_pre, _ = await grab_pipe.execute()
            if raw_pre:
                pre_items = [json.loads(x) for x in raw_pre]
                pre_trigger_json = json.dumps(pre_items, ensure_ascii=False)

        pipe = self.redis.pipeline()
        pipe.rpush(buf_key, payload)
        pipe.expire(buf_key, self.settings.debounce_max_wait_seconds + 120)
        pipe.hset(
            meta_key,
            mapping={
                "first_ts": str(first_ts),
                "last_ts": str(now_ts),
                "triggered": "1",
                "platform": event.platform,
                "account_id": event.account_id,
                "conversation_id": event.conversation_id,
                "conversation_type": event.conversation_type,
                "sender_id": event.sender_id,
                "sender_name": event.sender_name or "",
                "pre_trigger_json": pre_trigger_json,
            },
        )
        pipe.expire(meta_key, self.settings.debounce_max_wait_seconds + 120)
        await pipe.execute()

        elapsed = now_ts - first_ts
        remaining_cap = max(0, self.settings.debounce_max_wait_seconds - elapsed)
        delay = min(self.settings.debounce_seconds, remaining_cap)

        return BufferDecision(
            accepted=True,
            reason="buffered_for_debounce",
            buffer_key=buf_key,
            should_schedule_flush=True,
            flush_delay_seconds=delay,
        )

    async def pop_buffer_if_ready(self, buf_key: str) -> tuple[dict, list[dict]] | None:
        """Atomically pops buffered messages when idle debounce or max wait cap is reached."""
        meta_key = f"{buf_key}:meta"
        meta = await self.redis.hgetall(meta_key)
        if not meta:
            return None

        now_ts = int(time.time())
        first_ts = int(meta.get("first_ts", now_ts))
        last_ts = int(meta.get("last_ts", now_ts))

        idle_done = (now_ts - last_ts) >= self.settings.debounce_seconds
        max_wait_hit = (now_ts - first_ts) >= self.settings.debounce_max_wait_seconds
        if not (idle_done or max_wait_hit):
            return None

        pipe = self.redis.pipeline()
        pipe.lrange(buf_key, 0, -1)
        pipe.delete(buf_key, meta_key)
        raw_items, _ = await pipe.execute()
        if not raw_items:
            return None

        messages = [json.loads(item) for item in raw_items]
        return meta, messages

    async def cancel_buffer(
        self, platform: str, account_id: str, conversation_id: str, sender_id: str
    ) -> bool:
        """Immediately cancel a student's pending debounce buffer (e.g. when GV/TG already replied)."""
        buf_key = build_buffer_key(platform, account_id, conversation_id, sender_id)
        prebuf_key = build_prebuf_key(platform, account_id, conversation_id, sender_id)
        deleted = await self.redis.delete(buf_key, f"{buf_key}:meta", prebuf_key)
        return bool(deleted)

    async def retract_messages(
        self,
        platform: str,
        account_id: str,
        conversation_id: str,
        sender_id: str,
        message_ids: list[str],
    ) -> dict:
        """Remove unsent/recalled message IDs from active debounce buffer and pre-trigger buffer."""
        id_set = {str(mid) for mid in message_ids if str(mid).strip()}
        if not id_set:
            return {"removed": 0, "buffer_cleared": False}

        removed = 0
        buffer_cleared = False

        for key, is_main in (
            (build_buffer_key(platform, account_id, conversation_id, sender_id), True),
            (build_prebuf_key(platform, account_id, conversation_id, sender_id), False),
        ):
            raw_items = await self.redis.lrange(key, 0, -1)
            if not raw_items:
                continue
            kept = []
            for raw in raw_items:
                try:
                    obj = json.loads(raw)
                    if str(obj.get("message_id", "")) in id_set:
                        removed += 1
                        continue
                except Exception:
                    pass
                kept.append(raw)

            if len(kept) != len(raw_items):
                pipe = self.redis.pipeline()
                pipe.delete(key)
                if kept:
                    pipe.rpush(key, *kept)
                    pipe.expire(key, self.settings.debounce_max_wait_seconds + 120 if is_main else 120)
                elif is_main:
                    pipe.delete(f"{key}:meta")
                    buffer_cleared = True
                await pipe.execute()

        return {"removed": removed, "buffer_cleared": buffer_cleared}

    async def check_and_increment_rate_limit(
        self, platform: str, account_id: str, conversation_id: str, sender_id: str
    ) -> bool:
        """Return True if student is within rate limit; False if spamming (exceeded max turns in window)."""
        key = f"apa:ratelimit:{platform}:{account_id}:{conversation_id}:{sender_id}"
        count = await self.redis.incr(key)
        if count == 1:
            await self.redis.expire(key, self.settings.student_rate_limit_window_seconds)
        return count <= self.settings.student_rate_limit_max
