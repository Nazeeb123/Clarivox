import atexit
import os
import tempfile
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import httpx

_TEST_DB_DIRECTORY = tempfile.TemporaryDirectory(prefix="clarivox-tests-")
DB_FILE = Path(_TEST_DB_DIRECTORY.name) / "test_interview.db"
os.environ["IC_DATABASE_URL"] = f"sqlite:///{DB_FILE.as_posix()}"

from fastapi.testclient import TestClient  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

from app import challenges as challenge_routes, coding as coding_module, insights as insights_routes, interview as interview_routes, resume, routes  # noqa: E402
from app.coding import load_problems  # noqa: E402
from app.db import SessionLocal, engine  # noqa: E402
from app.llm import LLMError, Scoring  # noqa: E402
_alembic_config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
command.upgrade(_alembic_config, "head")

from app.main import app  # noqa: E402
from app.models import Answer, DailyPlanRecord, InterviewSession, MockInterviewResult, PlanTask, PracticeActivity, ResumeChunk, User  # noqa: E402
from app.profile_extra import UserProfile, UserSettings  # noqa: E402
from app.progress import build_progress, longest_streak_days, streak_days, streak_notice  # noqa: E402
from app.practice import PracticeAttempt, PracticeAttemptEvent, _oa_bank, record_attempt  # noqa: E402
from app.questions import Question  # noqa: E402
from app.routes import get_chat, get_scorer, get_summarizer  # noqa: E402
from app.voice import VoiceError  # noqa: E402
from app.config import settings  # noqa: E402


def _cleanup_test_database() -> None:
    engine.dispose()
    _TEST_DB_DIRECTORY.cleanup()


atexit.register(_cleanup_test_database)


PASSWORD = "correct-horse-battery"


def fake_scorer(question: str, answer: str) -> Scoring:
    return Scoring(
        score=7, feedback="Clear structure.", follow_up="What is the worst case?"
    )


def broken_scorer(question: str, answer: str) -> Scoring:
    raise LLMError("Gemini and OpenRouter are unavailable")


def fake_chat(messages: list[dict], context: str) -> str:
    return "Good question. Try explaining it step by step."


def fake_summary(previous: str, transcript: str) -> str:
    return "fake summary"


app.dependency_overrides[get_scorer] = lambda: fake_scorer
client = TestClient(app)


def new_email() -> str:
    return f"user-{uuid.uuid4().hex[:8]}@example.com"


def login_headers() -> dict:
    """Creates a fresh account, logs in, and returns the auth header."""
    email = new_email()
    client.post("/api/auth/signup", json={"email": email, "password": PASSWORD})
    token = client.post(
        "/api/auth/login", json={"email": email, "password": PASSWORD}
    ).json()
    return {"Authorization": f"Bearer {token['access_token']}"}


def new_session(headers: dict, topic: str = "DSA") -> dict:
    return client.post("/api/sessions", json={"topic": topic}, headers=headers).json()


def answer(headers: dict, session_id: int, question_id: str = "dsa-1"):
    return client.post(
        f"/api/sessions/{session_id}/answers",
        json={"question_id": question_id, "answer": "My answer."},
        headers=headers,
    )


def test_code_execution_endpoints_are_disabled_by_default(monkeypatch):
    monkeypatch.setattr(settings, "app_environment", "development")
    monkeypatch.setattr(settings, "code_execution_enabled", False)
    headers = login_headers()
    problem_id = client.get("/api/problems", headers=headers).json()[0]["id"]
    body = {"code": "def solve():\n    return 1", "language": "python"}

    problems_run = client.post(f"/api/problems/{problem_id}/run", json=body, headers=headers)
    tracked_run = client.post(f"/api/practice/code/{problem_id}/run", json=body, headers=headers)

    assert problems_run.status_code == 503
    assert tracked_run.status_code == 503
    assert "isolated judge" in problems_run.json()["detail"]


def test_tracked_code_run_accepts_cpp_and_records_result(monkeypatch):
    monkeypatch.setattr(settings, "app_environment", "development")
    monkeypatch.setattr(settings, "code_execution_enabled", True)
    monkeypatch.setattr(
        coding_module,
        "load_problems",
        lambda: {
            "cpp-test": {
                "id": "cpp-test",
                "title": "C++ test",
                "difficulty": "Easy",
            }
        },
    )

    def fake_run_code(problem: dict, code: str, language: str) -> dict:
        assert language == "cpp"
        return {"status": "Wrong Answer", "passed": 0, "total": 1, "tests": []}

    monkeypatch.setattr(coding_module, "run_code", fake_run_code)
    headers = login_headers()

    response = client.post(
        "/api/practice/code/cpp-test/run",
        json={"code": "class Solution {};", "language": "cpp"},
        headers=headers,
    )

    assert response.status_code == 200
    assert response.json()["status"] == "Wrong Answer"
    assert client.get("/api/practice/code/status", headers=headers).json()["cpp-test"] == {
        "solved": False,
        "wrong": True,
    }


# --- basics ---------------------------------------------------------------


def test_health():
    assert client.get("/health").json() == {"status": "ok", "database": "ok"}


def test_topics_include_dsa_and_ai():
    topics = client.get("/api/topics").json()
    assert "DSA" in topics
    assert "AI" in topics


def test_questions_filter_by_topic():
    items = client.get("/api/questions", params={"topic": "dsa"}).json()
    assert len(items) >= 5
    assert all(item["topic"] == "DSA" for item in items)


# --- accounts -------------------------------------------------------------


def test_signup_login_and_me():
    email = new_email()
    signup = client.post(
        "/api/auth/signup", json={"email": email, "password": PASSWORD}
    )
    assert signup.status_code == 201

    token = client.post(
        "/api/auth/login", json={"email": email, "password": PASSWORD}
    ).json()
    me = client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {token['access_token']}"}
    )
    assert me.json()["email"] == email


def test_duplicate_signup_is_rejected():
    email = new_email()
    client.post("/api/auth/signup", json={"email": email, "password": PASSWORD})
    again = client.post("/api/auth/signup", json={"email": email, "password": PASSWORD})
    assert again.status_code == 409


def test_wrong_password_is_rejected():
    email = new_email()
    client.post("/api/auth/signup", json={"email": email, "password": PASSWORD})
    resp = client.post(
        "/api/auth/login", json={"email": email, "password": "wrong-password"}
    )
    assert resp.status_code == 401


def test_account_shows_free_plan():
    account = client.get("/api/account", headers=login_headers()).json()
    assert account["plan"] == "free"
    assert account["daily_free_answers"] == routes.FREE_DAILY_ANSWERS


