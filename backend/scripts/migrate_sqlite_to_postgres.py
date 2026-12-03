"""Copy current Clarivox SQLite records into an already-migrated PostgreSQL DB.

The source remains read-only. Rows retain their primary keys so all current
relationships continue to point at the same records. Re-running the command
skips existing primary keys, making an interrupted import safe to resume.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import date, datetime
from pathlib import Path

from sqlalchemy import Boolean, Date, DateTime, JSON, MetaData, func, select, text

# Support the documented direct invocation: ``python scripts/migrate_...py``.
BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings
from app.db import engine


def _coerce(value: object, column) -> object:
    if value is None:
        return None
    if isinstance(column.type, JSON) and isinstance(value, str):
        return json.loads(value)
    if isinstance(column.type, Boolean) and isinstance(value, int):
        return bool(value)
    if isinstance(column.type, DateTime) and isinstance(value, str):
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    if isinstance(column.type, Date) and not isinstance(column.type, DateTime) and isinstance(value, str):
        return date.fromisoformat(value)
    return value


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path, help="SQLite file to read; it is never modified")
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional compatibility check. Configure DATABASE_URL in .env instead of passing secrets on the command line.",
    )
    args = parser.parse_args()
    if not args.source.is_file():
        parser.error(f"SQLite source does not exist: {args.source}")
    if args.database_url and args.database_url != settings.database_url:
        parser.error("Set the target DATABASE_URL in .env; do not pass a separate URL to this importer.")
    if not settings.database_url.startswith("postgresql"):
        parser.error("The target must be a PostgreSQL URL.")

    source = sqlite3.connect(f"file:{args.source.resolve().as_posix()}?mode=ro", uri=True)
    source.row_factory = sqlite3.Row
    # Reuse Clarivox's connection configuration, including pg8000 TLS/CA setup.
    target = engine
    metadata = MetaData()
    metadata.reflect(bind=target)
    source_tables = {
        row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    }
    target_tables = set(metadata.tables)
    skipped = sorted(source_tables - target_tables)
    if skipped:
        print("Preserved in SQLite backup but not imported (no current application model): " + ", ".join(skipped))

    imported: dict[str, int] = {}
    skipped_existing: dict[str, int] = {}
    # SQLAlchemy's dependency order places parent tables before children.
    for table in metadata.sorted_tables:
        if table.name not in source_tables:
            continue
        primary_keys = list(table.primary_key.columns)
        if not primary_keys:
            continue
        rows = source.execute(f'SELECT * FROM "{table.name}"').fetchall()
        added = existing = 0
        # A row can point to another row in the same table (for example,
        # partner_requests.matched_with_id). Insert all of those rows first,
        # then restore the links once every referenced primary key exists.
        self_reference_columns = {
            foreign_key.parent.name
            for foreign_key in table.foreign_keys
            if foreign_key.column.table.name == table.name
        }
        deferred_self_references: list[tuple[dict[str, object], dict[str, object]]] = []
        with target.begin() as connection:
            for row in rows:
                values = {column.name: _coerce(row[column.name], column) for column in table.columns if column.name in row.keys()}
                deferred_values = {
                    name: values[name]
                    for name in self_reference_columns
                    if values.get(name) is not None
                }
                if deferred_values:
                    primary_key_values = {primary_key.name: values[primary_key.name] for primary_key in primary_keys}
                    deferred_self_references.append((primary_key_values, deferred_values))
                    for name in deferred_values:
                        values[name] = None
                exists = connection.scalar(select(func.count()).select_from(table).where(*[
                    pk == values[pk.name] for pk in primary_keys
                ]))
                if exists:
                    existing += 1
                    continue
                connection.execute(table.insert().values(**values))
                added += 1
        if deferred_self_references:
            with target.begin() as connection:
                for primary_key_values, deferred_values in deferred_self_references:
                    connection.execute(
                        table.update()
                        .where(*[primary_key == primary_key_values[primary_key.name] for primary_key in primary_keys])
                        .values(**deferred_values)
                    )
        imported[table.name] = added
        skipped_existing[table.name] = existing
        print(f"{table.name}: imported={added}, already_present={existing}, source={len(rows)}")

    with target.begin() as connection:
        for table in metadata.sorted_tables:
            primary_keys = list(table.primary_key.columns)
            if len(primary_keys) != 1 or not primary_keys[0].autoincrement:
                continue
            sequence = connection.scalar(text("SELECT pg_get_serial_sequence(:table_name, :column_name)"), {
                "table_name": table.name, "column_name": primary_keys[0].name,
            })
            maximum = connection.scalar(select(func.max(primary_keys[0])))
            if sequence and maximum is not None:
                connection.execute(text("SELECT setval(CAST(:sequence AS regclass), :value, true)"), {"sequence": sequence, "value": maximum})
    print("Import complete. Compare each source count above with imported + already_present.")
    source.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
