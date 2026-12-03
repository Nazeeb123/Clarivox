from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer
from sqlalchemy.orm import Session

from app.db import Base, get_db
from app.routes import get_current_user


router = APIRouter(prefix="/api/onboarding", tags=["Onboarding"])


class UserOnboarding(Base):
    __tablename__ = "user_onboarding"

    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )

    completed = Column(Boolean, nullable=False, default=False)

    completed_at = Column(DateTime(timezone=True), nullable=True)


def get_or_create_record(db: Session, user):
    record = db.get(UserOnboarding, user.id)

    if record:
        return record

    created_at = getattr(user, "created_at", None)

    if created_at and created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)

    # Existing accounts should not be forced through the introduction.
    rollout_date = datetime(2026, 12, 3, tzinfo=timezone.utc)

    is_new_user = bool(created_at and created_at >= rollout_date)

    record = UserOnboarding(
        user_id=user.id,
        completed=not is_new_user,
        completed_at=None if is_new_user else datetime.now(timezone.utc),
    )

    db.add(record)
    db.commit()
    db.refresh(record)

    return record


@router.get("/status")
def onboarding_status(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    record = get_or_create_record(db, current_user)

    return {
        "completed": record.completed,
        "show_tour": not record.completed,
    }


@router.post("/complete")
def complete_onboarding(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    record = get_or_create_record(db, current_user)

    record.completed = True
    record.completed_at = datetime.now(timezone.utc)

    db.commit()

    return {
        "ok": True,
        "completed": True,
    }


@router.post("/replay")
def replay_onboarding(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    get_or_create_record(db, current_user)

    return {
        "ok": True,
        "show_tour": True,
    }