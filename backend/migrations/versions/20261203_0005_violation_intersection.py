"""Persist the intersection dimension for vehicle-rule events."""

from alembic import op
import sqlalchemy as sa


revision = "20261203_0005"
down_revision = "20261203_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("vehicle_violations", sa.Column("intersection", sa.String(120), nullable=True))
    op.create_index("ix_vehicle_violations_intersection_time", "vehicle_violations", ["intersection", "timestamp"])


def downgrade() -> None:
    op.drop_index("ix_vehicle_violations_intersection_time", table_name="vehicle_violations")
    op.drop_column("vehicle_violations", "intersection")