def test_account_settings_save_profile_and_contact_fields():
    headers = login_headers()
    settings = client.get("/api/profile/settings", headers=headers).json()
    settings.update(
        {
            "email": "  Updated.User@Example.com ",
            "full_name": "Updated User",
            "college": "Example University",
            "degree": "B.Tech, Computer Science",
            "graduation_year": "2027",
            "phone": "+1 555 123 4567",
            "career_status": "Student",
        }
    )

    saved = client.patch("/api/profile/settings", json=settings, headers=headers)
    assert saved.status_code == 200
    assert saved.json()["email"] == "updated.user@example.com"

    current = client.get("/api/profile/settings", headers=headers).json()
    assert current["email"] == "updated.user@example.com"
    assert current["phone"] == "+1 555 123 4567"
    assert current["full_name"] == "Updated User"
    assert current["career_status"] == "Student"


def test_interview_preferences_are_saved_and_validated():
    headers = login_headers()
    initial = client.get("/api/profile/preferences", headers=headers)
    assert initial.status_code == 200
    preferences = initial.json()
    assert preferences["interview_duration_minutes"] == 30

    preferences["interview_duration_minutes"] = 45
    preferences["feedback_detail"] = "comprehensive"
    saved = client.patch("/api/profile/preferences", json=preferences, headers=headers)
    assert saved.status_code == 200
    assert saved.json()["interview_duration_minutes"] == 45

    current = client.get("/api/profile/preferences", headers=headers).json()
    assert current["interview_duration_minutes"] == 45
    assert current["feedback_detail"] == "comprehensive"

    preferences["interview_duration_minutes"] = 20
    invalid = client.patch("/api/profile/preferences", json=preferences, headers=headers)
    assert invalid.status_code == 422


def test_account_avatar_can_be_removed_without_changing_other_settings():
    headers = login_headers()
    account_id = client.get("/api/account", headers=headers).json()["id"]
    with SessionLocal() as db:
        db.add(
            UserSettings(
                user_id=account_id,
                phone="555-0100",
                career_status="Experienced",
                avatar_data="saved-avatar",
            )
        )
        db.commit()

    removed = client.delete("/api/profile/settings/avatar", headers=headers)
    assert removed.status_code == 200
    settings = client.get("/api/profile/settings", headers=headers).json()
    assert settings["avatar_data"] == ""
    assert settings["phone"] == "555-0100"
    assert settings["career_status"] == "Experienced"


def test_account_settings_reject_duplicate_email():
    headers = login_headers()
    other_headers = login_headers()
    settings = client.get("/api/profile/settings", headers=headers).json()
    settings["email"] = client.get("/api/profile/settings", headers=other_headers).json()["email"]

    response = client.patch("/api/profile/settings", json=settings, headers=headers)
    assert response.status_code == 409


def test_password_can_be_changed_and_validated():
    headers = login_headers()
    response = client.patch(
        "/api/profile/password",
        json={"current_password": PASSWORD, "new_password": "new-strong-password"},
        headers=headers,
    )
    assert response.status_code == 200

    assert client.post(
        "/api/auth/login",
        json={"email": client.get("/api/account", headers=headers).json()["email"], "password": PASSWORD},
    ).status_code == 401
    assert client.post(
        "/api/auth/login",
        json={
            "email": client.get("/api/account", headers=headers).json()["email"],
            "password": "new-strong-password",
        },
    ).status_code == 200


def test_account_deletion_requires_password_and_removes_user_data():
    headers = login_headers()
    account_id = client.get("/api/auth/me", headers=headers).json()["id"]
    with SessionLocal() as db:
        session = InterviewSession(user_id=account_id, topic="Test")
        db.add(session)
        db.flush()
        answer_row = Answer(
            session_id=session.id,
            question_id="test-1",
            question="Test question?",
            answer="Test answer",
            score=5,
            feedback="Test feedback",
            follow_up="Test follow-up",
        )
        db.add(answer_row)
        db.commit()
        session_id = session.id
        answer_id = answer_row.id

    rejected = client.request(
        "DELETE",
        "/api/profile/account",
        json={"current_password": "wrong-password", "confirmation": "DELETE"},
        headers=headers,
    )
    assert rejected.status_code == 400
    assert client.get("/api/account", headers=headers).status_code == 200

    deleted = client.request(
        "DELETE",
        "/api/profile/account",
        json={"current_password": PASSWORD, "confirmation": "DELETE"},
        headers=headers,
    )
    assert deleted.status_code == 200
    assert client.get("/api/account", headers=headers).status_code == 401

    with SessionLocal() as db:
        assert db.get(User, account_id) is None
        assert db.get(InterviewSession, session_id) is None
        assert db.get(Answer, answer_id) is None


def test_sessions_require_login():
    resp = client.post("/api/sessions", json={"topic": "DSA"})
    assert resp.status_code == 401


# --- sessions and answers --------------------------------------------------


def test_unknown_topic_is_rejected():
    resp = client.post(
        "/api/sessions", json={"topic": "Cooking"}, headers=login_headers()
    )
    assert resp.status_code == 400


def test_session_and_answer_flow():
    headers = login_headers()
    session = new_session(headers)

    resp = answer(headers, session["id"])
    assert resp.status_code == 201
    assert resp.json()["score"] == 7

    detail = client.get(f"/api/sessions/{session['id']}", headers=headers).json()
    assert detail["topic"] == "DSA"
    assert len(detail["answers"]) == 1

    history = client.get("/api/sessions", headers=headers).json()
    assert len(history) == 1


def test_next_question_skips_answered_ones():
    headers = login_headers()
    session = new_session(headers)
    first = client.get(
        f"/api/sessions/{session['id']}/next-question", headers=headers
    ).json()

    answer(headers, session["id"], first["id"])
    second = client.get(
        f"/api/sessions/{session['id']}/next-question", headers=headers
    ).json()
    assert second["id"] != first["id"]
    assert second["topic"] == "DSA"


def test_users_cannot_see_each_others_sessions():
    alice = login_headers()
    bob = login_headers()
    session = new_session(alice)

    resp = client.get(f"/api/sessions/{session['id']}", headers=bob)
    assert resp.status_code == 404


def test_unknown_question_returns_404():
    headers = login_headers()
    session = new_session(headers)
    resp = answer(headers, session["id"], "nope")
    assert resp.status_code == 404


def test_ai_providers_unavailable_returns_503(monkeypatch):
    monkeypatch.setattr(routes, "topic_names", lambda: ["DSA"])
    monkeypatch.setattr(
        routes,
        "get_question",
        lambda question_id: Question(id=question_id, topic="DSA", text="Test question"),
    )
    headers = login_headers()
    session = new_session(headers)

    app.dependency_overrides[get_scorer] = lambda: broken_scorer
    try:
        assert answer(headers, session["id"], "dsa-2").status_code == 503
    finally:
        app.dependency_overrides[get_scorer] = lambda: fake_scorer


def test_free_daily_limit_returns_429(monkeypatch):
    monkeypatch.setattr(routes, "FREE_DAILY_ANSWERS", 1)
    headers = login_headers()
    session = new_session(headers)
    assert answer(headers, session["id"], "dsa-1").status_code == 201
    assert answer(headers, session["id"], "dsa-2").status_code == 429


