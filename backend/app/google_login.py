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
from app.profile_extra import UserProfile
from app.security import create_access_token, hash_password

router = APIRouter(prefix="/api/auth")

from app.config import settings

GOOGLE_CLIENT_ID = settings.google_client_id
TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"
USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"


class GoogleIn(BaseModel):
    # The frontend sends access_token (our styled button). credential is the older ID-token flow, still accepted.
    access_token: str | None = None
    credential: str | None = None


def _google_name(access_token: str) -> str:
    """Access tokens don't carry the person's name, so ask Google's userinfo endpoint."""
    try:
        res = httpx.get(USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"}, timeout=10)
    except httpx.HTTPError:
        return ""
    if res.status_code != 200:
        return ""
    return str(res.json().get("name") or "").strip()[:120]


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
    name = str(info.get("name") or "").strip()[:120]
    if not name and body.access_token:
        name = _google_name(body.access_token)

    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        # Google users never log in with a password, so store a random one.
        user = User(email=email, password_hash=hash_password(secrets.token_urlsafe(32)))
        db.add(user)
        db.commit()
        db.refresh(user)

    # Fill in the profile name from Google, but never overwrite a name the person set.
    if name:
        profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
        if profile is None:
            db.add(UserProfile(user_id=user.id, full_name=name))
            db.commit()
        elif not (profile.full_name or "").strip():
            profile.full_name = name
            db.commit()

    return schemas.TokenOut(access_token=create_access_token(user.id))