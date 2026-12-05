from __future__ import annotations

import unittest

from ai.detection.model_comparison import build_profiles, percentile, _summaries


class ModelComparisonConfigTest(unittest.TestCase):
    def test_required_fp16_profile_matrix_contains_all_four_cases(self) -> None:
        profiles = build_profiles()
        self.assertEqual(len(profiles), 4)
        self.assertEqual(
            {(profile["model"], profile["image_size"], profile["precision"]) for profile in profiles},
            {
                ("yolo11n.pt", 640, "fp16"),
                ("yolo11n.pt", 960, "fp16"),
                ("yolo11s.pt", 640, "fp16"),
                ("yolo11s.pt", 960, "fp16"),
            },
        )

    def test_fp32_can_be_added_as_an_optional_comparison(self) -> None:
        profiles = build_profiles(precisions=("fp16", "fp32"))
        self.assertEqual(len(profiles), 8)
        self.assertEqual({profile["precision"] for profile in profiles}, {"fp16", "fp32"})

    def test_invalid_profile_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            build_profiles(models=("yolo11x.pt",))

    def test_percentile_uses_linear_interpolation(self) -> None:
        self.assertEqual(percentile([10, 20, 30, 40], 50), 25)
        self.assertEqual(percentile([], 95), None)

    def test_profile_summary_aggregates_repetitions_and_peak_reserved_vram(self) -> None:
        cases = []
        for repetition, fps, reserved_mb in ((1, 30.0, 90), (2, 34.0, 110)):
            cases.append({
                "model": "yolo11n.pt", "image_size": 640, "precision": "fp16", "repetition": repetition,
                "videos": [{
                    "frames_processed": 300,
                    "average_end_to_end_fps": fps,
                    "median_frame_fps_from_end_to_end_latency": fps + 1,
                    "average_inference_latency_ms": 13,
                    "p95_end_to_end_latency_ms": 40,
                    "gpu_memory_peak_mb": {"device_used": 1200, "process_allocated": 8, "process_reserved": reserved_mb},
                }],
            })
        summary = _summaries(cases)
        self.assertEqual(len(summary), 1)
        self.assertEqual(summary[0]["successful_video_runs"], 2)
        self.assertEqual(summary[0]["average_end_to_end_fps"], 32)
        self.assertEqual(summary[0]["peak_process_reserved_vram_mb"], 110)
        self.assertEqual(summary[0]["peak_device_used_vram_mb"], 1200)


if __name__ == "__main__":
    unittest.main()