def test_voice_answer_is_transcribed_and_scored(monkeypatch):
    monkeypatch.setattr(
        routes, "transcribe", lambda path: "Use chaining with linked lists."
    )
    headers = login_headers()
    session = new_session(headers)

    resp = client.post(
        f"/api/sessions/{session['id']}/voice-answer",
        data={"question_id": "dsa-1"},
        files={"audio": ("answer.webm", b"fake-audio", "audio/webm")},
        headers=headers,
    )
    assert resp.status_code == 201
    assert resp.json()["answer"] == "Use chaining with linked lists."


def test_voice_error_returns_503(monkeypatch):
    def broken(path: str) -> str:
        raise VoiceError("Voice needs faster-whisper.")

    monkeypatch.setattr(routes, "transcribe", broken)
    headers = login_headers()
    session = new_session(headers)

    resp = client.post(
        f"/api/sessions/{session['id']}/voice-answer",
        data={"question_id": "dsa-1"},
        files={"audio": ("answer.webm", b"fake-audio", "audio/webm")},
        headers=headers,
    )
    assert resp.status_code == 503


def test_interview_feedback_returns_bounded_score(monkeypatch):
    seen = {}

    def fake_chat(messages, json_mode=False, options=None, max_output_tokens=None, response_schema=None):
        seen["transcript"] = messages[-1]["content"]
        seen["max_output_tokens"] = max_output_tokens
        seen["response_schema"] = response_schema
        return '```json\n{"score":8,"summary":"Clear answers.","strengths":["Good structure"],"improvements":["Add examples"]}\n```'

    monkeypatch.setattr(interview_routes, "_chat", fake_chat)
    transcript = [
        {"role": "user", "content": "Answer " + str(index) + " " + ("x" * 3900)}
        for index in range(4)
    ]
    headers = login_headers()
    response = client.post(
        "/api/interview/feedback",
        headers=headers,
        json={"topics": ["DSA"], "transcript": transcript},
    )

    assert response.status_code == 200
    assert response.json()["score"] == 8
    assert len(seen["transcript"]) == 12000
    assert seen["max_output_tokens"] == 512
    assert seen["response_schema"]["required"] == [
        "score",
        "summary",
        "strengths",
        "improvements",
    ]
    progress = client.get("/api/progress", headers=headers).json()
    assert progress["total_answers"] == 0
    assert progress["mock_interviews"] == 1
    assert progress["topics"] == [{"topic": "DSA", "answers": 1, "average": 8.0}]
    assert progress["recent_scores"] == [8]
    overview = client.get("/api/progress/overview", headers=headers).json()
    assert overview["readiness"] == 80
    assert overview["interview"]["mock_interviews"] == 1
    other_user_progress = client.get("/api/progress", headers=login_headers()).json()
    assert other_user_progress["mock_interviews"] == 0
    assert other_user_progress["topics"] == []


def test_interview_feedback_shows_provider_failure(monkeypatch):
    def unavailable(*args, **kwargs):
        raise interview_routes.LLMError(
            "Gemini could not complete the request; configure OpenRouter fallback."
        )

    monkeypatch.setattr(interview_routes, "_chat", unavailable)
    response = client.post(
        "/api/interview/feedback",
        headers=login_headers(),
        json={
            "topics": ["DSA"],
            "transcript": [{"role": "user", "content": "The OS manages resources."}],
        },
    )

    assert response.status_code == 503
    assert "configure OpenRouter fallback" in response.json()["detail"]


def test_gemini_feedback_falls_back_after_bounded_model_attempts(monkeypatch):
    gemini = insights_routes.gemini_client
    attempts = []
    monkeypatch.setattr(gemini, "_spend", lambda: True)
    monkeypatch.setattr(gemini, "_models", lambda: ["model-a", "model-b", "model-c"])
    monkeypatch.setattr(
        gemini,
        "_post",
        lambda model, payload: attempts.append(model) or httpx.Response(429, json={"error": {"message": "quota"}}),
    )
    monkeypatch.setattr(gemini.openrouter_client, "enabled", lambda: True)
    monkeypatch.setattr(
        gemini.openrouter_client,
        "complete",
        lambda messages, json_mode, max_tokens=None: '{"score":8}',
    )

    result = gemini.generate_json("Score this interview.", {"type": "object"})

    assert result == {"score": 8}
    assert attempts == ["model-a", "model-b"]


def test_chat_uses_openrouter_when_gemini_is_not_configured(monkeypatch):
    from app import llm

    monkeypatch.setattr(llm.gemini_client, "enabled", lambda: False)
    monkeypatch.setattr(llm.openrouter_client, "enabled", lambda: True)
    monkeypatch.setattr(
        llm.openrouter_client,
        "complete",
        lambda messages, json_mode=False, max_tokens=None: "OpenRouter response",
    )

    assert llm.complete_chat([{"role": "user", "content": "Hello"}]) == "OpenRouter response"


def test_job_and_resume_generation_use_shared_provider_path(monkeypatch):
    from app import jobs_extra, resume_builder

    calls = []

    def fake_complete(messages, json_mode=False):
        calls.append((messages, json_mode))
        return '{"match": 90}' if json_mode else "A useful response."

    monkeypatch.setattr(jobs_extra, "complete_chat", fake_complete)
    monkeypatch.setattr(resume_builder, "complete_chat", fake_complete)

    assert jobs_extra._ask_text([{"role": "user", "content": "Coach me"}]) == "A useful response."
    assert jobs_extra._ask_json("Return JSON.") == {"match": 90}
    assert resume_builder._ask_plain("Rewrite this section.") == "A useful response."
    assert [json_mode for _, json_mode in calls] == [False, True, False]


def test_gemini_timeout_is_reported_distinctly(monkeypatch):
    gemini = insights_routes.gemini_client

    def timeout(*args, **kwargs):
        raise httpx.ReadTimeout("request timed out")

    monkeypatch.setattr(gemini.httpx, "post", timeout)
    try:
        gemini._post("model-a", {})
    except gemini.GeminiError as exc:
        assert "did not respond within 15 seconds" in str(exc)
    else:
        raise AssertionError("Expected Gemini timeout to raise GeminiError.")


# --- progress and dashboard -------------------------------------------------


def test_progress_counts_answers():
    headers = login_headers()
    session = new_session(headers)
    answer(headers, session["id"], "dsa-1")

    progress = client.get("/api/progress", headers=headers).json()
    assert progress["total_answers"] == 1
    assert progress["topics"][0]["topic"] == "DSA"
    assert progress["topics"][0]["average"] == 7.0


def test_dashboard_returns_all_parts():
    dash = client.get("/api/dashboard", headers=login_headers()).json()
    for key in ("progress", "open_jobs", "tasks_today", "recent_sessions", "plan"):
        assert key in dash


def test_progress_includes_practice_calendar_and_longest_streak():
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    today = date.today()
    db = SessionLocal()
    try:
        db.add_all(
            PracticeActivity(user_id=user_id, activity_type="practice", day=today - timedelta(days=offset))
            for offset in (0, 1, 2, 6)
        )
        db.commit()
        progress = build_progress(db, db.get(User, user_id), today=today)
    finally:
        db.close()

    assert progress["longest_streak_days"] == 3
    assert progress["weekly_active_days"] == 4
    assert len(progress["activity_calendar"]) == 28
    assert progress["activity_calendar"][-1] == {"day": today.isoformat(), "active": True}
    assert longest_streak_days({today - timedelta(days=2), today - timedelta(days=1), today}, today) == 3


