"""Validated API input and output models."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator


CongestionLevel = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
Severity = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
CameraStatus = Literal["ACTIVE", "INACTIVE", "OFFLINE"]
CameraSourceType = Literal["LIVE_VIDEO", "SIMULATION"]
AnomalyStatus = Literal["NEW", "ACKNOWLEDGED", "RESOLVED"]
VehicleViolationType = Literal["OVER_SPEEDING", "WRONG_WAY", "WRONG_LANE", "RED_LIGHT"]
ViolationSeverity = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
ViolationSource = Literal["LIVE_VIDEO", "SIMULATION"]
DetectionSource = Literal["uploaded_video", "webcam", "live_camera", "real_world_video_test"]


class CameraCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    location: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    status: CameraStatus = "ACTIVE"
    source_type: CameraSourceType = "LIVE_VIDEO"

    @field_validator("name")
    @classmethod
    def strip_camera_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name cannot be blank.")
        return value

    @model_validator(mode="after")
    def require_coordinate_pair(self) -> "CameraCreate":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together.")
        return self


class SimulationStartRequest(BaseModel):
    scenario: Literal[
        "NORMAL_TRAFFIC",
        "HEAVY_CONGESTION",
        "SUDDEN_STOP",
        "ROAD_BLOCKAGE",
        "WRONG_WAY_SCENARIO",
        "TRAFFIC_SURGE",
        "SIGNAL_CONGESTION",
    ] = "NORMAL_TRAFFIC"


class CameraRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    location: str | None
    source_type: str
    latitude: float | None
    longitude: float | None
    status: str
    created_at: datetime


class VehicleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    camera_id: int
    session_id: UUID
    tracker_id: int
    vehicle_type: str
    first_seen: datetime
    last_seen: datetime


class VehicleTrackRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    vehicle_id: int
    timestamp: datetime
    latitude: float | None
    longitude: float | None
    speed: float | None
    speed_unit: str
    direction: str | None
    lane: str | None
    confidence: float | None
    bbox: dict[str, int] | None
    center: dict[str, int] | None
    trajectory: list[dict] | None
    is_emergency: bool
    road_id: str | None = None
    lane_id: str | None = None
    lane_index: int | None = None
    lane_count: int | None = None
    lane_type: str | None = None
    speed_limit_kmh: float | None = None
    expected_direction: str | None = None
    intersection_id: str | None = None
    allowed_vehicle_types: list[str] = Field(default_factory=list)
    active_violations: list[VehicleViolationType] = Field(default_factory=list)
    violation_severity: ViolationSeverity | None = None
    compliance_vehicle_id: str | None = None
    compliance_context_status: Literal["configured", "outside_configured_lanes", "not_configured"] = "not_configured"


class TrafficMetricRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    camera_id: int
    session_id: UUID
    frame_number: int
    timestamp: datetime
    vehicle_count: int
    average_speed: float | None
    speed_unit: str
    density: float
    flow_rate: float
    congestion_level: str
    stopped_vehicle_count: int


class AnomalyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    camera_id: int
    vehicle_id: int | None
    type: str
    severity: str
    confidence: float
    confidence_semantics: str | None
    latitude: float | None
    longitude: float | None
    image_location: dict | None
    affected_vehicle_ids: list[int]
    detected_at: datetime
    description: str
    status: str


class TrafficMetricInput(BaseModel):
    timestamp: AwareDatetime
    vehicle_count: int = Field(ge=0, description="Active tracked vehicles in this frame")
    average_speed: float | None = Field(default=None, ge=0)
    speed_unit: str = Field(default="unknown", max_length=24)
    density: float = Field(ge=0, le=1)
    flow_rate: float = Field(ge=0)
    congestion_level: CongestionLevel
    stopped_vehicle_count: int = Field(default=0, ge=0)


class TrackedVehicleInput(BaseModel):
    track_id: int = Field(gt=0)
    vehicle_type: str = Field(min_length=1, max_length=32)
    timestamp: AwareDatetime | None = None
    speed: float | None = Field(default=None, ge=0)
    speed_unit: str = Field(default="unknown", max_length=24)
    direction: str | None = Field(default=None, max_length=16)
    lane: str | None = Field(default=None, max_length=64)
    confidence: float | None = Field(default=None, ge=0, le=1)
    bbox: dict[str, int] | None = None
    center: dict[str, int] | None = None
    trajectory: list[dict] | None = None
    road_id: str | None = Field(default=None, max_length=120)
    lane_id: str | None = Field(default=None, max_length=64)
    lane_index: int | None = Field(default=None, ge=0)
    lane_count: int | None = Field(default=None, ge=1)
    lane_type: str | None = Field(default=None, max_length=48)
    speed_limit_kmh: float | None = Field(default=None, ge=0)
    expected_direction: str | None = Field(default=None, max_length=16)
    intersection_id: str | None = Field(default=None, max_length=120)
    allowed_vehicle_types: list[str] = Field(default_factory=list)
    active_violations: list[VehicleViolationType] = Field(default_factory=list)
    violation_severity: ViolationSeverity | None = None
    compliance_vehicle_id: str | None = Field(default=None, max_length=120)
    compliance_context_status: Literal["configured", "outside_configured_lanes", "not_configured"] = "not_configured"
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def require_coordinate_pair(self) -> "TrackedVehicleInput":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together.")
        return self


class AnomalyInput(BaseModel):
    type: str = Field(min_length=1, max_length=64)
    severity: Severity
    confidence: float = Field(ge=0, le=1)
    confidence_semantics: str | None = Field(default=None, max_length=120)
    detected_at: AwareDatetime | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    image_location: dict | None = None
    affected_vehicles: list[int] = Field(default_factory=list)
    description: str = Field(min_length=1)
    status: AnomalyStatus = "NEW"

    @model_validator(mode="after")
    def require_coordinate_pair(self) -> "AnomalyInput":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together.")
        if any(track_id <= 0 for track_id in self.affected_vehicles):
            raise ValueError("affected_vehicles must contain positive tracker IDs.")
        return self


class FrameIngestInput(BaseModel):
    camera_id: int = Field(gt=0)
    session_id: UUID
    frame_number: int = Field(ge=1)
    source: DetectionSource = "live_camera"
    video_time_seconds: float | None = Field(default=None, ge=0)
    metrics: TrafficMetricInput
    tracked_vehicles: list[TrackedVehicleInput] = Field(default_factory=list)
    anomalies: list[AnomalyInput] = Field(default_factory=list)

    @model_validator(mode="after")
    def require_unique_track_ids(self) -> "FrameIngestInput":
        track_ids = [vehicle.track_id for vehicle in self.tracked_vehicles]
        if len(track_ids) != len(set(track_ids)):
            raise ValueError("tracked_vehicles must not contain duplicate track IDs in one frame.")
        return self


class FrameIngestResponse(BaseModel):
    accepted: bool = True
    duplicate: bool = False
    metric_id: int | None = None
    anomaly_ids: list[int] = Field(default_factory=list)


class VehicleViolationInput(BaseModel):
    event_key: str = Field(min_length=1, max_length=255)
    vehicle_id: str = Field(min_length=1, max_length=100, description="Existing internal track identity; never replaced by the demo plate.")
    registration_number: str = Field(min_length=1, max_length=40)
    vehicle_type: str = Field(min_length=1, max_length=32)
    violation_type: VehicleViolationType
    speed: float | None = Field(default=None, ge=0)
    speed_limit: float | None = Field(default=None, ge=0)
    lane: str | None = Field(default=None, max_length=64)
    expected_lane: str | None = Field(default=None, max_length=64)
    direction: str | None = Field(default=None, max_length=24)
    expected_direction: str | None = Field(default=None, max_length=24)
    camera_id: int | None = Field(default=None, gt=0)
    location: str | None = Field(default=None, max_length=300)
    intersection: str | None = Field(default=None, max_length=120)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    timestamp: AwareDatetime
    severity: ViolationSeverity
    evidence_reference: str | None = Field(default=None, max_length=500)
    challan_status: Literal["DEMO ONLY"] = "DEMO ONLY"
    source_mode: ViolationSource

    @field_validator("registration_number")
    @classmethod
    def require_known_registration_namespace(cls, value: str) -> str:
        value = value.strip()
        return value

    @model_validator(mode="after")
    def require_source_appropriate_registration(self) -> "VehicleViolationInput":
        if self.source_mode == "SIMULATION" and not self.registration_number.startswith("DEMO-KA "):
            raise ValueError("Simulation registration_number must use the DEMO-KA synthetic namespace.")
        if self.source_mode == "LIVE_VIDEO" and self.registration_number != "NOT READ":
            raise ValueError("Live video registration_number must be NOT READ unless plate recognition is implemented.")
        return self

    @model_validator(mode="after")
    def require_coordinate_pair(self) -> "VehicleViolationInput":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together.")
        return self


class VehicleViolationRead(VehicleViolationInput):
    id: int
