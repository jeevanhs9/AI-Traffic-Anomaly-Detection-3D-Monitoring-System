from __future__ import annotations

import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import cv2
import numpy as np

from ai.detection.detector import DetectionFrame
from ai.detection.live_frame_processor import LiveFrameProcessor


class LiveValidationIsolationTest(unittest.TestCase):
    def test_webcam_validation_sessions_get_independent_trackers_and_shared_model(self) -> None:
        from ai.detection.config import load_config

        config = load_config(Path("config/config.yaml"))

        class FakeDetector:
            def __init__(self, _settings) -> None:
                self.class_names = {2: "car"}
                self.device = "cpu"
                self.device_label = "CPU"
                self.precision = "FP32"

            def detect_frame(self, _image, **_kwargs):
                return DetectionFrame([], [])

            def gpu_memory_status(self):
                return None

        class FakeTracker:
            def __init__(self, *_args) -> None:
                self.identity = object()

            def update(self, *_args, **_kwargs):
                return []

        detector_factory = Mock(side_effect=FakeDetector)
        processor = LiveFrameProcessor()
        processor._profiles = lambda: {}
        encoded, jpeg = cv2.imencode(".jpg", np.zeros((48, 64, 3), dtype=np.uint8))
        self.assertTrue(encoded)

        with patch("ai.detection.live_frame_processor.load_config", return_value=config), \
             patch("ai.detection.live_frame_processor.load_analytics_settings", return_value=SimpleNamespace()), \
             patch("ai.detection.live_frame_processor.load_anomaly_settings", return_value=SimpleNamespace()), \
             patch("ai.detection.live_frame_processor.VehicleDetector", detector_factory), \
             patch("ai.detection.live_frame_processor.VehicleTracker", FakeTracker), \
             patch("ai.detection.live_frame_processor.TrafficAnalyzer") as analyzer_factory, \
             patch("ai.detection.live_frame_processor.AnomalyEngine") as anomaly_factory:
            analyzer_factory.return_value.update.return_value = ([], {})
            anomaly_factory.return_value.update.return_value = ([], {})
            processor.process_jpeg(
                jpeg.tobytes(), session_id="webcam-session-a", frame_number=1,
                source="webcam_validation", source_name="browser-webcam-validation",
            )
            processor.process_jpeg(
                jpeg.tobytes(), session_id="webcam-session-b", frame_number=1,
                source="webcam_validation", source_name="browser-webcam-validation",
            )

        self.assertEqual(detector_factory.call_count, 1)
        session_a = processor._sessions["webcam-session-a"]
        session_b = processor._sessions["webcam-session-b"]
        self.assertIsNot(session_a.tracker, session_b.tracker)


if __name__ == "__main__":
    unittest.main()