def test_streak_uses_client_local_date_for_utc_practice_timestamp():
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    db = SessionLocal()
    try:
        db.add(
            PracticeAttempt(
                user_id=user_id,
                kind="code",
                item_id="timezone-test",
                title="Timezone test",
                difficulty="Easy",
                updated_at=datetime(2026, 11, 30, 20, 30, tzinfo=timezone.utc),
            )
        )
        db.commit()
        progress = build_progress(
            db,
            db.get(User, user_id),
            today=date(2026, 12, 1),
            timezone_name="Asia/Kolkata",
        )
    finally:
        db.close()

    assert progress["streak_days"] == 1
    assert progress["activity_calendar"][-1] == {"day": "2026-12-01", "active": True}
    dashboard = client.get(
        "/api/dashboard?today=2026-12-01&timezone=Asia/Kolkata",
        headers=headers,
    )
    assert dashboard.status_code == 200
    assert dashboard.json()["progress"]["activity_calendar"][-1] == {
        "day": "2026-12-01",
        "active": True,
    }


def test_practice_summary_reports_weekly_activity_and_subject_results():
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    code = next(iter(load_problems().values()))
    bank = _oa_bank()
    dbms = next(item for item in bank.values() if item.get("section") == "dbms")
    aptitude = next(item for item in bank.values() if item.get("section") == "aptitude")

    db = SessionLocal()
    try:
        user = db.get(User, user_id)
        record_attempt(db, user, "code", code["id"], code["title"], code["difficulty"], False)
        record_attempt(db, user, "oa", dbms["id"], dbms["question"][:200], dbms.get("difficulty", ""), False)
        record_attempt(db, user, "oa", aptitude["id"], aptitude["question"][:200], aptitude.get("difficulty", ""), True)
    finally:
        db.close()

    summary = client.get("/api/practice/summary", headers=headers).json()
    assert summary["code"]["attempted"] == 1
    assert summary["code"]["wrong"] == 1
    assert sum(day["attempts"] for day in summary["weekly_code_activity"]) == 1
    assert summary["recent_code"][0]["title"] == code["title"]
    assert summary["fundamentals"]["by_section"]["dbms"]["attempted"] == 1
    aptitude_topic = aptitude["topic"]
    topic_stats = next(row for row in summary["oa"]["by_topic"] if row["topic"] == aptitude_topic)
    assert topic_stats["correct"] == 1
    assert topic_stats["accuracy"] == 100


def test_daily_plan_requires_real_goals_or_practice():
    response = client.post("/api/progress/daily-plan", headers=login_headers())

    assert response.status_code == 200
    assert response.json()["recommendations"] == []
    assert "target role" in response.json()["message"]


def test_daily_plan_uses_openrouter_when_gemini_is_not_configured(monkeypatch):
    monkeypatch.setattr(insights_routes.gemini_client, "enabled", lambda: False)
    monkeypatch.setattr(insights_routes.openrouter_client, "enabled", lambda: True)
    monkeypatch.setattr(
        insights_routes.openrouter_client,
        "complete",
        lambda messages, json_mode: '{"status":"ok"}',
    )

    result = insights_routes._generate_daily_plan_json("Return status.", {"type": "object"})

    assert result == {"status": "ok"}


def test_daily_plan_uses_only_available_fundamentals(monkeypatch):
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    db = SessionLocal()
    try:
        db.add(UserProfile(user_id=user_id, target_roles="Backend Engineer", skills="Java"))
        db.commit()
    finally:
        db.close()

    monkeypatch.setattr(
        insights_routes.gemini_client,
        "generate_json",
        lambda prompt, schema: {
            "recommendations": [
                {
                    "area": "fundamentals",
                    "topic": "DBMS",
                    "title": "Review database normalization.",
                    "reason": "Your backend goal includes data-focused work.",
                }
            ]
        },
    )
    response = client.post("/api/progress/daily-plan", headers=headers)

    assert response.status_code == 200
    recommendation = response.json()["recommendations"][0]
    assert recommendation["topic"] == "DBMS"
    assert recommendation["section"] == "dbms"


def test_daily_plan_rejects_topics_not_in_the_practice_catalog(monkeypatch):
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    db = SessionLocal()
    try:
        db.add(UserProfile(user_id=user_id, target_roles="Backend Engineer"))
        db.commit()
    finally:
        db.close()

    monkeypatch.setattr(
        insights_routes.gemini_client,
        "generate_json",
        lambda prompt, schema: {
            "recommendations": [
                {
                    "area": "fundamentals",
                    "topic": "Invented topic",
                    "title": "Practice an invented topic.",
                    "reason": "This topic is not in the practice catalog.",
                }
            ]
        },
    )
    response = client.post("/api/progress/daily-plan", headers=headers)

    assert response.status_code == 502


def test_daily_plan_retries_when_ai_returns_an_unavailable_topic(monkeypatch):
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    db = SessionLocal()
    try:
        db.add(UserProfile(user_id=user_id, target_roles="Backend Engineer"))
        db.commit()
    finally:
        db.close()

    prompts = []

    def fake_cloud_json(prompt, schema):
        prompts.append(prompt)
        topic = "Invented topic" if len(prompts) == 1 else "DBMS"
        return {
            "recommendations": [{
                "area": "fundamentals",
                "topic": topic,
                "title": "Review database normalization.",
                "reason": "A backend role can involve relational data.",
            }]
        }

    monkeypatch.setattr(insights_routes.gemini_client, "generate_json", fake_cloud_json)
    response = client.post("/api/progress/daily-plan", headers=headers)

    assert response.status_code == 200
    assert response.json()["recommendations"][0]["topic"] == "DBMS"
    assert len(prompts) == 2
    assert "not available in area" in prompts[1]


