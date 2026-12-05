"""Reproducible YOLO11n/YOLO11s + ByteTrack comparison on licensed traffic clips.

Every run gets a new UTC-stamped output directory. Results are model outputs and
timings only; accuracy is deliberately left unscored without reviewed labels.
"""

from __future__ import annotations

import argparse
import csv
import gc
import hashlib
import json
import logging
import platform
import time
from dataclasses import asdict, replace
from datetime import datetime, timezone
from pathlib import Path
from statistics import fmean, median
from typing import Any, Iterable

import cv2

from ai.analytics.config import load_analytics_settings
from ai.detection.annotation_workflow import create_annotation_package
from ai.detection.config import AppConfig, DetectionSettings, load_config
from ai.detection.detector import VehicleDetector
from ai.detection.errors import PipelineError
from ai.detection.gpu_benchmark import _gpu_sample
from ai.detection.real_world_catalog import load_catalog
from ai.detection.real_world_validation import process_video
from ai.tracking.tracker import VehicleTracker


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_VIDEOS = (
    PROJECT_ROOT / "data/real-world-traffic/videos/Sc10_Traffic_roundabout_static_camera.mp4",
    PROJECT_ROOT / "data/real-world-traffic/videos/Sc4_Road_traffic.mp4",
    PROJECT_ROOT / "data/real-world-traffic/videos/Sc1_Dynamic_road_traffic.mp4",
    PROJECT_ROOT / "data/real-world-traffic/videos/Traffic_on_bridge_at_night_25fps.mp4",
)
DEFAULT_OUTPUT_ROOT = PROJECT_ROOT / "data/real-world-traffic/reports/model-comparison"


def build_profiles(
    models: Iterable[str] = ("yolo11n.pt", "yolo11s.pt"),
    resolutions: Iterable[int] = (640, 960),
    precisions: Iterable[str] = ("fp16",),
) -> list[dict[str, Any]]:
    """Return the deterministic Cartesian profile set in a stable order."""
    allowed_models = {"yolo11n.pt", "yolo11s.pt"}
    allowed_sizes = {640, 960}
    allowed_precisions = {"fp16", "fp32"}
    selected_models = tuple(models)
    selected_sizes = tuple(resolutions)
    selected_precisions = tuple(str(value).lower() for value in precisions)
    if not selected_models or set(selected_models) - allowed_models:
        raise ValueError("models must contain yolo11n.pt and/or yolo11s.pt.")
    if not selected_sizes or set(selected_sizes) - allowed_sizes:
        raise ValueError("resolutions must contain 640 and/or 960.")
    if not selected_precisions or set(selected_precisions) - allowed_precisions:
        raise ValueError("precisions must contain fp16 and/or fp32.")
    return [
        {"model": model, "device": "cuda", "precision": precision, "image_size": size}
        for model in selected_models
        for size in selected_sizes
        for precision in selected_precisions
    ]


def percentile(values: Iterable[float], percentile_value: float) -> float | None:
    """Linearly interpolated percentile without a NumPy runtime dependency."""
    ordered = sorted(float(value) for value in values)
    if not ordered:
        return None
    if not 0 <= percentile_value <= 100:
        raise ValueError("percentile_value must be between 0 and 100.")
    if len(ordered) == 1:
        return ordered[0]
    position = (len(ordered) - 1) * percentile_value / 100
    lower = int(position)
    upper = min(lower + 1, len(ordered) - 1)
    fraction = position - lower
    return ordered[lower] * (1 - fraction) + ordered[upper] * fraction


def _timestamped_dir(root: Path) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    candidate = root / stamp
    suffix = 1
    while candidate.exists():
        candidate = root / f"{stamp}-{suffix:02d}"
        suffix += 1
    candidate.mkdir(parents=True)
    return candidate


def _cpu_sample() -> tuple[float | None, float | None]:
    try:
        import psutil

        return float(psutil.Process().cpu_percent(interval=None)), float(psutil.cpu_percent(interval=None))
    except Exception:
        return None, None


def _track_duration_stats(track_frames: dict[int, int], source_fps: float) -> dict[str, Any]:
    values = sorted(track_frames.values())
    durations = [value / source_fps for value in values] if source_fps > 0 else []
    return {
        "track_count": len(values),
        "duration_frames": {
            "min": min(values) if values else None,
            "median": median(values) if values else None,
            "mean": round(fmean(values), 3) if values else None,
            "p95": percentile(values, 95),
            "max": max(values) if values else None,
        },
        "duration_seconds": {
            "min": round(min(durations), 3) if durations else None,
            "median": round(median(durations), 3) if durations else None,
            "mean": round(fmean(durations), 3) if durations else None,
            "p95": round(percentile(durations, 95), 3) if durations else None,
            "max": round(max(durations), 3) if durations else None,
        },
    }


