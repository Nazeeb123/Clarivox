"""The signed-in user's display name. The app shows it instead of a generic 'learner' label."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DBSession

from app.db import get_db
from app.models import User
from app.security import get_current_user

router = APIRouter(prefix="/api/profile")


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class NameOut(BaseModel):
    name: str | None


@router.get("/name", response_model=NameOut)
def get_name(user: User = Depends(get_current_user)):
    return NameOut(name=user.name or None)


@router.patch("/name", response_model=NameOut)
def set_name(body: NameIn, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    name = body.name.strip()[:100]
    if not name:
        raise HTTPException(status_code=400, detail="Please enter a name.")
    user.name = name
    db.commit()
    return NameOut(name=user.name)