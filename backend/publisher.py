"""Optional HTTP adapter that forwards real AI pipeline output to the Phase 6 API."""

from __future__ import annotations

import logging
import os
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
from dotenv import load_dotenv

from ai.traffic_frame import UnifiedTrafficFrame


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[1]
load_dotenv(PROJECT_ROOT / ".env")


class BackendPublisher:
    """Send actual per-frame data to `/api/ingest/frame` when enabled by environment."""

    def __init__(
        self,
        base_url: str,
        camera_id: int,
        timeout_seconds: float = 1.5,
        stream_fps: float = 8.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.camera_id = camera_id
        self.stream_fps = max(0.0, min(20.0, stream_fps))
        self.session_id = str(uuid4())
        self._client = httpx.Client(timeout=timeout_seconds)
        self._retry_after = 0.0
        self._retry_delay = 1.0
        self._stream_retry_after = 0.0
        self._stream_retry_delay = 1.0
        self._last_stream_publish = 0.0

    @classmethod
    def from_environment(cls) -> "BackendPublisher | None":
        """Build an adapter only when both an API base URL and existing camera ID are configured."""
        base_url = os.getenv("TRAFFIC_BACKEND_URL", "").strip()
        raw_camera_id = os.getenv("TRAFFIC_BACKEND_CAMERA_ID", "").strip()
        if not base_url and not raw_camera_id:
            return None
        if not base_url or not raw_camera_id:
            LOGGER.warning(
                "Backend publishing is disabled: set both TRAFFIC_BACKEND_URL and TRAFFIC_BACKEND_CAMERA_ID."
            )
            return None
        try:
            camera_id = int(raw_camera_id)
        except ValueError:
            LOGGER.error("Backend publishing is disabled: TRAFFIC_BACKEND_CAMERA_ID must be an integer.")
            return None
        if camera_id <= 0:
            LOGGER.error("Backend publishing is disabled: TRAFFIC_BACKEND_CAMERA_ID must be positive.")
            return None
        try:
            parsed_url = httpx.URL(base_url)
            if parsed_url.scheme not in {"http", "https"} or not parsed_url.host:
                raise ValueError("URL must be an absolute HTTP or HTTPS URL.")
        except (httpx.InvalidURL, ValueError):
            LOGGER.error("Backend publishing is disabled: TRAFFIC_BACKEND_URL must be a valid HTTP(S) URL.")
            return None
        try:
            stream_fps = float(os.getenv("TRAFFIC_STREAM_FPS", "8"))
            if stream_fps < 0:
                raise ValueError("must not be negative")
        except ValueError:
            LOGGER.warning("Invalid TRAFFIC_STREAM_FPS; using the 8 FPS default")
            stream_fps = 8.0
        publisher = cls(base_url, camera_id, stream_fps=stream_fps)
        LOGGER.info(
            "Publishing video metrics to %s for camera ID %d; annotated stream %.1f FPS",
            publisher.base_url,
            camera_id,
            publisher.stream_fps,
        )
        return publisher

    def publish_frame(
        self,
        frame_number: int,
        traffic_metrics: dict[str, Any],
        tracked_vehicles: list[dict[str, Any]],
        anomalies: list[dict[str, Any]],
    ) -> bool:
        """Publish one frame; temporary API outages are logged and do not stop detection."""
        now = time.monotonic()
        if now < self._retry_after:
            return False

        payload = {
            "camera_id": self.camera_id,
            "session_id": self.session_id,
            "frame_number": frame_number,
            "metrics": {
                "timestamp": traffic_metrics["timestamp"],
                # Store the instantaneous count, not cumulative unique IDs, in warehouse metrics.
                "vehicle_count": traffic_metrics["active_vehicle_count"],
                "average_speed": traffic_metrics["average_speed"],
                "speed_unit": traffic_metrics["speed_unit"],
                "density": traffic_metrics["density"],
                "flow_rate": traffic_metrics["flow_rate"],
                "congestion_level": traffic_metrics["congestion_level"],
                "stopped_vehicle_count": traffic_metrics.get("stopped_vehicle_count", 0),
            },
            "tracked_vehicles": [
                {
                    "track_id": int(vehicle["track_id"]),
                    "vehicle_type": vehicle["class_name"],
                    "timestamp": vehicle["timestamp"],
                    "speed": vehicle.get("estimated_speed"),
                    "speed_unit": vehicle.get("speed_unit", "unknown"),
                    "direction": vehicle.get("direction"),
                    "latitude": vehicle.get("latitude"),
                    "longitude": vehicle.get("longitude"),
                    "lane": vehicle.get("lane"),
                }
                for vehicle in tracked_vehicles
            ],
            "anomalies": [
                {
                    "type": event["type"],
                    "severity": event["severity"],
                    "confidence": event["confidence"],
                    "confidence_semantics": event.get("confidence_semantics"),
                    "detected_at": event["timestamp"],
                    "latitude": event.get("latitude"),
                    "longitude": event.get("longitude"),
                    # SUMO events carry geographic coordinates but no image-space location.
                    "image_location": event.get("image_location", event.get("location")),
                    "affected_vehicles": event.get("affected_vehicles", []),
                    "description": event["description"],
                    "status": "NEW",
                }
                for event in anomalies
            ],
        }
        try:
            response = self._client.post(f"{self.base_url}/api/ingest/frame", json=payload)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            LOGGER.warning(
                "Could not publish frame %d to the backend (%s); next publish attempt in %.1fs",
                frame_number,
                exc,
                self._retry_delay,
            )
            self._retry_after = now + self._retry_delay
            self._retry_delay = min(self._retry_delay * 2, 30.0)
            return False

        self._retry_delay = 1.0
        self._retry_after = 0.0
        LOGGER.debug("Published frame %d to backend", frame_number)
        return True

    def publish_traffic_frame(self, frame: UnifiedTrafficFrame) -> bool:
        """Publish a source-neutral frame produced by video or simulation analytics."""
        return self.publish_frame(
            frame.frame_number,
            frame.metrics,
            frame.tracked_vehicles,
            frame.anomalies,
        )

    def publish_video_frame(self, frame_number: int, frame: Any) -> bool:
        """Send a rate-limited annotated JPEG for the dashboard's live MJPEG stream."""
        if self.stream_fps <= 0:
            return False
        now = time.monotonic()
        if now - self._last_stream_publish < 1.0 / self.stream_fps or now < self._stream_retry_after:
            return False
        self._last_stream_publish = now

        try:
            import cv2

            encoded_ok, encoded = cv2.imencode(
                ".jpg",
                frame,
                [cv2.IMWRITE_JPEG_QUALITY, 82],
            )
            if not encoded_ok:
                LOGGER.warning("Could not encode annotated frame %d for browser streaming", frame_number)
                return False
            response = self._client.post(
                f"{self.base_url}/api/cameras/{self.camera_id}/stream/frame",
                content=encoded.tobytes(),
                headers={"Content-Type": "image/jpeg"},
            )
            response.raise_for_status()
        except Exception as exc:
            LOGGER.warning(
                "Could not stream annotated frame %d to the backend (%s); retrying in %.1fs",
                frame_number,
                exc,
                self._stream_retry_delay,
            )
            self._stream_retry_after = now + self._stream_retry_delay
            self._stream_retry_delay = min(self._stream_retry_delay * 2, 30.0)
            return False

        self._stream_retry_delay = 1.0
        self._stream_retry_after = 0.0
        return True

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "BackendPublisher":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()