def _run_video(
    video_path: Path,
    *,
    detector: VehicleDetector,
    tracking_settings: Any,
    max_frames: int,
) -> tuple[dict[str, Any], dict[str, Any]]:
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        capture.release()
        raise PipelineError(f"OpenCV could not open video: {video_path}")

    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    source_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0)
    source_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    tracker = VehicleTracker(tracking_settings, detector.class_names)
    inference_ms_values: list[float] = []
    tracking_ms_values: list[float] = []
    end_to_end_ms_values: list[float] = []
    detection_counts: list[int] = []
    confidence_values: list[float] = []
    track_frames: dict[int, int] = {}
    track_classes: dict[int, str] = {}
    gpu_memory: list[dict[str, int]] = []
    gpu_util: list[int] = []
    process_cpu: list[float] = []
    system_cpu: list[float] = []
    samples: list[dict[str, Any]] = []
    frames_processed = 0
    wall_started = time.perf_counter()
    target_samples = {1, max(1, max_frames // 2), max_frames}
    try:
        while frames_processed < max_frames:
            frame_loop_started = time.perf_counter()
            ok, frame = capture.read()
            if not ok or frame is None or frame.size == 0:
                break
            frames_processed += 1
            inference_started = time.perf_counter()
            detected = detector.detect_frame(frame)
            if detector.device != "cpu":
                detector._torch.cuda.synchronize(0)
            inference_ms = (time.perf_counter() - inference_started) * 1000
            inference_ms_values.append(inference_ms)
            detection_counts.append(len(detected.detections))
            confidence_values.extend(float(item["confidence"]) for item in detected.detections)

            tracking_started = time.perf_counter()
            video_time = (frames_processed - 1) / source_fps if source_fps > 0 else None
            tracked = tracker.update(
                detected,
                frame,
                frame_number=frames_processed,
                timestamp=datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                video_time_seconds=video_time,
            )
            tracking_ms = (time.perf_counter() - tracking_started) * 1000
            tracking_ms_values.append(tracking_ms)
            for item in tracked:
                track_id = int(item["track_id"])
                track_frames[track_id] = track_frames.get(track_id, 0) + 1
                track_classes.setdefault(track_id, str(item["class_name"]))

            end_to_end_ms_values.append((time.perf_counter() - frame_loop_started) * 1000)
            if frames_processed == 1 or frames_processed % 10 == 0:
                process_value, system_value = _cpu_sample()
                if process_value is not None:
                    process_cpu.append(process_value)
                if system_value is not None:
                    system_cpu.append(system_value)
                sample = _gpu_sample(detector)
                if sample.get("memory"):
                    gpu_memory.append(sample["memory"])
                if sample.get("utilization_percent") is not None:
                    gpu_util.append(int(sample["utilization_percent"]))

            if frames_processed in target_samples:
                samples.append({
                    "frame_number": frames_processed,
                    "video_time_seconds": round(video_time, 3) if video_time is not None else None,
                    "yolo_detections": detected.detections,
                    "bytetrack_detections": tracked,
                })
    finally:
        capture.release()

    elapsed = time.perf_counter() - wall_started
    if frames_processed == 0:
        raise PipelineError(f"Video opened but yielded no readable frames: {video_path}")
    unique_tracks = len(track_frames)
    track_observations = sum(track_frames.values())
    track_stats = _track_duration_stats(track_frames, source_fps)
    result = {
        "filename": video_path.name,
        "resolution": {"width": width or None, "height": height or None},
        "source_fps": source_fps if source_fps > 0 else None,
        "source_duration_seconds": round(source_frames / source_fps, 3) if source_frames and source_fps > 0 else None,
        "source_frame_count": source_frames or None,
        "measured_frame_range": {"first": 1, "last": frames_processed},
        "frames_processed": frames_processed,
        "raw_yolo_detection_count": sum(detection_counts),
        "mean_detections_per_frame": round(fmean(detection_counts), 4) if detection_counts else 0,
        "mean_confidence_model_output_only": round(fmean(confidence_values), 5) if confidence_values else None,
        "track_ids_assigned": unique_tracks,
        "track_class_counts_model_output_only": {name: list(track_classes.values()).count(name) for name in sorted(set(track_classes.values()))},
        "track_observations": track_observations,
        "detection_to_track_association_ratio_observed": round(track_observations / sum(detection_counts), 5) if sum(detection_counts) else None,
        "track_duration_distribution": track_stats,
        "tracking_accuracy": "not_measurable_without_ground_truth_identity_annotations",
        "id_switches": None,
        "fragmentation": None,
        "false_detections": None,
        "missed_detections": None,
        "average_inference_latency_ms": round(fmean(inference_ms_values), 3) if inference_ms_values else None,
        "median_inference_latency_ms": round(median(inference_ms_values), 3) if inference_ms_values else None,
        "p95_inference_latency_ms": round(percentile(inference_ms_values, 95), 3) if inference_ms_values else None,
        "average_bytetrack_latency_ms": round(fmean(tracking_ms_values), 3) if tracking_ms_values else None,
        "median_end_to_end_latency_ms": round(median(end_to_end_ms_values), 3) if end_to_end_ms_values else None,
        "p95_end_to_end_latency_ms": round(percentile(end_to_end_ms_values, 95), 3) if end_to_end_ms_values else None,
        "average_end_to_end_latency_ms": round(fmean(end_to_end_ms_values), 3) if end_to_end_ms_values else None,
        "detector_only_fps": round(frames_processed / (sum(inference_ms_values) / 1000), 3) if inference_ms_values and sum(inference_ms_values) else None,
        "average_end_to_end_fps": round(frames_processed / elapsed, 3) if elapsed else None,
        "median_frame_fps_from_end_to_end_latency": round(median([1000 / value for value in end_to_end_ms_values if value > 0]), 3) if end_to_end_ms_values else None,
        "elapsed_seconds_including_decode": round(elapsed, 3),
        "cpu_process_utilization_mean_percent": round(fmean(process_cpu), 2) if process_cpu else None,
        "cpu_system_utilization_mean_percent": round(fmean(system_cpu), 2) if system_cpu else None,
        "gpu_utilization_sampled_mean_percent": round(fmean(gpu_util), 2) if gpu_util else None,
        "gpu_utilization_samples": len(gpu_util),
        "gpu_memory_peak_mb": {
            "device_total": max((item["total_mb"] for item in gpu_memory), default=None),
            "device_used": max((item["used_mb"] for item in gpu_memory), default=None),
            "process_allocated": max((item["process_allocated_mb"] for item in gpu_memory), default=None),
            "process_reserved": max((item["process_reserved_mb"] for item in gpu_memory), default=None),
        },
    }
    return result, {"samples": samples}


def _write_chart(summary: list[dict[str, Any]], path: Path) -> None:
    """Write a dependency-free SVG with average end-to-end FPS by profile."""
    width, height = 1040, 560
    left, top, chart_width, chart_height = 90, 80, 880, 380
    maximum = max([float(row.get("average_end_to_end_fps") or 0) for row in summary] + [1.0])
    colors = {"yolo11n.pt": "#00b894", "yolo11s.pt": "#4682ff"}
    bars = []
    for index, row in enumerate(summary):
        value = float(row.get("average_end_to_end_fps") or 0)
        bar_width = min(68, chart_width / max(1, len(summary)) - 14)
        x = left + index * (chart_width / max(1, len(summary))) + 10
        bar_height = chart_height * value / maximum
        y = top + chart_height - bar_height
        color = colors.get(str(row["model"]), "#a0aec0")
        label = f"{row['model'].replace('.pt', '')} {row['image_size']} {row['precision'].upper()}"
        bars.append(
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{bar_width:.1f}" height="{bar_height:.1f}" fill="{color}" rx="5"/>'
            f'<text x="{x + bar_width/2:.1f}" y="{y - 8:.1f}" text-anchor="middle" fill="#e6edf3" font-size="12">{value:.1f}</text>'
            f'<text x="{x + bar_width/2:.1f}" y="{top + chart_height + 24:.1f}" text-anchor="middle" fill="#aab7c4" font-size="11">{label}</text>'
        )
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
<rect width="100%" height="100%" fill="#101820"/><text x="{width/2}" y="35" text-anchor="middle" fill="#f3f7fa" font-family="Arial" font-size="20" font-weight="bold">YOLO11n vs YOLO11s · End-to-end throughput</text>
<text x="{left}" y="58" fill="#aab7c4" font-family="Arial" font-size="12">Average frames per second · same source videos and first frame ranges · higher is faster</text>
<line x1="{left}" y1="{top + chart_height}" x2="{left + chart_width}" y2="{top + chart_height}" stroke="#52606b"/>
{''.join(bars)}<text x="25" y="{top + chart_height/2}" transform="rotate(-90 25 {top + chart_height/2})" fill="#aab7c4" font-family="Arial" font-size="12">Frames per second</text></svg>'''
    path.write_text(svg, encoding="utf-8")


def _write_markdown(report: dict[str, Any], output_dir: Path) -> None:
    rows = report["summary"]
    lines = [
        "# YOLO11n vs YOLO11s validation report",
        "",
        f"**Run:** {report['created_at']}  ",
        f"**Hardware:** {report['hardware'].get('gpu_name') or 'CUDA device unavailable'} · {report['hardware'].get('gpu_total_vram_mb') or 'unknown'} MB VRAM  ",
        f"**Frameworks:** Ultralytics {report['versions'].get('ultralytics')} · PyTorch {report['versions'].get('torch')} · OpenCV {report['versions'].get('opencv')}  ",
        "**Source labels:** no reviewed ground truth was available. Precision, recall, F1, mAP, misses, false detections, ID switches, and fragmentation are not measured.",
        "",
        "## Method",
        "",
        f"Each profile was measured in {report['repetitions']} run(s) using the same configured confidence threshold ({report['configuration']['confidence_threshold']}) and IoU threshold ({report['configuration']['iou_threshold']}), the same ByteTrack settings, CUDA verification, one discarded synthetic detector warm-up, sequential OpenCV CPU decode, and the same first {report['frames_per_video']} frames of each source. Tracker state was reset for each video. Model load and warm-up are reported separately and excluded from measured frame latencies. Detector-only FPS uses summed YOLO inference time; end-to-end FPS includes frame decode and detector/tracker processing. CPU and GPU utilization are sampled, not continuously profiled.",
        "",
        "## Pretrained weight files",
        "",
        "| Model identifier | Local weights file | Size bytes | SHA-256 |",
        "|---|---|---:|---|",
    ]
    for model_name, item in report.get("model_weights", {}).items():
        lines.append(f"| {model_name} | `{item.get('path')}` | {item.get('size_bytes') if item.get('size_bytes') is not None else 'unavailable'} | `{item.get('sha256') or 'unavailable'}` |")
    lines.extend([
        "",
        "## Profile summary",
        "",
        "| Model | Input | Precision | Avg end-to-end FPS | Median frame FPS | Avg YOLO ms | P95 end-to-end ms | Peak process-reserved MB | Peak device-used MB |",
        "|---|---:|---|---:|---:|---:|---:|---:|---:|",
    ])
    for row in rows:
        lines.append(
            f"| {row['model']} | {row['image_size']} | {row['precision'].upper()} | "
            f"{_fmt(row.get('average_end_to_end_fps'))} | {_fmt(row.get('median_frame_fps'))} | "
            f"{_fmt(row.get('average_inference_latency_ms'))} | {_fmt(row.get('p95_end_to_end_latency_ms'))} | "
            f"{_fmt(row.get('peak_process_reserved_vram_mb'))} | {_fmt(row.get('peak_device_used_vram_mb'))} |"
        )
    lines.extend([
        "",
        "## Model loading and warm-up",
        "",
        "| Model | Input | Requested | Actual device | Actual precision | Run | Load ms | Warm-up ms |",
        "|---|---:|---|---|---|---:|---:|---:|",
    ])
    for case in report["results"]:
        lines.append(
            f"| {case['model']} | {case['image_size']} | {case['precision'].upper()} | {case.get('actual_device') or 'failed'} | "
            f"{case.get('actual_precision') or '—'} | {case['repetition']} | {_fmt(case.get('model_load_ms'))} | {_fmt(case.get('warmup_ms'))} |"
        )
    if rows:
        best = max(rows, key=lambda row: float(row.get("average_end_to_end_fps") or 0))
        lines.extend([
            "",
            "## Performance-only recommendation",
            "",
            f"Among successful measured profiles, **{best['model']} at {best['image_size']} px {best['precision'].upper()}** had the highest average end-to-end throughput ({_fmt(best.get('average_end_to_end_fps'))} FPS). This is a throughput result only; without reviewed ground truth it does not establish detection or tracking quality. Choose a deployment profile only after labeling and evaluating representative day/night footage.",
        ])
    lines.extend([
        "",
        "## Accuracy and tracking quality",
        "",
        "No manual labels were found at test time. Model detection counts, confidence, and cross-profile count deltas are model outputs, not accuracy. The generated `annotations/coco_template.json` has an empty annotations list and real sampled images; follow `annotations/ANNOTATION_GUIDE.md`, keep source videos split by video, and evaluate only reviewed held-out annotations. Assigned ByteTrack IDs and their observed duration distributions are reported descriptively; they are not ground-truth identities.",
    ])
    webcam = report.get("webcam_validation")
    if webcam:
        webcam_detection_note = (
            "This camera view produced no vehicle boxes in the measured sample, so it validates runtime/cleanup only."
            if not webcam.get("detection_count")
            else "These boxes and IDs are model/tracker observations; this short webcam sample has no reviewed ground truth."
        )
        lines.extend([
            "",
            "## Isolated webcam validation",
            "",
            f"Camera source `{webcam.get('source')}` at {webcam.get('resolution', {}).get('width')}×{webcam.get('resolution', {}).get('height')} processed {webcam.get('frames_processed')} frames on {webcam.get('device')} ({webcam.get('precision')}). YOLO detections: {webcam.get('detection_count')}; assigned track IDs: {webcam.get('track_ids_observed')}; average inference latency: {_fmt(webcam.get('average_inference_latency_ms'))} ms; average end-to-end latency: {_fmt(webcam.get('average_end_to_end_latency_ms'))} ms; observed average FPS: {_fmt(webcam.get('average_fps'))}. Camera disconnect: {webcam.get('camera_disconnected')}. `history_persistence` is false. {webcam_detection_note}",
        ])
    lines.extend([
        "",
        "## Source videos and attribution",
        "",
        "| Video | Attribution | License | Frames in each measured run |",
        "|---|---|---|---:|",
    ])
    for source in report["sources"]:
        lines.append(f"| {source['filename']} | {source.get('attribution') or source.get('creator') or 'Attribution unavailable'} | {source.get('license') or 'Confirm source license'} | {report['frames_per_video']} |")
    lines.extend([
        "",
        "## Tracking and measurement limits",
        "",
        "Track count, track duration, track observations, and the observed detection-to-track association ratio are descriptive ByteTrack outputs. Without labeled identities, ID switches, fragmentation, duplicate tracks, and missed detections cannot be scored. GPU utilization is sampled through NVML when available; CPU telemetry uses optional psutil and is left null if unavailable. Memory reports separate device-wide use from this process's allocated/reserved VRAM.",
        "",
        "## Artifacts",
        "",
        "- `model_comparison.json`: full profiles, per-video measurements, limitations, versions, hardware, and source attribution.",
        "- `model_comparison.csv`: one row per profile/repetition/video.",
        "- `performance_chart.svg`: average end-to-end FPS comparison.",
        "- `per_video/`: detailed per-video JSON.",
        "- `detection_samples/`: actual YOLO and ByteTrack outputs on sampled frames.",
        "- `annotated_samples/`: separate YOLO-only and ByteTrack annotated clips for both models.",
        "- `annotations/`: actual sampled source frames, empty COCO labeling template, and video-level split instructions.",
        "- `webcam_validation.json`: isolated local camera telemetry when a camera test was run.",
        "",
    ])
    (output_dir / "model_comparison_report.md").write_text("\n".join(lines), encoding="utf-8")


def _fmt(value: Any) -> str:
    return "not measured" if value is None else f"{float(value):.2f}"


def _source_info(video: Path) -> dict[str, Any]:
    try:
        entries = load_catalog()
    except Exception:
        entries = []
    for item in entries:
        if Path(str(item.get("path", ""))).name.lower() == video.name.lower():
            return {
                "filename": video.name,
                "creator": item.get("creator"),
                "source_url": item.get("source_url"),
                "license": item.get("license"),
                "license_url": item.get("license_url"),
                "attribution": item.get("attribution"),
            }
    return {"filename": video.name, "creator": None, "source_url": None, "license": "User-provided; confirm permission.", "license_url": None, "attribution": None}


def _hardware_metadata() -> dict[str, Any]:
    metadata: dict[str, Any] = {"platform": platform.platform(), "processor": platform.processor(), "gpu_name": None, "gpu_total_vram_mb": None}
    try:
        import torch

        metadata["cuda_available"] = bool(torch.cuda.is_available())
        if torch.cuda.is_available():
            properties = torch.cuda.get_device_properties(0)
            metadata["gpu_name"] = str(properties.name)
            metadata["gpu_total_vram_mb"] = round(properties.total_memory / (1024 * 1024))
            metadata["cuda_version"] = torch.version.cuda
    except Exception as exc:
        metadata["cuda_available"] = False
        metadata["cuda_error"] = str(exc)
    return metadata


def _framework_versions() -> dict[str, Any]:
    versions: dict[str, Any] = {"opencv": cv2.__version__}
    for package in ("torch", "ultralytics", "psutil", "pynvml"):
        try:
            module = __import__(package)
            versions[package] = str(getattr(module, "__version__", "installed"))
        except Exception:
            versions[package] = None
    return versions


def _model_weights_metadata(models: Iterable[str]) -> dict[str, Any]:
    """Record the exact local pretrained weight files used by this run."""
    metadata: dict[str, Any] = {}
    for model_name in sorted(set(models)):
        path = PROJECT_ROOT / model_name
        if not path.is_file():
            metadata[model_name] = {"path": str(path), "available_locally": False, "size_bytes": None, "sha256": None}
            continue
        digest = hashlib.sha256()
        with path.open("rb") as weights:
            for chunk in iter(lambda: weights.read(1024 * 1024), b""):
                digest.update(chunk)
        metadata[model_name] = {
            "path": str(path),
            "available_locally": True,
            "size_bytes": path.stat().st_size,
            "sha256": digest.hexdigest(),
        }
    return metadata


def _write_csv(report: dict[str, Any], path: Path) -> None:
    fields = [
        "model", "image_size", "requested_precision", "actual_device", "actual_precision", "repetition",
        "video", "frames_processed", "model_load_ms", "warmup_ms", "detector_only_fps",
        "average_end_to_end_fps", "median_frame_fps_from_end_to_end_latency", "average_inference_latency_ms",
        "median_inference_latency_ms", "p95_inference_latency_ms", "average_bytetrack_latency_ms",
        "average_end_to_end_latency_ms", "median_end_to_end_latency_ms", "p95_end_to_end_latency_ms",
        "track_ids_assigned", "track_observations", "detection_to_track_association_ratio_observed",
        "cpu_process_utilization_mean_percent", "cpu_system_utilization_mean_percent",
        "gpu_utilization_sampled_mean_percent", "gpu_memory_device_used_peak_mb", "gpu_memory_process_allocated_peak_mb",
        "gpu_memory_process_reserved_peak_mb",
    ]
    with path.open("w", newline="", encoding="utf-8") as output:
        writer = csv.DictWriter(output, fieldnames=fields)
        writer.writeheader()
        for case in report["results"]:
            for video in case.get("videos", []):
                if "error" in video:
                    continue
                memory = video.get("gpu_memory_peak_mb", {})
                row = {field: video.get(field) for field in fields}
                row.update({
                    "model": case["model"],
                    "image_size": case["image_size"],
                    "requested_precision": case["precision"],
                    "actual_device": case.get("actual_device"),
                    "actual_precision": case.get("actual_precision"),
                    "repetition": case["repetition"],
                    "video": video["filename"],
                    "gpu_memory_device_used_peak_mb": memory.get("device_used"),
                    "gpu_memory_process_allocated_peak_mb": memory.get("process_allocated"),
                    "gpu_memory_process_reserved_peak_mb": memory.get("process_reserved"),
                })
                writer.writerow(row)


def _summaries(results: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[tuple[Any, ...], list[tuple[dict[str, Any], dict[str, Any]]]] = {}
    for case in results:
        for video in case.get("videos", []):
            if "error" not in video:
                key = (case["model"], case["image_size"], case["precision"])
                grouped.setdefault(key, []).append((case, video))
    summary: list[dict[str, Any]] = []
    for (model, image_size, precision), entries in sorted(grouped.items()):
        def values(name: str) -> list[float]:
            return [float(video[name]) for _, video in entries if video.get(name) is not None]
        allocated = [float(video["gpu_memory_peak_mb"]["process_allocated"]) for _, video in entries if video.get("gpu_memory_peak_mb", {}).get("process_allocated") is not None]
        reserved = [float(video["gpu_memory_peak_mb"]["process_reserved"]) for _, video in entries if video.get("gpu_memory_peak_mb", {}).get("process_reserved") is not None]
        device_used = [float(video["gpu_memory_peak_mb"]["device_used"]) for _, video in entries if video.get("gpu_memory_peak_mb", {}).get("device_used") is not None]
        summary.append({
            "model": model,
            "image_size": image_size,
            "precision": precision,
            "successful_video_runs": len(entries),
            "average_end_to_end_fps": round(fmean(values("average_end_to_end_fps")), 3) if values("average_end_to_end_fps") else None,
            "median_frame_fps": round(fmean(values("median_frame_fps_from_end_to_end_latency")), 3) if values("median_frame_fps_from_end_to_end_latency") else None,
            "average_inference_latency_ms": round(fmean(values("average_inference_latency_ms")), 3) if values("average_inference_latency_ms") else None,
            "p95_end_to_end_latency_ms": round(fmean(values("p95_end_to_end_latency_ms")), 3) if values("p95_end_to_end_latency_ms") else None,
            "peak_process_allocated_vram_mb": max(allocated) if allocated else None,
            "peak_process_reserved_vram_mb": max(reserved) if reserved else None,
            "peak_device_used_vram_mb": max(device_used) if device_used else None,
            "frames_per_run": min((int(video["frames_processed"]) for _, video in entries), default=0),
        })
    return summary


def _save_annotated_samples(
    videos: list[Path],
    *,
    base: AppConfig,
    analytics_settings: Any,
    models: tuple[str, ...],
    output_dir: Path,
    frames: int,
) -> list[dict[str, Any]]:
    if not videos or frames < 1:
        return []
    samples: list[dict[str, Any]] = []
    sample_source = videos[0]
    for model_name in models:
        settings: DetectionSettings = replace(
            base.detection,
            model_path=model_name,
            inference_device="cuda",
            precision="fp16",
            image_size=640,
            live_image_size=640,
        )
        detector = VehicleDetector(settings)
        detector.warmup()
        if detector.device == "cpu":
            raise PipelineError(f"CUDA fallback occurred while creating the {model_name} annotated sample.")
        model_output = output_dir / "annotated_samples" / model_name.replace(".pt", "")
        sample_config = replace(base, detection=settings)
        sample_result = process_video(
            sample_source,
            config=sample_config,
            analytics_settings=analytics_settings,
            detector=detector,
            max_frames=frames,
            output_root=model_output,
            output_max_width=1280,
        )
        samples.append({"model": model_name, "video": sample_source.name, "frames": sample_result["video"]["frames_processed"], "output_dir": str(model_output / sample_source.stem)})
        del detector
        gc.collect()
        try:
            import torch

            torch.cuda.empty_cache()
        except Exception:
            pass
    return samples


def run_comparison(
    videos: list[Path],
    *,
    config_path: Path,
    output_root: Path,
    frames_per_video: int = 300,
    models: tuple[str, ...] = ("yolo11n.pt", "yolo11s.pt"),
    resolutions: tuple[int, ...] = (640, 960),
    precisions: tuple[str, ...] = ("fp16",),
    repetitions: int = 1,
    annotated_frames: int = 120,
) -> dict[str, Any]:
    if frames_per_video < 1 or repetitions < 1:
        raise ValueError("frames_per_video and repetitions must be positive.")
    missing = [str(path) for path in videos if not path.is_file()]
    if missing:
        raise PipelineError("Traffic test video(s) not found: " + ", ".join(missing))
    profiles = build_profiles(models, resolutions, precisions)
    config = load_config(config_path)
    analytics_settings = load_analytics_settings(config_path)
    output_dir = _timestamped_dir(output_root)
    (output_dir / "per_video").mkdir()
    (output_dir / "detection_samples").mkdir()
    results: list[dict[str, Any]] = []

    def save_partial() -> None:
        partial = {
            "status": "partial",
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "frames_per_video": frames_per_video,
            "ground_truth_available": False,
            "accuracy_metrics": None,
            "results": results,
        }
        (output_dir / "comparison.partial.json").write_text(json.dumps(partial, indent=2), encoding="utf-8")

    planned = [(profile, repetition) for profile in profiles for repetition in range(1, repetitions + 1)]
    for profile, repetition in planned:
        LOGGER.info("Profile: %s, repetition %d/%d", profile, repetition, repetitions)
        settings = replace(
            config.detection,
            model_path=profile["model"],
            image_size=profile["image_size"],
            live_image_size=profile["image_size"],
            inference_device="cuda",
            precision=profile["precision"],
        )
        case: dict[str, Any] = {**profile, "repetition": repetition, "videos": []}
        detector = None
        try:
            load_started = time.perf_counter()
            detector = VehicleDetector(settings)
            case["model_load_ms"] = round(getattr(detector, "model_load_ms", (time.perf_counter() - load_started) * 1000), 3)
            case["warmup_ms"] = round(detector.warmup(), 3)
            case["actual_device"] = detector.device_label
            case["actual_precision"] = detector.precision
            case["confidence_threshold"] = settings.confidence_threshold
            case["iou_threshold"] = settings.iou_threshold
            case["tracker_settings"] = asdict(config.tracking)
            case["model_classes"] = sorted(set(detector.class_names.values()))
            if detector.device == "cpu":
                raise PipelineError("CUDA profile fell back to CPU; CPU timing is not recorded as a GPU result.")

            for video_path in videos:
                try:
                    video_result, sample_result = _run_video(
                        video_path,
                        detector=detector,
                        tracking_settings=config.tracking,
                        max_frames=frames_per_video,
                    )
                    video_result["model_load_ms"] = case["model_load_ms"]
                    video_result["warmup_ms"] = case["warmup_ms"]
                    case["videos"].append(video_result)
                    safe_profile = f"{profile['model'].replace('.pt', '')}_{profile['image_size']}_{profile['precision']}_rep{repetition}"
                    sample_path = output_dir / "detection_samples" / safe_profile / f"{video_path.stem}.json"
                    sample_path.parent.mkdir(parents=True, exist_ok=True)
                    sample_path.write_text(json.dumps({
                        "model": profile["model"], "image_size": profile["image_size"],
                        "precision": profile["precision"], "video": video_path.name,
                        "frames": sample_result["samples"],
                        "warning": "These are actual model outputs, not ground-truth labels.",
                    }, indent=2), encoding="utf-8")
                    per_video_path = output_dir / "per_video" / safe_profile / f"{video_path.stem}.json"
                    per_video_path.parent.mkdir(parents=True, exist_ok=True)
                    per_video_path.write_text(json.dumps(video_result, indent=2), encoding="utf-8")
                    LOGGER.info(
                        "%s %d %s on %s: %d frames, %d detections, %d track IDs, YOLO %.2f ms, E2E %.2f FPS, peak process VRAM %s MB",
                        profile["model"], profile["image_size"], profile["precision"], video_path.name,
                        video_result["frames_processed"], video_result["raw_yolo_detection_count"],
                        video_result["track_ids_assigned"], video_result["average_inference_latency_ms"] or 0,
                        video_result["average_end_to_end_fps"] or 0,
                        video_result["gpu_memory_peak_mb"]["process_allocated"],
                    )
                except (PipelineError, OSError, ValueError) as exc:
                    LOGGER.error("Video run failed for %s: %s", video_path.name, exc)
                    case["videos"].append({"filename": video_path.name, "error": str(exc)})
            results.append(case)
            save_partial()
        except Exception as exc:
            LOGGER.error("Model profile failed: %s", exc)
            case["error"] = str(exc)
            results.append(case)
            save_partial()
        finally:
            detector = None
            gc.collect()
            try:
                import torch

                if torch.cuda.is_available():
                    torch.cuda.synchronize(0)
                    torch.cuda.empty_cache()
            except Exception:
                pass

    annotation_summary: dict[str, Any] = {"status": "not created"}
    try:
        annotation_summary = create_annotation_package(videos, output_dir / "annotations", samples_per_video=5)
    except (PipelineError, OSError, ValueError) as exc:
        annotation_summary = {"status": "failed", "error": str(exc)}
        LOGGER.exception("Manual annotation package could not be created")

    annotated: list[dict[str, Any]] = []
    if any(case.get("actual_device") and case.get("videos") for case in results):
        try:
            annotated = _save_annotated_samples(
                videos,
                base=config,
                analytics_settings=analytics_settings,
                models=models,
                output_dir=output_dir,
                frames=annotated_frames,
            )
        except Exception as exc:
            LOGGER.exception("Could not create annotated sample videos")
            annotated = [{"error": str(exc)}]

    report = {
        "status": "complete" if all(case.get("videos") and all("error" not in item for item in case["videos"]) for case in results) else "partial",
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "benchmark": "YOLO11n vs YOLO11s with existing ByteTrack adapter",
        "frames_per_video": frames_per_video,
        "repetitions": repetitions,
        "frame_range": f"first {frames_per_video} sequential frames per source; no seek or skip",
        "warmup_policy": "one discarded synthetic blank frame per model/profile/repetition via existing VehicleDetector.warmup; warm-up excluded from frame timing and counts",
        "ground_truth_available": False,
        "accuracy_metrics": None,
        "accuracy_statement": "Accuracy, precision, recall, F1, and mAP are unmeasured because reviewed human ground-truth labels were unavailable.",
        "configuration": {
            "confidence_threshold": config.detection.confidence_threshold,
            "iou_threshold": config.detection.iou_threshold,
            "bytetrack": asdict(config.tracking),
            "decoder": "OpenCV CPU decode",
            "profiles": profiles,
        },
        "hardware": _hardware_metadata(),
        "versions": _framework_versions(),
        "model_weights": _model_weights_metadata(models),
        "sources": [_source_info(path) for path in videos],
        "annotation_package": annotation_summary,
        "annotated_samples": annotated,
        "results": results,
        "summary": _summaries(results),
        "interpretation": "All detections, confidence values, assigned IDs, observed track durations, and association ratios are model/tracker outputs. They do not establish detection accuracy or unique real-world vehicle identity.",
    }
    (output_dir / "model_comparison.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    _write_csv(report, output_dir / "model_comparison.csv")
    _write_chart(report["summary"], output_dir / "performance_chart.svg")
    _write_markdown(report, output_dir)
    partial_path = output_dir / "comparison.partial.json"
    if partial_path.exists():
        partial_path.unlink()
    report["output_dir"] = str(output_dir)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compare YOLO11n/YOLO11s and ByteTrack on real traffic video files.")
    parser.add_argument("--videos", nargs="+", type=Path, default=list(DEFAULT_VIDEOS))
    parser.add_argument("--config", type=Path, default=PROJECT_ROOT / "config/config.yaml")
    parser.add_argument("--output-root", type=Path, default=DEFAULT_OUTPUT_ROOT, help="A unique UTC-stamped child folder is created for each run.")
    parser.add_argument("--frames-per-video", type=int, default=300)
    parser.add_argument("--models", nargs="+", choices=("yolo11n.pt", "yolo11s.pt"), default=("yolo11n.pt", "yolo11s.pt"))
    parser.add_argument("--resolutions", nargs="+", type=int, choices=(640, 960), default=(640, 960))
    parser.add_argument("--precisions", nargs="+", choices=("fp16", "fp32"), default=("fp16",), help="FP16 is the required comparison; include fp32 when the GPU has headroom.")
    parser.add_argument("--repetitions", type=int, default=1, help="Repeat the complete profile set; defaults to one full run per profile.")
    parser.add_argument("--annotated-frames", type=int, default=120, help="Frames written for each model's separate sample videos.")
    args = parser.parse_args(argv)
    if min(args.frames_per_video, args.repetitions, args.annotated_frames) < 1:
        parser.error("frame counts and repetitions must be positive.")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    # Ultralytics currently logs its deprecated `half` option once on every frame.
    # Keep its warning spam out of benchmark output while retaining error logs.
    logging.getLogger("ultralytics").setLevel(logging.ERROR)
    try:
        report = run_comparison(
            args.videos,
            config_path=args.config,
            output_root=args.output_root,
            frames_per_video=args.frames_per_video,
            models=tuple(args.models),
            resolutions=tuple(args.resolutions),
            precisions=tuple(args.precisions),
            repetitions=args.repetitions,
            annotated_frames=args.annotated_frames,
        )
    except (PipelineError, OSError, ValueError) as exc:
        LOGGER.error("Model comparison could not start: %s", exc)
        return 1
    print(json.dumps({"status": report["status"], "profiles": len(report["results"]), "output_dir": report["output_dir"]}, indent=2))
    return 0 if report["status"] == "complete" else 1


if __name__ == "__main__":
    raise SystemExit(main())
