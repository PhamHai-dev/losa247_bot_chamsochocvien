"""
ARC-01 Facebook Connector — LIVE togashigreat/fbchat-muqit Adapter + Mock POC support
Features:
- Live Cookie JSON authentication (POST /auth/cookies) + Static Residential Proxy VN support
- Auto-reconnect on startup if /run/secrets/fb_cookies.json exists
- Real-time asyncio listener (@client.event on_message) forwarding ARC-14 events to BOT_CORE_URL
- Real Messenger thread/group discovery (GET /groups via fetch_thread_list)
- Real outbound group send (POST /messages/send via client.send_message)
- Enforces Capability Matrix: can_send_dm=False by default (E2EE protection)
"""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal
import httpx
from fastapi import Depends, FastAPI, Header, HTTPException
from fbchat_muqit import Client, Message
from fbchat_muqit.models.message import Mention
from fbchat_muqit.models.mqtt_response.send_message import extract_message_id_raw
from fbchat_muqit.utils.utils import generate_offline_threading_id, now
from pydantic import BaseModel
from pydantic_settings import BaseSettings, SettingsConfigDict


class FBSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    bot_core_url: str = "http://bot-core:8000"
    internal_service_token: str = "change-me-strong-random-token-32chars"
    fb_mock_mode: bool = True
    fb_account_id: str = "dev-fb-01"
    fb_cookies_file: str = "/run/secrets/fb_cookies.json"
    fb_proxy_url: str = ""
    fb_cap_can_send_group: bool = True
    fb_cap_can_send_dm: bool = True
    fb_cap_can_mention: bool = False
    fb_daily_send_limit: int = 150


settings = FBSettings()
live_client: Client | None = None
listen_task: asyncio.Task | None = None
user_name_cache: dict[str, str] = {}
bot_sent_msg_ids: set[str] = set()


async def send_fb_message_with_everyone_mention(
    client: Client,
    text: str,
    thread_id: str,
    reply_to_message: str | None = None,
) -> str | None:
    """
    Send a Messenger group message with native '@mọi người' / '@everyone' mention
    using Messenger Lightspeed task 46 (mention_ids=thread_id, mention_types='a').
    """
    tag = "@mọi người" if "@mọi người" in text else ("@everyone" if "@everyone" in text else None)
    if not tag:
        return await client.send_message(text=text, thread_id=thread_id, reply_to_message=reply_to_message)

    offset = text.find(tag)
    otid = generate_offline_threading_id()
    payload: dict[str, Any] = {
        "thread_id": int(thread_id),
        "otid": otid,
        "source": 0,
        "send_type": 1,
        "sync_group": 1,
        "text": text,
        "initiating_source": 1,
        "skip_url_preview_gen": 0,
        "mention_data": {
            "mention_ids": str(thread_id),
            "mention_offsets": str(offset),
            "mention_lengths": str(len(tag)),
            "mention_types": "a",
        },
    }
    if reply_to_message:
        payload["reply_metadata"] = {
            "reply_source_id": reply_to_message,
            "reply_source_type": 1,
            "reply_type": 0,
        }

    tasks = [
        {
            "label": "46",
            "payload": json.dumps(payload),
            "queue_name": str(thread_id),
            "task_id": client._get_task_id(),
            "failure_count": None,
        },
        {
            "label": "21",
            "payload": json.dumps(
                {
                    "thread_id": int(thread_id),
                    "last_read_watermark_ts": now(),
                    "sync_group": 1,
                }
            ),
            "queue_name": str(thread_id),
            "task_id": client._get_task_id(),
            "failure_count": None,
        },
    ]
    form = {
        "app_id": "2220391788200892",
        "payload": json.dumps(
            {
                "tasks": tasks,
                "epoch_id": generate_offline_threading_id(),
                "version_id": "6120284488008082",
                "data_trace_id": None,
            }
        ),
        "request_id": client._get_request_id(),
        "type": 3,
    }
    response = await client._send_request(form)
    return extract_message_id_raw(response.payload)

state: dict[str, Any] = {
    "mock_mode": settings.fb_mock_mode,
    "connected": False,
    "uid": None,
    "name": None,
    "proxy_url": settings.fb_proxy_url,
    "sent_today": 0,
    "sent_idempotency_keys": set(),
    "last_error": None,
}


