"""The user's own details (name, college, skills, projects). The AI reads these with the resume.

Stored in its own table so the existing users table stays unchanged.
"""

import base64
import binascii
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import ForeignKey, String, Text, delete, func, select, update
from sqlalchemy.orm import Mapped, Session as DBSession, mapped_column

from app import schemas
from app.db import Base, get_db
from app.models import Answer, InterviewSession, PartnerRequest, User
from app.security import get_current_user, hash_password, verify_password

router = APIRouter(prefix="/api/profile")
AVATAR_MAX_BYTES = 512 * 1024
AVATAR_DATA_PATTERN = re.compile(r"^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$")

# (field name, label the AI sees)
FIELDS = [
    ("full_name", "Name"),
    ("college", "College"),
    ("degree", "Degree and branch"),
    ("graduation_year", "Graduation year"),
    ("target_roles", "Roles I want"),
    ("skills", "Skills"),
    ("projects", "Projects"),
    ("experience", "Internships and work"),
    ("about", "About me"),
]


class UserProfile(Base):
    __tablename__ = "user_profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120), default="")
    college: Mapped[str] = mapped_column(String(200), default="")
    degree: Mapped[str] = mapped_column(String(200), default="")
    graduation_year: Mapped[str] = mapped_column(String(10), default="")
    target_roles: Mapped[str] = mapped_column(Text, default="")
    skills: Mapped[str] = mapped_column(Text, default="")
    projects: Mapped[str] = mapped_column(Text, default="")
    experience: Mapped[str] = mapped_column(Text, default="")
    about: Mapped[str] = mapped_column(Text, default="")


class UserSettings(Base):
    __tablename__ = "user_settings"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    phone: Mapped[str] = mapped_column(String(30), default="")
    career_status: Mapped[str] = mapped_column(String(30), default="Student")
    avatar_data: Mapped[str] = mapped_column(Text, default="")


class UserPreferences(Base):
    __tablename__ = "user_preferences"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    preferences_json: Mapped[str] = mapped_column(Text, default="{}")


class ProfileIn(BaseModel):
    full_name: str = Field(default="", max_length=120)
    college: str = Field(default="", max_length=200)
    degree: str = Field(default="", max_length=200)
    graduation_year: str = Field(default="", max_length=10)
    target_roles: str = Field(default="", max_length=1000)
    skills: str = Field(default="", max_length=2000)
    projects: str = Field(default="", max_length=4000)
    experience: str = Field(default="", max_length=4000)
    about: str = Field(default="", max_length=2000)


