"""Exercise ByteTrack IDs using controlled model-shaped detections."""

from __future__ import annotations

from pathlib import Path
import unittest

import numpy as np
from ultralytics.engine.results import Boxes

from ai.detection.config import load_config
from ai.detection.detector import DetectionFrame
from ai.tracking.tracker import VehicleTracker


PROJECT_ROOT = Path(__file__).resolve().parents[1]


class ByteTrackTest(unittest.TestCase):
    def test_track_id_persists_across_consecutive_frames(self) -> None:
        config = load_config(PROJECT_ROOT / "config" / "config.yaml")
        tracker = VehicleTracker(config.tracking, {2: "car", 5: "bus"})
        frame = np.zeros((360, 640, 3), dtype=np.uint8)

        def detection(box: tuple[int, int, int, int]) -> DetectionFrame:
            x1, y1, x2, y2 = box
            confidence = 0.92
            rows = np.array([[x1, y1, x2, y2, confidence, 2]], dtype=np.float32)
            return DetectionFrame(
                detections=[
                    {
                        "class_name": "car",
                        "confidence": confidence,
                        "bbox": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
                    }
                ],
                tracker_input=Boxes(rows, frame.shape[:2]),
            )

        first = tracker.update(detection((100, 100, 160, 150)), frame, 1, video_time_seconds=0.0)
        second = tracker.update(detection((106, 102, 166, 152)), frame, 2, video_time_seconds=0.2)

        self.assertEqual(len(first), 1)
        self.assertEqual(len(second), 1)
        self.assertEqual(first[0]["track_id"], second[0]["track_id"])
        self.assertEqual(second[0]["class_name"], "car")
        self.assertAlmostEqual(second[0]["bbox"]["x1"], 106, delta=2)
        self.assertAlmostEqual(second[0]["bbox"]["x2"], 166, delta=2)
        self.assertAlmostEqual(second[0]["bbox"]["y1"], 102, delta=2)
        self.assertAlmostEqual(second[0]["bbox"]["y2"], 152, delta=2)
        self.assertEqual(len(second[0]["trajectory"]), 2)


if __name__ == "__main__":
    unittest.main()
