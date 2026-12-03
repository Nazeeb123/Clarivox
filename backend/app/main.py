import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app import model_registry  # noqa: F401
from app import performance  # noqa: F401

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


# --------------------------------------------------
# CORS CONFIGURATION
# --------------------------------------------------

cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]

# Local development URLs
cors_origins.extend(
    [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(set(cors_origins)),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------
# ROUTERS
# --------------------------------------------------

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


# --------------------------------------------------
# DATABASE SCHEMA
# --------------------------------------------------
MISSING_COLUMNS = [
    "ALTER TABLE plan_tasks ADD COLUMN IF NOT EXISTS parent_task_id INTEGER NULL",
    "ALTER TABLE plan_tasks ADD COLUMN IF NOT EXISTS period_type VARCHAR(10) NOT NULL DEFAULT 'daily'",
    "ALTER TABLE plan_tasks ADD COLUMN IF NOT EXISTS period_start DATE NULL",
    "ALTER TABLE plan_tasks ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE plan_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ NULL",
]


def ensure_schema() -> None:
    """Create missing tables and add missing columns."""
    try:
        Base.metadata.create_all(bind=engine)

        with engine.begin() as connection:
            for statement in MISSING_COLUMNS:
                connection.execute(text(statement))

    except Exception as exc:
        print(f"[schema] could not update the database: {exc}")


ensure_schema()


# --------------------------------------------------
# HEALTH CHECK
# --------------------------------------------------


@app.get("/health")
def health() -> dict[str, str]:
    """Check whether the API and database are reachable."""

    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))

    except Exception:
        return {"status": "degraded", "database": "unavailable"}

    return {"status": "ok", "database": "ok"}
