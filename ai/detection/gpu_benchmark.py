"""Compare the existing YOLO + ByteTrack pipeline on CPU and CUDA."""

from __future__ import annotations

import argparse
import csv
import gc
import json
import logging
import math
import time
from collections import Counter
from dataclasses import replace
from pathlib import Path
from statistics import fmean
from typing import Any

if __package__ in {None, ""}:
    import sys

    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import cv2

from ai.detection.config import DetectionSettings, load_config
from ai.detection.detector import VehicleDetector
from ai.detection.errors import PipelineError
from ai.tracking.tracker import VehicleTracker


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]
_NVML_MODULE: Any = None
_NVML_HANDLE: Any = None
_NVML_ATTEMPTED = False
DEFAULT_VIDEOS = (
    "data/real-world-traffic/videos/Sc10_Traffic_roundabout_static_camera.mp4",
    "data/real-world-traffic/videos/Sc4_Road_traffic.mp4",
    "data/real-world-traffic/videos/Sc1_Dynamic_road_traffic.mp4",
    "data/real-world-traffic/videos/Traffic_on_bridge_at_night_25fps.mp4",
)


def _gpu_sample(detector: VehicleDetector) -> dict[str, Any]:
    global _NVML_MODULE, _NVML_HANDLE, _NVML_ATTEMPTED
    memory = detector.gpu_memory_status()
    sample: dict[str, Any] = {"memory": memory}
    if detector.device == "cpu":
        sample["utilization_percent"] = None
        return sample
    try:
        if not _NVML_ATTEMPTED:
            _NVML_ATTEMPTED = True
            import pynvml

            pynvml.nvmlInit()
            _NVML_MODULE = pynvml
            _NVML_HANDLE = pynvml.nvmlDeviceGetHandleByIndex(0)
        sample["utilization_percent"] = int(_NVML_MODULE.nvmlDeviceGetUtilizationRates(_NVML_HANDLE).gpu) if _NVML_MODULE else None
    except Exception:
        # GPU utilization is optional; do not fabricate it when NVML is unavailable.
        sample["utilization_percent"] = None
    return sample


def _run_video(
    video_path: Path,
    *,
    detector: VehicleDetector,
    tracking_settings: Any,
    max_frames: int,
    collect_gpu_every: int = 10,
) -> dict[str, Any]:
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        capture.release()
        raise PipelineError(f"OpenCV could not open video: {video_path}")

    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    source_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0)
    source_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    tracker = VehicleTracker(tracking_settings, detector.class_names)
    confidence_values: list[float] = []
    per_frame_detections: list[int] = []
    ids: set[int] = set()
    track_types: dict[int, str] = {}
    track_update_ms: list[float] = []
    inference_ms: list[float] = []
    memory_samples: list[dict[str, int]] = []
    utilization_samples: list[int] = []
    device_transitions: list[dict[str, Any]] = []
    devices_seen: set[str] = set()
    processed = 0
    elapsed_started = time.perf_counter()
    try:
        while processed < max_frames:
            ok, frame = capture.read()
            if not ok:
                break
            processed += 1
            video_time = (processed - 1) / source_fps if math.isfinite(source_fps) and source_fps > 0 else None
            started = time.perf_counter()
            detection_frame = detector.detect_frame(frame)
            current_device = detector.device_label
            if current_device not in devices_seen:
                devices_seen.add(current_device)
                device_transitions.append({"frame_number": processed, "device": current_device})
            inference_ms.append((time.perf_counter() - started) * 1000)
            per_frame_detections.append(len(detection_frame.detections))
            confidence_values.extend(item["confidence"] for item in detection_frame.detections)

            tracking_started = time.perf_counter()
            tracked = tracker.update(
                detection_frame,
                frame,
                frame_number=processed,
                video_time_seconds=video_time,
            )
            track_update_ms.append((time.perf_counter() - tracking_started) * 1000)
            for vehicle in tracked:
                track_id = int(vehicle["track_id"])
                ids.add(track_id)
                track_types.setdefault(track_id, str(vehicle["class_name"]))

            if processed == 1 or processed % collect_gpu_every == 0:
                sample = _gpu_sample(detector)
                if sample["memory"] is not None:
                    memory_samples.append(sample["memory"])
                if sample["utilization_percent"] is not None:
                    utilization_samples.append(sample["utilization_percent"])
    finally:
        capture.release()
    elapsed = time.perf_counter() - elapsed_started
    return {
        "filename": video_path.name,
        "resolution": {"width": width or None, "height": height or None},
        "source_fps": source_fps if source_fps > 0 else None,
        "source_frame_count": source_count or None,
        "frames_processed": processed,
        "actual_inference_device": detector.device_label,
        "actual_precision": detector.precision,
        "devices_seen": sorted(devices_seen),
        "device_transitions": device_transitions,
        "per_frame_detection_counts": per_frame_detections,
        "raw_yolo_detection_count": sum(per_frame_detections),
        "mean_detections_per_frame": round(fmean(per_frame_detections), 4) if per_frame_detections else 0,
        "mean_confidence": round(fmean(confidence_values), 5) if confidence_values else None,
        "unique_byte_track_ids": len(ids),
        "unique_tracked_vehicle_types": dict(sorted(Counter(track_types.values()).items())),
        "mean_inference_latency_ms": round(fmean(inference_ms), 3) if inference_ms else None,
        "mean_bytetrack_update_ms": round(fmean(track_update_ms), 3) if track_update_ms else None,
        "end_to_end_processing_fps": round(processed / elapsed, 3) if elapsed else None,
        "elapsed_seconds": round(elapsed, 3),
        "gpu_memory_peak_mb": {
            "total": max((sample["total_mb"] for sample in memory_samples), default=None),
            "used": max((sample["used_mb"] for sample in memory_samples), default=None),
            "process_allocated": max((sample["process_allocated_mb"] for sample in memory_samples), default=None),
            "process_reserved": max((sample["process_reserved_mb"] for sample in memory_samples), default=None),
        },
        "gpu_utilization_sampled_percent": {
            "mean": round(fmean(utilization_samples), 2) if utilization_samples else None,
            "max": max(utilization_samples) if utilization_samples else None,
            "samples": len(utilization_samples),
        },
    }


