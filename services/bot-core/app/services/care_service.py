"""
CARE-01..CARE-07:
- Consent & opt-out verification before any outbound care message
- Capability gate: NEVER send Facebook DM unless POC verified can_send_dm=True
- Structured feedback extraction: explicit_rating MUST be None if student did not provide a numeric rating
"""

import re
from dataclasses import dataclass
from datetime import datetime, timezone
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.models import StudentConsent, StudentFeedback


@dataclass
class FeedbackExtraction:
    sentiment: str
    explicit_rating: float | None
    issues: list[str]
    support_required: bool
    summary: str


def extract_feedback_rule_based(raw_text: str) -> FeedbackExtraction:
    """
    Deterministic baseline extractor (augmented by LLM JSON extractor when key is active).
    Enforces CARE-05: if student does not state a 1-5 rating, explicit_rating is None (never guessed).
    """
    text = (raw_text or "").strip()
    lowered = text.lower()

    # Match explicit 1-5 score like "5/5", "4.5 điểm", "3 sao", or standalone "4"
    rating: float | None = None
    m = re.search(r"\b([1-5](?:\.[05])?)\s*(?:/\s*5|sao|điểm)\b", lowered)
    if m:
        rating = float(m.group(1))
    elif re.fullmatch(r"[1-5](?:\.[05])?", lowered):
        rating = float(lowered)

    neg_words = ["chậm", "lỗi", "khó hiểu", "chưa hỗ trợ", "tệ", "không hài lòng", "nặng máy", "hỏng"]
    pos_words = ["dễ hiểu", "nhiệt tình", "tốt", "hài lòng", "mượt", "chi tiết", "ok", "hay"]

    issues = [w for w in neg_words if w in lowered]
    support_required = bool(issues) or (rating is not None and rating <= 3.0)

    if issues or (rating is not None and rating <= 3.0):
        sentiment = "negative"
    elif any(w in lowered for w in pos_words) or (rating is not None and rating >= 4.0):
        sentiment = "positive"
    else:
        sentiment = "neutral"

    return FeedbackExtraction(
        sentiment=sentiment,
        explicit_rating=rating,
        issues=issues,
        support_required=support_required,
        summary=text[:400],
    )


async def can_send_care_message(
    db: AsyncSession,
    *,
    student_id: str,
    channel: str,
    purpose: str,
    channel_capabilities: dict,
) -> tuple[bool, str]:
    """CARE-03: Verify both student consent AND verified connector DM capability."""
    if not channel_capabilities.get("can_send_dm", False):
        return False, "channel_dm_capability_unverified"

    stmt = (
        select(StudentConsent)
        .where(
            StudentConsent.student_id == student_id,
            StudentConsent.channel == channel,
            StudentConsent.purpose == purpose,
        )
        .order_by(StudentConsent.recorded_at.desc())
        .limit(1)
    )
    consent = (await db.execute(stmt)).scalar_one_or_none()
    if not consent or consent.state != "granted" or consent.revoked_at is not None:
        return False, "consent_missing_or_revoked"
    return True, "ok"


async def record_opt_out(
    db: AsyncSession, *, student_id: str, channel: str, purpose: str = "care_survey", evidence_ref: str | None = None
) -> StudentConsent:
    consent = StudentConsent(
        student_id=student_id,
        channel=channel,
        purpose=purpose,
        state="revoked",
        revoked_at=datetime.now(timezone.utc),
        evidence_ref=evidence_ref,
    )
    db.add(consent)
    await db.commit()
    return consent


async def save_feedback(
    db: AsyncSession, *, student_id: str, campaign_id: str, extracted: FeedbackExtraction
) -> StudentFeedback:
    fb = StudentFeedback(
        student_id=student_id,
        campaign_id=campaign_id,
        sentiment=extracted.sentiment,
        issues=extracted.issues,
        support_required=extracted.support_required,
        summary=extracted.summary,
        explicit_rating=extracted.explicit_rating,
    )
    db.add(fb)
    await db.commit()
    return fb
