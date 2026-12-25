"""
SQLAlchemy 2.0 Data Model implementing all 23 entities from APA.AI Data Schema:
channel_accounts, chat_groups, students, student_identities, courses, classes,
enrollments, staff, staff_assignments, student_consents, messages, conversations,
ai_responses, knowledge_documents, knowledge_chunks, support_tickets, ticket_history,
care_campaigns, care_schedules, student_feedbacks, survey_responses, system_logs,
llm_usage_logs.
"""

from datetime import datetime, date
from uuid import uuid4
from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column
from app.db.base import Base


def _uuid() -> str:
    return str(uuid4())


class ChannelAccount(Base):
    __tablename__ = "channel_accounts"

    account_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    platform: Mapped[str] = mapped_column(String(20), nullable=False)  # facebook | zalo
    owner_ref: Mapped[str] = mapped_column(String(120), nullable=False)
    connection_status: Mapped[str] = mapped_column(String(32), default="disconnected")
    capabilities: Mapped[dict] = mapped_column(JSON, default=dict)
    secret_ref: Mapped[str] = mapped_column(String(255), nullable=False)  # Never plaintext cookies!
    paused: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (Index("ix_channel_accounts_platform_id", "platform", "account_id"),)


class Course(Base):
    __tablename__ = "courses"

    course_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    version: Mapped[str] = mapped_column(String(32), default="v1")
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class ClassRoom(Base):
    __tablename__ = "classes"

    class_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.course_id"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Ho_Chi_Minh")
    status: Mapped[str] = mapped_column(String(32), default="active")


class ChatGroup(Base):
    __tablename__ = "chat_groups"

    group_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    account_id: Mapped[str] = mapped_column(ForeignKey("channel_accounts.account_id"), nullable=False)
    external_group_id: Mapped[str] = mapped_column(String(128), nullable=False)
    class_id: Mapped[str | None] = mapped_column(ForeignKey("classes.class_id"), nullable=True)
    course_id: Mapped[str | None] = mapped_column(ForeignKey("courses.course_id"), nullable=True)
    display_name: Mapped[str] = mapped_column(String(255), default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    approved: Mapped[bool] = mapped_column(Boolean, default=False)

    __table_args__ = (
        UniqueConstraint("account_id", "external_group_id", name="uq_chat_group_account_ext"),
    )


class Student(Base):
    __tablename__ = "students"

    student_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active")
    preferred_channel: Mapped[str] = mapped_column(String(20), default="zalo")


class StudentIdentity(Base):
    __tablename__ = "student_identities"

    identity_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    student_id: Mapped[str] = mapped_column(ForeignKey("students.student_id"), nullable=False, index=True)
    platform: Mapped[str] = mapped_column(String(20), nullable=False)
    account_scope: Mapped[str] = mapped_column(String(64), nullable=False)
    external_user_id: Mapped[str] = mapped_column(String(128), nullable=False)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("platform", "account_scope", "external_user_id", name="uq_student_identity"),
    )


class Enrollment(Base):
    __tablename__ = "enrollments"

    enrollment_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    student_id: Mapped[str] = mapped_column(ForeignKey("students.student_id"), nullable=False)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.class_id"), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)  # registered | active | completed | paused
    enrolled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_enrollments_student_class", "student_id", "class_id"),)


class Staff(Base):
    __tablename__ = "staff"

    staff_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    role: Mapped[str] = mapped_column(String(32), nullable=False)  # gv | tg | ctv | cskh | admin
    account_ref: Mapped[str | None] = mapped_column(String(128), nullable=True)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class StaffAssignment(Base):
    __tablename__ = "staff_assignments"

    assignment_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.class_id"), nullable=False)
    staff_id: Mapped[str] = mapped_column(ForeignKey("staff.staff_id"), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=1)
    active_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    active_to: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_staff_assign_class_role", "class_id", "role"),)


