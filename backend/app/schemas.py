from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
DAY_PATTERN = r"^\d{4}-\d{2}-\d{2}$"


class SignupIn(BaseModel):
    email: str = Field(pattern=EMAIL_PATTERN, max_length=255)
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    email: str = Field(max_length=255)
    password: str = Field(max_length=128)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"


class SessionCreate(BaseModel):
    topic: str = Field(min_length=1, max_length=100)


class AnswerIn(BaseModel):
    question_id: str = Field(min_length=1, max_length=50)
    answer: str = Field(min_length=1, max_length=5000)


class AnswerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    question_id: str
    question: str
    answer: str
    score: int
    feedback: str
    follow_up: str


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    topic: str


class SessionDetail(SessionOut):
    answers: list[AnswerOut]


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)


class ChatTurnOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    role: str
    content: str


class ChatOut(BaseModel):
    reply: str


class ResumeIn(BaseModel):
    text: str = Field(min_length=20, max_length=20000)


class ResumeQuestionsIn(BaseModel):
    topic: str = Field(min_length=1, max_length=100)


class QuestionsOut(BaseModel):
    questions: list[str]


class JobIn(BaseModel):
    company: str = Field(min_length=1, max_length=120)
    role: str = Field(min_length=1, max_length=120)
    status: str = Field(default="saved", max_length=20)
    match_score: int | None = Field(default=None, ge=0, le=100)


class JobStatusIn(BaseModel):
    status: str = Field(max_length=20)
    interview_at: datetime | None = None


class JobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    company: str
    role: str
    status: str
    match_score: int | None
    created_at: datetime
    applied_at: datetime | None
    interview_at: datetime | None


class PlanTaskIn(BaseModel):
    day: str = Field(pattern=DAY_PATTERN)
    text: str = Field(min_length=1, max_length=300)

    @field_validator("day")
    @classmethod
    def validate_calendar_day(cls, value: str) -> str:
        date.fromisoformat(value)
        return value


class PlanTaskUpdate(BaseModel):
    done: bool | None = None
    day: str | None = Field(default=None, pattern=DAY_PATTERN)
    text: str | None = Field(default=None, min_length=1, max_length=300)
    archived: bool | None = None

    @field_validator("day")
    @classmethod
    def validate_calendar_day(cls, value: str | None) -> str | None:
        if value is not None:
            date.fromisoformat(value)
        return value


class PlanTaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    day: str
    text: str
    done: bool
    period_type: str
    period_start: date | None
    archived: bool
    completed_at: datetime | None
    parent_task_id: int | None


class PartnerIn(BaseModel):
    topic: str = Field(min_length=1, max_length=100)


class PartnerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    topic: str
    status: str
    matched_with_id: int | None


