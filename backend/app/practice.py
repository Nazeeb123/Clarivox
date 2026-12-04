"""Tracks each user's attempts on coding problems and OA questions.

Rules:
- Every attempt counts, right or wrong.
- Once an item is solved (answered or passed correctly) it is locked and cannot be reset.
- A wrong OA answer stays until the user resets it, then the question can be answered again.
- The server checks OA answers against the question bank, so the browser can't fake a correct answer.
"""

import json
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    select,
)
from sqlalchemy.orm import Mapped, Session as DBSession, mapped_column

from app.db import Base, get_db
from app.models import User, utcnow
from app.progress import (
    record_practice_activity,
    timezone_for_name,
    weekly_attempt_counts,
)
from app.security import get_current_user

router = APIRouter(prefix="/api/practice")

KINDS = ("code", "oa")
OA_FILE = Path(__file__).resolve().parents[1] / "data" / "oa_questions.json"


class PracticeAttempt(Base):
    __tablename__ = "practice_attempts"
    __table_args__ = (
        UniqueConstraint("user_id", "kind", "item_id", name="uq_practice_item"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # "code" or "oa"
    item_id: Mapped[str] = mapped_column(String(120))
    title: Mapped[str] = mapped_column(String(200), default="")
    difficulty: Mapped[str] = mapped_column(String(10), default="")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    wrong: Mapped[int] = mapped_column(Integer, default=0)
    solved: Mapped[bool] = mapped_column(Boolean, default=False)
    solved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_choice: Mapped[int | None] = mapped_column(Integer, nullable=True)  # OA only
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )


class PracticeAttemptEvent(Base):
    __tablename__ = "practice_attempt_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))
    item_id: Mapped[str] = mapped_column(String(120))
    correct: Mapped[bool] = mapped_column(Boolean)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )


class OAAttemptIn(BaseModel):
    choice: int = Field(ge=0, le=9)


# Computer fundamentals MCQs live in fundamentals*.json next to oa_questions.json.
# They use the same attempt flow as aptitude and reasoning, but get their own ring.
FUNDAMENTAL_ORDER = ["dbms", "os", "cn", "oop", "system-design"]
FUNDAMENTAL_SECTIONS = set(FUNDAMENTAL_ORDER)


@lru_cache(maxsize=1)
def _oa_bank() -> dict[str, dict]:
    items = json.loads(OA_FILE.read_text(encoding="utf-8"))
    for path in sorted(OA_FILE.parent.glob("fundamentals*.json")):
        items += json.loads(path.read_text(encoding="utf-8"))
    return {item["id"]: item for item in items}


def _find_row(
    db: DBSession, user: User, kind: str, item_id: str
) -> PracticeAttempt | None:
    return db.execute(
        select(PracticeAttempt).where(
            PracticeAttempt.user_id == user.id,
            PracticeAttempt.kind == kind,
            PracticeAttempt.item_id == item_id,
        )
    ).scalar_one_or_none()


def record_attempt(
    db: DBSession,
    user: User,
    kind: str,
    item_id: str,
    title: str,
    difficulty: str,
    correct: bool,
    choice: int | None = None,
) -> PracticeAttempt:
    """Call this from the coding run route after each run (OA uses /api/practice/oa/{id}/attempt)."""
    if kind not in KINDS:
        raise ValueError(f"unknown kind: {kind}")
    row = _find_row(db, user, kind, item_id)
    if row is None:
        row = PracticeAttempt(
            user_id=user.id,
            kind=kind,
            item_id=item_id,
            title=title,
            difficulty=difficulty,
            attempts=0,
            wrong=0,
            solved=False,
        )
        db.add(row)

    if row.solved:
        db.commit()
        return row  # locked: solved items never change again

    # Logged only for real attempts on unsolved items, so re-running a solved item is not practice.
    record_practice_activity(db, user, f"{kind}_attempt")
    event_time = utcnow()
    db.add(
        PracticeAttemptEvent(
            user_id=user.id,
            kind=kind,
            item_id=item_id,
            correct=correct,
            created_at=event_time,
        )
    )
    row.attempts = (row.attempts or 0) + 1  # older rows can hold NULL here
    row.updated_at = event_time
    row.last_choice = choice
    if correct:
        row.solved = True
        row.solved_at = event_time
    else:
        row.wrong = (row.wrong or 0) + 1
    db.commit()
    return row


