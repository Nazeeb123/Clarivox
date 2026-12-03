import os
import secrets

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app import schemas
from app.db import get_db
from app.models import User
from app.security import create_access_token, hash_password

router = APIRouter(prefix="/api/auth")

from app.config import settings

GOOGLE_CLIENT_ID = settings.google_client_id
TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"


class GoogleIn(BaseModel):
    # The frontend sends access_token (our styled button). credential is the older ID-token flow, still accepted.
    access_token: str | None = None
    credential: str | None = None


def _check_google_token(params: dict) -> dict:
    """Asks Google who the token belongs to, and checks it was issued to our app for a verified email."""
    try:
        res = httpx.get(TOKENINFO_URL, params=params, timeout=10)
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Could not reach Google. Try again.")

    if res.status_code != 200:
        print("GOOGLE TOKENINFO ERROR:", res.status_code, res.text, flush=True)
        raise HTTPException(status_code=401, detail="Google sign-in failed")

    info = res.json()
    print(
        "GOOGLE CHECK aud:", info.get("aud"),
        "| expected:", GOOGLE_CLIENT_ID,
        "| email_verified:", info.get("email_verified"),
        flush=True,
    )
    if (
        info.get("aud") != GOOGLE_CLIENT_ID
        or not info.get("email")
        or info.get("email_verified") not in ("true", True)
    ):
        raise HTTPException(status_code=401, detail="Google sign-in failed")
    return info


@router.post("/google", response_model=schemas.TokenOut)
def google_login(body: GoogleIn, db: DBSession = Depends(get_db)):
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(status_code=503, detail="Google login is not configured on the server")

    if body.access_token:
        info = _check_google_token({"access_token": body.access_token})
    elif body.credential:
        info = _check_google_token({"id_token": body.credential})
    else:
        raise HTTPException(status_code=400, detail="Google sign-in is missing its token")

    email = info["email"]
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        # Google users never log in with a password, so store a random one.
        user = User(email=email, password_hash=hash_password(secrets.token_urlsafe(32)))
        db.add(user)
        db.commit()
        db.refresh(user)

    return schemas.TokenOut(access_token=create_access_token(user.id))