class StudentConsent(Base):
    __tablename__ = "student_consents"

    consent_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    student_id: Mapped[str] = mapped_column(ForeignKey("students.student_id"), nullable=False)
    channel: Mapped[str] = mapped_column(String(20), nullable=False)
    purpose: Mapped[str] = mapped_column(String(64), default="care_survey")
    state: Mapped[str] = mapped_column(String(20), default="unknown")  # granted | revoked | unknown
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    evidence_ref: Mapped[str | None] = mapped_column(String(255), nullable=True)

    __table_args__ = (Index("ix_consent_student_chan_purpose", "student_id", "channel", "purpose"),)


class Conversation(Base):
    __tablename__ = "conversations"

    conversation_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    account_id: Mapped[str] = mapped_column(ForeignKey("channel_accounts.account_id"), nullable=False)
    group_id: Mapped[str | None] = mapped_column(ForeignKey("chat_groups.group_id"), nullable=True)
    student_id: Mapped[str | None] = mapped_column(ForeignKey("students.student_id"), nullable=True)
    external_sender_id: Mapped[str] = mapped_column(String(128), nullable=False)
    state: Mapped[str] = mapped_column(String(32), default="open")
    last_event_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    handoff_lock: Mapped[bool] = mapped_column(Boolean, default=False)

    __table_args__ = (Index("ix_conv_acc_grp_student", "account_id", "group_id", "student_id"),)


class Message(Base):
    __tablename__ = "messages"

    message_id_internal: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    platform: Mapped[str] = mapped_column(String(20), nullable=False)
    account_id: Mapped[str] = mapped_column(String(64), nullable=False)
    external_message_id: Mapped[str] = mapped_column(String(128), nullable=False)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.conversation_id"), nullable=False)
    sender_id: Mapped[str] = mapped_column(String(128), nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    content_ref: Mapped[str] = mapped_column(Text, default="")
    direction: Mapped[str] = mapped_column(String(16), nullable=False)  # inbound | outbound

    __table_args__ = (
        UniqueConstraint("platform", "account_id", "external_message_id", name="uq_message_idempotency"),
    )


class AIResponse(Base):
    __tablename__ = "ai_responses"

    response_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.conversation_id"), nullable=False, index=True)
    intent: Mapped[str] = mapped_column(String(64), nullable=False)
    source_refs: Mapped[list] = mapped_column(JSON, default=list)
    output_ref: Mapped[str] = mapped_column(Text, default="")
    validation_status: Mapped[str] = mapped_column(String(32), default="grounded")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    model: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class KnowledgeDocument(Base):
    __tablename__ = "knowledge_documents"

    document_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.course_id"), nullable=False)
    lesson_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    version: Mapped[str] = mapped_column(String(32), default="v1")
    source_ref: Mapped[str] = mapped_column(String(512), nullable=False)
    approval_status: Mapped[str] = mapped_column(String(32), default="draft")  # draft | approved | archived
    effective_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    access_level: Mapped[str] = mapped_column(String(32), default="student")  # student | staff_only

    __table_args__ = (Index("ix_kb_doc_course_approval", "course_id", "approval_status"),)


class KnowledgeChunk(Base):
    __tablename__ = "knowledge_chunks"

    chunk_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("knowledge_documents.document_id", ondelete="CASCADE"), nullable=False, index=True)
    page_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    chunk_text: Mapped[str] = mapped_column(Text, nullable=False)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(1536), nullable=True)
    metadata_json: Mapped[dict] = mapped_column("metadata", JSON, default=dict)


class SupportTicket(Base):
    __tablename__ = "support_tickets"

    ticket_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    student_id: Mapped[str | None] = mapped_column(ForeignKey("students.student_id"), nullable=True)
    class_id: Mapped[str | None] = mapped_column(ForeignKey("classes.class_id"), nullable=True)
    conversation_id: Mapped[str | None] = mapped_column(ForeignKey("conversations.conversation_id"), nullable=True)
    assignee_id: Mapped[str | None] = mapped_column(ForeignKey("staff.staff_id"), nullable=True)
    severity: Mapped[str] = mapped_column(String(16), default="normal")  # low | normal | high | critical
    state: Mapped[str] = mapped_column(String(32), default="open")  # open | claimed | resolved | closed
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("ix_tickets_assignee_state", "assignee_id", "state"),)