def benchmark(
    videos: list[Path],
    *,
    config_path: Path,
    output_dir: Path,
    max_frames: int,
    include_cpu: bool = True,
    models: tuple[str, ...] = ("yolo11n.pt", "yolo11s.pt"),
    resolutions: tuple[int, ...] = (640, 800, 960),
) -> dict[str, Any]:
    base = load_config(config_path)
    output_dir.mkdir(parents=True, exist_ok=True)
    cases: list[dict[str, Any]] = []
    if include_cpu:
        cases.append({"model": "yolo11n.pt", "device": "cpu", "precision": "fp32", "image_size": base.detection.image_size})
    for model in models:
        for image_size in resolutions:
            for precision in ("fp32", "fp16"):
                cases.append({"model": model, "device": "cuda", "precision": precision, "image_size": image_size})

    def write_partial_results() -> None:
        """Keep completed benchmark cases if a later model/video fails."""
        partial = {
            "test": "sequential YOLO + ByteTrack GPU benchmark (partial)",
            "same_first_frames_per_video": max_frames,
            "opencv_decoder": "CPU",
            "ground_truth_available": False,
            "accuracy_claimed": False,
            "completed_cases": len(results),
            "planned_cases": len(cases),
            "results": results,
            "interpretation": (
                "Partial output preserves only fully completed model/profile combinations. "
                "Detection counts and mean confidence are model outputs and do not imply accuracy."
            ),
        }
        (output_dir / "gpu_benchmark.partial.json").write_text(json.dumps(partial, indent=2), encoding="utf-8")

    results: list[dict[str, Any]] = []
    for case in cases:
        LOGGER.info("Benchmark case: %s", case)
        settings: DetectionSettings = replace(
            base.detection,
            model_path=case["model"],
            image_size=case["image_size"],
            live_image_size=case["image_size"],
            inference_device=case["device"],
            precision=case["precision"],
        )
        detector = VehicleDetector(settings)
        detector.warmup()
        if case["device"] == "cuda" and detector.device == "cpu":
            raise PipelineError("CUDA benchmark requested, but verified YOLO inference selected CPU fallback.")
        case_result: dict[str, Any] = {
            **case,
            "actual_device": detector.device_label,
            "actual_precision": detector.precision,
            "model_classes": sorted(set(detector.model_names.values())),
            "required_vehicle_classes_supported": sorted(
                {name for name in ("car", "motorcycle", "bus", "truck") if name in detector.model_names.values()}
            ),
            "warmup_ms": detector.warmup_ms,
            "videos": [],
        }
        for video_path in videos:
            if not video_path.is_file():
                raise PipelineError(f"Benchmark video does not exist: {video_path}")
            run = _run_video(
                video_path,
                detector=detector,
                tracking_settings=base.tracking,
                max_frames=max_frames,
            )
            case_result["videos"].append(run)
            LOGGER.info(
                "%s %s %s %d: frames=%d boxes=%d ids=%d inference=%.2fms track=%.2fms fps=%.2f VRAM=%s",
                case["model"],
                detector.device_label,
                detector.precision,
                case["image_size"],
                run["frames_processed"],
                run["raw_yolo_detection_count"],
                run["unique_byte_track_ids"],
                run["mean_inference_latency_ms"] or 0,
                run["mean_bytetrack_update_ms"] or 0,
                run["end_to_end_processing_fps"] or 0,
                run["gpu_memory_peak_mb"]["used"],
            )
        results.append(case_result)
        write_partial_results()
        del detector
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.synchronize(0)
                torch.cuda.empty_cache()
        except Exception:
            pass

    fp32_by_key = {}
    for case_result in results:
        if case_result["device"] == "cuda" and case_result["precision"] == "fp32":
            for run in case_result["videos"]:
                fp32_by_key[(case_result["model"], case_result["image_size"], run["filename"])] = run
    for case_result in results:
        if case_result["device"] == "cuda" and case_result["precision"] == "fp16":
            for run in case_result["videos"]:
                reference = fp32_by_key.get((case_result["model"], case_result["image_size"], run["filename"]))
                if reference is not None:
                    fp16_counts = run["per_frame_detection_counts"]
                    fp32_counts = reference["per_frame_detection_counts"]
                    deltas = [abs(a - b) for a, b in zip(fp16_counts, fp32_counts)]
                    run["fp16_vs_fp32_detection_count_comparison"] = {
                        "same_count_frames": sum(delta == 0 for delta in deltas),
                        "compared_frames": len(deltas),
                        "mean_absolute_per_frame_count_delta": round(fmean(deltas), 4) if deltas else None,
                        "max_absolute_per_frame_count_delta": max(deltas, default=None),
                        "mean_confidence_delta": round((run["mean_confidence"] or 0) - (reference["mean_confidence"] or 0), 5),
                        "track_id_count_delta": run["unique_byte_track_ids"] - reference["unique_byte_track_ids"],
                        "warning": "Count consistency does not measure box localization or detection accuracy.",
                    }
    for case_result in results:
        for run in case_result["videos"]:
            run.pop("per_frame_detection_counts", None)

    report = {
        "test": "sequential YOLO + ByteTrack GPU benchmark",
        "same_first_frames_per_video": max_frames,
        "opencv_decoder": "CPU",
        "ground_truth_available": False,
        "accuracy_claimed": False,
        "results": results,
        "interpretation": (
            "Detection counts and mean confidence describe model output only; no accuracy is inferred without labels. "
            "GPU utilization is sampled every 10 frames when NVML is available. CUDA memory reports global use and "
            "this process's allocated/reserved memory separately."
        ),
    }
    (output_dir / "gpu_benchmark.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    partial_report = output_dir / "gpu_benchmark.partial.json"
    if partial_report.exists():
        partial_report.unlink()
    csv_path = output_dir / "gpu_benchmark.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as file:
        fields = [
            "model", "requested_device", "precision", "image_size", "video", "frames_processed",
            "raw_yolo_detection_count", "mean_detections_per_frame", "mean_confidence", "unique_byte_track_ids",
            "unique_tracked_vehicle_types", "mean_inference_latency_ms", "mean_bytetrack_update_ms",
            "end_to_end_processing_fps", "gpu_memory_peak_mb", "gpu_utilization_mean_percent",
        ]
        writer = csv.DictWriter(file, fieldnames=fields)
        writer.writeheader()
        for case_result in results:
            for run in case_result["videos"]:
                writer.writerow({
                    "model": case_result["model"],
                    "requested_device": case_result["device"],
                    "precision": case_result["actual_precision"],
                    "image_size": case_result["image_size"],
                    "video": run["filename"],
                    "frames_processed": run["frames_processed"],
                    "raw_yolo_detection_count": run["raw_yolo_detection_count"],
                    "mean_detections_per_frame": run["mean_detections_per_frame"],
                    "mean_confidence": run["mean_confidence"],
                    "unique_byte_track_ids": run["unique_byte_track_ids"],
                    "unique_tracked_vehicle_types": json.dumps(run["unique_tracked_vehicle_types"]),
                    "mean_inference_latency_ms": run["mean_inference_latency_ms"],
                    "mean_bytetrack_update_ms": run["mean_bytetrack_update_ms"],
                    "end_to_end_processing_fps": run["end_to_end_processing_fps"],
                    "gpu_memory_peak_mb": json.dumps(run["gpu_memory_peak_mb"]),
                    "gpu_utilization_mean_percent": run["gpu_utilization_sampled_percent"]["mean"],
                })
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Benchmark YOLO11n/s and ByteTrack on CPU/CUDA with real traffic videos.")
    parser.add_argument("--videos", nargs="+", type=Path, default=[Path(path) for path in DEFAULT_VIDEOS])
    parser.add_argument("--config", type=Path, default=PROJECT_ROOT / "config" / "config.yaml")
    parser.add_argument("--output", type=Path, default=PROJECT_ROOT / "data" / "real-world-traffic" / "reports" / "gpu-benchmark")
    parser.add_argument("--max-frames", type=int, default=300)
    parser.add_argument("--models", nargs="+", choices=("yolo11n.pt", "yolo11s.pt"), default=("yolo11n.pt", "yolo11s.pt"))
    parser.add_argument("--resolutions", nargs="+", type=int, choices=(640, 800, 960), default=(640, 800, 960))
    parser.add_argument("--skip-cpu", action="store_true", help="Skip the CPU baseline and run only CUDA cases.")
    args = parser.parse_args(argv)
    if args.max_frames < 1 or args.max_frames > 10_000:
        parser.error("--max-frames must be between 1 and 10000.")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        report = benchmark(
            args.videos,
            config_path=args.config,
            output_dir=args.output,
            max_frames=args.max_frames,
            include_cpu=not args.skip_cpu,
            models=tuple(args.models),
            resolutions=tuple(args.resolutions),
        )
    except (PipelineError, OSError, ValueError) as exc:
        LOGGER.error("GPU benchmark failed: %s", exc)
        return 1
    print(json.dumps({"cases": len(report["results"]), "videos_per_case": len(args.videos), "output": str(args.output)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