class SettingsIn(BaseModel):
    email: str = Field(pattern=schemas.EMAIL_PATTERN, max_length=255)
    full_name: str = Field(default="", max_length=120)
    college: str = Field(default="", max_length=200)
    degree: str = Field(default="", max_length=200)
    graduation_year: str = Field(default="", max_length=10)
    phone: str = Field(default="", max_length=30)
    career_status: Literal["Student", "Fresher", "Experienced"] = "Student"
    avatar_data: str = Field(default="", max_length=700000)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("avatar_data")
    @classmethod
    def validate_avatar(cls, value: str) -> str:
        if not value:
            return value
        match = AVATAR_DATA_PATTERN.fullmatch(value)
        if match is None:
            raise ValueError("Avatar must be a PNG, JPEG, or WebP image")
        try:
            image = base64.b64decode(match.group(2), validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("Avatar image data is invalid") from exc
        if not image or len(image) > AVATAR_MAX_BYTES:
            raise ValueError("Avatar image must be smaller than 512 KB")
        image_type = match.group(1)
        valid_signature = (
            (image_type == "png" and image.startswith(b"\x89PNG\r\n\x1a\n"))
            or (image_type == "jpeg" and image.startswith(b"\xff\xd8\xff"))
            or (image_type == "webp" and image.startswith(b"RIFF") and image[8:12] == b"WEBP")
        )
        if not valid_signature:
            raise ValueError("Avatar image contents do not match its file type")
        return value


class PreferencesIn(BaseModel):
    interview_duration_minutes: Literal[15, 30, 45, 60] = 30
    questions_per_interview: int = Field(default=10, ge=1, le=50)
    easy_questions: int = Field(default=3, ge=0, le=50)
    medium_questions: int = Field(default=4, ge=0, le=50)
    hard_questions: int = Field(default=3, ge=0, le=50)
    interview_timer_enabled: bool = True
    hints_enabled: bool = True
    allow_question_skipping: bool = True
    automatic_next_question: bool = False
    follow_up_questions_enabled: bool = True
    score_timing: Literal["after_each", "at_end"] = "at_end"
    real_time_feedback_enabled: bool = True
    adaptive_difficulty: bool = True
    identify_weak_topics: bool = True
    questions_from_mistakes: bool = True
    remember_interview_performance: bool = True
    daily_practice_recommendations: bool = True
    avoid_recent_questions: bool = True
    company_specific_patterns: bool = False
    questions_from_resume: bool = True
    feedback_detail: Literal["basic", "detailed", "comprehensive"] = "detailed"
    evaluation_strictness: Literal["relaxed", "balanced", "strict"] = "balanced"
    evaluate_coding: bool = True
    evaluate_communication: bool = True
    evaluate_problem_solving: bool = True
    evaluate_answer_structure: bool = True
    evaluate_confidence_clarity: bool = True
    show_ideal_answers: bool = True
    show_sample_answers: bool = True
    show_improvement_suggestions: bool = True
    default_programming_language: Literal["Python", "Java", "C++", "JavaScript", "TypeScript", "C#", "Go", "SQL"] = "Python"
    editor_theme: Literal["dark", "light", "system"] = "dark"
    editor_font_size: int = Field(default=14, ge=12, le=24)
    code_autocomplete: bool = True
    syntax_highlighting: bool = True
    line_numbers: bool = True
    automatic_code_execution: bool = False
    default_coding_difficulty: Literal["easy", "medium", "hard"] = "medium"
    coding_time_limit_minutes: Literal[15, 30, 45, 60] = 30
    preferred_speaking_language: Literal["English", "Hindi", "Spanish", "French", "German", "Japanese", "Mandarin"] = "English"
    speech_recognition_language: Literal["English", "Hindi", "Spanish", "French", "German", "Japanese", "Mandarin"] = "English"
    speech_to_text_captions: bool = True
    interviewer_voice: Literal["default", "warm", "clear"] = "default"
    interviewer_speaking_speed: float = Field(default=1.0, ge=0.75, le=1.5)
    subtitles_enabled: bool = True
    voice_answers_enabled: bool = True
    pronunciation_feedback: bool = False
    automatically_save_sessions: bool = True
    automatically_save_coding_solutions: bool = True
    keep_interview_history: bool = True
    recording_retention_days: Literal[7, 30, 90, 365, 0] = 30
    keyboard_navigation: bool = True
    reduced_animations: bool = False
    high_contrast_mode: bool = False
    screen_reader_support: bool = True
    accessibility_text_size: Literal[12, 14, 16, 18, 20] = 14
    accessibility_audio_captions: bool = True
    focus_mode: bool = False
    default_dashboard_page: Literal["dashboard", "questions", "fundamentals", "interview", "coding", "progress"] = "dashboard"
    default_interview_mode: Literal["text", "voice", "video"] = "text"
    default_interview_difficulty: Literal["easy", "medium", "hard"] = "medium"
    preferred_ai_response_language: Literal["English", "Hindi", "Spanish", "French", "German", "Japanese", "Mandarin"] = "English"
    data_synchronization: bool = True
    beta_features: bool = False


class PasswordChangeIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class DeleteAccountIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    confirmation: Literal["DELETE"]


def _row(db: DBSession, user_id: int) -> UserProfile | None:
    return db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))


def _settings_row(db: DBSession, user_id: int) -> UserSettings | None:
    return db.scalar(select(UserSettings).where(UserSettings.user_id == user_id))


def _preferences_row(db: DBSession, user_id: int) -> UserPreferences | None:
    return db.scalar(select(UserPreferences).where(UserPreferences.user_id == user_id))


