from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app import model_registry  # noqa: F401  (registers tables with Base)
from app import performance  # noqa: F401  (registers practice_attempt_events)
from app.chat_extra import router as chat_extra_router
from app.jobs_extra import router as jobs_extra_router
from app.profile_extra import router as profile_router
from app.code_routes import router as code_router
from app.db import Base, engine
from app.google_login import router as google_router
from app.interview import router as interview_router
from app.live import router as live_router
from app.practice import oa_list_router, router as practice_router
from app.insights import router as insights_router
from app.challenges import router as challenges_router, overview_router
from app.password_reset import router as reset_router
from app.routes import router
from app.onboarding import router as onboarding_router
from app.partners import router as partners_router
from app.resume_builder import router as resume_builder_router

app = FastAPI(title="Clarivox API", version="0.1.0")

# Lets the frontend (Vite, port 5173) call this API (port 8000) from the browser.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
app.include_router(google_router)
app.include_router(reset_router)
app.include_router(code_router)
app.include_router(chat_extra_router)
app.include_router(jobs_extra_router)
app.include_router(profile_router)
app.include_router(live_router)
app.include_router(practice_router)
app.include_router(oa_list_router)
app.include_router(interview_router)
app.include_router(challenges_router)
app.include_router(overview_router)
app.include_router(insights_router)
app.include_router(partners_router)
app.include_router(resume_builder_router)
app.include_router(onboarding_router)


# Columns added after a table was first created. create_all() only makes missing tables,
# so these are added here. Each statement is idempotent (IF NOT EXISTS).
MISSING_COLUMNS = [
    "ALTER TABLE plan_tasks ADD COLUMN IF NOT EXISTS parent_task_id INTEGER NULL",
]


def ensure_schema() -> None:
    """Create missing tables and add missing columns on the database the backend is using."""
    try:
        Base.metadata.create_all(bind=engine)
        with engine.begin() as connection:
            for statement in MISSING_COLUMNS:
                connection.execute(text(statement))
    except Exception as exc:  # keep the server up; /health reports database trouble
        print(f"[schema] could not update the database: {exc}")


ensure_schema()


@app.get("/health")
def health() -> dict[str, str]:
    """Report database reachability without returning connection details."""
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception:
        return {"status": "degraded", "database": "unavailable"}
    return {"status": "ok", "database": "ok"}