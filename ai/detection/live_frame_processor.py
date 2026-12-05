"""Session-scoped processing for browser-sampled video frames."""

from __future__ import annotations

import logging
import math
import threading
import time
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ai.analytics.config import load_analytics_settings
from ai.analytics.camera_context import CameraProfile, DirectionStabilizer, load_camera_profiles, point_in_polygon
from ai.analytics.traffic_analyzer import TrafficAnalyzer
from ai.anomaly.anomaly_engine import AnomalyEngine
from ai.anomaly.config import load_anomaly_settings
from ai.detection.config import AppConfig, load_config
from ai.detection.detector import VehicleDetector
from ai.detection.errors import PipelineError
from ai.tracking.tracker import VehicleTracker


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG_PATH = PROJECT_ROOT / "config" / "config.yaml"
DEFAULT_CAMERA_REGIONS_PATH = PROJECT_ROOT / "config" / "camera_regions.yaml"
SESSION_TTL_SECONDS = 30 * 60
CLOSED_SESSION_TTL_SECONDS = 60 * 60
MAX_TRACKING_SESSIONS = 32
MAX_CLOSED_SESSIONS = 1_024


@dataclass
class _FrameSession:
    tracker: VehicleTracker
    analyzer: TrafficAnalyzer
    anomaly_engine: AnomalyEngine
    camera_profile: CameraProfile | None
    direction_stabilizer: DirectionStabilizer
    last_used: float


