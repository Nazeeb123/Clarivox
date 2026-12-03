import math

from sqlalchemy import delete, select
from sqlalchemy.orm import Session as DBSession

from app.llm import embed, generate_questions
from app.models import ResumeChunk

MAX_CHUNK_CHARS = 500


def chunk_text(text: str, max_chars: int = MAX_CHUNK_CHARS) -> list[str]:
    """Split a resume into small pieces, so each piece holds about one idea."""
    chunks: list[str] = []
    current = ""
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if current and len(current) + len(line) > max_chars:
            chunks.append(current.strip())
            current = ""
        current += line + "\n"
    if current.strip():
        chunks.append(current.strip())
    return chunks


def cosine_similarity(a: list[float], b: list[float]) -> float:
    """How alike two text vectors are: 1.0 means identical direction, 0 means unrelated."""
    if len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0 or norm_b == 0:
        return 0.0
    return dot / (norm_a * norm_b)


def store_resume(db: DBSession, user_id: int, text: str) -> int:
    """Builds local vectors first, then replaces the user's existing resume chunks."""
    rows = [
        ResumeChunk(user_id=user_id, text=chunk, embedding=embed(chunk))
        for chunk in chunk_text(text)
    ]
    db.execute(delete(ResumeChunk).where(ResumeChunk.user_id == user_id))
    db.add_all(rows)
    db.commit()
    return len(rows)


def resume_questions(db: DBSession, user_id: int, topic: str) -> list[str]:
    """Finds the resume parts closest to the topic (retrieval), then asks the model for questions about them."""
    rows = db.scalars(select(ResumeChunk).where(ResumeChunk.user_id == user_id)).all()
    if not rows:
        return []
    query = embed(f"{topic} projects, experience and results")
    vectors = [(row, embed(row.text)) for row in rows]
    changed = False
    for row, vector in vectors:
        if row.embedding != vector:
            row.embedding = vector
            changed = True
    if changed:
        db.commit()
    closest = [
        row
        for row, _ in sorted(vectors, key=lambda item: cosine_similarity(query, item[1]), reverse=True)
    ]
    context = "\n---\n".join(row.text for row in closest[:3])
    return generate_questions(context, topic)
