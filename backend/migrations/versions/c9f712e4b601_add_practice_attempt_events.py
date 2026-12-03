"""add practice attempt events for period reporting

Revision ID: c9f712e4b601
Revises: a247b01650e9
Create Date: 2026-12-02 12:45:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c9f712e4b601"
down_revision: Union[str, Sequence[str], None] = "a247b01650e9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "practice_attempt_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("item_id", sa.String(length=120), nullable=False),
        sa.Column("correct", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_practice_attempt_events_created_at",
        "practice_attempt_events",
        ["created_at"],
        unique=False,
    )
    op.create_index(
        "ix_practice_attempt_events_user_id",
        "practice_attempt_events",
        ["user_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_practice_attempt_events_user_id", table_name="practice_attempt_events")
    op.drop_index("ix_practice_attempt_events_created_at", table_name="practice_attempt_events")
    op.drop_table("practice_attempt_events")