class LiveFrameProcessor:
    """Reuse the project's YOLO, ByteTrack, analytics and anomaly pipeline for JPEG frames."""

    def __init__(self, config_path: Path = DEFAULT_CONFIG_PATH) -> None:
        self.config_path = config_path
        self._lock = threading.RLock()
        self._config: AppConfig | None = None
        self._detector: VehicleDetector | None = None
        self._analytics_settings = None
        self._anomaly_settings = None
        self._sessions: dict[str, _FrameSession] = {}
        self._closed_sessions: dict[str, float] = {}
        self._camera_profiles: dict[str, CameraProfile] | None = None

    def _load_pipeline(self) -> None:
        if self._detector is not None:
            return
        config = load_config(self.config_path)
        analytics_settings = load_analytics_settings(self.config_path)
        anomaly_settings = load_anomaly_settings(self.config_path)
        # Keep the higher-resolution offline video path independent from live frame latency.
        detector = VehicleDetector(replace(config.detection, image_size=config.detection.live_image_size))
        self._config = config
        self._analytics_settings = analytics_settings
        self._anomaly_settings = anomaly_settings
        self._detector = detector

    def prepare(self) -> dict[str, Any]:
        """Load and report the one shared model plus the installed ByteTrack adapter."""
        with self._lock:
            self._load_pipeline()
            assert self._config is not None and self._detector is not None
            try:
                # Construct and discard a tracker to verify the installed Ultralytics API,
                # configuration shape, and runtime dependencies before inference starts.
                VehicleTracker(self._config.tracking, self._detector.class_names)
            except Exception as exc:
                raise PipelineError(f"TRACKING INITIALIZATION FAILED: {exc}") from exc
            warmup_ms = self._detector.warmup()
            return {
                "status": "ready",
                "model": self._config.detection.model_path,
                "model_loaded": True,
                "device": self._detector.device_label,
                "inference_device": "cuda" if self._detector.device != "cpu" else "cpu",
                "cuda_active": self._detector.device != "cpu",
                "gpu_name": self._detector.gpu_name,
                "precision": self._detector.precision,
                "gpu_memory": self._detector.gpu_memory_status(),
                "tracker": "ByteTrack",
                "tracker_ready": True,
                "warmup_complete": True,
                "warmup_ms": round(warmup_ms, 2),
                "classes": sorted(set(self._detector.class_names.values())),
                "ambulance_detection_supported": "ambulance" in self._detector.class_names.values(),
                "active_sessions": len(self._sessions),
                "camera_profiles_configured": bool(self._profiles()),
            }

    def _profiles(self) -> dict[str, CameraProfile]:
        if self._camera_profiles is None:
            self._camera_profiles = load_camera_profiles(DEFAULT_CAMERA_REGIONS_PATH)
        return self._camera_profiles

    def camera_compliance_profiles(self) -> dict[str, Any]:
        """Return selectable calibrated profiles without exposing polygon coordinates."""
        profiles = self._profiles()
        return {
            "status": "configured" if profiles else "unconfigured",
            "detail": None if profiles else "LANE CONTEXT NOT CONFIGURED · Calibrate a camera profile in config/camera_regions.yaml.",
            "profiles": [
                {
                    "id": profile.profile_id,
                    "name": profile.name,
                    "meters_per_pixel": profile.meters_per_pixel,
                    "lane_count": len(profile.lanes),
                    "road_ids": sorted({lane.road_id for lane in profile.lanes}),
                    "speed_tolerance_kmh": profile.speed_tolerance_kmh,
                    "speed_clearance_kmh": profile.speed_clearance_kmh,
                    "speed_confirmation_seconds": profile.speed_confirmation_seconds,
                    "direction_confirmation_frames": profile.direction_confirmation_frames,
                }
                for profile in profiles.values()
            ],
        }

    @property
    def model_loaded(self) -> bool:
        """Report the shared model state for readiness errors without exposing it."""
        with self._lock:
            return self._detector is not None

    def close_session(self, session_id: str) -> bool:
        """Release ByteTrack, analytics, and anomaly state when a browser source ends."""
        with self._lock:
            removed = self._sessions.pop(session_id, None) is not None
            self._closed_sessions[session_id] = time.monotonic()
            if len(self._closed_sessions) > MAX_CLOSED_SESSIONS:
                oldest = min(self._closed_sessions, key=self._closed_sessions.get)
                self._closed_sessions.pop(oldest, None)
            return removed

    def process_jpeg(
        self,
        jpeg_bytes: bytes,
        *,
        session_id: str,
        frame_number: int,
        frame_rate: float = 5.0,
        video_time_seconds: float | None = None,
        profile_id: str | None = None,
        source: str = "live_camera",
        source_name: str | None = None,
        source_width: int | None = None,
        source_height: int | None = None,
        source_duration_seconds: float | None = None,
    ) -> dict[str, Any]:
        """Decode and analyze one JPEG. A lock protects the shared model and tracker state."""
        try:
            import cv2
            import numpy as np
        except ImportError as exc:
            raise PipelineError(
                "OpenCV and NumPy are required for browser frame detection. Install requirements.txt in the backend environment."
            ) from exc

        image = cv2.imdecode(np.frombuffer(jpeg_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if image is None or image.size == 0:
            raise PipelineError("The uploaded JPEG frame could not be decoded.")

        height, width = image.shape[:2]
        if width < 2 or height < 2:
            raise PipelineError("The uploaded frame is too small to process.")
        if video_time_seconds is not None and (
            not math.isfinite(video_time_seconds) or video_time_seconds < 0
        ):
            raise PipelineError("The source video timestamp must be a finite, non-negative number.")

        with self._lock:
            self._load_pipeline()
            assert self._config is not None and self._detector is not None
            assert self._analytics_settings is not None and self._anomaly_settings is not None
            profiles = self._profiles()
            camera_profile = profiles.get(profile_id) if profile_id else None
            if profile_id and camera_profile is None:
                raise PipelineError(f"LANE CONTEXT NOT CONFIGURED · Camera profile '{profile_id}' is not enabled or has no calibrated lane polygons.")

            now = time.monotonic()
            expired_closed = [key for key, closed_at in self._closed_sessions.items()
                              if now - closed_at > CLOSED_SESSION_TTL_SECONDS]
            for key in expired_closed:
                del self._closed_sessions[key]
            if session_id in self._closed_sessions:
                raise PipelineError("This detection session has ended. Start a new source session to resume inference.")
            expired = [key for key, value in self._sessions.items() if now - value.last_used > SESSION_TTL_SECONDS]
            for key in expired:
                del self._sessions[key]
            session = self._sessions.get(session_id)
            if session is None:
                if len(self._sessions) >= MAX_TRACKING_SESSIONS:
                    oldest = min(self._sessions, key=lambda key: self._sessions[key].last_used)
                    del self._sessions[oldest]
                session = _FrameSession(
                    tracker=VehicleTracker(self._config.tracking, self._detector.class_names),
                    analyzer=TrafficAnalyzer(
                        replace(self._analytics_settings, meters_per_pixel=camera_profile.meters_per_pixel)
                        if camera_profile else self._analytics_settings,
                        self._config.detection.vehicle_classes,
                    ),
                    anomaly_engine=AnomalyEngine(self._anomaly_settings),
                    camera_profile=camera_profile,
                    direction_stabilizer=DirectionStabilizer(),
                    last_used=now,
                )
                self._sessions[session_id] = session

            elif (session.camera_profile.profile_id if session.camera_profile else None) != profile_id:
                raise PipelineError("The camera road/lane profile cannot change during an active ByteTrack session. Start a new source session.")

            session.last_used = now
            timestamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            source_time = video_time_seconds if video_time_seconds is not None else (frame_number - 1) / frame_rate
            processing_started = time.perf_counter()
            if frame_number == 1:
                safe_name = (source_name or "").replace("\\", "/").rsplit("/", 1)[-1] or "unknown"
                LOGGER.info(
                    "LIVE VIDEO SOURCE: source=%s name=%s native_size=%sx%s duration=%s sec; "
                    "source FPS/frame count are not exposed by the browser decoder",
                    source,
                    safe_name,
                    source_width if source_width is not None else "unknown",
                    source_height if source_height is not None else "unknown",
                    f"{source_duration_seconds:.3f}" if source_duration_seconds is not None else "unknown",
                )
                LOGGER.info(
                    "YOLO INPUT: submitted_frame=%d video_timestamp=%.3f sec width=%d height=%d dtype=%s shape=%s min=%d max=%d mean=%.2f",
                    frame_number,
                    source_time,
                    width,
                    height,
                    image.dtype,
                    image.shape,
                    int(image.min()),
                    int(image.max()),
                    float(image.mean()),
                )
                if source == "uploaded_video":
                    diagnostic_path = PROJECT_ROOT / "debug" / "live" / session_id / "inference_input.jpg"
                    try:
                        diagnostic_path.parent.mkdir(parents=True, exist_ok=True)
                        if cv2.imwrite(str(diagnostic_path), image):
                            LOGGER.info("Saved exact uploaded-video BGR ndarray passed to YOLO: %s", diagnostic_path)
                        else:
                            LOGGER.warning("Could not save uploaded-video inference input to %s", diagnostic_path)
                    except OSError:
                        LOGGER.warning("Could not create uploaded-video diagnostic directory", exc_info=True)
            inference_started = time.perf_counter()
            detected = self._detector.detect_frame(image, diagnostic=frame_number in {1, 31, 61, 91, 121, 181})
            inference_ms = (time.perf_counter() - inference_started) * 1000
            tracking_started = time.perf_counter()
            tracked = session.tracker.update(
                detected,
                image,
                frame_number=frame_number,
                timestamp=timestamp,
                video_time_seconds=source_time,
            )
            tracking_ms = (time.perf_counter() - tracking_started) * 1000
            analytics_started = time.perf_counter()
            tracked, metrics = session.analyzer.update(
                tracked,
                frame_width=width,
                frame_height=height,
                frame_number=frame_number,
                video_time_seconds=source_time,
                timestamp=timestamp,
                frame_rate=frame_rate,
            )
            analytics_ms = (time.perf_counter() - analytics_started) * 1000
            active_track_ids = {int(vehicle["track_id"]) for vehicle in tracked}
            for vehicle in tracked:
                track_id = int(vehicle["track_id"])
                observed_direction = vehicle.get("direction")
                if session.camera_profile:
                    vehicle["direction"] = session.direction_stabilizer.update(
                        track_id, observed_direction, session.camera_profile.direction_confirmation_frames
                    )
                    center = vehicle.get("center") or {}
                    point = (float(center.get("x", -1)) / width, float(center.get("y", -1)) / height)
                    lane = next((candidate for candidate in session.camera_profile.lanes
                                 if point_in_polygon(point, candidate.polygon)), None)
                    road_lanes = [candidate for candidate in session.camera_profile.lanes
                                  if lane is not None and candidate.road_id == lane.road_id]
                    vehicle.update({
                        "road_id": lane.road_id if lane else None,
                        "lane_id": lane.lane_id if lane else None,
                        "lane_index": next((i for i, candidate in enumerate(road_lanes) if candidate.lane_id == lane.lane_id), None) if lane else None,
                        "lane_count": len(road_lanes) if lane else None,
                        "lane_type": lane.lane_type if lane else None,
                        "speed_limit_kmh": lane.speed_limit_kmh if lane else None,
                        "expected_direction": lane.allowed_direction if lane else None,
                        "allowed_vehicle_types": list(lane.allowed_vehicle_types) if lane else [],
                        "intersection_id": lane.intersection_id if lane else None,
                        "compliance_context_status": "configured" if lane else "outside_configured_lanes",
                    })
                else:
                    vehicle.update({
                        "road_id": None, "lane_id": None, "lane_index": None, "lane_count": None,
                        "lane_type": None, "speed_limit_kmh": None, "expected_direction": None,
                        "allowed_vehicle_types": [], "intersection_id": None,
                        "compliance_context_status": "not_configured",
                    })
            session.direction_stabilizer.prune(active_track_ids)
            anomaly_started = time.perf_counter()
            anomalies, metrics = session.anomaly_engine.update(
                metrics,
                tracked,
                video_time_seconds=source_time,
                frame_width=width,
                frame_height=height,
            )
            anomaly_ms = (time.perf_counter() - anomaly_started) * 1000
            processing_ms = (time.perf_counter() - processing_started) * 1000

        return {
            "source": source,
            "source_name": (source_name or "").replace("\\", "/").rsplit("/", 1)[-1] or None,
            "source_width": source_width,
            "source_height": source_height,
            "source_duration_seconds": source_duration_seconds,
            "frame_number": frame_number,
            "timestamp": timestamp,
            "video_time_seconds": source_time,
            "width": width,
            "height": height,
            "detections": tracked,
            "metrics": metrics,
            "anomalies": anomalies,
            "detection_source": "YOLO + ByteTrack",
            "camera_profile_id": profile_id,
            "compliance_context_status": "configured" if session.camera_profile else "not_configured",
            "performance": {
                "inference_ms": round(inference_ms, 2),
                "tracking_ms": round(tracking_ms, 2),
                "analytics_ms": round(analytics_ms, 2),
                "anomaly_ms": round(anomaly_ms, 2),
                "processing_ms": round(processing_ms, 2),
                "processing_fps": round(1000 / processing_ms, 2) if processing_ms > 0 else 0,
                "active_tracks": len(tracked),
                "device": self._detector.device_label,
                "inference_device": "cuda" if self._detector.device != "cpu" else "cpu",
                "precision": self._detector.precision,
                "gpu_memory": self._detector.gpu_memory_status(),
            },
        }


live_frame_processor = LiveFrameProcessor()
