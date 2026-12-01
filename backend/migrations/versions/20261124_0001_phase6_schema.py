"""Create Phase 6 traffic warehouse schema with PostGIS geography points."""

from alembic import op
import geoalchemy2
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "20261124_0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")

    op.create_table(
        "cameras",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(160), nullable=False, unique=True),
        sa.Column("location", sa.String(300)),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column(
            "geom",
            geoalchemy2.Geography(geometry_type="POINT", srid=4326, spatial_index=False),
        ),
        sa.Column("status", sa.String(16), nullable=False, server_default=sa.text("'ACTIVE'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_cameras_coordinate_pair",
        ),
        sa.CheckConstraint("latitude IS NULL OR latitude BETWEEN -90 AND 90", name="ck_cameras_latitude"),
        sa.CheckConstraint("longitude IS NULL OR longitude BETWEEN -180 AND 180", name="ck_cameras_longitude"),
        sa.CheckConstraint("status IN ('ACTIVE', 'INACTIVE', 'OFFLINE')", name="ck_cameras_status"),
    )
    op.create_index("ix_cameras_status", "cameras", ["status"])
    op.create_index("ix_cameras_geom", "cameras", ["geom"], postgresql_using="gist")

    op.create_table(
        "vehicles",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("camera_id", sa.Integer(), sa.ForeignKey("cameras.id", ondelete="CASCADE"), nullable=False),
        sa.Column("session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tracker_id", sa.Integer(), nullable=False),
        sa.Column("vehicle_type", sa.String(32), nullable=False),
        sa.Column("first_seen", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("camera_id", "session_id", "tracker_id", name="uq_vehicles_camera_session_tracker"),
        sa.CheckConstraint("tracker_id > 0", name="ck_vehicles_tracker_id_positive"),
    )
    op.create_index("ix_vehicles_camera_last_seen", "vehicles", ["camera_id", "last_seen"])

    op.create_table(
        "vehicle_tracks",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("vehicle_id", sa.BigInteger(), sa.ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column(
            "geom",
            geoalchemy2.Geography(geometry_type="POINT", srid=4326, spatial_index=False),
        ),
        sa.Column("speed", sa.Float()),
        sa.Column("speed_unit", sa.String(24), nullable=False, server_default=sa.text("'unknown'")),
        sa.Column("direction", sa.String(16)),
        sa.Column("lane", sa.String(64)),
        sa.CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_vehicle_tracks_coordinate_pair",
        ),
        sa.CheckConstraint("latitude IS NULL OR latitude BETWEEN -90 AND 90", name="ck_vehicle_tracks_latitude"),
        sa.CheckConstraint("longitude IS NULL OR longitude BETWEEN -180 AND 180", name="ck_vehicle_tracks_longitude"),
        sa.CheckConstraint("speed IS NULL OR speed >= 0", name="ck_vehicle_tracks_speed_nonnegative"),
    )
    op.create_index("ix_vehicle_tracks_vehicle_timestamp", "vehicle_tracks", ["vehicle_id", "timestamp"])
    op.create_index("ix_vehicle_tracks_timestamp", "vehicle_tracks", ["timestamp"])
    op.create_index("ix_vehicle_tracks_geom", "vehicle_tracks", ["geom"], postgresql_using="gist")

    op.create_table(
        "traffic_metrics",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("camera_id", sa.Integer(), sa.ForeignKey("cameras.id", ondelete="CASCADE"), nullable=False),
        sa.Column("session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("frame_number", sa.Integer(), nullable=False),
        sa.Column("timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("vehicle_count", sa.Integer(), nullable=False),
        sa.Column("average_speed", sa.Float()),
        sa.Column("speed_unit", sa.String(24), nullable=False, server_default=sa.text("'unknown'")),
        sa.Column("density", sa.Float(), nullable=False),
        sa.Column("flow_rate", sa.Float(), nullable=False),
        sa.Column("congestion_level", sa.String(16), nullable=False),
        sa.Column("stopped_vehicle_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.UniqueConstraint("camera_id", "session_id", "frame_number", name="uq_metrics_camera_session_frame"),
        sa.CheckConstraint("frame_number >= 1", name="ck_metrics_frame_number_positive"),
        sa.CheckConstraint("vehicle_count >= 0", name="ck_metrics_vehicle_count_nonnegative"),
        sa.CheckConstraint("average_speed IS NULL OR average_speed >= 0", name="ck_metrics_speed_nonnegative"),
        sa.CheckConstraint("density BETWEEN 0 AND 1", name="ck_metrics_density_range"),
        sa.CheckConstraint("flow_rate >= 0", name="ck_metrics_flow_nonnegative"),
        sa.CheckConstraint(
            "congestion_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')", name="ck_metrics_congestion_level"
        ),
    )
    op.create_index("ix_metrics_camera_timestamp", "traffic_metrics", ["camera_id", "timestamp"])
    op.create_index("ix_metrics_timestamp", "traffic_metrics", ["timestamp"])

    op.create_table(
        "anomalies",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("camera_id", sa.Integer(), sa.ForeignKey("cameras.id", ondelete="CASCADE"), nullable=False),
        sa.Column("vehicle_id", sa.BigInteger(), sa.ForeignKey("vehicles.id", ondelete="SET NULL")),
        sa.Column("type", sa.String(64), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column("confidence_semantics", sa.String(120)),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column(
            "geom",
            geoalchemy2.Geography(geometry_type="POINT", srid=4326, spatial_index=False),
        ),
        sa.Column("image_location", sa.JSON()),
        sa.Column("affected_vehicle_ids", sa.JSON(), nullable=False, server_default=sa.text("'[]'::json")),
        sa.Column("detected_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default=sa.text("'NEW'")),
        sa.Column("source_event_key", postgresql.UUID(as_uuid=True), nullable=False),
        sa.UniqueConstraint("source_event_key", name="uq_anomalies_source_event_key"),
        sa.CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_anomalies_coordinate_pair",
        ),
        sa.CheckConstraint("latitude IS NULL OR latitude BETWEEN -90 AND 90", name="ck_anomalies_latitude"),
        sa.CheckConstraint("longitude IS NULL OR longitude BETWEEN -180 AND 180", name="ck_anomalies_longitude"),
        sa.CheckConstraint("confidence BETWEEN 0 AND 1", name="ck_anomalies_confidence_range"),
        sa.CheckConstraint("severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')", name="ck_anomalies_severity"),
        sa.CheckConstraint("status IN ('NEW', 'ACKNOWLEDGED', 'RESOLVED')", name="ck_anomalies_status"),
    )
    op.create_index("ix_anomalies_camera_detected", "anomalies", ["camera_id", "detected_at"])
    op.create_index("ix_anomalies_vehicle_detected", "anomalies", ["vehicle_id", "detected_at"])
    op.create_index("ix_anomalies_status_severity", "anomalies", ["status", "severity"])
    op.create_index("ix_anomalies_type_detected", "anomalies", ["type", "detected_at"])
    op.create_index("ix_anomalies_geom", "anomalies", ["geom"], postgresql_using="gist")


def downgrade() -> None:
    op.drop_index("ix_anomalies_geom", table_name="anomalies")
    op.drop_index("ix_anomalies_type_detected", table_name="anomalies")
    op.drop_index("ix_anomalies_status_severity", table_name="anomalies")
    op.drop_index("ix_anomalies_vehicle_detected", table_name="anomalies")
    op.drop_index("ix_anomalies_camera_detected", table_name="anomalies")
    op.drop_table("anomalies")
    op.drop_index("ix_metrics_timestamp", table_name="traffic_metrics")
    op.drop_index("ix_metrics_camera_timestamp", table_name="traffic_metrics")
    op.drop_table("traffic_metrics")
    op.drop_index("ix_vehicle_tracks_geom", table_name="vehicle_tracks")
    op.drop_index("ix_vehicle_tracks_timestamp", table_name="vehicle_tracks")
    op.drop_index("ix_vehicle_tracks_vehicle_timestamp", table_name="vehicle_tracks")
    op.drop_table("vehicle_tracks")
    op.drop_index("ix_vehicles_camera_last_seen", table_name="vehicles")
    op.drop_table("vehicles")
    op.drop_index("ix_cameras_geom", table_name="cameras")
    op.drop_index("ix_cameras_status", table_name="cameras")
    op.drop_table("cameras")
