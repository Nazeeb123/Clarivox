from fastapi import APIRouter, Depends
from sqlalchemy import delete
from sqlalchemy.orm import Session as DBSession

from app.db import get_db
from app.models import ChatTurn, User
from app.security import get_current_user

router = APIRouter(prefix="/api/chat")


@router.delete("/history", status_code=204)
def clear_history(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    """Deletes the saved conversation and the AI's running summary of it."""
    db.execute(delete(ChatTurn).where(ChatTurn.user_id == user.id))
    user.chat_summary = ""
    db.commit()