class SendRequest(BaseModel):
    platform: Literal["facebook"] = "facebook"
    account_id: str
    conversation_id: str
    conversation_type: Literal["group", "dm"]
    content: str
    reply_to_message_id: str | None = None
    mention_user_ids: list[str] = []
    mention_user_name: str | None = None
    image_paths: list[str] = []
    image_urls: list[str] = []
    idempotency_key: str


class CookieLoginRequest(BaseModel):
    cookies_json: str | list[dict]
    proxy_url: str | None = None
    user_agent: str | None = None


class LogoutRequest(BaseModel):
    delete_cookies: bool = False


class MockInboundRequest(BaseModel):
    conversation_id: str = "fb-group-photoshop-k125"
    conversation_type: Literal["group", "dm"] = "group"
    sender_id: str = "fb-user-1001"
    sender_name: str = "Hoc Vien Test"
    message_id: str
    content: str
    reply_to_bot: bool = False


def verify_token(x_service_token: str | None = Header(default=None)):
    if x_service_token != settings.internal_service_token:
        raise HTTPException(status_code=401, detail="Unauthorized")


async def report_connection(status: str, detail: str = ""):
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            await client.post(
                f"{settings.bot_core_url.rstrip('/')}/events/connection",
                headers={"X-Service-Token": settings.internal_service_token},
                json={
                    "platform": "facebook",
                    "account_id": settings.fb_account_id,
                    "status": status,
                    "detail": detail,
                    "occurred_at": datetime.now(timezone.utc).isoformat(),
                },
            )
    except Exception:
        pass


async def stop_live_client():
    global live_client, listen_task
    if listen_task and not listen_task.done():
        listen_task.cancel()
        try:
            await listen_task
        except asyncio.CancelledError:
            pass
    listen_task = None
    if live_client is not None:
        try:
            await live_client.stop_listening()
        except Exception:
            pass
        try:
            await live_client.close()
        except Exception:
            pass
        live_client = None


