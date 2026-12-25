"""
ARC-15: Internal REST client to call fb-connector and zalo-connector.
Enforces capability matrix checks & Redis kill switches before sending.
"""

import httpx
from redis.asyncio import Redis
from app.config import get_settings
from app.schemas.events import CapabilityMatrix, SendMessageRequest


class ConnectorClient:
    def __init__(self, redis_client: Redis):
        self.redis = redis_client
        self.settings = get_settings()

    def _base_url(self, platform: str) -> str:
        return self.settings.fb_connector_url if platform == "facebook" else self.settings.zalo_connector_url

    def _headers(self) -> dict[str, str]:
        return {"X-Service-Token": self.settings.internal_service_token}

    async def is_paused(self, account_id: str, conversation_id: str) -> bool:
        global_flag = await self.redis.get("apa:killswitch:global")
        acc_flag = await self.redis.get(f"apa:killswitch:account:{account_id}")
        grp_flag = await self.redis.get(f"apa:killswitch:group:{conversation_id}")
        return any(v == "1" for v in (global_flag, acc_flag, grp_flag))

    async def get_capabilities(self, platform: str) -> CapabilityMatrix:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(f"{self._base_url(platform)}/capabilities", headers=self._headers())
            resp.raise_for_status()
            return CapabilityMatrix(**resp.json())

    async def send_message(self, req: SendMessageRequest) -> dict:
        if await self.is_paused(req.account_id, req.conversation_id):
            return {"sent": False, "reason": "kill_switch_active"}

        caps = await self.get_capabilities(req.platform)
        if req.conversation_type == "group" and not caps.can_send_group:
            return {"sent": False, "reason": "capability_can_send_group_disabled"}
        if req.conversation_type == "dm" and not caps.can_send_dm:
            return {"sent": False, "reason": "capability_can_send_dm_disabled"}

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{self._base_url(req.platform)}/messages/send",
                headers=self._headers(),
                json=req.model_dump(),
            )
            resp.raise_for_status()
            return resp.json()
