"""Partners: an achievements feed, private direct messages, solving a problem together, and a rank board.

Privacy: posts, conversations and messages live only in the tables below. Nothing here calls an AI helper,
and the AI coach, chat memory, insights and challenges never read these tables. Keep it that way.
"""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DBSession, mapped_column

from app.coding import load_problems
from app.db import Base, get_db
from app.models import User, utcnow
from app.practice import PracticeAttempt
from app.profile_extra import UserProfile
from app.security import get_current_user

router = APIRouter(prefix="/api/partners")


class Post(Base):
    __tablename__ = "partner_posts"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    body: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(20), default="note")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PostLike(Base):
    __tablename__ = "partner_post_likes"
    __table_args__ = (UniqueConstraint("post_id", "user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("partner_posts.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)


class Conversation(Base):
    __tablename__ = "partner_conversations"

    id: Mapped[int] = mapped_column(primary_key=True)
    problem_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ConversationMember(Base):
    __tablename__ = "partner_members"
    __table_args__ = (UniqueConstraint("conversation_id", "user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("partner_conversations.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)


class HiddenConversation(Base):
    __tablename__ = "partner_hidden_conversations"
    __table_args__ = (UniqueConstraint("conversation_id", "user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("partner_conversations.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)


class ConversationReadState(Base):
    __tablename__ = "partner_conversation_read_states"
    __table_args__ = (UniqueConstraint("conversation_id", "user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("partner_conversations.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    last_read_message_id: Mapped[int] = mapped_column(Integer, default=0)


class Message(Base):
    __tablename__ = "partner_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("partner_conversations.id"), index=True)
    sender_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Workspace(Base):
    __tablename__ = "partner_workspaces"
    __table_args__ = (UniqueConstraint("conversation_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    conversation_id: Mapped[int] = mapped_column(
        ForeignKey("partner_conversations.id", ondelete="CASCADE"),
        index=True,
    )
    notes: Mapped[str] = mapped_column(Text, default="")
    code: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class PostIn(BaseModel):
    body: str = Field(min_length=1, max_length=1000)


class EmailIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class ProblemIn(BaseModel):
    problem_id: str | None = Field(default=None, max_length=120)


class MessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


class WorkspaceIn(BaseModel):
    notes: str | None = Field(default=None, max_length=10000)
    code: str | None = Field(default=None, max_length=20000)


def _name(db: DBSession, u: User) -> str:
    # Full name from the profile; otherwise the part of the email before "@".
    name = db.scalar(select(UserProfile.full_name).where(UserProfile.user_id == u.id))
    if name and name.strip():
        return name.strip()
    local = (u.email or "").split("@")[0].strip()
    return local[:40] or "Member"


def _solved_count(db: DBSession, user_id: int) -> tuple[int, datetime | None]:
    row = db.execute(
        select(func.count(), func.max(PracticeAttempt.solved_at)).where(
            PracticeAttempt.user_id == user_id,
            PracticeAttempt.kind == "code",
            PracticeAttempt.solved.is_(True),
        )
    ).one()
    return int(row[0] or 0), row[1]


# ---------- feed ----------

@router.get("/feed")
def feed(
    before: int | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    query = select(Post, User).join(User, User.id == Post.user_id).order_by(Post.id.desc()).limit(30)
    if before:
        query = query.where(Post.id < before)
    rows = db.execute(query).all()
    ids = [p.id for p, _ in rows]
    likes = dict(
        db.execute(select(PostLike.post_id, func.count()).where(PostLike.post_id.in_(ids)).group_by(PostLike.post_id)).all()
    ) if ids else {}
    mine = set(
        db.scalars(select(PostLike.post_id).where(PostLike.post_id.in_(ids), PostLike.user_id == user.id)).all()
    ) if ids else set()
    return [
        {
            "id": p.id,
            "author": _name(db, u),
            "is_me": u.id == user.id,
            "kind": p.kind,
            "body": p.body,
            "created_at": p.created_at.isoformat(),
            "likes": int(likes.get(p.id, 0)),
            "liked": p.id in mine,
        }
        for p, u in rows
    ]


@router.post("/posts")
def create_post(body: PostIn, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    text = body.body.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Write something before posting.")
    post = Post(user_id=user.id, body=text, kind="note")
    db.add(post)
    db.commit()
    return {"id": post.id}


@router.post("/share-progress")
def share_progress(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    solved, _ = _solved_count(db, user.id)
    total = len(load_problems())
    if solved == 0:
        raise HTTPException(status_code=400, detail="Solve a coding problem first, then share your progress.")
    text = f"I've solved {solved} of {total} coding problems on Clarivox."
    db.add(Post(user_id=user.id, body=text, kind="milestone"))
    db.commit()
    return {"ok": True}


@router.post("/posts/{post_id}/like")
def toggle_like(post_id: int, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    if db.get(Post, post_id) is None:
        raise HTTPException(status_code=404, detail="Post not found")
    existing = db.scalar(select(PostLike).where(PostLike.post_id == post_id, PostLike.user_id == user.id))
    if existing:
        db.delete(existing)
    else:
        db.add(PostLike(post_id=post_id, user_id=user.id))
    db.commit()
    count = db.scalar(select(func.count()).select_from(PostLike).where(PostLike.post_id == post_id))
    return {"likes": int(count or 0), "liked": existing is None}


@router.delete("/posts/{post_id}")
def delete_post(post_id: int, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    post = db.get(Post, post_id)
    if post is None or post.user_id != user.id:
        raise HTTPException(status_code=404, detail="Post not found")
    db.query(PostLike).filter(PostLike.post_id == post_id).delete()
    db.delete(post)
    db.commit()
    return {"ok": True}


# ---------- private conversations ----------

def _member_of(db: DBSession, conversation_id: int, user: User) -> Conversation:
    conv = db.get(Conversation, conversation_id)
    member = db.scalar(
        select(ConversationMember).where(
            ConversationMember.conversation_id == conversation_id,
            ConversationMember.user_id == user.id,
        )
    )
    if conv is None or member is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conv


def _conversation_out(db: DBSession, conv: Conversation, user: User) -> dict:
    other_id = db.scalar(
        select(ConversationMember.user_id).where(
            ConversationMember.conversation_id == conv.id,
            ConversationMember.user_id != user.id,
        )
    )
    other = db.get(User, other_id) if other_id else None
    last = db.scalar(select(Message).where(Message.conversation_id == conv.id).order_by(Message.id.desc()).limit(1))
    return {
        "id": conv.id,
        "with": _name(db, other) if other else "Deleted user",
        "problem_id": conv.problem_id,
        "last_message": last.body[:80] if last else None,
    }


@router.get("/conversations")
def list_conversations(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    hidden_ids = select(HiddenConversation.conversation_id).where(HiddenConversation.user_id == user.id)
    convs = db.scalars(
        select(Conversation)
        .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
        .where(
            ConversationMember.user_id == user.id,
            ~Conversation.id.in_(hidden_ids),
        )
        .order_by(Conversation.id.desc())
    ).all()
    return [_conversation_out(db, c, user) for c in convs]


@router.post("/conversations")
def start_conversation(body: EmailIn, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    email = body.email.strip().lower()
    target = db.scalar(select(User).where(func.lower(User.email) == email))
    if target is None:
        raise HTTPException(status_code=404, detail="No one on Clarivox has that email.")
    if target.id == user.id:
        raise HTTPException(status_code=400, detail="You can't chat with yourself.")
    mine = set(db.scalars(select(ConversationMember.conversation_id).where(ConversationMember.user_id == user.id)).all())
    theirs = set(db.scalars(select(ConversationMember.conversation_id).where(ConversationMember.user_id == target.id)).all())
    shared = mine & theirs
    if shared:
        conv = db.get(Conversation, max(shared))
        hidden = db.scalar(
            select(HiddenConversation).where(
                HiddenConversation.conversation_id == conv.id,
                HiddenConversation.user_id == user.id,
            )
        )
        if hidden:
            db.delete(hidden)
            db.commit()
    else:
        conv = Conversation()
        db.add(conv)
        db.flush()
        db.add(ConversationMember(conversation_id=conv.id, user_id=user.id))
        db.add(ConversationMember(conversation_id=conv.id, user_id=target.id))
        db.commit()
        db.refresh(conv)
    return _conversation_out(db, conv, user)


@router.delete("/conversations/{conversation_id}")
def hide_conversation(
    conversation_id: int,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    _member_of(db, conversation_id, user)
    hidden = db.scalar(
        select(HiddenConversation).where(
            HiddenConversation.conversation_id == conversation_id,
            HiddenConversation.user_id == user.id,
        )
    )
    if hidden is None:
        db.add(HiddenConversation(conversation_id=conversation_id, user_id=user.id))
        db.commit()
    return {"ok": True}


@router.patch("/conversations/{conversation_id}/problem")
def set_problem(
    conversation_id: int,
    body: ProblemIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    conv = _member_of(db, conversation_id, user)
    if body.problem_id and body.problem_id not in load_problems():
        raise HTTPException(status_code=404, detail="Problem not found.")
    conv.problem_id = body.problem_id or None
    db.commit()
    return _conversation_out(db, conv, user)


@router.get("/conversations/{conversation_id}/messages")
def messages(
    conversation_id: int,
    after: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    _member_of(db, conversation_id, user)
    rows = db.execute(
        select(Message, User)
        .join(User, User.id == Message.sender_id)
        .where(Message.conversation_id == conversation_id, Message.id > after)
        .order_by(Message.id.asc())
        .limit(100)
    ).all()
    if rows:
        last_read_id = max(message.id for message, _ in rows)
        read_state = db.scalar(
            select(ConversationReadState).where(
                ConversationReadState.conversation_id == conversation_id,
                ConversationReadState.user_id == user.id,
            )
        )
        if read_state is None:
            db.add(
                ConversationReadState(
                    conversation_id=conversation_id,
                    user_id=user.id,
                    last_read_message_id=last_read_id,
                )
            )
        else:
            read_state.last_read_message_id = max(read_state.last_read_message_id, last_read_id)
        db.commit()
    return [
        {
            "id": m.id,
            "sender": _name(db, u),
            "is_me": u.id == user.id,
            "body": m.body,
            "created_at": m.created_at.isoformat(),
        }
        for m, u in rows
    ]


@router.get("/unread")
def unread_messages(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    read_state = select(ConversationReadState.last_read_message_id).where(
        ConversationReadState.conversation_id == Message.conversation_id,
        ConversationReadState.user_id == user.id,
    ).correlate(Message).scalar_subquery()
    hidden_conversations = select(HiddenConversation.conversation_id).where(
        HiddenConversation.user_id == user.id
    )
    rows = db.execute(
        select(Message.conversation_id, func.count(Message.id))
        .join(
            ConversationMember,
            ConversationMember.conversation_id == Message.conversation_id,
        )
        .where(
            ConversationMember.user_id == user.id,
            Message.sender_id != user.id,
            Message.id > func.coalesce(read_state, 0),
            ~Message.conversation_id.in_(hidden_conversations),
        )
        .group_by(Message.conversation_id)
    ).all()
    by_conversation = {str(conversation_id): int(count) for conversation_id, count in rows}
    return {
        "total": sum(by_conversation.values()),
        "by_conversation": by_conversation,
    }


@router.post("/conversations/{conversation_id}/messages")
def send_message(
    conversation_id: int,
    body: MessageIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    _member_of(db, conversation_id, user)
    msg = Message(conversation_id=conversation_id, sender_id=user.id, body=body.body.strip())
    db.add(msg)
    db.commit()
    return {"id": msg.id}


@router.get("/conversations/{conversation_id}/workspace")
def get_workspace(
    conversation_id: int,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    _member_of(db, conversation_id, user)
    workspace = db.scalar(
        select(Workspace).where(Workspace.conversation_id == conversation_id)
    )
    return {
        "conversation_id": conversation_id,
        "notes": workspace.notes if workspace else "",
        "code": workspace.code if workspace else "",
        "updated_at": workspace.updated_at.isoformat() if workspace else None,
    }


@router.patch("/conversations/{conversation_id}/workspace")
def update_workspace(
    conversation_id: int,
    body: WorkspaceIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    conv = _member_of(db, conversation_id, user)
    if not conv.problem_id:
        raise HTTPException(status_code=409, detail="Choose a problem before editing the shared workspace.")
    if not body.model_fields_set:
        raise HTTPException(status_code=422, detail="Add notes or code to update.")
    workspace = db.scalar(
        select(Workspace).where(Workspace.conversation_id == conversation_id)
    )
    if workspace is None:
        workspace = Workspace(conversation_id=conversation_id)
        db.add(workspace)
    if "notes" in body.model_fields_set:
        workspace.notes = body.notes or ""
    if "code" in body.model_fields_set:
        workspace.code = body.code or ""
    db.commit()
    db.refresh(workspace)
    return {
        "conversation_id": conversation_id,
        "notes": workspace.notes,
        "code": workspace.code,
        "updated_at": workspace.updated_at.isoformat(),
    }


# ---------- rank ----------

@router.get("/rank")
def rank(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    """Finishers (every coding problem solved) get ranks in the order they finished.
    Everyone else is listed after them by how many they have solved."""
    total = len(load_problems())
    rows = db.execute(
        select(PracticeAttempt.user_id, func.count(), func.max(PracticeAttempt.solved_at))
        .where(PracticeAttempt.kind == "code", PracticeAttempt.solved.is_(True))
        .group_by(PracticeAttempt.user_id)
    ).all()
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_([r[0] for r in rows]))).all()} if rows else {}
    entries = []
    for uid, solved, last in rows:
        u = users.get(uid)
        if u is None:
            continue
        finished = total > 0 and solved >= total
        entries.append({
            "name": _name(db, u),
            "is_me": uid == user.id,
            "solved": int(solved),
            "total": total,
            "finished": finished,
            "finished_at": last,
        })
    finishers = sorted((e for e in entries if e["finished"]), key=lambda e: e["finished_at"])
    others = sorted((e for e in entries if not e["finished"]), key=lambda e: (-e["solved"], e["name"]))
    board = []
    for i, e in enumerate(finishers, 1):
        board.append({**{k: v for k, v in e.items() if k != "finished_at"}, "rank": i})
    for e in others:
        board.append({**{k: v for k, v in e.items() if k != "finished_at"}, "rank": None})
    return board