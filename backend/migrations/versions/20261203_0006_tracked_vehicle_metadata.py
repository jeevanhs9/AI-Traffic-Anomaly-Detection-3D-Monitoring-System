"""Persist actual detection confidence, boxes, centers, trails, and emergency type."""

from alembic import op
import sqlalchemy as sa


revision = "20261203_0006"
down_revision = "20261203_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("vehicle_tracks", sa.Column("confidence", sa.Float(), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("bbox", sa.JSON(), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("center", sa.JSON(), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("trajectory", sa.JSON(), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("is_emergency", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("vehicle_tracks", "is_emergency")
    op.drop_column("vehicle_tracks", "trajectory")
    op.drop_column("vehicle_tracks", "center")
    op.drop_column("vehicle_tracks", "bbox")
    op.drop_column("vehicle_tracks", "confidence")
