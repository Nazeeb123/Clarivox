import ssl
from collections.abc import Iterator
from urllib.parse import parse_qsl, urlencode

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings


database_url = make_url(settings.database_url)

# Use pg8000 instead of the default PostgreSQL driver.
if database_url.drivername in ("postgres", "postgresql"):
    database_url = database_url.set(drivername="postgresql+pg8000")

# Aiven requires SSL.
query = dict(database_url.query)
ssl_required = query.pop("sslmode", "").lower() == "require"
query.pop("channel_binding", None)

database_url = database_url.set(query=query)

engine_options = {
    "pool_pre_ping": True,
    "pool_size": settings.database_pool_size,
    "max_overflow": settings.database_max_overflow,
    "pool_timeout": 30,
    "pool_recycle": 1800,
}

if ssl_required:
    ca_file = settings.database_ssl_ca.strip()

    ssl_context = ssl.create_default_context(
        cafile=ca_file if ca_file else None
    )

    engine_options["connect_args"] = {
        "ssl_context": ssl_context
    }

engine = create_engine(database_url, **engine_options)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()