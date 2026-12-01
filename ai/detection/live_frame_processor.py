"""Session-scoped processing for browser-sampled video frames."""

from __future__ import annotations

import logging
import math
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ai.analytics.config import load_analytics_settings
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
SESSION_TTL_SECONDS = 30 * 60
MAX_TRACKING_SESSIONS = 32


@dataclass
class _FrameSession:
    tracker: VehicleTracker
    analyzer: TrafficAnalyzer
    anomaly_engine: AnomalyEngine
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

    def _load_pipeline(self) -> None:
        if self._detector is not None:
            return
        config = load_config(self.config_path)
        analytics_settings = load_analytics_settings(self.config_path)
        anomaly_settings = load_anomaly_settings(self.config_path)
        detector = VehicleDetector(config.detection)
        self._config = config
        self._analytics_settings = analytics_settings
        self._anomaly_settings = anomaly_settings
        self._detector = detector

    def process_jpeg(
        self,
        jpeg_bytes: bytes,
        *,
        session_id: str,
        frame_number: int,
        frame_rate: float = 5.0,
        video_time_seconds: float | None = None,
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

            now = time.monotonic()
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
                    analyzer=TrafficAnalyzer(self._analytics_settings, self._config.detection.vehicle_classes),
                    anomaly_engine=AnomalyEngine(self._anomaly_settings),
                    last_used=now,
                )
                self._sessions[session_id] = session

            session.last_used = now
            timestamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            source_time = video_time_seconds if video_time_seconds is not None else (frame_number - 1) / frame_rate
            detected = self._detector.detect_frame(image)
            tracked = session.tracker.update(
                detected,
                image,
                frame_number=frame_number,
                timestamp=timestamp,
                video_time_seconds=source_time,
            )
            tracked, metrics = session.analyzer.update(
                tracked,
                frame_width=width,
                frame_height=height,
                frame_number=frame_number,
                video_time_seconds=source_time,
                timestamp=timestamp,
                frame_rate=frame_rate,
            )
            anomalies, metrics = session.anomaly_engine.update(
                metrics,
                tracked,
                video_time_seconds=source_time,
                frame_width=width,
                frame_height=height,
            )

        return {
            "frame_number": frame_number,
            "timestamp": timestamp,
            "video_time_seconds": source_time,
            "width": width,
            "height": height,
            "detections": tracked,
            "metrics": metrics,
            "anomalies": anomalies,
            "detection_source": "YOLO + ByteTrack",
        }


live_frame_processor = LiveFrameProcessor()
