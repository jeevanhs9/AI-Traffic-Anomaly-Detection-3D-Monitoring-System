"""Smoke tests that the detection and tracking pipeline is importable/configured."""

import importlib
import unittest


class DetectionImportTest(unittest.TestCase):
    def test_detection_and_tracking_modules_import(self) -> None:
        video_module = importlib.import_module("ai.detection.video_detector")
        detector_module = importlib.import_module("ai.detection.detector")
        tracker_module = importlib.import_module("ai.tracking.tracker")
        diagnostic_module = importlib.import_module("ai.detection.diagnose_video")
        self.assertTrue(callable(video_module.main))
        self.assertTrue(callable(detector_module.VehicleDetector))
        self.assertTrue(callable(tracker_module.VehicleTracker))
        self.assertTrue(callable(diagnostic_module.run_diagnostics))

    def test_default_tracking_configuration_loads(self) -> None:
        config_module = importlib.import_module("ai.detection.config")
        video_module = importlib.import_module("ai.detection.video_detector")
        config = config_module.load_config(video_module.DEFAULT_CONFIG_PATH)
        self.assertEqual(config.tracking.tracker_type, "bytetrack")
        self.assertGreaterEqual(config.tracking.max_trajectory_length, 2)
        self.assertLess(config.tracking.track_low_thresh, config.tracking.track_high_thresh)
        self.assertEqual(config.detection.image_size, 960)
        self.assertEqual(config.detection.max_detections, 500)
        self.assertEqual(config.detection.iou_threshold, 0.65)
        self.assertEqual(config.detection.inference_device, "auto")
        self.assertEqual(config.detection.precision, "auto")
        self.assertLessEqual(config.detection.confidence_threshold, config.tracking.track_low_thresh)
        self.assertTrue({"car", "bus", "truck", "motorcycle", "bicycle"}.issubset(config.detection.vehicle_classes))

    def test_yolo_class_mapping_uses_model_names_not_class_indices(self) -> None:
        detector_module = importlib.import_module("ai.detection.detector")
        mapping = detector_module._class_name_mapping(
            {2: "car", 5: "bus", 7: "truck", 3: "motorcycle", 99: "traffic light"},
            ("car", "bus", "truck", "motorcycle"),
        )
        self.assertEqual(mapping, {2: "car", 5: "bus", 7: "truck", 3: "motorcycle"})

    def test_diagnostic_threshold_validation(self) -> None:
        diagnostic_module = importlib.import_module("ai.detection.diagnose_video")
        self.assertEqual(diagnostic_module.parse_thresholds((0.05, 0.10, 0.05)), (0.05, 0.10))
        with self.assertRaises(ValueError):
            diagnostic_module.parse_thresholds((1.1,))


if __name__ == "__main__":
    unittest.main()