class TicketHistory(Base):
    __tablename__ = "ticket_history"

    history_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    ticket_id: Mapped[str] = mapped_column(ForeignKey("support_tickets.ticket_id", ondelete="CASCADE"), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    note_ref: Mapped[str | None] = mapped_column(Text, nullable=True)

    __table_args__ = (Index("ix_ticket_hist_ticket_ts", "ticket_id", "timestamp"),)


class CareCampaign(Base):
    __tablename__ = "care_campaigns"

    campaign_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    stage: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[str] = mapped_column(String(32), default="v1")
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    template_ref: Mapped[str] = mapped_column(Text, nullable=False)
    cadence: Mapped[dict] = mapped_column(JSON, default=dict)
    consent_purpose: Mapped[str] = mapped_column(String(64), default="care_survey")

    __table_args__ = (Index("ix_care_camp_stage_enabled", "stage", "enabled"),)


class CareSchedule(Base):
    __tablename__ = "care_schedules"

    schedule_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    campaign_id: Mapped[str] = mapped_column(ForeignKey("care_campaigns.campaign_id"), nullable=False)
    student_id: Mapped[str] = mapped_column(ForeignKey("students.student_id"), nullable=False)
    cycle: Mapped[str] = mapped_column(String(32), default="2026-Q1")
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    channel: Mapped[str] = mapped_column(String(20), default="zalo")
    state: Mapped[str] = mapped_column(String(32), default="scheduled")  # scheduled | sent | skipped_opt_out | fallback_task
    send_id: Mapped[str | None] = mapped_column(String(128), nullable=True)

    __table_args__ = (
        UniqueConstraint("campaign_id", "student_id", "cycle", name="uq_care_schedule_dedupe"),
    )


class StudentFeedback(Base):
    __tablename__ = "student_feedbacks"

    feedback_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    student_id: Mapped[str] = mapped_column(ForeignKey("students.student_id"), nullable=False)
    campaign_id: Mapped[str] = mapped_column(ForeignKey("care_campaigns.campaign_id"), nullable=False)
    sentiment: Mapped[str] = mapped_column(String(24), default="neutral")  # positive | neutral | negative
    issues: Mapped[list] = mapped_column(JSON, default=list)
    difficulty: Mapped[str | None] = mapped_column(String(128), nullable=True)
    support_required: Mapped[bool] = mapped_column(Boolean, default=False)
    summary: Mapped[str] = mapped_column(Text, default="")
    # Rule CARE-05: explicit_rating MUST remain NULL if the student did not explicitly state a score.
    explicit_rating: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("ix_feedback_student_camp", "student_id", "campaign_id"),)


class SurveyResponse(Base):
    __tablename__ = "survey_responses"

    response_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    feedback_id: Mapped[str] = mapped_column(ForeignKey("student_feedbacks.feedback_id", ondelete="CASCADE"), nullable=False)
    question_id: Mapped[str] = mapped_column(String(64), nullable=False)
    raw_ref: Mapped[str] = mapped_column(Text, default="")
    extracted_value: Mapped[dict] = mapped_column(JSON, default=dict)

    __table_args__ = (Index("ix_survey_resp_fb_q", "feedback_id", "question_id"),)


class SystemLog(Base):
    __tablename__ = "system_logs"

    log_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    service: Mapped[str] = mapped_column(String(64), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    correlation_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    severity: Mapped[str] = mapped_column(String(16), default="info")
    detail: Mapped[dict] = mapped_column(JSON, default=dict)  # Redacted, never secrets/cookies
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("ix_sys_logs_svc_time", "service", "occurred_at"),)


class LLMUsageLog(Base):
    __tablename__ = "llm_usage_logs"

    usage_id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    response_id: Mapped[str | None] = mapped_column(ForeignKey("ai_responses.response_id"), nullable=True)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost: Mapped[float] = mapped_column(Float, default=0.0)
    currency: Mapped[str] = mapped_column(String(8), default="USD")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("ix_llm_usage_model_ts", "model", "timestamp"),)
