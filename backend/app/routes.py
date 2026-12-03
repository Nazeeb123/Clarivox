import os
import tempfile
from collections.abc import Callable
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DBSession

from app import schemas
from app.db import get_db
from app.llm import LLMError, Scoring, chat_reply, score_answer, summarize_conversation
from app.models import (
    Answer,
    ChatTurn,
    InterviewSession,
    JobApplication,
    PartnerRequest,
    PlanTask,
    ResumeChunk,
    User,
    utcnow,
)
from app.partners import Conversation, ConversationMember
from app.practice import practice_context
from app.profile_extra import profile_summary
from app.progress import build_progress, record_practice_activity, timezone_for_name
from app.questions import Question, get_question, load_questions, topic_names
from app.resume import resume_questions, store_resume
from app.security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.voice import VoiceError, transcribe

router = APIRouter(prefix="/api")

AI_DOWN = "The AI provider is unavailable. Check provider configuration and quotas."
FREE_DAILY_ANSWERS = 50  # free plan: scored answers per day
RECENT_TURNS = 10  # chat messages kept word for word
SUMMARY_TRIGGER = 40  # when the chat passes this many messages, older ones are summarised
JOB_STATUSES = {"saved", "applied", "interview", "offer", "rejected"}
OPEN_JOB_STATUSES = {"saved", "applied", "interview"}


def get_scorer() -> Callable[[str, str], Scoring]:
    """Dependency so tests can swap in a fake scorer."""
    return score_answer


def get_chat() -> Callable[[list[dict], str], str]:
    """Dependency so tests can swap in a fake chat model."""
    return chat_reply


def get_summarizer() -> Callable[[str, str], str]:
    """Dependency so tests can swap in a fake summariser."""
    return summarize_conversation


def _canonical_topic(topic: str) -> str:
    canonical = {t.lower(): t for t in topic_names()}.get(topic.lower())
    if canonical is None:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown topic. Choose one of: {', '.join(topic_names())}",
        )
    return canonical


def _owned(db: DBSession, model, item_id: int, user: User):
    """Returns a row only if it belongs to this user. Otherwise 404."""
    item = db.scalar(select(model).where(model.id == item_id, model.user_id == user.id))
    if item is None:
        raise HTTPException(status_code=404, detail="Not found")
    return item


def get_owned_session(db: DBSession, session_id: int, user: User) -> InterviewSession:
    return _owned(db, InterviewSession, session_id, user)


def _check_daily_limit(db: DBSession, user: User) -> None:
    if user.plan != "free":
        return
    start_of_today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    used = db.scalar(
        select(func.count(Answer.id))
        .join(InterviewSession, Answer.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == user.id, Answer.created_at >= start_of_today)
    ) or 0
    if used >= FREE_DAILY_ANSWERS:
        raise HTTPException(status_code=429, detail="Daily free limit reached. Try again tomorrow.")


def _save_answer(
    db: DBSession,
    user: User,
    session: InterviewSession,
    question: Question,
    text: str,
    scorer: Callable[[str, str], Scoring],
) -> Answer:
    _check_daily_limit(db, user)
    try:
        result = scorer(question.text, text)
    except LLMError as exc:
        raise HTTPException(status_code=503, detail=AI_DOWN) from exc

    answer = Answer(
        session_id=session.id,
        question_id=question.id,
        question=question.text,
        answer=text,
        score=result.score,
        feedback=result.feedback,
        follow_up=result.follow_up,
    )
    db.add(answer)
    record_practice_activity(db, user, "interview_answer")
    db.commit()
    db.refresh(answer)
    return answer


# --- accounts ---------------------------------------------------------------

