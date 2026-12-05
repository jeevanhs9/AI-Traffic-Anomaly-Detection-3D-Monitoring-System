"""PostgreSQL/PostGIS persistence models."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from geoalchemy2 import Geography
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.dialects.postgresql import UUID as PGUUID


class Base(DeclarativeBase):
    """Declarative metadata for Alembic and ORM queries."""


class Camera(Base):
    __tablename__ = "cameras"
    __table_args__ = (
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_cameras_coordinate_pair",
        ),
        CheckConstraint("latitude IS NULL OR latitude BETWEEN -90 AND 90", name="ck_cameras_latitude"),
        CheckConstraint("longitude IS NULL OR longitude BETWEEN -180 AND 180", name="ck_cameras_longitude"),
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE', 'OFFLINE')", name="ck_cameras_status"),
        CheckConstraint("source_type IN ('LIVE_VIDEO', 'SIMULATION')", name="ck_cameras_source_type"),
        Index("ix_cameras_status", "status"),
        Index("ix_cameras_source_type", "source_type"),
        Index("ix_cameras_geom", "geom", postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False, unique=True)
    location: Mapped[str | None] = mapped_column(String(300))
    source_type: Mapped[str] = mapped_column(
        String(16), nullable=False, default="LIVE_VIDEO", server_default=text("'LIVE_VIDEO'")
    )
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    geom: Mapped[Any | None] = mapped_column(Geography(geometry_type="POINT", srid=4326, spatial_index=False))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ACTIVE", server_default=text("'ACTIVE'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Vehicle(Base):
    __tablename__ = "vehicles"
    __table_args__ = (
        UniqueConstraint("camera_id", "session_id", "tracker_id", name="uq_vehicles_camera_session_tracker"),
        CheckConstraint("tracker_id > 0", name="ck_vehicles_tracker_id_positive"),
        Index("ix_vehicles_camera_last_seen", "camera_id", "last_seen"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"), nullable=False)
    session_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
    tracker_id: Mapped[int] = mapped_column(Integer, nullable=False)
    vehicle_type: Mapped[str] = mapped_column(String(32), nullable=False)
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class VehicleTrack(Base):
    __tablename__ = "vehicle_tracks"
    __table_args__ = (
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_vehicle_tracks_coordinate_pair",
        ),
        CheckConstraint("latitude IS NULL OR latitude BETWEEN -90 AND 90", name="ck_vehicle_tracks_latitude"),
        CheckConstraint("longitude IS NULL OR longitude BETWEEN -180 AND 180", name="ck_vehicle_tracks_longitude"),
        CheckConstraint("speed IS NULL OR speed >= 0", name="ck_vehicle_tracks_speed_nonnegative"),
        Index("ix_vehicle_tracks_vehicle_timestamp", "vehicle_id", "timestamp"),
        Index("ix_vehicle_tracks_timestamp", "timestamp"),
        Index("ix_vehicle_tracks_geom", "geom", postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    vehicle_id: Mapped[int] = mapped_column(ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    geom: Mapped[Any | None] = mapped_column(Geography(geometry_type="POINT", srid=4326, spatial_index=False))
    speed: Mapped[float | None] = mapped_column(Float)
    speed_unit: Mapped[str] = mapped_column(
        String(24), nullable=False, default="unknown", server_default=text("'unknown'")
    )
    direction: Mapped[str | None] = mapped_column(String(16))
    lane: Mapped[str | None] = mapped_column(String(64))
    confidence: Mapped[float | None] = mapped_column(Float)
    bbox: Mapped[dict[str, int] | None] = mapped_column(JSON)
    center: Mapped[dict[str, int] | None] = mapped_column(JSON)
    trajectory: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON)
    is_emergency: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    road_id: Mapped[str | None] = mapped_column(String(120))
    lane_id: Mapped[str | None] = mapped_column(String(64))
    lane_index: Mapped[int | None] = mapped_column(Integer)
    lane_count: Mapped[int | None] = mapped_column(Integer)
    lane_type: Mapped[str | None] = mapped_column(String(48))
    speed_limit_kmh: Mapped[float | None] = mapped_column(Float)
    expected_direction: Mapped[str | None] = mapped_column(String(16))
    intersection_id: Mapped[str | None] = mapped_column(String(120))
    allowed_vehicle_types: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    active_violations: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    violation_severity: Mapped[str | None] = mapped_column(String(16))
    compliance_vehicle_id: Mapped[str | None] = mapped_column(String(120))
    compliance_context_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="not_configured", server_default=text("'not_configured'")
    )


class TrafficMetric(Base):
    __tablename__ = "traffic_metrics"
    __table_args__ = (
        UniqueConstraint("camera_id", "session_id", "frame_number", name="uq_metrics_camera_session_frame"),
        CheckConstraint("frame_number >= 1", name="ck_metrics_frame_number_positive"),
        CheckConstraint("vehicle_count >= 0", name="ck_metrics_vehicle_count_nonnegative"),
        CheckConstraint("average_speed IS NULL OR average_speed >= 0", name="ck_metrics_speed_nonnegative"),
        CheckConstraint("density BETWEEN 0 AND 1", name="ck_metrics_density_range"),
        CheckConstraint("flow_rate >= 0", name="ck_metrics_flow_nonnegative"),
        CheckConstraint(
            "congestion_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')", name="ck_metrics_congestion_level"
        ),
        Index("ix_metrics_camera_timestamp", "camera_id", "timestamp"),
        Index("ix_metrics_timestamp", "timestamp"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"), nullable=False)
    session_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
    frame_number: Mapped[int] = mapped_column(Integer, nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    vehicle_count: Mapped[int] = mapped_column(Integer, nullable=False)
    average_speed: Mapped[float | None] = mapped_column(Float)
    speed_unit: Mapped[str] = mapped_column(
        String(24), nullable=False, default="unknown", server_default=text("'unknown'")
    )
    density: Mapped[float] = mapped_column(Float, nullable=False)
    flow_rate: Mapped[float] = mapped_column(Float, nullable=False)
    congestion_level: Mapped[str] = mapped_column(String(16), nullable=False)
    stopped_vehicle_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default=text("0"))


class Anomaly(Base):
    __tablename__ = "anomalies"
    __table_args__ = (
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_anomalies_coordinate_pair",
        ),
        CheckConstraint("latitude IS NULL OR latitude BETWEEN -90 AND 90", name="ck_anomalies_latitude"),
        CheckConstraint("longitude IS NULL OR longitude BETWEEN -180 AND 180", name="ck_anomalies_longitude"),
        CheckConstraint("confidence BETWEEN 0 AND 1", name="ck_anomalies_confidence_range"),
        CheckConstraint("severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')", name="ck_anomalies_severity"),
        CheckConstraint("status IN ('NEW', 'ACKNOWLEDGED', 'RESOLVED')", name="ck_anomalies_status"),
        UniqueConstraint("source_event_key", name="uq_anomalies_source_event_key"),
        Index("ix_anomalies_camera_detected", "camera_id", "detected_at"),
        Index("ix_anomalies_vehicle_detected", "vehicle_id", "detected_at"),
        Index("ix_anomalies_status_severity", "status", "severity"),
        Index("ix_anomalies_type_detected", "type", "detected_at"),
        Index("ix_anomalies_geom", "geom", postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    camera_id: Mapped[int] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"), nullable=False)
    vehicle_id: Mapped[int | None] = mapped_column(ForeignKey("vehicles.id", ondelete="SET NULL"))
    type: Mapped[str] = mapped_column(String(64), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    confidence_semantics: Mapped[str | None] = mapped_column(String(120))
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    geom: Mapped[Any | None] = mapped_column(Geography(geometry_type="POINT", srid=4326, spatial_index=False))
    image_location: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    affected_vehicle_ids: Mapped[list[int]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'::json")
    )
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="NEW", server_default=text("'NEW'"))
    source_event_key: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)


class VehicleViolation(Base):
    """Observed vehicle-rule event; DEMO registrations never replace track IDs."""

    __tablename__ = "vehicle_violations"
    __table_args__ = (
        UniqueConstraint("event_key", name="uq_vehicle_violations_event_key"),
        CheckConstraint(
            "violation_type IN ('OVER_SPEEDING', 'WRONG_WAY', 'WRONG_LANE', 'RED_LIGHT')",
            name="ck_vehicle_violations_type",
        ),
        CheckConstraint("severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')", name="ck_vehicle_violations_severity"),
        CheckConstraint("source_mode IN ('LIVE_VIDEO', 'SIMULATION')", name="ck_vehicle_violations_source"),
        CheckConstraint("challan_status = 'DEMO ONLY'", name="ck_vehicle_violations_demo_only"),
        CheckConstraint("speed IS NULL OR speed >= 0", name="ck_vehicle_violations_speed_nonnegative"),
        CheckConstraint("speed_limit IS NULL OR speed_limit >= 0", name="ck_vehicle_violations_limit_nonnegative"),
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_vehicle_violations_coordinate_pair",
        ),
        Index("ix_vehicle_violations_vehicle_time", "vehicle_id", "timestamp"),
        Index("ix_vehicle_violations_camera_time", "camera_id", "timestamp"),
        Index("ix_vehicle_violations_type_time", "violation_type", "timestamp"),
        Index("ix_vehicle_violations_intersection_time", "intersection", "timestamp"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    event_key: Mapped[str] = mapped_column(String(255), nullable=False)
    vehicle_id: Mapped[str] = mapped_column(String(100), nullable=False)
    registration_number: Mapped[str] = mapped_column(String(40), nullable=False)
    vehicle_type: Mapped[str] = mapped_column(String(32), nullable=False)
    violation_type: Mapped[str] = mapped_column(String(24), nullable=False)
    speed: Mapped[float | None] = mapped_column(Float)
    speed_limit: Mapped[float | None] = mapped_column(Float)
    lane: Mapped[str | None] = mapped_column(String(64))
    expected_lane: Mapped[str | None] = mapped_column(String(64))
    direction: Mapped[str | None] = mapped_column(String(24))
    expected_direction: Mapped[str | None] = mapped_column(String(24))
    camera_id: Mapped[int | None] = mapped_column(ForeignKey("cameras.id", ondelete="SET NULL"))
    location: Mapped[str | None] = mapped_column(String(300))
    intersection: Mapped[str | None] = mapped_column(String(120))
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    evidence_reference: Mapped[str | None] = mapped_column(String(500))
    challan_status: Mapped[str] = mapped_column(String(16), nullable=False, default="DEMO ONLY", server_default=text("'DEMO ONLY'"))
    source_mode: Mapped[str] = mapped_column(String(16), nullable=False)