def profile_summary(db: DBSession, user_id: int) -> str:
    """The filled-in details as plain lines, for the AI prompts. Empty fields are skipped."""
    row = _row(db, user_id)
    if row is None:
        return ""
    lines = []
    for field, label in FIELDS:
        value = (getattr(row, field) or "").strip()
        if value:
            lines.append(f"{label}: {value}")
    return "\n".join(lines)


@router.get("")
def get_profile(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    row = _row(db, user.id)
    return {field: (getattr(row, field) if row else "") for field, _ in FIELDS}


@router.patch("")
def save_profile(body: ProfileIn, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    row = _row(db, user.id)
    if row is None:
        row = UserProfile(user_id=user.id)
        db.add(row)
    for field, value in body.model_dump().items():
        setattr(row, field, value.strip())
    db.commit()
    return {"ok": True}


@router.get("/settings")
def get_settings(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    profile = _row(db, user.id)
    settings_row = _settings_row(db, user.id)
    return {
        "email": user.email,
        "phone": settings_row.phone if settings_row else "",
        "career_status": settings_row.career_status if settings_row else "Student",
        "avatar_data": settings_row.avatar_data if settings_row else "",
        "full_name": profile.full_name if profile else "",
        "college": profile.college if profile else "",
        "degree": profile.degree if profile else "",
        "graduation_year": profile.graduation_year if profile else "",
    }


@router.get("/preferences")
def get_preferences(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    row = _preferences_row(db, user.id)
    if row is None:
        return PreferencesIn().model_dump()
    return PreferencesIn.model_validate_json(row.preferences_json).model_dump()


@router.patch("/preferences")
def save_preferences(
    body: PreferencesIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    row = _preferences_row(db, user.id)
    if row is None:
        row = UserPreferences(user_id=user.id)
        db.add(row)
    row.preferences_json = body.model_dump_json()
    db.commit()
    return body.model_dump()


@router.delete("/settings/avatar")
def remove_avatar(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    settings_row = _settings_row(db, user.id)
    if settings_row is not None:
        settings_row.avatar_data = ""
        db.commit()
    return {"ok": True}


@router.patch("/settings")
def save_settings(
    body: SettingsIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    email = body.email.strip().lower()
    existing = db.scalar(
        select(User.id).where(func.lower(User.email) == email, User.id != user.id)
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    profile = _row(db, user.id)
    if profile is None:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
    profile.full_name = body.full_name.strip()
    profile.college = body.college.strip()
    profile.degree = body.degree.strip()
    profile.graduation_year = body.graduation_year.strip()

    settings_row = _settings_row(db, user.id)
    if settings_row is None:
        settings_row = UserSettings(user_id=user.id)
        db.add(settings_row)
    settings_row.phone = body.phone.strip()
    settings_row.career_status = body.career_status
    settings_row.avatar_data = body.avatar_data
    user.email = email
    db.commit()
    return {"ok": True, "email": user.email}


@router.patch("/password")
def change_password(
    body: PasswordChangeIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if body.current_password == body.new_password:
        raise HTTPException(status_code=400, detail="New password must be different")
    user.password_hash = hash_password(body.new_password)
    db.commit()
    return {"ok": True}


@router.delete("/account")
def delete_account(
    body: DeleteAccountIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    owned_sessions = select(InterviewSession.id).where(InterviewSession.user_id == user.id)
    db.execute(delete(Answer).where(Answer.session_id.in_(owned_sessions)))
    owned_partner_requests = select(PartnerRequest.id).where(PartnerRequest.user_id == user.id)
    db.execute(
        update(PartnerRequest)
        .where(PartnerRequest.matched_with_id.in_(owned_partner_requests))
        .values(matched_with_id=None)
    )
    for table in reversed(Base.metadata.sorted_tables):
        if table.name != User.__tablename__ and table.name != Answer.__tablename__ and "user_id" in table.c:
            db.execute(delete(table).where(table.c.user_id == user.id))
    db.delete(user)
    db.commit()
    return {"ok": True}