@router.post("/auth/signup", response_model=schemas.UserOut, status_code=201)
def signup(body: schemas.SignupIn, db: DBSession = Depends(get_db)):
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)) is not None:
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(email=email, password_hash=hash_password(body.password))
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@router.post("/auth/login", response_model=schemas.TokenOut)
def login(body: schemas.LoginIn, db: DBSession = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    # Same message for "no such email" and "wrong password", so attackers learn nothing.
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Wrong email or password")
    return schemas.TokenOut(access_token=create_access_token(user.id))


@router.get("/auth/me", response_model=schemas.UserOut)
def me(user: User = Depends(get_current_user)):
    return user


@router.get("/account")
def account(user: User = Depends(get_current_user)):
    return {
        "id": user.id,
        "email": user.email,
        "plan": user.plan,
        "daily_free_answers": FREE_DAILY_ANSWERS if user.plan == "free" else None,
        "chat_summary": user.chat_summary,
    }


# --- topics and questions (public) ------------------------------------------

@router.get("/topics", response_model=list[str])
def list_topics() -> list[str]:
    return topic_names()


@router.get("/questions", response_model=list[Question])
def list_questions(topic: str | None = None) -> list[Question]:
    questions = list(load_questions())
    if topic:
        questions = [q for q in questions if q.topic.lower() == topic.lower()]
    return questions


# --- interview sessions (login required) ------------------------------------

@router.post("/sessions", response_model=schemas.SessionOut, status_code=201)
def create_session(
    body: schemas.SessionCreate,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    session = InterviewSession(user_id=user.id, topic=_canonical_topic(body.topic))
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


@router.get("/sessions", response_model=list[schemas.SessionOut])
def list_sessions(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    return db.scalars(
        select(InterviewSession)
        .where(InterviewSession.user_id == user.id)
        .order_by(InterviewSession.id.desc())
    ).all()


@router.get("/sessions/{session_id}", response_model=schemas.SessionDetail)
def get_session(
    session_id: int,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    return get_owned_session(db, session_id, user)


@router.get("/sessions/{session_id}/next-question", response_model=Question)
def next_question(
    session_id: int,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
) -> Question:
    """The next question in this session's topic that you haven't answered yet."""
    session = get_owned_session(db, session_id, user)
    answered = {a.question_id for a in session.answers}
    for question in load_questions():
        if question.topic.lower() == session.topic.lower() and question.id not in answered:
            return question
    raise HTTPException(status_code=404, detail="No unanswered questions left in this topic")


@router.post(
    "/sessions/{session_id}/answers",
    response_model=schemas.AnswerOut,
    status_code=201,
)
def submit_answer(
    session_id: int,
    body: schemas.AnswerIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
    scorer: Callable[[str, str], Scoring] = Depends(get_scorer),
):
    session = get_owned_session(db, session_id, user)
    question = get_question(body.question_id)
    if question is None:
        raise HTTPException(status_code=404, detail="Question not found")
    return _save_answer(db, user, session, question, body.answer, scorer)


@router.post(
    "/sessions/{session_id}/voice-answer",
    response_model=schemas.AnswerOut,
    status_code=201,
)
def voice_answer(
    session_id: int,
    question_id: str = Form(...),
    audio: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
    scorer: Callable[[str, str], Scoring] = Depends(get_scorer),
):
    """Accepts a recording, turns it into text, then scores it like a typed answer."""
    session = get_owned_session(db, session_id, user)
    question = get_question(question_id)
    if question is None:
        raise HTTPException(status_code=404, detail="Question not found")

    suffix = os.path.splitext(audio.filename or "")[1] or ".webm"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(audio.file.read())
        path = tmp.name
    try:
        text = transcribe(path)
    except VoiceError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        os.remove(path)

    if not text:
        raise HTTPException(status_code=422, detail="No speech was heard in the recording")
    return _save_answer(db, user, session, question, text, scorer)


# --- progress and dashboard --------------------------------------------------

@router.get("/progress")
def progress(
    today: date | None = None,
    timezone_name: str = Query("UTC", alias="timezone"),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    """Your averages per topic, weak spots and practice streak."""
    try:
        timezone_for_name(timezone_name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return build_progress(db, user, today=today, timezone_name=timezone_name)


@router.get("/dashboard")
def dashboard(
    today: date | None = None,
    timezone_name: str = Query("UTC", alias="timezone"),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    """Everything the home screen needs in one call."""
    try:
        local_timezone = timezone_for_name(timezone_name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    today = today or datetime.now(local_timezone).date()
    open_jobs = db.scalar(
        select(func.count(JobApplication.id)).where(
            JobApplication.user_id == user.id,
            JobApplication.status.in_(OPEN_JOB_STATUSES),
        )
    ) or 0
    tasks_today = db.scalars(
        select(PlanTask)
        .where(
            PlanTask.user_id == user.id,
            PlanTask.day == today.isoformat(),
            PlanTask.done.is_(False),
        )
        .order_by(PlanTask.id)
    ).all()
    recent = db.scalars(
        select(InterviewSession)
        .where(InterviewSession.user_id == user.id)
        .order_by(InterviewSession.id.desc())
        .limit(3)
    ).all()
    return {
        "progress": build_progress(db, user, today=today, timezone_name=timezone_name),
        "open_jobs": open_jobs,
        "tasks_today": [schemas.PlanTaskOut.model_validate(t).model_dump() for t in tasks_today],
        "recent_sessions": [schemas.SessionOut.model_validate(s).model_dump() for s in recent],
        "plan": user.plan,
    }


# --- job applications --------------------------------------------------------

@router.post("/jobs", response_model=schemas.JobOut, status_code=201)
def create_job(
    body: schemas.JobIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    if body.status not in JOB_STATUSES:
        raise HTTPException(status_code=400, detail=f"Status must be one of: {', '.join(sorted(JOB_STATUSES))}")
    job = JobApplication(
        user_id=user.id,
        company=body.company,
        role=body.role,
        status=body.status,
        match_score=body.match_score,
        applied_at=utcnow() if body.status == "applied" else None,
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


@router.get("/jobs", response_model=list[schemas.JobOut])
def list_jobs(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    return db.scalars(
        select(JobApplication)
        .where(JobApplication.user_id == user.id)
        .order_by(JobApplication.id.desc())
    ).all()


@router.patch("/jobs/{job_id}", response_model=schemas.JobOut)
def update_job(
    job_id: int,
    body: schemas.JobStatusIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    if body.status not in JOB_STATUSES:
        raise HTTPException(status_code=400, detail=f"Status must be one of: {', '.join(sorted(JOB_STATUSES))}")
    job = _owned(db, JobApplication, job_id, user)
    if body.status == "applied" and job.applied_at is None:
        job.applied_at = utcnow()
    if "interview_at" in body.model_fields_set:
        job.interview_at = body.interview_at
    job.status = body.status
    job.updated_at = utcnow()
    db.commit()
    db.refresh(job)
    return job


@router.delete("/jobs/{job_id}", status_code=204)
def delete_job(
    job_id: int,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    job = _owned(db, JobApplication, job_id, user)
    db.delete(job)
    db.commit()
    return Response(status_code=204)


# --- study plan -------------------------------------------------------------

@router.post("/plan/tasks", response_model=schemas.PlanTaskOut, status_code=201)
def create_task(
    body: schemas.PlanTaskIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    task = PlanTask(user_id=user.id, day=body.day, text=body.text, done=False)
    db.add(task)
    db.commit()
    db.refresh(task)
    return task


@router.get("/plan", response_model=list[schemas.PlanTaskOut])
def list_tasks(
    day: str | None = None,
    include_archived: bool = False,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    query = select(PlanTask).where(PlanTask.user_id == user.id)
    if not include_archived:
        query = query.where(PlanTask.archived.is_(False))
    if day:
        query = query.where(PlanTask.day == day)
    return db.scalars(query.order_by(PlanTask.day, PlanTask.id)).all()


@router.patch("/plan/tasks/{task_id}", response_model=schemas.PlanTaskOut)
def update_task(
    task_id: int,
    body: schemas.PlanTaskUpdate,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    task = _owned(db, PlanTask, task_id, user)
    if not body.model_fields_set:
        raise HTTPException(status_code=422, detail="Provide a task change")
    if "done" in body.model_fields_set:
        was_done = task.done
        task.done = bool(body.done)
        if task.done and not was_done:
            task.completed_at = utcnow()
    if "day" in body.model_fields_set:
        task.day = body.day or task.day
    if "text" in body.model_fields_set:
        task.text = (body.text or task.text).strip()
    if "archived" in body.model_fields_set:
        task.archived = bool(body.archived)
        pending = [task.id]
        while pending:
            parent_id = pending.pop()
            children = db.scalars(
                select(PlanTask).where(
                    PlanTask.user_id == user.id,
                    PlanTask.parent_task_id == parent_id,
                    PlanTask.archived.is_(not task.archived),
                )
            ).all()
            for child in children:
                child.archived = task.archived
                pending.append(child.id)
    db.commit()
    db.refresh(task)
    return task


@router.delete("/plan/tasks/{task_id}", status_code=204)
def delete_task(
    task_id: int,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    task = _owned(db, PlanTask, task_id, user)
    pending = [task]
    while pending:
        current = pending.pop()
        current.archived = True
        pending.extend(db.scalars(
            select(PlanTask).where(
                PlanTask.user_id == user.id,
                PlanTask.parent_task_id == current.id,
                PlanTask.archived.is_(False),
            )
        ).all())
    db.commit()
    return Response(status_code=204)


# --- study partners ---------------------------------------------------------

@router.post("/partners", response_model=schemas.PartnerOut, status_code=201)
def request_partner(
    body: schemas.PartnerIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    """Looks for someone else waiting on the same topic. If found, you are matched; otherwise you wait."""
    topic = _canonical_topic(body.topic)
    waiting = db.scalar(
        select(PartnerRequest)
        .where(
            PartnerRequest.topic == topic,
            PartnerRequest.status == "open",
            PartnerRequest.user_id != user.id,
        )
        .order_by(PartnerRequest.id)
    )
    mine = PartnerRequest(user_id=user.id, topic=topic, status="open")
    db.add(mine)
    db.flush()  # gives 'mine' an id so the other request can point at it
    if waiting is not None:
        mine.status = "matched"
        mine.matched_with_id = waiting.id
        waiting.status = "matched"
        waiting.matched_with_id = mine.id
        their_conversations = select(ConversationMember.conversation_id).where(
            ConversationMember.user_id == waiting.user_id
        )
        shared_conversation = db.scalar(
            select(ConversationMember.conversation_id).where(
                ConversationMember.user_id == user.id,
                ConversationMember.conversation_id.in_(their_conversations),
            )
        )
        if shared_conversation is None:
            conversation = Conversation()
            db.add(conversation)
            db.flush()
            db.add_all(
                [
                    ConversationMember(conversation_id=conversation.id, user_id=user.id),
                    ConversationMember(conversation_id=conversation.id, user_id=waiting.user_id),
                ]
            )
    db.commit()
    db.refresh(mine)
    return mine


@router.get("/partners", response_model=list[schemas.PartnerOut])
def list_partner_requests(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    return db.scalars(
        select(PartnerRequest)
        .where(PartnerRequest.user_id == user.id)
        .order_by(PartnerRequest.id.desc())
    ).all()


# --- resume ------------------------------------------------------------------

@router.post("/resume", status_code=201)
def upload_resume(
    body: schemas.ResumeIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    try:
        count = store_resume(db, user.id, body.text)
    except LLMError as exc:
        raise HTTPException(status_code=503, detail=AI_DOWN) from exc
    return {"chunks": count}


@router.get("/resume")
def get_resume(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    chunks = db.scalars(
        select(ResumeChunk.text)
        .where(ResumeChunk.user_id == user.id)
        .order_by(ResumeChunk.id)
    ).all()
    return {"chunks": len(chunks), "text": "\n".join(chunks)}


@router.post("/resume/questions", response_model=schemas.QuestionsOut)
def resume_questions_endpoint(
    body: schemas.ResumeQuestionsIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    try:
        questions = resume_questions(db, user.id, body.topic)
    except LLMError as exc:
        raise HTTPException(status_code=503, detail=AI_DOWN) from exc
    if not questions:
        raise HTTPException(status_code=404, detail="Upload a resume first")
    return schemas.QuestionsOut(questions=questions)


# --- chat with memory --------------------------------------------------------

def _coach_context(db: DBSession, user: User) -> str:
    progress_data = build_progress(db, user)
    averages = ", ".join(f"{t['topic']} {t['average']}" for t in progress_data["topics"]) or "none yet"
    parts = [
        f"weak topics: {', '.join(progress_data['weak_topics']) or 'none yet'}",
        f"average scores: {averages}",
        f"practice streak: {progress_data['streak_days']} days",
    ]
    # What the user told the app about themselves (skills, projects, resume details).
    about = profile_summary(db, user.id).replace("\n", " | ")
    if about:
        parts.append(f"the user's profile: {about[:1500]}")
    # The resume uploaded in the Resume lab. The AI reads it here, so it doesn't ask for an upload again.
    resume = "\n".join(
        db.scalars(
            select(ResumeChunk.text).where(ResumeChunk.user_id == user.id).order_by(ResumeChunk.id)
        ).all()
    ).strip()
    if resume:
        parts.append(
            "the user's uploaded resume (it is already uploaded, never ask them to upload it again): "
            + resume[:4000].replace("\n", " | ")
        )
    # Coding and aptitude practice: what they solved and what they got wrong.
    practice = practice_context(db, user)
    if practice:
        parts.append(f"practice results: {practice}")
    # Schedule tasks not yet done, including overdue ones.
    pending = db.scalars(
        select(PlanTask).where(PlanTask.user_id == user.id, PlanTask.done.is_(False)).order_by(PlanTask.day).limit(8)
    ).all()
    if pending:
        today = date.today().isoformat()
        items = "; ".join(f"{t.day}{' (overdue)' if t.day < today else ''}: {t.text}" for t in pending)
        parts.append(
            f"pending schedule tasks: {items}. If it fits the conversation, briefly remind the user of these, "
            "and don't repeat a reminder that was already given in this chat"
        )
    if user.chat_summary:
        parts.append(f"earlier conversation summary: {user.chat_summary}")
    return "; ".join(parts)


@router.get("/chat/history", response_model=list[schemas.ChatTurnOut])
def chat_history(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    return db.scalars(
        select(ChatTurn).where(ChatTurn.user_id == user.id).order_by(ChatTurn.id)
    ).all()


@router.post("/chat", response_model=schemas.ChatOut)
def chat(
    body: schemas.ChatIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
    reply_fn: Callable[[list[dict], str], str] = Depends(get_chat),
    summarize_fn: Callable[[str, str], str] = Depends(get_summarizer),
):
    """
    Keeps the conversation saved. When it gets long, older messages are summarised
    and removed, so a 2-3 hour chat keeps its context without sending everything every time.
    """
    turns = list(db.scalars(select(ChatTurn).where(ChatTurn.user_id == user.id).order_by(ChatTurn.id)).all())

    if len(turns) > SUMMARY_TRIGGER:
        old, turns = turns[:-RECENT_TURNS], turns[-RECENT_TURNS:]
        transcript = "\n".join(f"{t.role}: {t.content}" for t in old)
        try:
            user.chat_summary = summarize_fn(user.chat_summary, transcript)
            for turn in old:
                db.delete(turn)
        except LLMError:
            turns = old + turns  # summary failed: keep everything, try again next time

    messages = [{"role": t.role, "content": t.content} for t in turns]
    messages.append({"role": "user", "content": body.message})
    try:
        reply = reply_fn(messages, _coach_context(db, user))
    except LLMError as exc:
        db.rollback()
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    db.add(ChatTurn(user_id=user.id, role="user", content=body.message))
    db.add(ChatTurn(user_id=user.id, role="assistant", content=reply))
    db.commit()
    return schemas.ChatOut(reply=reply)


# --- plan (placeholder for payments) -----------------------------------------
# Payments are not connected yet. Users start on the free plan; the limit above applies.