def test_daily_plan_is_resume_aware_persisted_and_rotates(monkeypatch):
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    coding_topic = str(next(iter(load_problems().values()))["topic"])
    db = SessionLocal()
    try:
        db.add(UserProfile(user_id=user_id, target_roles="Backend Engineer", skills="Python"))
        db.add(ResumeChunk(
            user_id=user_id,
            text="Built a Python API for a course project and improved its database query performance.",
            embedding=[],
        ))
        db.commit()
    finally:
        db.close()

    prompts = []
    generated = [
        {
            "recommendations": [{
                "area": "fundamentals",
                "topic": "DBMS",
                "title": "Review indexing for the database in your API project.",
                "reason": "Your resume describes a Python API with database performance work.",
            }]
        },
        {
            "recommendations": [{
                "area": "coding",
                "topic": coding_topic,
                "title": f"Solve a {coding_topic} problem using Python.",
                "reason": "Your resume lists Python project experience.",
            }]
        },
        {
            "recommendations": [
                {
                    "area": "fundamentals",
                    "topic": "DBMS",
                    "title": "Review transaction isolation with your API project in mind.",
                    "reason": "Your resume includes a database-backed API project.",
                },
                {
                    "area": "coding",
                    "topic": coding_topic,
                    "title": f"Solve a second {coding_topic} problem in Python.",
                    "reason": "Your resume lists Python project experience.",
                },
            ]
        },
    ]

    def fake_cloud_json(prompt, schema):
        prompts.append(prompt)
        return generated[len(prompts) - 1]

    monkeypatch.setattr(insights_routes.gemini_client, "generate_json", fake_cloud_json)
    day_one = {"day": "2026-12-01", "timezone": "Asia/Kolkata"}

    first = client.post("/api/progress/daily-plan", headers=headers, json=day_one)
    assert first.status_code == 200
    assert "resume_skill_tags" in prompts[0]
    assert "Python" in prompts[0]
    assert "Built a Python API for a course project" not in prompts[0]

    cached = client.post("/api/progress/daily-plan", headers=headers, json=day_one)
    assert cached.status_code == 200
    assert cached.json() == first.json()
    assert len(prompts) == 1

    refreshed = client.post(
        "/api/progress/daily-plan",
        headers=headers,
        json={**day_one, "force_refresh": True},
    )
    assert refreshed.status_code == 200
    assert len(prompts) == 2
    assert "DBMS" in prompts[1]

    next_day = client.post(
        "/api/progress/daily-plan",
        headers=headers,
        json={"day": "2026-12-02", "timezone": "Asia/Kolkata"},
    )
    assert next_day.status_code == 200
    assert len(prompts) == 3
    assert "2026-12-01" in prompts[2]
    assert any(
        item["topic"] == coding_topic
        for item in next_day.json()["recommendations"]
    )
    assert any(
        item["topic"] == "DBMS"
        for item in next_day.json()["recommendations"]
    )

    db = SessionLocal()
    try:
        saved = db.query(DailyPlanRecord).filter_by(user_id=user_id).all()
        assert {record.day for record in saved} == {date(2026, 12, 1), date(2026, 12, 2)}
    finally:
        db.close()


def test_insights_reports_repeated_low_score_feedback(monkeypatch):
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    db = SessionLocal()
    try:
        session = InterviewSession(user_id=user_id, topic="DSA")
        db.add(session)
        db.commit()
        db.add_all(
            Answer(
                session_id=session.id,
                question_id=f"repeat-{index}",
                question="Explain a hash map.",
                answer="It stores keys and values.",
                score=4,
                feedback="Mention time complexity.",
                follow_up="",
            )
            for index in range(2)
        )
        db.commit()
    finally:
        db.close()

    monkeypatch.setattr(
        insights_routes.gemini_client,
        "generate_json",
        lambda prompt, schema: {
            "overall": "Practice DSA fundamentals.",
            "topics": [
                {
                    "topic": "DSA",
                    "summary": "Your answers need more detail.",
                    "strengths": [],
                    "improve": ["Mention complexity."],
                    "practise_next": "Explain a hash map again.",
                }
            ],
        },
    )
    response = client.get("/api/progress/insights", headers=headers)

    assert response.status_code == 200
    assert response.json()["repeated_feedback"] == [
        {"feedback": "Mention time complexity.", "count": 2, "topics": ["DSA"]}
    ]


# --- jobs ----------------------------------------------------------------


def test_job_create_update_and_delete():
    headers = login_headers()
    job = client.post(
        "/api/jobs",
        json={"company": "Razorpay", "role": "Backend engineer", "match_score": 86},
        headers=headers,
    ).json()
    assert job["status"] == "saved"

    updated = client.patch(
        f"/api/jobs/{job['id']}", json={"status": "applied"}, headers=headers
    ).json()
    assert updated["status"] == "applied"

    assert client.delete(f"/api/jobs/{job['id']}", headers=headers).status_code == 204
    assert client.get("/api/jobs", headers=headers).json() == []


def test_job_dates_record_application_and_upcoming_interview():
    headers = login_headers()
    job = client.post(
        "/api/jobs",
        json={"company": "Clarivox", "role": "Engineer"},
        headers=headers,
    ).json()
    assert job["created_at"]
    assert job["applied_at"] is None

    applied = client.patch(
        f"/api/jobs/{job['id']}", json={"status": "applied"}, headers=headers
    ).json()
    assert applied["applied_at"]

    interview = client.patch(
        f"/api/jobs/{job['id']}",
        json={"status": "interview", "interview_at": "2026-12-03T10:00:00Z"},
        headers=headers,
    ).json()
    assert interview["applied_at"] == applied["applied_at"]
    assert interview["interview_at"].startswith("2026-12-03T10:00:00")


def test_job_status_must_be_known():
    resp = client.post(
        "/api/jobs",
        json={"company": "X", "role": "Y", "status": "dreaming"},
        headers=login_headers(),
    )
    assert resp.status_code == 400


def test_other_users_job_is_not_visible():
    alice = login_headers()
    bob = login_headers()
    job = client.post(
        "/api/jobs", json={"company": "X", "role": "Y"}, headers=alice
    ).json()
    assert (
        client.patch(
            f"/api/jobs/{job['id']}", json={"status": "offer"}, headers=bob
        ).status_code
        == 404
    )


# --- study plan --------------------------------------------------------------


def test_plan_task_create_and_complete():
    headers = login_headers()
    invalid_day = client.post(
        "/api/plan/tasks",
        json={"day": "2026-02-31", "text": "Invalid date"},
        headers=headers,
    )
    assert invalid_day.status_code == 422
    task = client.post(
        "/api/plan/tasks",
        json={"day": "2026-11-29", "text": "Linked lists, 2 problems"},
        headers=headers,
    ).json()
    assert task["done"] is False

    done = client.patch(
        f"/api/plan/tasks/{task['id']}", json={"done": True}, headers=headers
    ).json()
    assert done["done"] is True
    completed_at = done["completed_at"]
    moved = client.patch(
        f"/api/plan/tasks/{task['id']}",
        json={"done": False, "day": (date.today() + timedelta(days=1)).isoformat()},
        headers=headers,
    ).json()
    assert moved["day"] == (date.today() + timedelta(days=1)).isoformat()
    assert moved["completed_at"] == completed_at

    day = client.get(
        "/api/plan",
        params={"day": (date.today() + timedelta(days=1)).isoformat()},
        headers=headers,
    ).json()
    assert len(day) == 1


def test_plan_task_can_be_deleted_only_by_its_owner():
    owner = login_headers()
    other_user = login_headers()
    task = client.post(
        "/api/plan/tasks",
        json={"day": "2026-11-29", "text": "Review DBMS"},
        headers=owner,
    ).json()

    forbidden = client.delete(f"/api/plan/tasks/{task['id']}", headers=other_user)
    assert forbidden.status_code == 404
    assert len(client.get("/api/plan", params={"day": "2026-11-29"}, headers=owner).json()) == 1

    deleted = client.delete(f"/api/plan/tasks/{task['id']}", headers=owner)
    assert deleted.status_code == 204
    assert client.get("/api/plan", params={"day": "2026-11-29"}, headers=owner).json() == []
    archived = client.get(
        "/api/plan",
        params={"day": "2026-11-29", "include_archived": True},
        headers=owner,
    ).json()
    assert archived[0]["archived"] is True


