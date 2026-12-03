"""Aptitude and reasoning practice for online assessment (OA) rounds."""

import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.models import User
from app.security import get_current_user

router = APIRouter(prefix="/api/oa")
DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "oa_questions.json"


def _load() -> list[dict]:
    if not DATA_FILE.exists():
        return []
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def _public(item: dict) -> dict:
    # The answer and explanation stay on the server until the user answers.
    return {k: item[k] for k in ("id", "section", "topic", "question", "options", "tests")}


class AnswerIn(BaseModel):
    choice: int = Field(ge=0, le=3)


@router.get("")
def list_questions(
    section: str = Query(..., pattern="^(aptitude|reasoning)$"),
    user: User = Depends(get_current_user),
):
    items = [item for item in _load() if item["section"] == section]
    topics = sorted({item["topic"] for item in items})
    return {"count": len(items), "topics": topics, "items": [_public(i) for i in items]}


@router.post("/{question_id}/answer")
def answer(question_id: str, body: AnswerIn, user: User = Depends(get_current_user)):
    item = next((i for i in _load() if i["id"] == question_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Question not found")
    return {
        "correct": body.choice == item["answer"],
        "answer": item["answer"],
        "explanation": item["explanation"],
    }