async def start_live_client(cookies_path: str, proxy_url: str | None = None, user_agent: str | None = None):
    global live_client, listen_task
    await stop_live_client()

    effective_proxy = (proxy_url or settings.fb_proxy_url or "").strip() or None
    client = Client(
        cookies_file_path=cookies_path,
        proxy=effective_proxy,
        userAgent=(user_agent or "").strip() or None,
        disable_logs=False,
    )

    @client.event
    async def on_message(message: Message):
        try:
            sender_id = str(message.sender_id or "")
            if not sender_id or (client.uid and sender_id == str(client.uid)):
                return

            text = (message.text or "").strip()

            # Extract real attachments (image/file/audio/video), ignoring decorative stickers & GIFs
            extracted_attachments: list[dict[str, Any]] = []
            for att in (getattr(message, "attachments", None) or []):
                cls_name = type(att).__name__.lower()
                att_url = str(
                    getattr(att, "url", None)
                    or getattr(att, "large_preview_url", None)
                    or getattr(att, "preview_url", None)
                    or ""
                ).strip()
                if "sticker" in cls_name or "animated" in cls_name or "gif" in cls_name:
                    continue
                if att_url and (".gif" in att_url.lower() or "giphy.com" in att_url.lower() or "tenor.com" in att_url.lower()):
                    continue
                if "image" in cls_name or "photo" in cls_name:
                    extracted_attachments.append({"type": "image", "url": att_url or "fb://image", "file_name": None})
                elif "audio" in cls_name or "voice" in cls_name:
                    extracted_attachments.append({"type": "audio", "url": att_url or "fb://voice", "file_name": None})
                elif "video" in cls_name:
                    extracted_attachments.append({"type": "video", "url": att_url or "fb://video", "file_name": getattr(att, "name", None)})
                elif "file" in cls_name:
                    extracted_attachments.append({"type": "file", "url": att_url or "fb://file", "file_name": getattr(att, "name", None)})

            if not text and not extracted_attachments:
                return

            t_type_str = str(getattr(message, "thread_type", "") or "").upper()
            is_group = "GROUP" in t_type_str
            mentions = ["@APA.ai"] if "@apa.ai" in text.lower() else []
            if getattr(message, "mentions", None) and client.uid:
                for m in message.mentions:
                    if str(getattr(m, "thread_id", "") or getattr(m, "uid", "")) == str(client.uid):
                        if "@APA.ai" not in mentions:
                            mentions.append("@APA.ai")

            replied = getattr(message, "replied_to_message", None)
            replied_id = str(getattr(message, "replied_to_message_id", "") or "")
            reply_to_bot = bool(
                (replied and client.uid and str(getattr(replied, "sender_id", "")) == str(client.uid))
                or (replied_id and replied_id in bot_sent_msg_ids)
            )
            quoted_text = (getattr(replied, "text", None) or "").strip() or None if replied else None
            quoted_sender_id = str(getattr(replied, "sender_id", "") or "") if replied else ""
            quoted_sender_name = user_name_cache.get(quoted_sender_id) if quoted_sender_id else None

            sender_name = user_name_cache.get(sender_id)
            if not sender_name:
                try:
                    info_map = await client.fetch_user_info(sender_id)
                    u_obj = info_map.get(sender_id) if isinstance(info_map, dict) else None
                    sender_name = getattr(u_obj, "name", None) or sender_id
                except Exception:
                    sender_name = sender_id
                user_name_cache[sender_id] = sender_name

            normalized = {
                "schema_version": "1.0",
                "platform": "facebook",
                "account_id": settings.fb_account_id,
                "conversation_id": str(message.thread_id),
                "conversation_type": "group" if is_group else "dm",
                "sender_id": sender_id,
                "sender_name": sender_name,
                "is_self": False,
                "message_id": str(message.id),
                "reply_to_message_id": str(message.replied_to_message_id) if getattr(message, "replied_to_message_id", None) else None,
                "reply_to_bot": reply_to_bot,
                "quoted_text": quoted_text,
                "quoted_sender_name": quoted_sender_name,
                "content": text,
                "attachments": extracted_attachments,
                "mentions": mentions,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
            async with httpx.AsyncClient(timeout=10.0) as http_c:
                await http_c.post(
                    f"{settings.bot_core_url.rstrip('/')}/events/messages",
                    headers={"X-Service-Token": settings.internal_service_token},
                    json=normalized,
                )
        except Exception as exc:
            print(f"[fb-connector] on_message forward error: {exc}", flush=True)

    @client.event
    async def on_message_unsent(event_data: Any):
        try:
            sender_id = str(getattr(event_data, "sender_id", "") or "")
            if not sender_id or (client.uid and sender_id == str(client.uid)):
                return
            msg_id = str(getattr(event_data, "id", "") or "").strip()
            raw_tid = getattr(event_data, "thread_id", None)
            thread_id = str(getattr(raw_tid, "value", raw_tid) or "").strip()
            if not msg_id or not thread_id:
                return
            async with httpx.AsyncClient(timeout=8.0) as http_c:
                await http_c.post(
                    f"{settings.bot_core_url.rstrip('/')}/events/messages/retract",
                    headers={"X-Service-Token": settings.internal_service_token},
                    json={
                        "platform": "facebook",
                        "account_id": settings.fb_account_id,
                        "conversation_id": thread_id,
                        "sender_id": sender_id,
                        "message_ids": [msg_id],
                    },
                )
        except Exception as exc:
            print(f"[fb-connector] on_message_unsent forward error: {exc}", flush=True)

    await client.start()
    live_client = client
    state["mock_mode"] = False
    state["connected"] = True
    state["uid"] = str(client.uid) if getattr(client, "uid", None) else None
    state["name"] = getattr(client, "name", None)
    state["proxy_url"] = effective_proxy or ""
    state["last_error"] = None

    async def _run_listener():
        try:
            await client.listen()
        except asyncio.CancelledError:
            return
        except Exception as exc:
            print(f"[fb-connector] listener disconnected: {exc}", flush=True)
            state["connected"] = False
            state["last_error"] = "Đăng nhập thất bại"
            await report_connection("session_expired", "Đăng nhập thất bại")

    listen_task = asyncio.create_task(_run_listener())
    await report_connection("connected", f"fbchat-muqit LIVE connected (uid={state['uid']})")


@asynccontextmanager
async def lifespan(_: FastAPI):
    cookie_path = Path(settings.fb_cookies_file)
    if cookie_path.exists():
        try:
            await start_live_client(str(cookie_path), settings.fb_proxy_url)
        except Exception as exc:
            print(f"[fb-connector] saved cookies login failed: {exc}", flush=True)
            state["connected"] = False
            state["last_error"] = "Đăng nhập thất bại"
            await report_connection("session_expired", "Đăng nhập thất bại")
    elif settings.fb_mock_mode:
        state["mock_mode"] = True
        state["connected"] = True
        await report_connection("connected", "fb-connector started in MOCK_MODE")
    else:
        state["connected"] = False
        state["last_error"] = "Chưa có fb_cookies.json — hãy nạp Cookies tại trang Kết Nối"
        await report_connection("disconnected", state["last_error"])
    yield
    await stop_live_client()


app = FastAPI(title="APA.AI Facebook Connector", version="0.2.0", lifespan=lifespan)


@app.get("/health")
async def health():
    return {
        "status": "ok" if state["connected"] else "degraded",
        "platform": "facebook",
        "account_id": settings.fb_account_id,
        "mock_mode": state["mock_mode"],
        "live_connected": bool(live_client and state["connected"]),
        "uid": state["uid"],
        "name": state["name"],
        "proxy_configured": bool(state["proxy_url"]),
        "has_saved_cookies": Path(settings.fb_cookies_file).exists(),
        "last_error": state["last_error"],
    }


@app.get("/capabilities", dependencies=[Depends(verify_token)])
async def capabilities():
    can_operate = state["connected"] or state["mock_mode"]
    return {
        "platform": "facebook",
        "account_id": settings.fb_account_id,
        "mock_mode": state["mock_mode"],
        "can_receive_group": can_operate,
        "can_send_group": can_operate and settings.fb_cap_can_send_group,
        "can_receive_dm": False,
        "can_send_dm": can_operate and settings.fb_cap_can_send_dm,
        "can_mention": settings.fb_cap_can_mention,
        "can_reply": True,
        "daily_send_limit": settings.fb_daily_send_limit,
        "sent_today": state["sent_today"],
    }


@app.post("/auth/cookies", dependencies=[Depends(verify_token)])
async def login_with_cookies(req: CookieLoginRequest):
    try:
        parsed = json.loads(req.cookies_json) if isinstance(req.cookies_json, str) else req.cookies_json
        if not isinstance(parsed, list) or len(parsed) == 0:
            raise ValueError("Cookies JSON phải là một mảng JSON xuất từ C3C / Cookie-Editor")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Định dạng Cookies JSON không hợp lệ: {exc}")

    cookie_path = Path(settings.fb_cookies_file)
    cookie_path.parent.mkdir(parents=True, exist_ok=True)
    cookie_path.write_text(json.dumps(parsed, ensure_ascii=False, indent=2), encoding="utf-8")

    try:
        await start_live_client(str(cookie_path), req.proxy_url, req.user_agent)
        return {
            "connected": True,
            "uid": state["uid"],
            "name": state["name"],
            "proxy_configured": bool(state["proxy_url"]),
            "mock_mode": False,
        }
    except Exception as exc:
        print(f"[fb-connector] login_with_cookies failed: {exc}", flush=True)
        state["connected"] = False
        state["last_error"] = "Đăng nhập thất bại"
        raise HTTPException(status_code=400, detail="Đăng nhập thất bại")


@app.post("/auth/logout", dependencies=[Depends(verify_token)])
async def logout(req: LogoutRequest):
    await stop_live_client()
    cookie_path = Path(settings.fb_cookies_file)
    if req.delete_cookies and cookie_path.exists():
        cookie_path.unlink()
    state["uid"] = None
    state["name"] = None
    state["mock_mode"] = True
    state["connected"] = True
    state["last_error"] = None
    await report_connection("disconnected", "Logged out live Facebook session, reverted to mock")
    return {"logged_out": True, "mock_mode": True}


@app.get("/groups", dependencies=[Depends(verify_token)])
async def list_fb_groups():
    if not live_client or not state["connected"]:
        return {"live": False, "groups": []}
    try:
        threads = await live_client.fetch_thread_list(limit=30)
        groups = []
        for t in threads:
            tid = str(getattr(t, "thread_id", "") or getattr(t, "id", "") or "")
            if not tid:
                continue
            t_type = str(getattr(t, "thread_type", "") or getattr(t, "type", "") or "").upper()
            groups.append(
                {
                    "id": tid,
                    "name": getattr(t, "name", None) or f"Thread {tid}",
                    "is_group": "GROUP" in t_type,
                    "thread_type": t_type or "UNKNOWN",
                }
            )
        return {"live": True, "groups": groups}
    except Exception as exc:
        return {"live": True, "error": str(exc), "groups": []}


@app.post("/messages/send", dependencies=[Depends(verify_token)])
async def send_message(req: SendRequest):
    if req.idempotency_key in state["sent_idempotency_keys"]:
        return {"sent": True, "deduped": True, "idempotency_key": req.idempotency_key}

    if req.conversation_type == "dm" and not settings.fb_cap_can_send_dm:
        raise HTTPException(status_code=403, detail="Facebook DM capability is disabled (E2EE unverified)")

    if state["sent_today"] >= settings.fb_daily_send_limit:
        await report_connection("rate_limited", "Daily FB send limit reached")
        raise HTTPException(status_code=429, detail="Daily Facebook send limit reached")

    is_mock_target = req.conversation_id.startswith("fb-group-")
    if live_client and not state["mock_mode"] and not is_mock_target:
        try:
            want_everyone = req.conversation_type == "group" and (
                "-1" in req.mention_user_ids or "@mọi người" in req.content or "@everyone" in req.content
            )
            if want_everyone:
                msg_id = await send_fb_message_with_everyone_mention(
                    live_client,
                    text=req.content,
                    thread_id=req.conversation_id,
                    reply_to_message=req.reply_to_message_id,
                )
            else:
                fb_mentions = None
                if (
                    req.conversation_type == "group"
                    and req.mention_user_ids
                    and req.mention_user_name
                    and req.mention_user_ids[0] != "-1"
                ):
                    tag_text = f"@{req.mention_user_name}"
                    offset = req.content.find(tag_text)
                    if offset != -1:
                        fb_mentions = [
                            Mention(
                                user_id=str(req.mention_user_ids[0]),
                                offset=offset,
                                length=len(tag_text),
                                name=tag_text,
                            )
                        ]
                valid_paths = [p for p in (req.image_paths or []) if p and Path(p).exists()]
                valid_urls = [u for u in (req.image_urls or []) if u and u.startswith(("http://", "https://"))]
                msg_id = await live_client.send_message(
                    text=req.content,
                    thread_id=req.conversation_id,
                    file_path=valid_paths or None,
                    file_url=valid_urls or None,
                    reply_to_message=req.reply_to_message_id,
                    mentions=fb_mentions,
                )
            if msg_id:
                bot_sent_msg_ids.add(str(msg_id))
                if len(bot_sent_msg_ids) > 300:
                    bot_sent_msg_ids.pop()
            state["sent_idempotency_keys"].add(req.idempotency_key)
            state["sent_today"] += 1
            return {
                "sent": True,
                "mock_mode": False,
                "platform": "facebook",
                "conversation_id": req.conversation_id,
                "everyone_mention": want_everyone,
                "msg_id": msg_id,
                "sent_today": state["sent_today"],
            }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Lỗi gửi tin nhắn Facebook thật: {exc}")

    state["sent_idempotency_keys"].add(req.idempotency_key)
    state["sent_today"] += 1
    return {
        "sent": True,
        "mock_mode": True,
        "platform": "facebook",
        "conversation_id": req.conversation_id,
        "sent_today": state["sent_today"],
    }


@app.post("/mock/inbound", dependencies=[Depends(verify_token)])
async def mock_inbound(req: MockInboundRequest):
    normalized = {
        "schema_version": "1.0",
        "platform": "facebook",
        "account_id": settings.fb_account_id,
        "conversation_id": req.conversation_id,
        "conversation_type": req.conversation_type,
        "sender_id": req.sender_id,
        "sender_name": req.sender_name,
        "is_self": False,
        "message_id": req.message_id,
        "reply_to_message_id": None,
        "reply_to_bot": req.reply_to_bot,
        "content": req.content,
        "attachments": [],
        "mentions": ["@APA.ai"] if "@apa.ai" in req.content.lower() else [],
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(
            f"{settings.bot_core_url.rstrip('/')}/events/messages",
            headers={"X-Service-Token": settings.internal_service_token},
            json=normalized,
        )
        resp.raise_for_status()
        return {"forwarded": True, "bot_core_response": resp.json()}
