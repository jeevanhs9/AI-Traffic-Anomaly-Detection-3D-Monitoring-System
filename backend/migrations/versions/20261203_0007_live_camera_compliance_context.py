"""Persist camera-mapped road/lane context and active compliance state."""

from alembic import op
import sqlalchemy as sa


revision = "20261203_0007"
down_revision = "20261203_0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("vehicle_tracks", sa.Column("road_id", sa.String(length=120), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("lane_id", sa.String(length=64), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("lane_index", sa.Integer(), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("lane_count", sa.Integer(), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("lane_type", sa.String(length=48), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("speed_limit_kmh", sa.Float(), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("expected_direction", sa.String(length=16), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("intersection_id", sa.String(length=120), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("allowed_vehicle_types", sa.JSON(), nullable=False, server_default="[]"))
    op.add_column("vehicle_tracks", sa.Column("active_violations", sa.JSON(), nullable=False, server_default="[]"))
    op.add_column("vehicle_tracks", sa.Column("violation_severity", sa.String(length=16), nullable=True))
    op.add_column("vehicle_tracks", sa.Column("compliance_vehicle_id", sa.String(length=120), nullable=True))


def downgrade() -> None:
    op.drop_column("vehicle_tracks", "compliance_vehicle_id")
    op.drop_column("vehicle_tracks", "violation_severity")
    op.drop_column("vehicle_tracks", "active_violations")
    op.drop_column("vehicle_tracks", "allowed_vehicle_types")
    op.drop_column("vehicle_tracks", "intersection_id")
    op.drop_column("vehicle_tracks", "expected_direction")
    op.drop_column("vehicle_tracks", "speed_limit_kmh")
    op.drop_column("vehicle_tracks", "lane_type")
    op.drop_column("vehicle_tracks", "lane_count")
    op.drop_column("vehicle_tracks", "lane_index")
    op.drop_column("vehicle_tracks", "lane_id")
    op.drop_column("vehicle_tracks", "road_id")
