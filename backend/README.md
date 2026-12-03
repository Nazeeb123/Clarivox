# Interview Coach backend

Accounts (signup, login), interview sessions per user, question list, and answer
scoring through Gemini/OpenRouter. Production storage is PostgreSQL through
SQLAlchemy and Alembic migrations. SQLite is still supported for isolated tests
and as the legacy source during migration.

## Run it

```bash
# 1. Install dependencies (uv)
uv sync --extra dev

# 2. Copy the safe example and set a local PostgreSQL URL
Copy-Item .env.example .env
# edit .env: DATABASE_URL=postgresql+pg8000://clarivox:YOUR_PASSWORD@localhost:5432/clarivox

# 3. Create/update the schema (never use create_all in production)
uv run alembic upgrade head

# 4. Run the tests
uv run pytest

# 5. Start the API
uv run uvicorn app.main:app --reload
```

Configure `IC_GEMINI_API_KEY` and/or `IC_OPENROUTER_API_KEY` in the environment
or `.env` file. No Ollama service is required.

Open http://localhost:8000/docs to try the endpoints. Use the **Authorize**
button with the token from `/api/auth/login`.

If you ran an earlier version, delete `interview.db` once, because the database
now has a users table.

The Coding page accepts Python 3, Java, and C++ submissions. Python runs with
the configured Python interpreter; Java requires `javac` and `java` on the
backend PATH, and C++ requires `g++` or `clang++`. Submitted code executes on the
backend host. Execution is disabled by default; to run trusted code during local
development, set `IC_APP_ENVIRONMENT=development` and
`IC_CODE_EXECUTION_ENABLED=true`. The host runner is unavailable when
`IC_APP_ENVIRONMENT=production`, which is the default. Do not enable host
execution for public traffic: production coding requires an OS-isolated runner
or hosted judge, which is not included yet.

The additional company frequency metadata is derived from the MIT-licensed
[LeetCode company-wise problems dataset](https://github.com/hxu296/leetcode-company-wise-problems-2022),
a May 2022 snapshot. Counts are community-reported tag occurrences, not official
company interview records or a guarantee of current interview frequency. See
`data/COMPANY_DATA_LICENSE.txt` for the required attribution.

## Config

Set these in `.env` or as environment variables. `DATABASE_URL` is preferred;
the older `IC_DATABASE_URL` remains supported.

| Variable | Default |
| --- | --- |
| `DATABASE_URL` | `sqlite:///./interview.db` (legacy/test default only) |
| `IC_DATABASE_POOL_SIZE` | `3` |
| `IC_DATABASE_MAX_OVERFLOW` | `2` |
| `IC_GEMINI_API_KEY` | unset |
| `IC_GEMINI_MODELS` | configured Gemini model list |
| `IC_GEMINI_DAILY_LIMIT` | `200` |
| `IC_OPENROUTER_API_KEY` | unset |
| `IC_OPENROUTER_MODELS` | `openrouter/free` |
| `IC_APP_ENVIRONMENT` | `production` |
| `IC_CODE_EXECUTION_ENABLED` | `false` |
| `IC_JWT_SECRET` | `dev-only-change-me` (change before deploying) |
| `IC_TOKEN_MINUTES` | `10080` (7 days) |

Chat, job coaching, resume rewrites, answer scoring, and problem generation use Gemini first
when configured, then fall back to OpenRouter when Gemini models are unavailable
or the configured daily limit is reached. Chat, job coaching, and resume
rewrites use OpenRouter directly when Gemini is not configured. The daily
mission also uses OpenRouter directly if Gemini is not configured. OpenRouter
defaults to `openrouter/free`; its model availability and rate limits apply.
Resume retrieval uses deterministic local text vectors and does not call an AI
provider for embeddings.
Mock-interview scores and written feedback are stored per user for progress;
the raw interview transcript is not persisted.
The plan prompt contains only allowlisted skill and role tags plus aggregate
practice statistics; raw resume text and answer content are not sent for plan
generation.

## PostgreSQL and Aiven

Do not put credentials in Git. Copy `.env.example` to `.env`, then choose one
of these values:

```dotenv
# Local PostgreSQL
DATABASE_URL=postgresql+pg8000://clarivox:YOUR_PASSWORD@localhost:5432/clarivox

# Aiven PostgreSQL (use the connection values from Aiven's Overview page)
DATABASE_URL=postgresql+pg8000://USER:PASSWORD@HOST:PORT/defaultdb?sslmode=require
# Optional but recommended: path to the CA certificate downloaded from Aiven.
DATABASE_SSL_CA=C:\path\to\aiven-ca.pem
```

For a new PostgreSQL database, run `uv run alembic upgrade head` before
starting the API. The health endpoint checks a real database connection:
`GET /health` returns `{ "status": "ok", "database": "ok" }` when reachable,
or a credential-safe degraded response when it is not.

### Safe SQLite data migration

1. Keep the verified backup in `backend/backups/`.
2. Set `DATABASE_URL` to the *new, empty* PostgreSQL target and run
   `uv run alembic upgrade head`.
3. With the target `DATABASE_URL` already configured in `.env`, run the importer
   (it reads the SQLite source only):

   ```powershell
   uv run python scripts/migrate_sqlite_to_postgres.py --source .\interview.db
   ```

4. Review every printed table count. The command preserves IDs, password hashes,
   timestamps, JSON values, and foreign-key order; it skips primary keys already
   in PostgreSQL, so a safe re-run resumes an interrupted import. It also resets
   PostgreSQL sequences after explicit-ID inserts.

The current application has no Cloudinary integration or Cloudinary metadata.
Resume PDFs are parsed without retaining file binaries, and avatars are stored
as validated inline image data in `user_settings.avatar_data`; the migration
copies that metadata unchanged.

### Future schema changes

```powershell
uv run alembic revision --autogenerate -m "describe the change"
# inspect the generated file in migrations/versions before applying it
uv run alembic upgrade head
```

Never run a downgrade, `drop_all()`, or a table-reset command against a database
containing user data. Take a backup first and review generated migrations.

## Endpoints

- `GET /health`
- `POST /api/auth/signup` with `{"email": "...", "password": "..."}` (min 8 characters)
- `POST /api/auth/login` returns `{"access_token": "...", "token_type": "bearer"}`
- `GET /api/auth/me`
- `GET /api/questions?topic=DSA` (public)
- `POST /api/sessions` with `{"topic": "DSA"}` (login required)
- `GET /api/sessions` (your sessions only)
- `GET /api/sessions/{id}` (your sessions only)
- `POST /api/sessions/{id}/answers` with `{"question_id": "dsa-1", "answer": "..."}`

## Partners

The Partners page has a member-only achievement feed, exact-email private chats,
topic-based matching, and a coding leaderboard. A private conversation can be
linked to a coding problem; both participants can save shared notes and a code
draft there. Only conversation members can read its messages or workspace.
`GET /api/partners/unread` returns member-scoped unread counts; opening a
conversation's messages marks the messages fetched as read.
Partner messages and shared work are stored for history but are not sent to
Gemini, OpenRouter, or the AI coach's conversation memory. The leaderboard
assigns ranks to members who have solved every coding problem; other members
are shown with their current solved count.
