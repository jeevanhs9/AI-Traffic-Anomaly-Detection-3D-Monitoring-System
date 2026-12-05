"""Persist whether a live track matched its configured camera polygons."""

from alembic import op
import sqlalchemy as sa


revision = "20261203_0008"
down_revision = "20261203_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "vehicle_tracks",
        sa.Column(
            "compliance_context_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'not_configured'"),
        ),
    )


def downgrade() -> None:
    op.drop_column("vehicle_tracks", "compliance_context_status")