def test_empty_period_reports_have_no_score_or_fake_activity():
    headers = login_headers()
    for period in ("weekly", "monthly"):
        report = client.get(f"/api/progress/{period}?timezone=UTC", headers=headers).json()
        assert report["score"] is None
        assert report["has_sufficient_activity"] is False
        assert all(item["value"] is None for item in report["score_methodology"])
        assert report["comparison"]["previous_score"] is None
    monthly = client.get("/api/progress/monthly?timezone=UTC", headers=headers).json()
    assert len(monthly["trend"]) == 6
    assert all(item["score"] is None for item in monthly["trend"])


def test_period_score_renormalizes_only_measured_metrics():
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    with SessionLocal() as db:
        db.add_all([
            PracticeAttempt(user_id=user_id, kind="code", item_id="code-a", solved=True, attempts=1, wrong=0, updated_at=datetime.now(timezone.utc)),
            PracticeAttempt(user_id=user_id, kind="code", item_id="code-b", solved=False, attempts=1, wrong=1, updated_at=datetime.now(timezone.utc)),
            PracticeAttempt(user_id=user_id, kind="oa", item_id="oa-a", solved=True, attempts=1, wrong=0, updated_at=datetime.now(timezone.utc)),
            PracticeAttemptEvent(user_id=user_id, kind="code", item_id="code-a", correct=True, created_at=datetime.now(timezone.utc)),
            PracticeAttemptEvent(user_id=user_id, kind="code", item_id="code-b", correct=False, created_at=datetime.now(timezone.utc)),
            PracticeAttemptEvent(user_id=user_id, kind="oa", item_id="oa-a", correct=True, created_at=datetime.now(timezone.utc)),
        ])
        db.commit()
    report = client.get("/api/progress/weekly?timezone=UTC", headers=headers).json()
    expected_score = round(
        sum(item["value"] * item["weight"] for item in report["score_methodology"] if item["included"])
        / sum(item["weight"] for item in report["score_methodology"] if item["included"])
    )
    assert report["score"] == expected_score
    assert report["metrics"]["coding_accuracy"] == 50
    assert report["metrics"]["learning_accuracy"] == 100
    assert report["score_methodology"][0]["applied_weight"] == 41.7


def test_complete_period_score_includes_each_available_component():
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        interview = InterviewSession(user_id=user_id, topic="DSA")
        db.add(interview)
        db.flush()
        db.add(Answer(
            session_id=interview.id,
            question_id="test-dsa",
            question="Explain a graph traversal.",
            answer="Breadth-first search.",
            score=8,
            feedback="",
            follow_up="",
            created_at=now,
        ))
        db.add_all([
            PracticeAttempt(user_id=user_id, kind="code", item_id="code-solved", solved=True, attempts=1, wrong=0, updated_at=now),
            PracticeAttempt(user_id=user_id, kind="oa", item_id="oa-wrong", solved=False, attempts=1, wrong=1, updated_at=now),
            PlanTask(user_id=user_id, day=date.today().isoformat(), text="Task completed", done=True, completed_at=now),
            PlanTask(user_id=user_id, day=date.today().isoformat(), text="Task pending", done=False),
        ])
        db.commit()
    report = client.get("/api/progress/weekly?timezone=UTC", headers=headers).json()
    assert report["score"] is not None
    assert {item["key"] for item in report["score_methodology"] if item["included"]} == {
        "coding_accuracy", "interview_performance", "learning_accuracy", "plan_completion", "consistency",
    }
    assert report["metrics"]["interview_performance"] == 80
    assert report["metrics"]["task_completion"] == 50


def test_weekly_plan_builds_editable_daily_tasks_and_is_idempotent():
    headers = login_headers()
    created = client.post("/api/progress/weekly/plan", json={"timezone": "UTC"}, headers=headers)
    assert created.status_code == 200
    payload = created.json()
    assert payload["created"] is True
    tasks = payload["tasks"]
    parents = [task for task in tasks if task["period_type"] == "weekly"]
    children = [task for task in tasks if task["parent_task_id"] is not None]
    assert parents
    assert children
    assert all(task["parent_task_id"] in {parent["id"] for parent in parents} for task in children)
    again = client.post("/api/progress/weekly/plan", json={"timezone": "UTC"}, headers=headers).json()
    assert again["created"] is False
    assert len(again["tasks"]) == len(tasks)


def test_monthly_plan_breaks_roadmap_into_weekly_goals_and_daily_tasks():
    headers = login_headers()
    response = client.post("/api/progress/monthly/plan", json={"timezone": "UTC"}, headers=headers)
    assert response.status_code == 200
    tasks = response.json()["tasks"]
    monthly_goals = [task for task in tasks if task["period_type"] == "monthly"]
    weekly_goals = [task for task in tasks if task["period_type"] == "weekly"]
    daily_tasks = [task for task in tasks if task["period_type"] == "daily"]
    assert monthly_goals
    expected_weeks = ((date.today().replace(day=28) + timedelta(days=4)).replace(day=1) - date.today().replace(day=1)).days
    expected_weeks = (expected_weeks + 6) // 7
    assert len(weekly_goals) == len(monthly_goals) * expected_weeks
    assert len(daily_tasks) == len(weekly_goals) * 2
    assert all(task["parent_task_id"] in {goal["id"] for goal in monthly_goals} for task in weekly_goals)
    assert all(task["parent_task_id"] in {goal["id"] for goal in weekly_goals} for task in daily_tasks)


def test_period_feedback_falls_back_when_ai_provider_fails(monkeypatch):
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    with SessionLocal() as db:
        db.add(MockInterviewResult(
            user_id=user_id,
            score=7,
            topics=["DSA"],
            created_at=datetime.now(timezone.utc),
        ))
        db.commit()

    def fail_feedback(messages):
        raise LLMError("AI provider timed out")

    monkeypatch.setattr(insights_routes, "complete_chat", fail_feedback)
    response = client.post("/api/progress/weekly/feedback", json={"timezone": "UTC"}, headers=headers)
    assert response.status_code == 200
    assert response.json()["source"] == "deterministic"
    assert response.json()["feedback"]


