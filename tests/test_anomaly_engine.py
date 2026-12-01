"""Synthetic tests for deterministic traffic anomaly rules and model persistence."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
import random
import tempfile
import unittest

import numpy as np

from ai.anomaly.anomaly_engine import AnomalyEngine
from ai.anomaly.config import AnomalySettings, load_anomaly_settings
from ai.anomaly.isolation_forest_detector import FEATURE_NAMES, IsolationForestDetector
from ai.anomaly.metrics_writer import TrafficMetricsCsvWriter
from ai.anomaly.train_model import read_historical_metrics
from ai.detection.annotator import FrameAnnotator
from ai.detection.config import load_config


PROJECT_ROOT = Path(__file__).resolve().parents[1]


def make_vehicle(
    track_id: int,
    *,
    speed: float | None,
    direction: str = "east",
    center: tuple[int, int] = (50, 50),
) -> dict:
    return {
        "track_id": track_id,
        "class_name": "car",
        "confidence": 0.9,
        "bbox": {"x1": center[0] - 5, "y1": center[1] - 5, "x2": center[0] + 5, "y2": center[1] + 5},
        "center": {"x": center[0], "y": center[1]},
        "estimated_speed": speed,
        "direction": direction,
    }


def make_metrics(
    frame: int,
    *,
    active: int,
    speed: float | None,
    density: float,
    flow: float = 5.0,
) -> dict:
    return {
        "timestamp": f"2026-11-23T00:00:{frame:02d}.000Z",
        "frame_number": frame,
        "vehicle_count": active,
        "active_vehicle_count": active,
        "average_speed": speed,
        "density": density,
        "flow_rate": flow,
    }


class AnomalyEngineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.settings = load_anomaly_settings(PROJECT_ROOT / "config" / "config.yaml")

    def analyze(
        self,
        engine: AnomalyEngine,
        second: float,
        frame: int,
        vehicles: list[dict],
        *,
        active: int | None = None,
        speed: float | None = 20.0,
        density: float = 0.2,
        flow: float = 5.0,
    ) -> tuple[list[dict], dict]:
        return engine.update(
            make_metrics(
                frame,
                active=len(vehicles) if active is None else active,
                speed=speed,
                density=density,
                flow=flow,
            ),
            vehicles,
            video_time_seconds=second,
            frame_width=100,
            frame_height=100,
        )

    def test_sudden_stop_requires_prior_movement_then_near_zero_speed(self) -> None:
        settings = replace(
            self.settings,
            sudden_stop_minimum_moving_speed=20,
            sudden_stop_speed_threshold=3,
            sudden_stop_minimum_drop_ratio=0.7,
        )
        engine = AnomalyEngine(settings)
        moving = make_vehicle(17, speed=30)
        first, _ = self.analyze(engine, 0, 1, [moving], speed=30)
        self.assertNotIn("SUDDEN_STOP", [event["type"] for event in first])

        stopped = make_vehicle(17, speed=0)
        second, metrics = self.analyze(engine, 1, 2, [stopped], speed=0)
        event = next(event for event in second if event["type"] == "SUDDEN_STOP")
        self.assertEqual(event["affected_vehicles"], [17])
        self.assertIn("estimated movement dropped", event["description"])
        # A rapid speed drop can trigger SUDDEN_STOP before analytics confirms a sustained stop.
        self.assertEqual(metrics["stopped_vehicle_count"], 0)

    def test_wrong_way_needs_persistence_inside_configured_region(self) -> None:
        settings = replace(
            self.settings,
            wrong_way_enabled=True,
            wrong_way_expected_directions=("east",),
            wrong_way_min_persistence_frames=2,
            wrong_way_region_polygon_normalized=((0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8)),
        )
        engine = AnomalyEngine(settings)
        westbound = make_vehicle(8, speed=20, direction="west")
        first, _ = self.analyze(engine, 0, 1, [westbound])
        second, _ = self.analyze(engine, 1, 2, [westbound])
        self.assertEqual(first, [])
        self.assertEqual(second[0]["type"], "WRONG_WAY_MOVEMENT")

    def test_speed_anomaly_compares_vehicle_with_historical_baseline(self) -> None:
        settings = replace(
            self.settings,
            minimum_baseline_samples=3,
            speed_anomaly_high_ratio=1.5,
            speed_anomaly_minimum_baseline_speed=5,
        )
        engine = AnomalyEngine(settings)
        regular = make_vehicle(1, speed=20)
        for frame in range(1, 5):
            events, _ = self.analyze(engine, frame, frame, [regular], speed=20)
            self.assertNotIn("SPEED_ANOMALY", [event["type"] for event in events])

        fast = make_vehicle(1, speed=55)
        events, _ = self.analyze(engine, 5, 5, [fast], speed=55)
        self.assertIn("SPEED_ANOMALY", [event["type"] for event in events])

        low_speed_engine = AnomalyEngine(settings)
        for frame in range(1, 5):
            self.analyze(low_speed_engine, frame, frame, [regular], speed=20)
        slow = make_vehicle(1, speed=6)
        events, _ = self.analyze(low_speed_engine, 5, 5, [slow], speed=6)
        speed_event = next(event for event in events if event["type"] == "SPEED_ANOMALY")
        self.assertIn("unusually low", speed_event["description"])

    def test_speed_anomaly_repeats_only_after_condition_clears(self) -> None:
        settings = replace(
            self.settings,
            minimum_baseline_samples=3,
            speed_anomaly_high_ratio=1.5,
            speed_anomaly_minimum_baseline_speed=5,
            event_cooldown_seconds=0,
            traffic_surge_enabled=False,
        )
        engine = AnomalyEngine(settings)
        regular = make_vehicle(27, speed=20)
        for frame in range(1, 5):
            self.analyze(engine, frame, frame, [regular], speed=20)

        fast = make_vehicle(27, speed=55)
        first, _ = self.analyze(engine, 5, 5, [fast], speed=55)
        repeated, _ = self.analyze(engine, 6, 6, [fast], speed=55)
        self.assertEqual([event["type"] for event in first].count("SPEED_ANOMALY"), 1)
        self.assertNotIn("SPEED_ANOMALY", [event["type"] for event in repeated])

        self.analyze(engine, 7, 7, [regular], speed=20)
        later, _ = self.analyze(engine, 8, 8, [fast], speed=55)
        self.assertIn("SPEED_ANOMALY", [event["type"] for event in later])

    def test_traffic_surge_uses_change_from_recent_count_and_flow(self) -> None:
        settings = replace(
            self.settings,
            minimum_baseline_samples=3,
            traffic_surge_vehicle_count_ratio=1.5,
            traffic_surge_minimum_vehicle_increase=2,
            traffic_surge_flow_ratio=1.5,
            traffic_surge_minimum_flow_increase=3,
        )
        engine = AnomalyEngine(settings)
        normal = [make_vehicle(index, speed=20) for index in range(2)]
        for frame in range(1, 5):
            self.analyze(engine, frame, frame, normal, active=2, flow=5)

        surge = [make_vehicle(index, speed=20) for index in range(8)]
        events, _ = self.analyze(engine, 5, 5, surge, active=8, flow=20)
        self.assertIn("TRAFFIC_SURGE", [event["type"] for event in events])

    def test_sudden_congestion_needs_density_rise_low_speed_and_count(self) -> None:
        settings = replace(
            self.settings,
            minimum_baseline_samples=2,
            sudden_congestion_min_density=0.65,
            sudden_congestion_min_active_vehicles=5,
            sudden_congestion_max_average_speed=10,
            sudden_congestion_min_density_increase=0.2,
            sudden_congestion_min_speed_drop_ratio=0.5,
        )
        engine = AnomalyEngine(settings)
        normal = [make_vehicle(index, speed=50) for index in range(2)]
        for frame in range(1, 4):
            self.analyze(engine, frame, frame, normal, active=2, speed=50, density=0.2)

        queue = [make_vehicle(index, speed=5) for index in range(8)]
        events, _ = self.analyze(engine, 4, 4, queue, active=8, speed=5, density=0.8)
        self.assertIn("SUDDEN_CONGESTION", [event["type"] for event in events])

    def test_possible_incident_composes_multiple_stops_with_density_rise(self) -> None:
        settings = replace(
            self.settings,
            minimum_baseline_samples=2,
            sudden_stop_minimum_moving_speed=20,
            sudden_stop_speed_threshold=3,
            possible_incident_min_sudden_stops=2,
            possible_incident_min_density_increase=0.2,
        )
        engine = AnomalyEngine(settings)
        moving = [make_vehicle(track_id, speed=30) for track_id in (17, 22)]
        for frame in range(1, 4):
            self.analyze(engine, frame, frame, moving, active=2, speed=30, density=0.1)

        stopped = [make_vehicle(track_id, speed=0) for track_id in (17, 22)]
        events, _ = self.analyze(engine, 4, 4, stopped, active=2, speed=0, density=0.7)
        event = next(event for event in events if event["type"] == "POSSIBLE_ROAD_INCIDENT")
        self.assertEqual(event["severity"], "HIGH")
        self.assertIn("possible road incident", event["description"])
        self.assertEqual(event["affected_vehicles"], [17, 22])

    def test_anomaly_events_use_heuristic_confidence_not_probability_claim(self) -> None:
        settings = replace(self.settings, sudden_stop_minimum_moving_speed=20, sudden_stop_speed_threshold=3)
        engine = AnomalyEngine(settings)
        self.analyze(engine, 0, 1, [make_vehicle(2, speed=30)], speed=30)
        events, metrics = self.analyze(engine, 1, 2, [make_vehicle(2, speed=0)], speed=0)
        self.assertEqual(events[0]["confidence_semantics"], "heuristic score, not a calibrated probability")
        self.assertIn("timestamp", events[0])
        self.assertIn("location", events[0])
        self.assertEqual(metrics["anomalies"], events)

    def test_anomaly_event_is_drawn_on_annotated_frame(self) -> None:
        app_config = load_config(PROJECT_ROOT / "config" / "config.yaml")
        annotator = FrameAnnotator(app_config.detection, app_config.annotation)
        frame = np.zeros((480, 640, 3), dtype=np.uint8)
        metrics = {
            "active_vehicle_count": 0,
            "vehicle_count": 0,
            "active_vehicle_counts_by_class": {name: 0 for name in app_config.detection.vehicle_classes},
            "vehicle_counts_by_class": {name: 0 for name in app_config.detection.vehicle_classes},
            "average_speed": None,
            "speed_label": "Estimated relative speed",
            "speed_unit": "px/s",
            "density": 0.0,
            "density_level": "LOW",
            "congestion_level": "LOW",
            "congestion_score": 0,
            "flow_rate": 0.0,
            "flow_count": 0,
            "flow_interval_seconds": 60,
        }
        event = {
            "type": "POSSIBLE_ROAD_INCIDENT",
            "severity": "HIGH",
            "confidence": 0.91,
        }
        annotated = annotator.annotate(frame, [], 24.0, metrics, [event])
        self.assertEqual(annotated.shape, (480, 640, 3))
        self.assertGreater(np.count_nonzero(annotated), 0)


class IsolationForestDetectorTest(unittest.TestCase):
    def test_metrics_csv_writer_exports_model_features(self) -> None:
        actual_metrics = {
            "timestamp": "2026-11-23T00:00:00Z",
            "vehicle_count": 99,
            "active_vehicle_count": 12,
            "average_speed": 21.5,
            "density": 0.4,
            "flow_rate": 14,
            "stopped_vehicle_count": 2,
        }
        with tempfile.TemporaryDirectory() as directory:
            csv_path = Path(directory) / "history.csv"
            with TrafficMetricsCsvWriter(csv_path) as writer:
                writer.write({**actual_metrics, "average_speed": None})
                writer.write(actual_metrics)
            rows = read_historical_metrics(csv_path)
        self.assertEqual(len(rows), 1)
        self.assertEqual(IsolationForestDetector.features_from_metrics(rows[0]), [12.0, 21.5, 0.4, 14.0, 2.0])

    def test_training_prediction_and_model_save_load(self) -> None:
        generator = random.Random(23)
        historical = []
        for _ in range(120):
            historical.append(
                {
                    "active_vehicle_count": 20 + generator.uniform(-1, 1),
                    "average_speed": 35 + generator.uniform(-2, 2),
                    "density": 0.35 + generator.uniform(-0.03, 0.03),
                    "flow_rate": 18 + generator.uniform(-1, 1),
                    "stopped_vehicle_count": 1 + generator.uniform(0, 0.3),
                }
            )

        detector = IsolationForestDetector(contamination=0.05, minimum_training_samples=20, random_state=7)
        report = detector.train(historical)
        self.assertEqual(report["feature_names"], list(FEATURE_NAMES))
        unusual = {
            "active_vehicle_count": 100,
            "average_speed": 1,
            "density": 1.0,
            "flow_rate": 200,
            "stopped_vehicle_count": 40,
        }
        self.assertTrue(detector.predict(unusual)["is_anomaly"])

        with tempfile.TemporaryDirectory() as directory:
            model_path = Path(directory) / "forest.joblib"
            detector.save_model(model_path)
            loaded = IsolationForestDetector.load_model(model_path)
            self.assertTrue(loaded.predict(unusual)["is_anomaly"])
            self.assertEqual(loaded.training_samples, 120)


if __name__ == "__main__":
    unittest.main()
