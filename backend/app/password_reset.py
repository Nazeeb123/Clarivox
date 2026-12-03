from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app.config import settings
from app.db import get_db
from app.models import User
from app.security import hash_password

router = APIRouter(prefix="/api/auth")

RESET_MINUTES = 30
GENERIC_MESSAGE = "If that email has an account, a reset link is on its way."
BAD_LINK = "This reset link is invalid or has expired."


class ForgotIn(BaseModel):
    email: str


class ResetIn(BaseModel):
    token: str
    password: str = Field(min_length=8, max_length=128)


def _make_token(user: User) -> str:
    # The token carries a fragment of the current password hash, so it stops working once the password changes.
    payload = {
        "sub": str(user.id),
        "purpose": "reset",
        "pwh": user.password_hash[-16:],
        "exp": datetime.now(timezone.utc) + timedelta(minutes=RESET_MINUTES),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


@router.post("/forgot")
def forgot(body: ForgotIn, db: DBSession = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.strip()))
    if user:
        link = f"http://localhost:5173/?reset={_make_token(user)}"
        # Development: the link prints in the backend terminal. Replace with an email later.
        print(f"\nPASSWORD RESET LINK for {user.email}:\n{link}\n", flush=True)
    return {"message": GENERIC_MESSAGE}


@router.post("/reset")
def reset(body: ResetIn, db: DBSession = Depends(get_db)):
    try:
        data = jwt.decode(body.token, settings.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status_code=400, detail=BAD_LINK)

    if data.get("purpose") != "reset":
        raise HTTPException(status_code=400, detail=BAD_LINK)

    user = db.get(User, int(data["sub"]))
    if user is None or user.password_hash[-16:] != data.get("pwh"):
        raise HTTPException(status_code=400, detail=BAD_LINK)

    user.password_hash = hash_password(body.password)
    db.commit()
    return {"message": "Password updated. You can log in now."}