def test_period_reports_use_requested_timezone_and_isolate_users():
    owner = login_headers()
    other_user = login_headers()
    user_id = client.get("/api/auth/me", headers=owner).json()["id"]
    with SessionLocal() as db:
        db.add(MockInterviewResult(
            user_id=user_id,
            score=8,
            topics=["System Design"],
            created_at=datetime(2026, 3, 2, 0, 30, tzinfo=timezone.utc),
        ))
        db.commit()
    owner_report = client.get(
        "/api/progress/weekly",
        params={"today": "2026-03-01", "timezone": "America/Los_Angeles"},
        headers=owner,
    ).json()
    assert owner_report["start"] == "2026-02-23"
    assert owner_report["metrics"]["mock_interviews"] == 1
    assert owner_report["metrics"]["active_study_days"] == 1
    other_report = client.get(
        "/api/progress/weekly",
        params={"today": "2026-03-01", "timezone": "America/Los_Angeles"},
        headers=other_user,
    ).json()
    assert other_report["score"] is None
    assert other_report["metrics"]["mock_interviews"] == 0


# --- study partners -----------------------------------------------------------


def test_partner_requests_match_on_same_topic(monkeypatch):
    monkeypatch.setattr(routes, "topic_names", lambda: ["DSA"])
    alice = login_headers()
    bob = login_headers()

    topic = "DSA"
    first = client.post("/api/partners", json={"topic": topic}, headers=alice).json()
    assert first["status"] == "open"

    second = client.post("/api/partners", json={"topic": topic}, headers=bob).json()
    assert second["status"] == "matched"
    assert second["matched_with_id"] == first["id"]
    alice_conversations = client.get("/api/partners/conversations", headers=alice).json()
    bob_conversations = client.get("/api/partners/conversations", headers=bob).json()
    assert alice_conversations[0]["id"] == bob_conversations[0]["id"]


def test_partner_feed_messages_and_shared_workspace_are_private():
    def create_account(email):
        assert client.post(
            "/api/auth/signup",
            json={"email": email, "password": PASSWORD},
        ).status_code == 201
        token = client.post(
            "/api/auth/login",
            json={"email": email, "password": PASSWORD},
        ).json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    alice_email = new_email()
    bob_email = new_email()
    alice = create_account(alice_email)
    bob = create_account(bob_email)
    stranger = login_headers()

    post = client.post("/api/partners/posts", json={"body": "Finished a hard graph problem."}, headers=alice)
    assert post.status_code == 200
    feed = client.get("/api/partners/feed", headers=bob).json()
    assert feed[0]["body"] == "Finished a hard graph problem."
    assert alice_email not in str(feed)

    conversation = client.post(
        "/api/partners/conversations",
        json={"email": bob_email},
        headers=alice,
    )
    assert conversation.status_code == 200
    assert bob_email not in conversation.text
    conversation_id = conversation.json()["id"]
    sent = client.post(
        f"/api/partners/conversations/{conversation_id}/messages",
        json={"body": "Let's solve this together."},
        headers=alice,
    )
    assert sent.status_code == 200
    messages = client.get(
        f"/api/partners/conversations/{conversation_id}/messages",
        headers=bob,
    )
    assert messages.status_code == 200
    assert messages.json()[0]["body"] == "Let's solve this together."
    assert client.get(
        f"/api/partners/conversations/{conversation_id}/messages",
        headers=stranger,
    ).status_code == 404

    problem_id = client.get("/api/problems", headers=alice).json()[0]["id"]
    selected = client.patch(
        f"/api/partners/conversations/{conversation_id}/problem",
        json={"problem_id": problem_id},
        headers=alice,
    )
    assert selected.status_code == 200
    saved = client.patch(
        f"/api/partners/conversations/{conversation_id}/workspace",
        json={"notes": "Try a hash map.", "code": "def solve():\n    pass"},
        headers=alice,
    )
    assert saved.status_code == 200
    shared = client.get(
        f"/api/partners/conversations/{conversation_id}/workspace",
        headers=bob,
    )
    assert shared.json()["notes"] == "Try a hash map."
    assert shared.json()["code"] == "def solve():\n    pass"
    assert client.get(
        f"/api/partners/conversations/{conversation_id}/workspace",
        headers=stranger,
    ).status_code == 404

    assert client.delete(
        f"/api/partners/conversations/{conversation_id}",
        headers=alice,
    ).status_code == 200
    assert client.get("/api/partners/conversations", headers=alice).json() == []
    assert client.get("/api/partners/conversations", headers=bob).json()


def test_partner_unread_counts_clear_when_conversation_is_opened():
    def create_account(email):
        assert client.post(
            "/api/auth/signup",
            json={"email": email, "password": PASSWORD},
        ).status_code == 201
        token = client.post(
            "/api/auth/login",
            json={"email": email, "password": PASSWORD},
        ).json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    alice_email = new_email()
    bob_email = new_email()
    alice = create_account(alice_email)
    bob = create_account(bob_email)
    stranger = login_headers()

    conversation = client.post(
        "/api/partners/conversations",
        json={"email": bob_email},
        headers=alice,
    )
    assert conversation.status_code == 200
    conversation_id = conversation.json()["id"]

    for body in ("First message", "Second message"):
        assert client.post(
            f"/api/partners/conversations/{conversation_id}/messages",
            json={"body": body},
            headers=alice,
        ).status_code == 200

    bob_unread = client.get("/api/partners/unread", headers=bob)
    assert bob_unread.status_code == 200
    assert bob_unread.json() == {
        "total": 2,
        "by_conversation": {str(conversation_id): 2},
    }
    assert client.get("/api/partners/unread", headers=alice).json()["total"] == 0
    assert client.get("/api/partners/unread", headers=stranger).json()["total"] == 0

    assert client.get(
        f"/api/partners/conversations/{conversation_id}/messages",
        headers=bob,
    ).status_code == 200
    assert client.get("/api/partners/unread", headers=bob).json() == {
        "total": 0,
        "by_conversation": {},
    }
    assert client.post(
        f"/api/partners/conversations/{conversation_id}/messages",
        json={"body": "Reply after reading"},
        headers=bob,
    ).status_code == 200
    assert client.get("/api/partners/unread", headers=alice).json() == {
        "total": 1,
        "by_conversation": {str(conversation_id): 1},
    }


def test_partner_rank_is_awarded_only_after_every_coding_problem_is_solved():
    from app.coding import load_problems
    from app.db import SessionLocal
    from app.config import settings as auth_settings
    from app.models import User, utcnow
    from app.practice import PracticeAttempt
    from sqlalchemy import select
    import jwt

    headers = login_headers()
    token = headers["Authorization"].split(" ", 1)[1]
    user_id = int(jwt.decode(token, auth_settings.jwt_secret, algorithms=["HS256"])["sub"])
    problems = list(load_problems().values())
    assert len(problems) > 1
    db = SessionLocal()
    try:
        user = db.scalar(select(User).where(User.id == user_id))
        assert user is not None
        now = utcnow()
        db.add(
            PracticeAttempt(
                user_id=user_id,
                kind="code",
                item_id=problems[0]["id"],
                title=problems[0]["title"],
                difficulty=problems[0]["difficulty"],
                attempts=1,
                wrong=0,
                solved=True,
                solved_at=now,
            )
        )
        db.commit()
        partial = client.get("/api/partners/rank", headers=headers).json()
        my_partial = next(entry for entry in partial if entry["is_me"])
        assert my_partial["solved"] == 1
        assert my_partial["rank"] is None

        db.add_all(
            [
                PracticeAttempt(
                    user_id=user_id,
                    kind="code",
                    item_id=problem["id"],
                    title=problem["title"],
                    difficulty=problem["difficulty"],
                    attempts=1,
                    wrong=0,
                    solved=True,
                    solved_at=now,
                )
                for problem in problems[1:]
            ]
        )
        db.commit()
        completed = client.get("/api/partners/rank", headers=headers).json()
        my_completed = next(entry for entry in completed if entry["is_me"])
        assert my_completed["finished"] is True
        assert my_completed["rank"] is not None
        assert my_completed["solved"] == len(problems)
    finally:
        db.close()


