"""facts: extracted figures with location, plus a per-document extraction timestamp (additive only)

Revision ID: 0004_facts
Revises: 0003_chat
Create Date: 2026-11-17
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_facts"
down_revision: str | None = "0003_chat"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("documents") as b:
        b.add_column(sa.Column("facts_extracted_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "facts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("document_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("element_id", sa.Uuid(), nullable=True),
        sa.Column("metric_key", sa.String(80), nullable=False),
        sa.Column("metric_label", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("comparator", sa.String(8), nullable=False),
        sa.Column("value", sa.String(40), nullable=False),
        sa.Column("unit", sa.String(24), nullable=False),
        sa.Column("currency", sa.String(8), nullable=True),
        sa.Column("period", sa.String(16), nullable=True),
        sa.Column("is_part", sa.Boolean(), nullable=False),
        sa.Column("source", sa.String(8), nullable=False),
        sa.Column("page_no", sa.Integer(), nullable=False),
        sa.Column("x0", sa.Float(), nullable=False),
        sa.Column("y0", sa.Float(), nullable=False),
        sa.Column("x1", sa.Float(), nullable=False),
        sa.Column("y1", sa.Float(), nullable=False),
        sa.Column("raw", sa.String(80), nullable=False),
        sa.Column("context", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "kind IN ('amount', 'percent', 'count', 'ratio', 'per_share')", name="ck_facts_kind_valid"
        ),
        sa.CheckConstraint(
            "comparator IN ('eq', 'gt', 'gte', 'lt', 'lte', 'approx')", name="ck_facts_comparator_valid"
        ),
        sa.ForeignKeyConstraint(
            ["document_id"], ["documents.id"], name="fk_facts_document_id_documents", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], name="fk_facts_workspace_id_workspaces", ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name="pk_facts"),
    )
    op.create_index("ix_facts_document_id", "facts", ["document_id"])
    op.create_index("ix_facts_workspace_id", "facts", ["workspace_id"])
    op.create_index("ix_facts_metric_key", "facts", ["metric_key"])


def downgrade() -> None:
    op.drop_table("facts")
    with op.batch_alter_table("documents") as b:
        b.drop_column("facts_extracted_at")
