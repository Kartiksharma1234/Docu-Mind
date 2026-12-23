"""shield: per-chunk injection risk score and reasons (additive only; NULL = not yet scanned)

Revision ID: 0005_shield
Revises: 0004_facts
Create Date: 2026-11-17
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005_shield"
down_revision: str | None = "0004_facts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("chunks") as b:
        b.add_column(sa.Column("risk", sa.Float(), nullable=True))
        b.add_column(sa.Column("risk_reasons", sa.JSON(), nullable=True))
    op.create_index("ix_chunks_risk", "chunks", ["risk"])


def downgrade() -> None:
    op.drop_index("ix_chunks_risk", table_name="chunks")
    with op.batch_alter_table("chunks") as b:
        b.drop_column("risk_reasons")
        b.drop_column("risk")
