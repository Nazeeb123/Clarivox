"""AI-written multiple-choice challenges and the Progress page overview numbers.

The correct option is kept on the server and only sent back after the user has answered.
"""

import json
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, select
from sqlalchemy.orm import Mapped, Session as DBSession, mapped_column

from app import gemini_client
from app.db import Base, get_db
from app.models import User, utcnow
from app.practice import summary as practice_summary
from app.progress import build_progress, record_practice_activity, timezone_for_name
from app.security import get_current_user

router = APIRouter(prefix="/api/challenges")
overview_router = APIRouter(prefix="/api/progress")

CHALLENGES_PER_SET = 5
MCQ_PREFIX = "mcq-v1:"


class Challenge(Base):
    __tablename__ = "challenges"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    topic: Mapped[str] = mapped_column(String(120), index=True)
    question: Mapped[str] = mapped_column(Text)
    ideal: Mapped[str] = mapped_column(Text)
    answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    feedback: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


QUESTIONS_SCHEMA = {
    "type": "object",
    "properties": {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "question": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}},
                    "correct_index": {"type": "integer"},
                    "explanation": {"type": "string"},
                },
                "required": ["question", "options", "correct_index", "explanation"],
            },
        }
    },
    "required": ["questions"],
}

class TopicIn(BaseModel):
    topic: str = Field(min_length=1, max_length=120)


class ChoiceIn(BaseModel):
    choice: int = Field(ge=0, le=3)


def _mcq_data(value: str) -> dict | None:
    if not value.startswith(MCQ_PREFIX):
        return None
    try:
        data = json.loads(value[len(MCQ_PREFIX) :])
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    options = data.get("options")
    correct_index = data.get("correct_index")
    explanation = data.get("explanation")
    if (
        not isinstance(options, list)
        or len(options) != 4
        or any(not isinstance(option, str) or not option.strip() for option in options)
        or isinstance(correct_index, bool)
        or not isinstance(correct_index, int)
        or correct_index < 0
        or correct_index >= len(options)
        or not isinstance(explanation, str)
        or not explanation.strip()
    ):
        return None
    return {"options": options, "correct_index": correct_index, "explanation": explanation}


def _out(c: Challenge) -> dict:
    graded = c.score is not None
    mcq = _mcq_data(c.ideal)
    if mcq:
        selected = int(c.answer) if graded and c.answer is not None else None
        return {
            "id": c.id,
            "topic": c.topic,
            "question": c.question,
            "options": mcq["options"],
            "answer": mcq["options"][selected] if selected is not None and 0 <= selected < 4 else None,
            "selected_option": selected,
            "correct_option": mcq["correct_index"] if graded else None,
            "explanation": mcq["explanation"] if graded else None,
            "score": c.score,
            "feedback": c.feedback,
            "graded": graded,
            "ideal": None,
        }
    return {
        "id": c.id,
        "topic": c.topic,
        "question": c.question,
        "options": [],
        "answer": c.answer,
        "selected_option": None,
        "correct_option": None,
        "explanation": None,
        "score": c.score,
        "feedback": c.feedback,
        "graded": graded,
        "ideal": c.ideal if graded else None,
    }


