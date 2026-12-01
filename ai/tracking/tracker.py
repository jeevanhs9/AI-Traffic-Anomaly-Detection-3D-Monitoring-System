"""ByteTrack adapter that converts YOLO detections into tracked vehicles."""

from __future__ import annotations

import logging
from collections import deque
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any

from ai.detection.config import TrackerSettings
from ai.detection.detector import DetectionFrame
from ai.detection.errors import PipelineError


LOGGER = logging.getLogger(__name__)


def utc_timestamp() -> str:
    """Return a readable UTC processing timestamp for a video frame."""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class VehicleTracker:
    """Maintain ByteTrack IDs and bounded center-point history across frames."""

    def __init__(
        self,
        settings: TrackerSettings,
        class_names: dict[int, str],
    ) -> None:
        self.settings = settings
        self.class_names = class_names
        self._trajectories: dict[int, deque[dict[str, Any]]] = {}

        try:
            from ultralytics.trackers.byte_tracker import BYTETracker
        except ImportError as exc:
            raise PipelineError(
                "Ultralytics ByteTrack is unavailable. Install project dependencies with: "
                "python -m pip install -r requirements.txt"
            ) from exc

        tracker_args = SimpleNamespace(
            track_high_thresh=settings.track_high_thresh,
            track_low_thresh=settings.track_low_thresh,
            new_track_thresh=settings.new_track_thresh,
            track_buffer=settings.track_buffer,
            match_thresh=settings.match_thresh,
            fuse_score=settings.fuse_score,
        )
        try:
            self._tracker = BYTETracker(tracker_args)
        except Exception as exc:
            raise PipelineError(f"Could not initialize ByteTrack: {exc}") from exc

        LOGGER.info(
            "Initialized %s (high=%.2f, low=%.2f, buffer=%d frames, trail=%d points)",
            settings.tracker_type,
            settings.track_high_thresh,
            settings.track_low_thresh,
            settings.track_buffer,
            settings.max_trajectory_length,
        )

    def update(
        self,
        detection_frame: DetectionFrame,
        frame: Any,
        frame_number: int,
        timestamp: str | None = None,
        video_time_seconds: float | None = None,
    ) -> list[dict[str, Any]]:
        """Associate current YOLO boxes and return active structured tracks."""
        if frame_number < 1:
            raise ValueError("frame_number must start at 1.")
        frame_timestamp = timestamp or utc_timestamp()

        try:
            rows = self._tracker.update(detection_frame.tracker_input, frame)
        except Exception as exc:
            raise PipelineError(f"ByteTrack update failed on frame {frame_number}: {exc}") from exc

        tracked_vehicles: list[dict[str, Any]] = []
        for row in rows:
            if len(row) < 8:
                raise PipelineError("ByteTrack returned a row with an unexpected format.")

            x1, y1, x2, y2 = (int(round(float(value))) for value in row[:4])
            track_id = int(row[4])
            confidence = float(row[5])
            class_id = int(row[6])
            detection_index = int(row[7])
            class_name = self.class_names.get(class_id)
            if class_name is None:
                LOGGER.warning("ByteTrack returned unknown class ID %d; skipping track %d", class_id, track_id)
                continue
            if detection_index < 0 or detection_index >= len(detection_frame.detections):
                LOGGER.warning(
                    "ByteTrack returned invalid detection index %d on frame %d; skipping track %d",
                    detection_index,
                    frame_number,
                    track_id,
                )
                continue

            center = {"x": (x1 + x2) // 2, "y": (y1 + y2) // 2}
            trajectory = self._trajectories.setdefault(
                track_id,
                deque(maxlen=self.settings.max_trajectory_length),
            )
            trajectory.append(
                {
                    **center,
                    "frame_number": frame_number,
                    "timestamp": frame_timestamp,
                    "video_time_seconds": video_time_seconds,
                }
            )
            tracked_vehicles.append(
                {
                    "track_id": track_id,
                    "class_name": class_name,
                    "confidence": confidence,
                    "bbox": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
                    "center": center,
                    "timestamp": frame_timestamp,
                    "frame_number": frame_number,
                    "video_time_seconds": video_time_seconds,
                    "trajectory": list(trajectory),
                }
            )

        self._discard_stale_trajectories()
        LOGGER.debug("Frame %d: %d active vehicle tracks", frame_number, len(tracked_vehicles))
        return tracked_vehicles

    def _discard_stale_trajectories(self) -> None:
        """Drop cached trails when ByteTrack has removed the corresponding track."""
        live_ids = {
            int(track.track_id)
            for track in (*self._tracker.tracked_stracks, *self._tracker.lost_stracks)
        }
        stale_ids = self._trajectories.keys() - live_ids
        for track_id in stale_ids:
            del self._trajectories[track_id]
            LOGGER.debug("Discarded stale trajectory for track %d", track_id)

