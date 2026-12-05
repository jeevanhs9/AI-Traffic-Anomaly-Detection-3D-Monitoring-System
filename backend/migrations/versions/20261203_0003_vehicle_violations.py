"""Store evidence-backed vehicle-rule events with demo-only challan status."""

from alembic import op
import sqlalchemy as sa


revision = "20261203_0003"
down_revision = "20261124_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "vehicle_violations",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("event_key", sa.String(255), nullable=False),
        sa.Column("vehicle_id", sa.String(100), nullable=False),
        sa.Column("registration_number", sa.String(40), nullable=False),
        sa.Column("vehicle_type", sa.String(32), nullable=False),
        sa.Column("violation_type", sa.String(24), nullable=False),
        sa.Column("speed", sa.Float()),
        sa.Column("speed_limit", sa.Float()),
        sa.Column("lane", sa.String(64)),
        sa.Column("direction", sa.String(24)),
        sa.Column("camera_id", sa.Integer(), sa.ForeignKey("cameras.id", ondelete="SET NULL")),
        sa.Column("location", sa.String(300)),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column("timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("evidence_reference", sa.String(500)),
        sa.Column("challan_status", sa.String(16), nullable=False, server_default=sa.text("'DEMO ONLY'")),
        sa.Column("source_mode", sa.String(16), nullable=False),
        sa.UniqueConstraint("event_key", name="uq_vehicle_violations_event_key"),
        sa.CheckConstraint(
            "violation_type IN ('OVER_SPEEDING', 'WRONG_WAY', 'WRONG_LANE', 'RED_LIGHT')",
            name="ck_vehicle_violations_type",
        ),
        sa.CheckConstraint("severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')", name="ck_vehicle_violations_severity"),
        sa.CheckConstraint("source_mode IN ('LIVE_VIDEO', 'SIMULATION')", name="ck_vehicle_violations_source"),
        sa.CheckConstraint("challan_status = 'DEMO ONLY'", name="ck_vehicle_violations_demo_only"),
        sa.CheckConstraint("speed IS NULL OR speed >= 0", name="ck_vehicle_violations_speed_nonnegative"),
        sa.CheckConstraint("speed_limit IS NULL OR speed_limit >= 0", name="ck_vehicle_violations_limit_nonnegative"),
        sa.CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_vehicle_violations_coordinate_pair",
        ),
    )
    op.create_index("ix_vehicle_violations_vehicle_time", "vehicle_violations", ["vehicle_id", "timestamp"])
    op.create_index("ix_vehicle_violations_camera_time", "vehicle_violations", ["camera_id", "timestamp"])
    op.create_index("ix_vehicle_violations_type_time", "vehicle_violations", ["violation_type", "timestamp"])


def downgrade() -> None:
    op.drop_index("ix_vehicle_violations_type_time", table_name="vehicle_violations")
    op.drop_index("ix_vehicle_violations_camera_time", table_name="vehicle_violations")
    op.drop_index("ix_vehicle_violations_vehicle_time", table_name="vehicle_violations")
    op.drop_table("vehicle_violations")
