import json
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "questions.json"


class Question(BaseModel):
    id: str
    topic: str
    text: str


@lru_cache
def load_questions() -> tuple[Question, ...]:
    raw = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    return tuple(Question(**item) for item in raw)


def get_question(question_id: str) -> Question | None:
    return next((q for q in load_questions() if q.id == question_id), None)


def topic_names() -> list[str]:
    return sorted({q.topic for q in load_questions()})
