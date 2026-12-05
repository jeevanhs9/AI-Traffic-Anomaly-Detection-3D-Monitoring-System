"""Persist expected lane and direction with vehicle-rule observations."""

from alembic import op
import sqlalchemy as sa


revision = "20261203_0004"
down_revision = "20261203_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("vehicle_violations", sa.Column("expected_lane", sa.String(64), nullable=True))
    op.add_column("vehicle_violations", sa.Column("expected_direction", sa.String(24), nullable=True))


def downgrade() -> None:
    op.drop_column("vehicle_violations", "expected_direction")
    op.drop_column("vehicle_violations", "expected_lane")