@router.post("/generate")
def generate(body: TopicIn, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    """Returns open MCQs for a topic, generating enough to complete a set of five."""
    topic = body.topic.strip()
    stored_open_rows = list(
        db.scalars(
            select(Challenge)
            .where(Challenge.user_id == user.id, Challenge.topic == topic, Challenge.score.is_(None))
            .order_by(Challenge.id)
        ).all()
    )
    open_rows = [row for row in stored_open_rows if _mcq_data(row.ideal)]
    legacy_rows = [row for row in stored_open_rows if row not in open_rows]
    for row in legacy_rows:
        db.delete(row)
    needed = CHALLENGES_PER_SET - len(open_rows)
    if needed > 0:
        prompt = (
            f"Write exactly {needed} multiple-choice interview questions on the topic: {topic}. "
            "They should be suitable for a candidate preparing for product-company interviews, with a mix of "
            "concept and short applied questions. Each question must have exactly four distinct options, exactly "
            "one correct option, plausible distractors, a zero-based index for the correct option, and a concise explanation."
        )
        try:
            data = gemini_client.generate_json(prompt, QUESTIONS_SCHEMA)
        except gemini_client.GeminiError:
            raise HTTPException(status_code=502, detail="The AI couldn't write challenges right now. Try again in a minute.")
        raw_questions = data.get("questions", [])
        items = []
        if isinstance(raw_questions, list):
            for question in raw_questions:
                if not isinstance(question, dict):
                    continue
                prompt_text = question.get("question")
                options = question.get("options")
                correct_index = question.get("correct_index")
                explanation = question.get("explanation")
                if (
                    not isinstance(prompt_text, str)
                    or not prompt_text.strip()
                    or not isinstance(options, list)
                    or len(options) != 4
                    or any(not isinstance(option, str) or not option.strip() for option in options)
                    or len({option.strip().casefold() for option in options}) != 4
                    or isinstance(correct_index, bool)
                    or not isinstance(correct_index, int)
                    or correct_index < 0
                    or correct_index >= len(options)
                    or not isinstance(explanation, str)
                    or not explanation.strip()
                ):
                    continue
                items.append({
                    "question": prompt_text.strip()[:1000],
                    "options": [option.strip()[:500] for option in options],
                    "correct_index": correct_index,
                    "explanation": explanation.strip()[:2000],
                })
        if len(items) < needed:
            raise HTTPException(status_code=502, detail="The AI didn't return enough valid multiple-choice challenges. Try again.")
        for q in items[:needed]:
            encoded = MCQ_PREFIX + json.dumps(
                {
                    "options": q["options"],
                    "correct_index": q["correct_index"],
                    "explanation": q["explanation"],
                }
            )
            row = Challenge(user_id=user.id, topic=topic, question=q["question"], ideal=encoded)
            db.add(row)
            open_rows.append(row)
        db.commit()
    elif legacy_rows:
        db.commit()
    return {"topic": topic, "challenges": [_out(c) for c in open_rows]}


@router.get("")
def list_challenges(
    topic: str | None = Query(default=None, max_length=120),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    query = select(Challenge).where(Challenge.user_id == user.id)
    if topic:
        query = query.where(Challenge.topic == topic.strip())
    rows = db.scalars(query.order_by(Challenge.id)).all()
    return [_out(challenge) for challenge in rows if _mcq_data(challenge.ideal)]


@router.post("/{challenge_id}/answer")
def answer(
    challenge_id: int,
    body: ChoiceIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    row = db.get(Challenge, challenge_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=404, detail="Challenge not found")
    if row.score is not None:
        raise HTTPException(status_code=409, detail="This challenge is already marked. Get a new set to practise again.")
    mcq = _mcq_data(row.ideal)
    if mcq is None:
        raise HTTPException(status_code=409, detail="This is an older text challenge. Generate a new set of MCQs to continue.")
    if body.choice >= len(mcq["options"]):
        raise HTTPException(status_code=422, detail="That option doesn't exist")

    correct = body.choice == mcq["correct_index"]
    row.answer = str(body.choice)
    row.score = 10 if correct else 0
    row.feedback = "Correct." if correct else "Not quite."
    record_practice_activity(db, user, "challenge_answer")
    db.commit()
    db.refresh(row)
    return _out(row)


def _topic_scores(db: DBSession, user: User) -> list[dict]:
    rows = db.scalars(select(Challenge).where(Challenge.user_id == user.id)).all()
    by_topic: dict[str, dict] = {}
    for r in rows:
        if _mcq_data(r.ideal) is None:
            continue
        t = by_topic.setdefault(r.topic, {"topic": r.topic, "graded": 0, "open": 0, "_sum": 0})
        if r.score is None:
            t["open"] += 1
        else:
            t["graded"] += 1
            t["_sum"] += r.score
    result = []
    for topic in sorted(by_topic):
        t = by_topic[topic]
        result.append({
            "topic": topic,
            "graded": t["graded"],
            "open": t["open"],
            "average": round(t["_sum"] / t["graded"], 1) if t["graded"] else None,
        })
    return result


@overview_router.get("/overview")
def overview(
    today: date | None = None,
    timezone_name: str = Query("UTC", alias="timezone"),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    try:
        timezone_for_name(timezone_name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    progress = build_progress(db, user, today=today, timezone_name=timezone_name)
    practice = practice_summary(user=user, db=db)
    code, oa, fund = practice["code"], practice["oa"], practice["fundamentals"]
    recent_activity = [
        {
            "type": "coding",
            "title": item["title"],
            "at": item["last_attempted_at"],
            "solved": item["solved"],
        }
        for item in practice["recent_code"]
    ] + [
        {
            "type": "learning",
            "title": item["topic"],
            "at": item["last_practiced_at"],
            "solved": item["solved"],
        }
        for item in practice["recent_fundamentals"]
    ]
    recent_activity.sort(key=lambda item: item["at"], reverse=True)
    readiness = (
        round(sum(t["average"] for t in progress["topics"]) / len(progress["topics"]) * 10)
        if progress["topics"]
        else None
    )
    return {
        "readiness": readiness,
        "interview": {
            "total_answers": progress["total_answers"],
            "mock_interviews": progress["mock_interviews"],
            "topics": progress["topics"],
            "weak_topics": progress["weak_topics"],
            "recent_scores": progress["recent_scores"],
        },
        "consistency": {
            "weekly_active_days": progress["weekly_active_days"],
            "streak_days": progress["streak_days"],
            "longest_streak_days": progress["longest_streak_days"],
            "activity_calendar": progress["activity_calendar"],
        },
        "recent_activity": recent_activity[:6],
        "coding": {"solved": code["correct"], "attempted": code["attempted"], "total": code["total"]},
        "fundamentals": {
            "solved": fund["correct"],
            "attempted": fund["attempted"],
            "total": fund["total"],
            "by_section": fund.get("by_section", {}),
        },
        "aptitude": {"solved": oa["correct"], "attempted": oa["attempted"], "total": oa["total"]},
        "challenges": _topic_scores(db, user),
    }