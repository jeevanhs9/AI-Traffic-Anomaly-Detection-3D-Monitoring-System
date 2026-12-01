"""OpenCV video input adapter."""

from __future__ import annotations

import logging
import math
from pathlib import Path
from typing import Any

from .errors import PipelineError


LOGGER = logging.getLogger(__name__)


class VideoSource:
    """Read frames sequentially from a local video file."""

    def __init__(self, source: Path, fallback_frame_rate: float = 30.0) -> None:
        self.source = source.expanduser()
        if not self.source.exists():
            raise PipelineError(f"Video file was not found: {self.source}")
        if not self.source.is_file():
            raise PipelineError(f"Video source must be a local file: {self.source}")

        try:
            import cv2
        except ImportError as exc:
            raise PipelineError(
                "OpenCV is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc
        self.cv2 = cv2

        try:
            self.capture = cv2.VideoCapture(str(self.source))
        except cv2.error as exc:
            raise PipelineError(f"OpenCV could not open video '{self.source}': {exc}") from exc
        if not self.capture.isOpened():
            self.capture.release()
            raise PipelineError(
                f"Could not open video: {self.source}. Check that it is a readable MP4 supported by your OpenCV installation."
            )

        reported_frame_rate = float(self.capture.get(cv2.CAP_PROP_FPS))
        if math.isfinite(reported_frame_rate) and reported_frame_rate > 0:
            self.frames_per_second = reported_frame_rate
        else:
            self.frames_per_second = fallback_frame_rate
            LOGGER.warning(
                "Video %s did not report a valid frame rate; using configured fallback %.2f FPS",
                self.source,
                fallback_frame_rate,
            )
        self.frames_read = 0
        LOGGER.info("Opened video source %s", self.source)

    def read(self) -> Any | None:
        """Return the next frame, or None at normal end of file."""
        try:
            success, frame = self.capture.read()
        except self.cv2.error as exc:
            raise PipelineError(f"OpenCV failed while reading the video: {exc}") from exc

        if not success:
            return None
        if frame is None or getattr(frame, "size", 0) == 0:
            raise PipelineError(f"Video returned an empty frame after frame {self.frames_read}.")

        self.frames_read += 1
        return frame

    def close(self) -> None:
        self.capture.release()

    def __enter__(self) -> "VideoSource":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()
