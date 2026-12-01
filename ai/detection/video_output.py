"""OpenCV display output adapter for processed video frames."""

from __future__ import annotations

import logging
from typing import Any

from .config import DisplaySettings
from .errors import PipelineError


LOGGER = logging.getLogger(__name__)


class VideoOutput:
    """Display annotated frames and report whether processing should continue."""

    def __init__(self, settings: DisplaySettings) -> None:
        self.settings = settings
        self._window_created = False
        try:
            import cv2
        except ImportError as exc:
            raise PipelineError(
                "OpenCV is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc
        self.cv2 = cv2

    def write(self, frame: Any) -> bool:
        """Show one frame; return False when the user presses Q."""
        if not self.settings.enabled:
            return True

        try:
            self.cv2.imshow(self.settings.window_name, frame)
            self._window_created = True
            key = self.cv2.waitKey(self.settings.wait_ms) & 0xFF
        except self.cv2.error as exc:
            raise PipelineError(
                f"Could not display the processed video. Check that a graphical desktop is available: {exc}"
            ) from exc
        return key not in (ord("q"), ord("Q"))

    def close(self) -> None:
        if self._window_created:
            try:
                self.cv2.destroyAllWindows()
            except self.cv2.error:
                LOGGER.debug("OpenCV window cleanup failed", exc_info=True)

    def __enter__(self) -> "VideoOutput":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()
