from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import Mock

import cv2
import numpy as np

from ai.detection.detector import DetectionFrame
from ai.detection.errors import PipelineError
from ai.detection.webcam_validator import run_webcam


class _ClosedCapture:
    def __init__(self, _source) -> None:
        self.released = False

    def isOpened(self) -> bool:
        return False

    def release(self) -> None:
        self.released = True


class _DisconnectedCapture:
    def __init__(self, _source) -> None:
        self.released = False

    def isOpened(self) -> bool:
        return True

    def read(self):
        return False, None

    def get(self, _prop: int) -> float:
        return 0

    def release(self) -> None:
        self.released = True


class _OneFrameCapture(_DisconnectedCapture):
    def __init__(self, _source) -> None:
        super().__init__(_source)
        self.read_count = 0

    def read(self):
        self.read_count += 1
        if self.read_count == 1:
            return True, np.zeros((48, 64, 3), dtype=np.uint8)
        return False, None

    def get(self, prop: int) -> float:
        return {cv2.CAP_PROP_FRAME_WIDTH: 64, cv2.CAP_PROP_FRAME_HEIGHT: 48}.get(prop, 0)


class _FakeDetector:
    def __init__(self, _settings) -> None:
        self.class_names = {2: "car"}
        self.device = "cpu"
        self.device_label = "CPU"
        self.precision = "FP32"
        self.model_load_ms = 1.0

    def warmup(self) -> float:
        return 2.0

    def gpu_memory_status(self):
        return None

    def detect_frame(self, _frame):
        return DetectionFrame([], [])


class _FakeTracker:
    def __init__(self, *_args) -> None:
        pass

    def update(self, *_args, **_kwargs):
        return []


class WebcamValidatorTest(unittest.TestCase):
    def test_missing_camera_fails_clearly_and_releases_capture(self) -> None:
        capture = _ClosedCapture(0)
        with self.assertRaisesRegex(PipelineError, "No webcam/camera could be opened"):
            run_webcam(0, display=False, capture_factory=lambda _source: capture)
        self.assertTrue(capture.released)

    def test_disconnect_releases_capture_and_keeps_results_out_of_application_history(self) -> None:
        capture = _DisconnectedCapture(0)
        tracker = Mock()
        result = run_webcam(
            0,
            config_path=Path("config/config.yaml"),
            display=False,
            capture_factory=lambda _source: capture,
            detector_factory=_FakeDetector,
            tracker_factory=lambda *_args: tracker,
        )
        self.assertTrue(capture.released)
        self.assertTrue(result["camera_disconnected"])
        self.assertEqual(result["frames_processed"], 0)
        self.assertFalse(result["history_persistence"])
        tracker.assert_not_called()

    def test_one_frame_run_reports_observed_performance_telemetry(self) -> None:
        capture = _OneFrameCapture(0)
        result = run_webcam(
            0,
            config_path=Path("config/config.yaml"),
            display=False,
            capture_factory=lambda _source: capture,
            detector_factory=_FakeDetector,
            tracker_factory=_FakeTracker,
        )
        self.assertTrue(capture.released)
        self.assertEqual(result["frames_processed"], 1)
        self.assertIsNotNone(result["average_inference_latency_ms"])
        self.assertIsNotNone(result["average_end_to_end_latency_ms"])
        self.assertIsNotNone(result["average_fps"])
        self.assertEqual(result["track_ids_observed"], 0)
        self.assertFalse(result["history_persistence"])


if __name__ == "__main__":
    unittest.main()
