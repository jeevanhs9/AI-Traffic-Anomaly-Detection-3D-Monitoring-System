"""Unit tests for traffic metric calculations using controlled track records."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
import unittest

from ai.analytics.config import TrafficAnalyticsSettings, load_analytics_settings
from ai.analytics.traffic_analyzer import TrafficAnalyzer


PROJECT_ROOT = Path(__file__).resolve().parents[1]


def make_vehicle(
    track_id: int,
    class_name: str,
    points: list[tuple[int, int, int, float]],
) -> dict:
    trajectory = [
        {"x": x, "y": y, "frame_number": frame, "video_time_seconds": video_time}
        for x, y, frame, video_time in points
    ]
    center = {"x": points[-1][0], "y": points[-1][1]}
    return {
        "track_id": track_id,
        "class_name": class_name,
        "confidence": 0.9,
        "bbox": {"x1": center["x"] - 5, "y1": center["y"] - 5, "x2": center["x"] + 5, "y2": center["y"] + 5},
        "center": center,
        "frame_number": points[-1][2],
        "video_time_seconds": points[-1][3],
        "trajectory": trajectory,
    }


class TrafficAnalyzerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.settings = load_analytics_settings(PROJECT_ROOT / "config" / "config.yaml")

    def analyze(self, analyzer: TrafficAnalyzer, vehicles: list[dict], frame_number: int, video_time: float):
        return analyzer.update(
            vehicles,
            frame_width=100,
            frame_height=100,
            frame_number=frame_number,
            video_time_seconds=video_time,
            timestamp="2026-01-01T00:00:00.000Z",
            frame_rate=30,
        )

    def test_unique_vehicle_counts_and_roi_density(self) -> None:
        settings = replace(
            self.settings,
            roi_polygon_normalized=((0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9)),
            roi_capacity_vehicles=2,
        )
        analyzer = TrafficAnalyzer(settings)
        first_car = make_vehicle(1, "car", [(40, 40, 1, 0.0)])
        outside_bus = make_vehicle(2, "bus", [(95, 95, 1, 0.0)])

        _, first = self.analyze(analyzer, [first_car, outside_bus], 1, 0.0)
        self.assertEqual(first["vehicle_count"], 2)
        self.assertEqual(first["vehicle_counts_by_class"]["car"], 1)
        self.assertEqual(first["roi_vehicle_count"], 1)
        self.assertEqual(first["density"], 0.5)
        self.assertEqual(first["density_level"], "HIGH")

        car_again = make_vehicle(1, "car", [(40, 40, 2, 1.0)])
        new_motorcycle = make_vehicle(3, "motorcycle", [(50, 50, 2, 1.0)])
        _, second = self.analyze(analyzer, [car_again, outside_bus, new_motorcycle], 2, 1.0)
        self.assertEqual(second["vehicle_count"], 3)
        self.assertEqual(second["vehicle_counts_by_class"]["car"], 1)
        self.assertEqual(second["vehicle_counts_by_class"]["motorcycle"], 1)
        self.assertEqual(second["active_vehicle_count"], 3)

    def test_direction_and_relative_speed(self) -> None:
        analyzer = TrafficAnalyzer(self.settings)
        moving_car = make_vehicle(7, "car", [(10, 40, 1, 0.0), (30, 40, 31, 1.0)])

        enriched, metrics = self.analyze(analyzer, [moving_car], 31, 1.0)
        self.assertEqual(enriched[0]["direction"], "east")
        self.assertEqual(enriched[0]["estimated_speed"], 20.0)
        self.assertEqual(enriched[0]["speed_unit"], "px/s")
        self.assertEqual(metrics["average_speed"], 20.0)
        self.assertEqual(metrics["speed_label"], "Estimated relative speed")
        self.assertFalse(metrics["speed_is_calibrated"])

    def test_bicycle_is_included_in_active_class_counts(self) -> None:
        analyzer = TrafficAnalyzer(self.settings)
        bicycle = make_vehicle(41, "bicycle", [(40, 40, 1, 0.0)])

        _, metrics = self.analyze(analyzer, [bicycle], 1, 0.0)

        self.assertEqual(metrics["active_vehicle_counts_by_class"]["bicycle"], 1)
        self.assertEqual(metrics["vehicle_counts_by_class"]["bicycle"], 1)

    def test_calibrated_speed_uses_meters_per_pixel_scale(self) -> None:
        calibrated_settings = replace(self.settings, meters_per_pixel=0.5)
        analyzer = TrafficAnalyzer(calibrated_settings)
        moving_car = make_vehicle(4, "car", [(10, 40, 1, 0.0), (30, 40, 31, 1.0)])

        enriched, metrics = self.analyze(analyzer, [moving_car], 31, 1.0)
        self.assertEqual(enriched[0]["estimated_speed"], 36.0)
        self.assertEqual(enriched[0]["speed_unit"], "km/h")
        self.assertTrue(metrics["speed_is_calibrated"])

    def test_stopped_vehicle_requires_sustained_temporal_evidence(self) -> None:
        analyzer = TrafficAnalyzer(self.settings)
        points = [(50, 50, 1, 0.0), (50, 50, 2, 0.2)]
        _, first = self.analyze(analyzer, [make_vehicle(12, "car", points)], 2, 0.2)
        self.assertEqual(first["stopped_vehicle_count"], 0)

        points.append((50, 50, 3, 0.7))
        _, second = self.analyze(analyzer, [make_vehicle(12, "car", points)], 3, 0.7)
        self.assertEqual(second["stopped_vehicle_count"], 0)

        points.append((50, 50, 4, 1.3))
        _, third = self.analyze(analyzer, [make_vehicle(12, "car", points)], 4, 1.3)
        self.assertEqual(third["stopped_vehicle_count"], 1)

        points.append((70, 50, 5, 1.5))
        _, moving = self.analyze(analyzer, [make_vehicle(12, "car", points)], 5, 1.5)
        self.assertEqual(moving["stopped_vehicle_count"], 0)

    def test_stopped_vehicle_state_is_pruned_after_track_disappears(self) -> None:
        analyzer = TrafficAnalyzer(self.settings)
        points = [(50, 50, 1, 0.0), (50, 50, 2, 0.2)]
        self.analyze(analyzer, [make_vehicle(13, "car", points)], 2, 0.2)
        points.append((50, 50, 3, 0.7))
        self.analyze(analyzer, [make_vehicle(13, "car", points)], 3, 0.7)
        points.append((50, 50, 4, 1.3))
        _, metrics = self.analyze(analyzer, [make_vehicle(13, "car", points)], 4, 1.3)
        self.assertEqual(metrics["stopped_vehicle_count"], 1)

        _, absent = self.analyze(analyzer, [], 4, 3.0)
        self.assertEqual(absent["stopped_vehicle_count"], 0)
        self.assertNotIn(13, analyzer._stopped_since)

    def test_flow_counts_a_single_virtual_line_crossing(self) -> None:
        settings = replace(
            self.settings,
            flow_line_start_normalized=(0.5, 0.1),
            flow_line_end_normalized=(0.5, 0.9),
            flow_line_deadband_pixels=0,
        )
        analyzer = TrafficAnalyzer(settings)

        before = make_vehicle(9, "car", [(40, 50, 1, 0.0)])
        _, first = self.analyze(analyzer, [before], 1, 0.0)
        self.assertEqual(first["flow_count"], 0)

        crossing = make_vehicle(9, "car", [(40, 50, 1, 0.0), (60, 50, 2, 1.0)])
        _, second = self.analyze(analyzer, [crossing], 2, 1.0)
        self.assertEqual(second["flow_count"], 1)
        self.assertEqual(second["flow_crossings_total"], 1)
        self.assertEqual(second["flow_rate"], 1.0)

        after = make_vehicle(9, "car", [(40, 50, 1, 0.0), (60, 50, 2, 1.0), (70, 50, 3, 2.0)])
        _, third = self.analyze(analyzer, [after], 3, 2.0)
        self.assertEqual(third["flow_count"], 1)
        self.assertEqual(third["flow_crossings_total"], 1)

    def test_disjoint_collinear_segments_do_not_count_as_crossings(self) -> None:
        # These segments share a supporting line but have no point in common.
        self.assertFalse(
            TrafficAnalyzer._segments_intersect(
                (0.0, 0.0),
                (0.2, 0.0),
                (0.8, 0.0),
                (1.0, 0.0),
            )
        )

    def test_congestion_score_and_level_are_bounded(self) -> None:
        settings: TrafficAnalyticsSettings = replace(
            self.settings,
            active_vehicle_capacity=1,
            roi_capacity_vehicles=1,
            congestion_weights={"vehicle_count": 0.2, "density": 0.35, "speed": 0.35, "flow": 0.1},
        )
        analyzer = TrafficAnalyzer(settings)
        stopped_car = make_vehicle(2, "car", [(50, 50, 1, 0.0), (50, 50, 31, 1.0)])

        _, metrics = self.analyze(analyzer, [stopped_car], 31, 1.0)
        self.assertGreaterEqual(metrics["congestion_score"], 0)
        self.assertLessEqual(metrics["congestion_score"], 100)
        self.assertEqual(metrics["congestion_level"], "CRITICAL")


if __name__ == "__main__":
    unittest.main()
