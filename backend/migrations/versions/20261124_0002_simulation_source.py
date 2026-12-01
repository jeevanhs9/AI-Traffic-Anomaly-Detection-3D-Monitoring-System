"""Distinguish simulated traffic sources from live video cameras."""

from alembic import op
import sqlalchemy as sa


revision = "20261124_0002"
down_revision = "20261124_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "cameras",
        sa.Column("source_type", sa.String(16), nullable=False, server_default=sa.text("'LIVE_VIDEO'")),
    )
    op.create_check_constraint(
        "ck_cameras_source_type",
        "cameras",
        "source_type IN ('LIVE_VIDEO', 'SIMULATION')",
    )
    op.create_index("ix_cameras_source_type", "cameras", ["source_type"])


def downgrade() -> None:
    op.drop_index("ix_cameras_source_type", table_name="cameras")
    op.drop_constraint("ck_cameras_source_type", "cameras", type_="check")
    op.drop_column("cameras", "source_type")
