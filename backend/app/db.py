from collections.abc import Iterator
from pathlib import Path
import ssl

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings

database_url = make_url(settings.database_url)
is_sqlite = database_url.drivername.startswith("sqlite")
engine_options = {"connect_args": {"check_same_thread": False}} if is_sqlite else {
    # Aiven free plans have a small connection allowance. Keep the process pool bounded.
    "pool_pre_ping": True,
    "pool_size": settings.database_pool_size,
    "max_overflow": settings.database_max_overflow,
    "pool_timeout": 30,
    "pool_recycle": 1800,
}
if database_url.drivername == "postgresql+pg8000" and database_url.query.get("sslmode") == "require":
    # pg8000 is pure Python. Supply an SSLContext rather than forwarding
    # libpq's sslmode keyword, which pg8000 does not understand.
    ca_file = Path(settings.database_ssl_ca).expanduser() if settings.database_ssl_ca else None
    if ca_file is not None and not ca_file.is_file():
        raise RuntimeError(
            "DATABASE_SSL_CA does not point to a readable Aiven CA certificate. "
            "Download the CA certificate from Aiven and set DATABASE_SSL_CA to its full path, "
            "or remove DATABASE_SSL_CA to use the operating system certificate store."
        )
    ssl_context = ssl.create_default_context(cafile=str(ca_file) if ca_file else None)
    engine_options["connect_args"] = {"ssl_context": ssl_context}
    database_url = database_url.difference_update_query(["sslmode"])
engine = create_engine(database_url, **engine_options)
SessionLocal = sessionmaker(bind=engine, autoflush=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
