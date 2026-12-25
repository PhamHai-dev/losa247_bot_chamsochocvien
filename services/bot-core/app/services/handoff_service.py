"""
HAN-01..HAN-05: Human Handoff, Staff Assignment Lookup, Conversation AI Lock, Telegram Alert.
"""

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.config import get_settings
from app.db.models import Conversation, Staff, StaffAssignment, SupportTicket, TicketHistory


async def notify_telegram(message: str) -> None:
    settings = get_settings()
    if not settings.telegram_bot_token or not settings.telegram_alert_chat_id:
        return
    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            await client.post(
                url,
                json={"chat_id": settings.telegram_alert_chat_id, "text": message},
            )
    except Exception:
        # Never crash core flow on alert failure
        return


async def create_handoff_ticket(
    db: AsyncSession,
    *,
    conversation: Conversation,
    class_id: str | None,
    summary: str,
    severity: str = "normal",
) -> SupportTicket:
    assignee_id: str | None = None
    if class_id:
        stmt = (
            select(StaffAssignment)
            .join(Staff, StaffAssignment.staff_id == Staff.staff_id)
            .where(StaffAssignment.class_id == class_id, Staff.active.is_(True))
            .order_by(StaffAssignment.priority.asc())
            .limit(1)
        )
        assignment = (await db.execute(stmt)).scalar_one_or_none()
        if assignment:
            assignee_id = assignment.staff_id

    ticket = SupportTicket(
        student_id=conversation.student_id,
        class_id=class_id,
        conversation_id=conversation.conversation_id,
        assignee_id=assignee_id,
        severity=severity,
        state="open",
        summary=summary[:1000],
    )
    db.add(ticket)
    await db.flush()

    db.add(
        TicketHistory(
            ticket_id=ticket.ticket_id,
            actor_id="apa-bot",
            action="created",
            note_ref=f"assignee={assignee_id or 'unassigned_admin_alert'}",
        )
    )

    # HAN-04: AI lock is engaged when a human CTV/GV claims the ticket (POST /tickets/{id}/claim),
    # not prematurely on ticket creation, so the student can keep asking other questions.
    await db.commit()

    await notify_telegram(
        f"[APA.AI Ticket #{ticket.ticket_id[:8]}] Mức độ: {severity.upper()}\n"
        f"Lớp: {class_id or 'Chưa gắn lớp'}\n"
        f"Phụ trách: {assignee_id or 'CHƯA CÓ PHÂN CÔNG (Báo Admin)'}\n"
        f"Tóm tắt: {summary[:300]}"
    )
    return ticket