def _bucket(rows: list[PracticeAttempt]) -> dict:
    attempted = len(rows)
    correct = sum(1 for r in rows if r.solved)
    return {
        "attempted": attempted,
        "submissions": sum((r.attempts or 0) for r in rows),
        "correct": correct,
        "wrong": attempted - correct,
    }


@router.post("/oa/{item_id}/attempt")
def oa_attempt(
    item_id: str,
    body: OAAttemptIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    item = _oa_bank().get(item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Question not found")
    if body.choice >= len(item["options"]):
        raise HTTPException(status_code=422, detail="That option doesn't exist")

    row = _find_row(db, user, "oa", item_id)
    if row is not None and row.solved:
        raise HTTPException(
            status_code=409,
            detail="You already solved this one. Solved questions are locked.",
        )
    if row is not None and row.wrong > 0:
        raise HTTPException(
            status_code=409, detail="Reset this question first to try it again."
        )

    correct = body.choice == item["answer"]
    record_attempt(
        db,
        user,
        "oa",
        item_id,
        item["question"][:200],
        item.get("difficulty", ""),
        correct,
        body.choice,
    )
    return {
        "correct": correct,
        "answer": item["answer"],
        "explanation": item["explanation"],
        "solved": correct,
        "locked": correct,
    }


@router.get("/oa/status")
def oa_status(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    """Restores the state of every OA question this user has attempted, so reloads keep it."""
    bank = _oa_bank()
    rows = db.execute(
        select(PracticeAttempt).where(
            PracticeAttempt.user_id == user.id, PracticeAttempt.kind == "oa"
        )
    ).scalars()
    out: dict[str, dict] = {}
    for r in rows:
        item = bank.get(r.item_id)
        if item is None:
            continue
        out[r.item_id] = {
            "solved": r.solved,
            "locked": r.solved,
            "wrong": r.wrong > 0 and not r.solved,
            "choice": r.last_choice,
            "answer": item["answer"],
            "explanation": item["explanation"],
        }
    return out


DIFFS = ("Easy", "Medium", "Hard")


def _code_bank() -> dict[str, dict]:
    from app.coding import load_problems

    return load_problems()


def _totals(rows: list[PracticeAttempt], bank: dict[str, dict]) -> dict:
    """Total items in the bank, and solved / total for each difficulty (for the ring)."""
    solved_ids = {r.item_id for r in rows if r.solved}
    by_difficulty = {d: {"solved": 0, "total": 0} for d in DIFFS}
    for item_id, item in bank.items():
        level = item.get("difficulty")
        if level in by_difficulty:
            by_difficulty[level]["total"] += 1
            if item_id in solved_ids:
                by_difficulty[level]["solved"] += 1
    return {"total": len(bank), "by_difficulty": by_difficulty}


@router.get("/summary")
def summary(
    today: str | None = None,
    timezone: str = "UTC",
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    try:
        local_timezone = timezone_for_name(timezone)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    try:
        day = (
            date.fromisoformat(today) if today else datetime.now(local_timezone).date()
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail="today must be a YYYY-MM-DD date"
        ) from exc
    rows = list(
        db.execute(
            select(PracticeAttempt).where(PracticeAttempt.user_id == user.id)
        ).scalars()
    )
    code_rows = [r for r in rows if r.kind == "code"]
    fund_ids = {
        k for k, v in _oa_bank().items() if v.get("section") in FUNDAMENTAL_SECTIONS
    }
    oa_rows = [r for r in rows if r.kind == "oa" and r.item_id not in fund_ids]
    fund_rows = [r for r in rows if r.kind == "oa" and r.item_id in fund_ids]
    bank_all = _oa_bank()
    solved_fund = {r.item_id for r in fund_rows if r.solved}
    by_section = {}
    for sec in FUNDAMENTAL_ORDER:
        ids = [k for k, v in bank_all.items() if v.get("section") == sec]
        if ids:
            section_rows = [
                r
                for r in fund_rows
                if bank_all.get(r.item_id, {}).get("section") == sec
            ]
            attempted = len(section_rows)
            correct = sum(1 for r in section_rows if r.solved)
            accuracy = round(correct / attempted * 100) if attempted else None
            by_section[sec] = {
                "label": bank_all[ids[0]].get("topic", sec),
                "solved": sum(1 for k in ids if k in solved_fund),
                "total": len(ids),
                "attempted": attempted,
                "correct": correct,
                "wrong": attempted - correct,
                "accuracy": accuracy,
                "weak": attempted >= 3 and accuracy is not None and accuracy < 60,
                "last_practiced_at": (
                    max(
                        (r.updated_at for r in section_rows),
                        default=None,
                    ).isoformat()
                    if section_rows
                    else None
                ),
            }
    oa_by_topic: dict[str, dict] = {}
    for row in oa_rows:
        topic = str(bank_all.get(row.item_id, {}).get("topic", "")).strip()
        if not topic:
            continue
        stats = oa_by_topic.setdefault(
            topic,
            {
                "topic": topic,
                "attempted": 0,
                "submissions": 0,
                "correct": 0,
                "wrong": 0,
            },
        )
        stats["attempted"] += 1
        stats["submissions"] += row.attempts
        stats["correct"] += int(row.solved)
        stats["wrong"] += int(not row.solved)
    for stats in oa_by_topic.values():
        stats["accuracy"] = (
            round(stats["correct"] / stats["attempted"] * 100)
            if stats["attempted"]
            else None
        )
    code_attempt_times = db.scalars(
        select(PracticeAttemptEvent.created_at).where(
            PracticeAttemptEvent.user_id == user.id,
            PracticeAttemptEvent.kind == "code",
        )
    ).all()
    weekly_activity = weekly_attempt_counts(code_attempt_times, day, local_timezone)
    code_bank = _code_bank()
    solved_code = sorted(
        (r for r in code_rows if r.solved),
        key=lambda r: r.solved_at or r.updated_at,
        reverse=True,
    )
    recent_code = sorted(code_rows, key=lambda r: r.updated_at, reverse=True)[:5]
    recent_fundamentals = sorted(fund_rows, key=lambda r: r.updated_at, reverse=True)[
        :5
    ]
    return {
        "code": {**_bucket(code_rows), **_totals(code_rows, code_bank)},
        "oa": {
            **_bucket(oa_rows),
            **_totals(
                oa_rows, {k: v for k, v in bank_all.items() if k not in fund_ids}
            ),
            "by_topic": sorted(
                oa_by_topic.values(), key=lambda item: item["topic"].casefold()
            ),
        },
        "fundamentals": {
            **_bucket(fund_rows),
            **_totals(fund_rows, {k: v for k, v in bank_all.items() if k in fund_ids}),
            "by_section": by_section,
        },
        "weekly_code_activity": weekly_activity,
        "recent_code": [
            {
                "item_id": row.item_id,
                "title": row.title,
                "topic": code_bank.get(row.item_id, {}).get("topic"),
                "difficulty": row.difficulty,
                "solved": row.solved,
                "attempts": row.attempts,
                "last_attempted_at": row.updated_at.isoformat(),
            }
            for row in recent_code
        ],
        "recent_fundamentals": [
            {
                "item_id": row.item_id,
                "topic": bank_all.get(row.item_id, {}).get("topic", ""),
                "section": bank_all.get(row.item_id, {}).get("section", ""),
                "solved": row.solved,
                "last_practiced_at": row.updated_at.isoformat(),
            }
            for row in recent_fundamentals
        ],
        "solved_code": [
            {
                "item_id": r.item_id,
                "title": r.title,
                "difficulty": r.difficulty,
                "solved_at": r.solved_at.isoformat() if r.solved_at else None,
            }
            for r in solved_code[:10]
        ],
        "wrong_items": [
            {
                "kind": r.kind,
                "item_id": r.item_id,
                "title": r.title,
                "difficulty": r.difficulty,
            }
            for r in rows
            if not r.solved
        ],
    }


class CodeRunIn(BaseModel):
    code: str = Field(min_length=1, max_length=20000)
    language: Literal["python", "java", "cpp"] = "python"


@router.get("/code/status")
def code_status(
    user: User = Depends(get_current_user), db: DBSession = Depends(get_db)
):
    """Solved and wrong state for each coding problem this user has run."""
    rows = db.execute(
        select(PracticeAttempt).where(
            PracticeAttempt.user_id == user.id, PracticeAttempt.kind == "code"
        )
    ).scalars()
    return {
        r.item_id: {"solved": r.solved, "wrong": r.wrong > 0 and not r.solved}
        for r in rows
    }


@router.post("/code/{item_id}/run")
def code_run(
    item_id: str,
    body: CodeRunIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    """Runs code using the hosted judge and records the attempt."""

    from app.coding import load_problems, run_code

    problem = load_problems().get(item_id)

    if problem is None:
        raise HTTPException(status_code=404, detail="Problem not found")

    result = run_code(problem, body.code, body.language)

    correct = result.get("status") == "Accepted"

    record_attempt(
        db,
        user,
        "code",
        item_id,
        problem.get("title", ""),
        problem.get("difficulty", ""),
        correct,
    )

    return result


@router.get("/code/{item_id}/solution")
def code_solution(item_id: str, user: User = Depends(get_current_user)):
    """The reference solution for a generated problem. Curated problems don't store one."""
    from app.problem_gen import stored_solution

    solution = stored_solution(item_id)
    if solution:
        return {"solution": solution}
    raise HTTPException(
        status_code=404, detail="No solution yet. Click Generate with AI first."
    )


@router.post("/{kind}/{item_id}/reset")
def reset(
    kind: str,
    item_id: str,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    if kind not in KINDS:
        raise HTTPException(status_code=404, detail="Unknown kind")
    row = _find_row(db, user, kind, item_id)
    if row is None:
        return {"reset": True}  # nothing to clear
    if row.solved:
        raise HTTPException(
            status_code=409,
            detail="Solved questions can't be reset. Only wrong ones can.",
        )
    db.delete(row)
    db.commit()
    return {"reset": True}


def practice_context(db: DBSession, user: User) -> str:
    """Short plain-text summary of the user's practice, for the AI's chat context."""
    rows = list(
        db.scalars(
            select(PracticeAttempt).where(PracticeAttempt.user_id == user.id)
        ).all()
    )
    if not rows:
        return ""
    code = [r for r in rows if r.kind == "code"]
    oa = [r for r in rows if r.kind == "oa"]
    solved = sorted(
        [r for r in code if r.solved],
        key=lambda r: r.solved_at.timestamp() if r.solved_at else 0,
        reverse=True,
    )
    stuck = [r for r in code if not r.solved and r.wrong > 0]
    parts = [f"coding problems solved: {len(solved)}"]
    if solved:
        parts.append("most recently solved: " + ", ".join(r.title for r in solved[:5]))
    if stuck:
        parts.append(
            "tried and got wrong, not solved yet: "
            + ", ".join(r.title for r in stuck[:5])
        )
    parts.append(
        f"aptitude questions correct: {sum(1 for r in oa if r.solved)}, "
        f"wrong and not yet correct: {sum(1 for r in oa if r.wrong > 0 and not r.solved)}"
    )
    return "; ".join(parts)


# The question list for the Questions page. Answers and explanations are left out here;
# they are only sent back after the user picks an option.
oa_list_router = APIRouter(prefix="/api")


@oa_list_router.get("/oa")
def oa_list(section: str = "aptitude", user: User = Depends(get_current_user)):
    items = [
        {
            "id": i["id"],
            "section": i.get("section", "aptitude"),
            "topic": i.get("topic", ""),
            "question": i["question"],
            "options": i.get("options", []),
            "tests": i.get("tests", []),
        }
        for i in _oa_bank().values()
        if i.get("section", "aptitude") == section
    ]
    topics = sorted({i["topic"] for i in items if i["topic"]})
    return {"count": len(items), "topics": topics, "items": items}
