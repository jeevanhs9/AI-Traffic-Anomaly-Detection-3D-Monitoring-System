from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from ai.detection.annotation_workflow import COCO_CATEGORIES, create_annotation_package


class _Capture:
    def __init__(self, _path: str) -> None:
        self.position = 0
        self.released = False

    def isOpened(self) -> bool:
        return True

    def get(self, prop: int) -> float:
        import cv2

        return {cv2.CAP_PROP_FRAME_COUNT: 12, cv2.CAP_PROP_FRAME_WIDTH: 64, cv2.CAP_PROP_FRAME_HEIGHT: 48}.get(prop, 0)

    def set(self, _prop: int, value: float) -> None:
        self.position = int(value)

    def read(self):
        return True, np.zeros((48, 64, 3), dtype=np.uint8)

    def release(self) -> None:
        self.released = True


class AnnotationWorkflowTest(unittest.TestCase):
    def test_template_uses_real_sample_frames_and_starts_without_labels(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            videos = [root / "source-a.mp4", root / "source-b.mp4"]
            for video in videos:
                video.touch()
            attributions = {
                "source-a.mp4": {"license": "CC BY 4.0", "license_url": "https://example.test/cc-by-4.0"},
                "source-b.mp4": {"license": "CC BY 3.0", "license_url": "https://example.test/cc-by-3.0"},
            }
            with patch("ai.detection.annotation_workflow._attribution_by_filename", return_value=attributions), \
                 patch("ai.detection.annotation_workflow.cv2.VideoCapture", side_effect=_Capture), \
                 patch("ai.detection.annotation_workflow.cv2.imwrite", return_value=True):
                result = create_annotation_package(videos, root / "labels", samples_per_video=3)

            document = json.loads((root / "labels/coco_template.json").read_text(encoding="utf-8"))
            self.assertEqual(result["images"], 6)
            self.assertEqual(document["annotations"], [])
            self.assertEqual(document["info"]["ground_truth_status"], "UNANNOTATED_TEMPLATE")
            self.assertEqual(document["categories"], COCO_CATEGORIES)
            self.assertEqual([license_row["name"] for license_row in document["licenses"]], ["CC BY 4.0", "CC BY 3.0"])
            self.assertEqual({image["license"] for image in document["images"]}, {1, 2})
            self.assertEqual({image["split"] for image in document["images"] if image["video_id"] == "source-a"}, {"training"})
            self.assertEqual({image["split"] for image in document["images"] if image["video_id"] == "source-b"}, {"evaluation"})
            guide = (root / "labels/ANNOTATION_GUIDE.md").read_text(encoding="utf-8")
            self.assertIn("Do not copy YOLO output", guide)


if __name__ == "__main__":
    unittest.main()
