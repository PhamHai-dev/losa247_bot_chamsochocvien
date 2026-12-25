from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


PlatformType = Literal["facebook", "zalo"]
ConversationType = Literal["group", "dm"]


class AttachmentSchema(BaseModel):
    type: Literal["image", "file", "video", "audio"]
    url: str
    mime_type: str | None = None
    file_name: str | None = None
    size_bytes: int | None = None


class NormalizedMessageEvent(BaseModel):
    """ARC-14: Versioned inbound message event from fb-connector or zalo-connector."""

    schema_version: Literal["1.0"] = "1.0"
    platform: PlatformType
    account_id: str = Field(min_length=1)
    conversation_id: str = Field(min_length=1)
    conversation_type: ConversationType
    sender_id: str = Field(min_length=1)
    sender_name: str | None = None
    is_self: bool = False
    message_id: str = Field(min_length=1)
    reply_to_message_id: str | None = None
    reply_to_bot: bool = False
    quoted_text: str | None = None
    quoted_sender_name: str | None = None
    content: str = ""
    attachments: list[AttachmentSchema] = Field(default_factory=list)
    mentions: list[str] = Field(default_factory=list)
    timestamp: datetime


class ConnectionEvent(BaseModel):
    """ARC-15: Connection health / session expiry / web-conflict event."""

    platform: PlatformType
    account_id: str
    status: Literal["connected", "disconnected", "session_expired", "web_conflict", "rate_limited"]
    detail: str | None = None
    occurred_at: datetime


class SendMessageRequest(BaseModel):
    """ARC-15: Outbound message request from bot-core to a connector."""

    platform: PlatformType
    account_id: str
    conversation_id: str
    conversation_type: ConversationType
    content: str = Field(min_length=1)
    reply_to_message_id: str | None = None
    mention_user_ids: list[str] = Field(default_factory=list)
    mention_user_name: str | None = None
    image_paths: list[str] = Field(default_factory=list)
    image_urls: list[str] = Field(default_factory=list)
    idempotency_key: str = Field(min_length=1)


class CapabilityMatrix(BaseModel):
    """Capabilities verified via POC — unverified capabilities MUST remain False."""

    platform: PlatformType
    account_id: str
    mock_mode: bool = True
    can_receive_group: bool = False
    can_send_group: bool = False
    can_receive_dm: bool = False
    can_send_dm: bool = False
    can_mention: bool = False
    can_reply: bool = False
    daily_send_limit: int = 50
    sent_today: int = 0


class KillSwitchRequest(BaseModel):
    scope: Literal["global", "account", "group"]
    target_id: str
    paused: bool
    reason: str = ""


class OptOutRequest(BaseModel):
    student_id: str
    channel: PlatformType
    purpose: str = "care_survey"
    evidence_ref: str | None = None


class QAPairCreate(BaseModel):
    course_id: str = "course-general"
    topic: str = "Chung"
    question: str = Field(min_length=2)
    answer: str = Field(min_length=2)
    image_urls: list[str] = Field(default_factory=list)


class QAPairUpdate(BaseModel):
    course_id: str | None = None
    topic: str | None = None
    question: str | None = None
    answer: str | None = None


class QABulkImportRequest(BaseModel):
    course_id: str = "course-general"
    items: list[QAPairCreate] = Field(default_factory=list)
    raw_text: str | None = None  # Supports "Cau hoi | Cau tra loi" or tab-separated Excel paste


class MatchThresholdRequest(BaseModel):
    threshold: int = Field(ge=50, le=99)


class ChannelGroupUpsertRequest(BaseModel):
    platform: PlatformType
    external_group_id: str = Field(min_length=1)
    display_name: str = ""
    course_id: str = "course-general"
    enabled: bool = True
    approved: bool = True


class InternalGroupConfigRequest(BaseModel):
    platform: PlatformType
    external_group_id: str = Field(min_length=1)
    display_name: str = "[NỘI BỘ] Đội ngũ CTV & GV APA"


class DMConfigRequest(BaseModel):
    platform: PlatformType
    enabled: bool


class MessageRetractEvent(BaseModel):
    platform: PlatformType
    account_id: str = Field(min_length=1)
    conversation_id: str = Field(min_length=1)
    sender_id: str = Field(min_length=1)
    message_ids: list[str] = Field(min_length=1)


class StaffMemberUpsertRequest(BaseModel):
    staff_id: str | None = None
    platform: PlatformType
    external_user_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    role: str = "Giảng viên"


class FeedbackLoopCreateRequest(BaseModel):
    source: Literal["auto_chat", "form_upload", "manual"] = "manual"
    platform: PlatformType = "zalo"
    group_name: str = ""
    student_id: str = ""
    student_name: str = ""
    student_question: str = ""
    bot_answer: str = ""
    matched_qa_id: str | None = None
    student_feedback: str = Field(min_length=2)
    rating: float | None = None
    category: str | None = None


class TeacherReviewRequest(BaseModel):
    outcome: Literal["teacher_fixed_qa", "escalated_to_ai"]
    teacher_name: str = "Giảng viên"
    teacher_note: str = ""
    updated_question: str | None = None
    updated_answer: str | None = None


class AIResolveRequest(BaseModel):
    ai_team_note: str = ""
