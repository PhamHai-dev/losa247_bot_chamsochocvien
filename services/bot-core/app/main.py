from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from app.api.routes import router
from app.config import get_settings
from app.db.base import AsyncSessionLocal, Base, engine
from app.db.models import (
    ChannelAccount,
    ChatGroup,
    ClassRoom,
    Course,
    KnowledgeChunk,
    KnowledgeDocument,
    Staff,
    StaffAssignment,
)


async def seed_poc_defaults() -> None:
    """Seed minimal POC test entities in development mode so mock tests work out of the box."""
    if get_settings().app_env != "development":
        return

    async with AsyncSessionLocal() as db:
        if not (await db.execute(select(Course).where(Course.course_id == "course-general"))).scalar_one_or_none():
            db.add(Course(course_id="course-general", title="Chung toàn trung tâm APA", version="v1", active=True))
            await db.commit()

        if (await db.execute(select(ChannelAccount).where(ChannelAccount.account_id == "dev-zalo-01"))).scalar_one_or_none():
            # Ensure simulator & internal staff alert groups exist on existing DB volumes
            extra_groups = [
                ("grp-zalo-photoshop", "dev-zalo-01", "zalo-group-photoshop-apa", "class-photoshop-k125", "course-photoshop", "PHOTOSHOP APA - HỖ TRỢ", True),
                ("grp-zalo-plugin", "dev-zalo-01", "zalo-group-plugin-apa", "class-autocad-k98", "course-general", "APA - Group hỗ trợ Plugin", True),
                ("grp-fb-autocad", "dev-fb-01", "fb-group-autocad-k98", "class-autocad-k98", "course-autocad", "AUTOCAD K98 - APA", True),
                ("grp-zalo-internal", "dev-zalo-01", "zalo-group-internal-ctv", None, None, "[NỘI BỘ] Đội ngũ CTV & GV APA", False),
                ("grp-fb-internal", "dev-fb-01", "fb-group-internal-ctv", None, None, "[NỘI BỘ] Đội ngũ CTV & GV APA", False),
            ]
            for gid, aid, ext_id, cid, course_id, name, is_enabled in extra_groups:
                exists = (await db.execute(select(ChatGroup).where(ChatGroup.account_id == aid, ChatGroup.external_group_id == ext_id))).scalar_one_or_none()
                if not exists:
                    db.add(ChatGroup(group_id=gid, account_id=aid, external_group_id=ext_id, class_id=cid, course_id=course_id, display_name=name, enabled=is_enabled, approved=True))
            await db.commit()
            return

        db.add_all(
            [
                ChannelAccount(
                    account_id="dev-zalo-01",
                    platform="zalo",
                    owner_ref="dev-team",
                    connection_status="connected",
                    secret_ref="vault://poc/dev-zalo-01",
                ),
                ChannelAccount(
                    account_id="dev-fb-01",
                    platform="facebook",
                    owner_ref="dev-team",
                    connection_status="connected",
                    secret_ref="vault://poc/dev-fb-01",
                ),
                Course(course_id="course-autocad", title="AutoCAD APA", version="v1", active=True),
                Course(course_id="course-photoshop", title="Photoshop APA", version="v1", active=True),
                Staff(staff_id="tg-hoang-nam", role="tg", display_name="TG Hoàng Nam", active=True),
            ]
        )
        await db.flush()

        db.add_all(
            [
                ClassRoom(class_id="class-autocad-k98", course_id="course-autocad", title="AUTOCAD K98 - APA"),
                ClassRoom(class_id="class-photoshop-k125", course_id="course-photoshop", title="PHOTOSHOP K125 - APA"),
            ]
        )
        await db.flush()

        db.add_all(
            [
                ChatGroup(
                    group_id="grp-zalo-autocad",
                    account_id="dev-zalo-01",
                    external_group_id="zalo-group-autocad-apa",
                    class_id="class-autocad-k98",
                    course_id="course-autocad",
                    display_name="AUTOCAD APA - HỖ TRỢ (MOCK)",
                    enabled=True,
                    approved=True,
                ),
                ChatGroup(
                    group_id="grp-fb-photoshop",
                    account_id="dev-fb-01",
                    external_group_id="fb-group-photoshop-k125",
                    class_id="class-photoshop-k125",
                    course_id="course-photoshop",
                    display_name="PHOTOSHOP K125 - APA (MOCK)",
                    enabled=True,
                    approved=True,
                ),
                StaffAssignment(
                    class_id="class-autocad-k98",
                    staff_id="tg-hoang-nam",
                    role="tg",
                    priority=1,
                ),
                StaffAssignment(
                    class_id="class-photoshop-k125",
                    staff_id="tg-hoang-nam",
                    role="tg",
                    priority=1,
                ),
                KnowledgeDocument(
                    document_id="doc-autocad-font-v1",
                    course_id="course-autocad",
                    title="FAQ Xử lý lỗi font AutoCAD APA",
                    version="v1",
                    source_ref="kb/autocad/faq_font.md",
                    approval_status="approved",
                    access_level="student",
                ),
            ]
        )
        await db.flush()

        db.add(
            KnowledgeChunk(
                document_id="doc-autocad-font-v1",
                page_ref="Trang 1",
                chunk_text=(
                    "Lỗi hiển thị dấu hỏi (?) hoặc lỗi font chữ trong AutoCAD 2024: "
                    "Bước 1 tải bộ font SHX chuẩn của APA, Bước 2 copy toàn bộ file .shx vào thư mục "
                    "C:\\Program Files\\Autodesk\\AutoCAD 2024\\Fonts, Bước 3 tắt mở lại AutoCAD và gõ lệnh REGEN."
                ),
                metadata_json={"topic": "font_error"},
            )
        )
        await db.commit()


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Ensure schema & dev POC defaults exist (production uses Alembic migrations)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        await seed_poc_defaults()
    except Exception:
        pass
    yield


app = FastAPI(
    title="APA.AI BOT Core API",
    version="0.1.0",
    description="Unified BOT Core orchestrating Facebook & Zalo connectors, RAG, Human Handoff, and Student Care.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
