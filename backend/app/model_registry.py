"""Import every SQLAlchemy model so Alembic sees the complete schema.

Several Clarivox feature modules define their model next to their routes.  Keep
those imports in one place instead of importing ``app.main`` from Alembic,
because importing the web app must not create or alter database tables.
"""

from app import models  # noqa: F401
from app import challenges, jobs_extra, partners, practice, profile_extra, resume_builder  # noqa: F401