# --- chat with memory -------------------------------------------------------


def test_chat_uses_the_model_reply_and_saves_history():
    app.dependency_overrides[get_chat] = lambda: fake_chat
    try:
        headers = login_headers()
        resp = client.post(
            "/api/chat",
            json={"message": "How do I explain hash maps?"},
            headers=headers,
        )
        assert resp.status_code == 200
        assert resp.json()["reply"].startswith("Good question")

        history = client.get("/api/chat/history", headers=headers).json()
        assert [turn["role"] for turn in history] == ["user", "assistant"]
    finally:
        app.dependency_overrides.pop(get_chat, None)


def test_chat_requires_login():
    resp = client.post("/api/chat", json={"message": "hi"})
    assert resp.status_code == 401


def test_long_chat_is_summarised(monkeypatch):
    monkeypatch.setattr(routes, "SUMMARY_TRIGGER", 4)
    monkeypatch.setattr(routes, "RECENT_TURNS", 2)
    app.dependency_overrides[get_chat] = lambda: fake_chat
    app.dependency_overrides[get_summarizer] = lambda: fake_summary
    try:
        headers = login_headers()
        for _ in range(4):
            client.post("/api/chat", json={"message": "tell me more"}, headers=headers)

        history = client.get("/api/chat/history", headers=headers).json()
        assert len(history) == 4
        assert (
            client.get("/api/account", headers=headers).json()["chat_summary"]
            == "fake summary"
        )
    finally:
        app.dependency_overrides.pop(get_chat, None)
        app.dependency_overrides.pop(get_summarizer, None)


# --- resume ----------------------------------------------------------------


def test_resume_upload_and_questions(monkeypatch):
    # Fake embedding and question generation so this test stays offline.
    monkeypatch.setattr(resume, "embed", lambda text: [1.0, 0.0])
    monkeypatch.setattr(
        resume,
        "generate_questions",
        lambda context, topic: ["Explain your load numbers."],
    )
    headers = login_headers()

    up = client.post(
        "/api/resume",
        json={
            "text": "Built Mini Google Drive with Spring Boot.\nScaled it to 500 users on Render."
        },
        headers=headers,
    )
    assert up.status_code == 201
    assert up.json()["chunks"] >= 1

    questions = client.post(
        "/api/resume/questions", json={"topic": "DSA"}, headers=headers
    ).json()
    assert questions["questions"] == ["Explain your load numbers."]


# --- Phase 1 checks ---------------------------------------------------------


def test_cannot_answer_a_question_from_another_topic():
    headers = login_headers()
    session = new_session(headers, "AI")
    assert answer(headers, session["id"], "os-1").status_code == 400


def test_cannot_answer_the_same_question_twice_in_a_session():
    headers = login_headers()
    session = new_session(headers)
    assert answer(headers, session["id"], "os-1").status_code == 201
    assert answer(headers, session["id"], "os-1").status_code == 409


def test_short_password_gets_a_validation_error():
    resp = client.post(
        "/api/auth/signup", json={"email": new_email(), "password": "short"}
    )
    assert resp.status_code == 422


def test_oa_attempt_counts_as_a_practice_day():
    headers = login_headers()
    items = client.get(
        "/api/oa", params={"section": "aptitude"}, headers=headers
    ).json()["items"]

    attempt = client.post(
        f"/api/practice/oa/{items[0]['id']}/attempt",
        json={"choice": 0},
        headers=headers,
    )
    assert attempt.status_code == 200
    progress = client.get("/api/dashboard", headers=headers).json()["progress"]
    assert progress["streak_days"] == 1
    assert progress["practice_days"] == 1


def test_code_attempt_counts_as_a_practice_day():
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    db = SessionLocal()
    try:
        user = db.get(User, user_id)
        record_attempt(db, user, "code", "test-problem", "Test problem", "Easy", False)
        progress = build_progress(db, user)
        assert progress["streak_days"] == 1
        assert progress["practice_days"] == 1
    finally:
        db.close()


def test_streak_notice_explains_missed_day_recovery():
    today = date(2026, 12, 1)
    missed = {today - timedelta(days=2)}
    notice = streak_notice(missed, today)

    assert streak_days(missed, today) == 0
    assert "missed 1 day" in notice
    assert "can't be backfilled" in notice
    assert streak_days(missed | {today}, today) == 1
    restarted_notice = streak_notice(missed | {today}, today)
    assert "today's practice starts a new streak" in restarted_notice


def test_interview_answer_records_a_practice_day():
    headers = login_headers()
    user_id = client.get("/api/auth/me", headers=headers).json()["id"]
    db = SessionLocal()
    try:
        user = db.get(User, user_id)
        session = InterviewSession(user_id=user.id, topic="DSA")
        db.add(session)
        db.commit()
        db.refresh(session)

        routes._save_answer(
            db,
            user,
            session,
            Question(id="test-question", topic="DSA", text="Explain a hash map."),
            "A hash map stores key-value pairs.",
            fake_scorer,
        )
        progress = build_progress(db, user)
        assert progress["streak_days"] == 1
        assert progress["practice_days"] == 1
    finally:
        db.close()


def test_challenges_are_multiple_choice_and_reveal_answer_after_submission(monkeypatch):
    headers = login_headers()
    questions = [
        {
            "question": f"Question {i}?",
            "options": ["Option A", "Option B", "Option C", "Option D"],
            "correct_index": 1,
            "explanation": "Option B is correct because it matches the concept.",
        }
        for i in range(5)
    ]
    monkeypatch.setattr(
        challenge_routes.gemini_client,
        "generate_json",
        lambda prompt, schema: {"questions": questions},
    )

    response = client.post(
        "/api/challenges/generate", json={"topic": "Operating Systems"}, headers=headers
    )
    assert response.status_code == 200
    challenge = response.json()["challenges"][0]
    assert len(challenge["options"]) == 4
    assert challenge["correct_option"] is None
    assert challenge["explanation"] is None

    result = client.post(
        f"/api/challenges/{challenge['id']}/answer",
        json={"choice": 0},
        headers=headers,
    )
    assert result.status_code == 200
    assert result.json()["score"] == 0
    assert result.json()["selected_option"] == 0
    assert result.json()["correct_option"] == 1
    assert result.json()["explanation"] == questions[0]["explanation"]
    progress = client.get("/api/dashboard", headers=headers).json()["progress"]
    assert progress["streak_days"] == 1
