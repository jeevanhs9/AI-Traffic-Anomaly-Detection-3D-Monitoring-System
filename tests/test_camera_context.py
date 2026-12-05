"""Camera profile validation and image-space mapping tests."""

import tempfile
import unittest
from pathlib import Path

import yaml

from ai.analytics.camera_context import DirectionStabilizer, load_camera_profiles, point_in_polygon
from ai.detection.errors import PipelineError


class CameraContextTests(unittest.TestCase):
    def write_config(self, value: dict) -> Path:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / "camera_regions.yaml"
        path.write_text(yaml.safe_dump(value), encoding="utf-8")
        return path

    def test_default_repository_profile_is_disabled_without_measured_geometry(self) -> None:
        project_root = Path(__file__).resolve().parents[1]
        profiles = load_camera_profiles(project_root / "config" / "camera_regions.yaml")
        self.assertEqual(profiles, {})

    def test_disabled_unconfigured_profile_does_not_create_compliance_context(self) -> None:
        path = self.write_config({"profiles": {"camera-1": {"enabled": False, "lanes": []}}})
        self.assertEqual(load_camera_profiles(path), {})

    def test_enabled_profile_maps_measured_normalized_lane_polygon(self) -> None:
        path = self.write_config({"profiles": {"camera-1": {
            "name": "Eastbound fixed camera", "enabled": True, "meters_per_pixel": None,
            "lanes": [{
                "lane_id": "L1", "road_id": "road-east", "polygon_normalized": [[0.1, 0.2], [0.8, 0.2], [0.8, 0.9], [0.1, 0.9]],
                "allowed_direction": "east", "lane_type": "GENERAL", "speed_limit_kmh": 40,
                "allowed_vehicle_types": ["car", "bus"], "intersection_id": "junction-1",
            }],
        }}})
        profiles = load_camera_profiles(path)
        lane = profiles["camera-1"].lanes[0]
        self.assertEqual(lane.road_id, "road-east")
        self.assertEqual(lane.speed_limit_kmh, 40)
        self.assertTrue(point_in_polygon((0.5, 0.5), lane.polygon))
        self.assertFalse(point_in_polygon((0.95, 0.5), lane.polygon))

    def test_invalid_enabled_polygon_is_rejected_instead_of_guessed(self) -> None:
        path = self.write_config({"profiles": {"camera-1": {
            "name": "Invalid", "enabled": True, "lanes": [{
                "lane_id": "L1", "road_id": "road", "polygon_normalized": [[-0.1, 0.0], [0.5, 0.0], [0.5, 1.0]],
                "allowed_direction": "east", "lane_type": "GENERAL", "speed_limit_kmh": 40,
            }],
        }}})
        with self.assertRaisesRegex(PipelineError, "finite and at least 0.0|between 0 and 1"):
            load_camera_profiles(path)

    def test_direction_stabilizer_debounces_and_prunes_real_track_ids(self) -> None:
        stabilizer = DirectionStabilizer()
        self.assertIsNone(stabilizer.update(17, "west", 3))
        self.assertIsNone(stabilizer.update(17, "west", 3))
        self.assertEqual(stabilizer.update(17, "west", 3), "west")
        self.assertEqual(stabilizer.update(17, None, 3), "west")
        stabilizer.prune(set())
        self.assertIsNone(stabilizer.update(17, "west", 3))


if __name__ == "__main__":
    unittest.main()
