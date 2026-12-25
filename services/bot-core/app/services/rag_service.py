"""
AI-02 & RAG-02: Course-scoped knowledge & Q&A retrieval.
Strictly filters by course_id (plus optional 'course-general' shared APA FAQs),
approval_status='approved', and access_level='student'.
"""

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.models import KnowledgeChunk, KnowledgeDocument


async def retrieve_approved_chunks(
    db: AsyncSession,
    course_id: str | None,
    query_embedding: list[float] | None,
    top_k: int = 25,
) -> list[dict]:
    if not course_id:
        return []

    stmt = (
        select(KnowledgeChunk, KnowledgeDocument)
        .join(KnowledgeDocument, KnowledgeChunk.document_id == KnowledgeDocument.document_id)
        .where(
            KnowledgeDocument.approval_status == "approved",
            KnowledgeDocument.access_level == "student",
        )
    )
    if course_id != "__all__":
        stmt = stmt.where(
            or_(
                KnowledgeDocument.course_id == course_id,
                KnowledgeDocument.course_id == "course-general",
            )
        )
    else:
        top_k = max(top_k, 40)

    if query_embedding is not None:
        stmt = stmt.order_by(KnowledgeChunk.embedding.cosine_distance(query_embedding)).limit(top_k)
    else:
        stmt = stmt.limit(top_k)

    rows = (await db.execute(stmt)).all()
    return [
        {
            "chunk_id": chunk.chunk_id,
            "document_id": doc.document_id,
            "course_id": doc.course_id,
            "title": doc.title,
            "version": doc.version,
            "page_ref": chunk.page_ref,
            "chunk_text": chunk.chunk_text,
            "metadata": chunk.metadata_json or {},
        }
        for chunk, doc in rows
    ]
