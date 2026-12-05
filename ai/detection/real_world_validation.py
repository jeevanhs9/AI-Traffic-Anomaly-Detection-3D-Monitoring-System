"""Run repeatable YOLO + ByteTrack acceptance tests on genuine traffic videos.

Outputs are written to data/real-world-traffic/reports/<video>/ and contain
actual model inference. This tool deliberately does not infer accuracy metrics
without manually annotated ground truth.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import math
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from statistics import fmean, median
from typing import Any

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import cv2

from ai.analytics.config import load_analytics_settings
from ai.analytics.traffic_analyzer import TrafficAnalyzer
from ai.detection.annotator import FrameAnnotator
from ai.detection.config import AppConfig, load_config
from ai.detection.detector import DetectionFrame, VehicleDetector
from ai.detection.errors import PipelineError
from ai.detection.real_world_catalog import REAL_WORLD_DATA_DIR, load_catalog
from ai.tracking.tracker import VehicleTracker


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG_PATH = PROJECT_ROOT / "config" / "config.yaml"
DEFAULT_REPORT_ROOT = REAL_WORLD_DATA_DIR / "reports"
REQUIRED_TEST_CLASSES = ("car", "motorcycle", "bus", "truck")


def _source_attribution(video_path: Path) -> dict[str, Any]:
    """Attach manifest attribution when this is a catalog sample."""
    try:
        for entry in load_catalog():
            if Path(str(entry["path"])).name.lower() == video_path.name.lower():
                return {
                    "source_type": "external_dataset",
                    "source_title": entry.get("title"),
                    "creator": entry.get("creator"),
                    "source_url": entry.get("source_url"),
                    "original_source_url": entry.get("original_source_url"),
                    "license": entry.get("license"),
                    "license_url": entry.get("license_url"),
                    "attribution": entry.get("attribution"),
                }
    except ValueError:
        LOGGER.warning("Could not read catalog attribution for %s", video_path.name)
    return {
        "source_type": "user_provided",
        "source_title": video_path.name,
        "creator": None,
        "source_url": None,
        "original_source_url": None,
        "license": "User-provided; license/permission must be confirmed by the user.",
        "license_url": None,
        "attribution": None,
    }


def _draw_yolo_detections(frame: Any, detections: list[dict[str, Any]]) -> Any:
    """Draw actual untracked YOLO boxes for the detector-only evidence video."""
    annotated = frame.copy()
    for detection in detections:
        bbox = detection["bbox"]
        x1, y1, x2, y2 = bbox["x1"], bbox["y1"], bbox["x2"], bbox["y2"]
        color = (80, 200, 255)
        cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
        label = f"{detection['class_name']} {detection['confidence']:.2f}"
        baseline = max(18, y1 - 7)
        cv2.putText(annotated, label, (x1, baseline), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 4, cv2.LINE_AA)
        cv2.putText(annotated, label, (x1, baseline), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 2, cv2.LINE_AA)
    return annotated


def _fit_output(frame: Any, max_width: int) -> Any:
    height, width = frame.shape[:2]
    if width <= max_width:
        return frame
    target_height = max(2, round(height * max_width / width))
    return cv2.resize(frame, (max_width, target_height), interpolation=cv2.INTER_AREA)


def _draw_metrics_caveat(frame: Any) -> Any:
    """Keep the uncalibrated-metrics warning attached to standalone evidence."""
    annotated = frame.copy()
    height, width = annotated.shape[:2]
    banner_height = min(26, height)
    cv2.rectangle(annotated, (0, height - banner_height), (width, height), (12, 19, 22), -1)
    text = "REAL-WORLD TEST | SPEED RELATIVE (NOT KM/H) | DENSITY / FLOW / CONGESTION ARE UNCALIBRATED PROXIES"
    cv2.putText(
        annotated,
        text,
        (8, height - 8),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.43,
        (220, 230, 232),
        1,
        cv2.LINE_AA,
    )
    return annotated


def _safe_float(value: Any) -> float | None:
    if value is None:
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def process_video(
    video_path: Path,
    *,
    config: AppConfig,
    analytics_settings: Any,
    detector: VehicleDetector,
    max_frames: int | None = 300,
    output_root: Path = DEFAULT_REPORT_ROOT,
    output_max_width: int = 1280,
) -> dict[str, Any]:
    """Analyze one video and save original samples, annotations, and reports."""
    video_path = video_path.expanduser().resolve()
    output_root = output_root.expanduser().resolve()
    if not video_path.is_file():
        raise PipelineError(f"Traffic video does not exist: {video_path}")
    if video_path.suffix.lower() not in {".mp4", ".webm"}:
        raise PipelineError(f"Real-world validation accepts MP4 or WebM files: {video_path.name}")

    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        capture.release()
        raise PipelineError(f"OpenCV could not open this MP4 video: {video_path}")

    source_width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    source_height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    source_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0)
    total_source_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    fps_valid = math.isfinite(source_fps) and source_fps > 0
    fps = source_fps if fps_valid else analytics_settings.fallback_frame_rate
    source_duration = total_source_frames / source_fps if fps_valid and total_source_frames else None
    target_frames = min(max_frames, total_source_frames) if max_frames and total_source_frames else max_frames

    output_dir = output_root / video_path.stem
    samples_dir = output_dir / "original_frames"
    samples_dir.mkdir(parents=True, exist_ok=True)
    target_sample_frames = {1}
    if target_frames:
        target_sample_frames.update({max(1, target_frames // 2), max(1, target_frames)})

    tracker = VehicleTracker(config.tracking, detector.class_names)
    analyzer = TrafficAnalyzer(analytics_settings, config.detection.vehicle_classes)
    annotator = FrameAnnotator(config.detection, config.annotation)
    yolo_writer = None
    tracked_writer = None
    frame_rows: list[dict[str, Any]] = []
    flow_samples: list[dict[str, Any]] = []
    track_frame_counts: Counter[int] = Counter()
    track_class_names: dict[int, str] = {}
    confidence_values: list[float] = []
    inference_latencies_ms: list[float] = []
    densities: list[float] = []
    congestion_levels: Counter[str] = Counter()
    raw_detections_total = 0
    processed = 0
    loop_started = time.perf_counter()
    last_flow_sample_second = -1
    end_metrics: dict[str, Any] = {}

    try:
        while max_frames is None or processed < max_frames:
            ok, frame = capture.read()
            if not ok:
                break
            processed += 1
            frame_started = time.perf_counter()
            video_time = (processed - 1) / fps

            inference_started = time.perf_counter()
            detection_frame: DetectionFrame = detector.detect_frame(frame)
            inference_ms = (time.perf_counter() - inference_started) * 1000
            inference_latencies_ms.append(inference_ms)
            detections = detection_frame.detections
            raw_detections_total += len(detections)
            confidence_values.extend(float(item["confidence"]) for item in detections)

            tracked = tracker.update(
                detection_frame,
                frame,
                frame_number=processed,
                timestamp=datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                video_time_seconds=video_time,
            )
            tracked, metrics = analyzer.update(
                tracked,
                frame_width=frame.shape[1],
                frame_height=frame.shape[0],
                frame_number=processed,
                video_time_seconds=video_time,
                frame_rate=fps,
            )
            end_metrics = metrics
            densities.append(float(metrics["density"]))
            congestion_levels[str(metrics["congestion_level"])] += 1
            for vehicle in tracked:
                track_id = int(vehicle["track_id"])
                track_frame_counts[track_id] += 1
                track_class_names.setdefault(track_id, str(vehicle["class_name"]))

            second = int(video_time)
            if second != last_flow_sample_second:
                flow_samples.append({
                    "video_time_seconds": round(video_time, 3),
                    "flow_rate_vehicles_per_minute": _safe_float(metrics.get("flow_rate")),
                    "density": _safe_float(metrics.get("density")),
                    "congestion_level": metrics.get("congestion_level"),
                    "active_vehicle_count": metrics.get("active_vehicle_count"),
                })
                last_flow_sample_second = second

            raw_annotated = _draw_yolo_detections(frame, detections)
            tracked_annotated = annotator.annotate(frame, tracked, 1000.0 / max(inference_ms, 1.0), traffic_metrics=metrics)
            raw_annotated = _fit_output(raw_annotated, output_max_width)
            tracked_annotated = _fit_output(tracked_annotated, output_max_width)
            raw_annotated = _draw_metrics_caveat(raw_annotated)
            tracked_annotated = _draw_metrics_caveat(tracked_annotated)
            out_h, out_w = tracked_annotated.shape[:2]
            if yolo_writer is None:
                fourcc = cv2.VideoWriter_fourcc(*"mp4v")
                output_dir.mkdir(parents=True, exist_ok=True)
                yolo_writer = cv2.VideoWriter(str(output_dir / "yolo_only_annotated.mp4"), fourcc, fps, (out_w, out_h))
                tracked_writer = cv2.VideoWriter(str(output_dir / "bytetrack_annotated.mp4"), fourcc, fps, (out_w, out_h))
                if not yolo_writer.isOpened() or not tracked_writer.isOpened():
                    raise PipelineError("OpenCV could not create the annotated MP4 evidence videos (mp4v codec unavailable).")
            yolo_writer.write(raw_annotated)
            tracked_writer.write(tracked_annotated)

            if processed in target_sample_frames:
                sample_path = samples_dir / f"original_frame_{processed:06d}.jpg"
                if not cv2.imwrite(str(sample_path), frame):
                    LOGGER.warning("Could not write source frame sample %s", sample_path)

            frame_rows.append({
                "frame_number": processed,
                "video_time_seconds": round(video_time, 3),
                "yolo_detection_count": len(detections),
                "active_tracked_vehicle_count": len(tracked),
                "unique_track_ids_seen": len(track_frame_counts),
                "average_detection_confidence_frame": round(fmean(float(item["confidence"]) for item in detections), 5) if detections else None,
                "average_speed": metrics.get("average_speed"),
                "speed_unit": metrics.get("speed_unit"),
                "density": metrics.get("density"),
                "flow_rate_vehicles_per_minute": metrics.get("flow_rate"),
                "congestion_level": metrics.get("congestion_level"),
                "congestion_score": metrics.get("congestion_score"),
            })
            frame_rows[-1]["frame_processing_ms"] = round((time.perf_counter() - frame_started) * 1000, 3)
    finally:
        capture.release()
        if yolo_writer is not None:
            yolo_writer.release()
        if tracked_writer is not None:
            tracked_writer.release()

    if processed == 0:
        raise PipelineError(f"The MP4 opened but yielded no readable frames: {video_path}")

    elapsed_seconds = time.perf_counter() - loop_started
    id_lengths = list(track_frame_counts.values())
    report: dict[str, Any] = {
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "source": {
            **_source_attribution(video_path),
            "filename": video_path.name,
            "path": str(video_path),
        },
        "video": {
            "resolution": {"width": source_width or None, "height": source_height or None},
            "fps": round(source_fps, 3) if fps_valid else None,
            "fps_source": "OpenCV container metadata" if fps_valid else "fallback configuration used for timing",
            "duration_seconds": round(source_duration, 3) if source_duration is not None else None,
            "source_frame_count": total_source_frames or None,
            "frames_processed": processed,
        },
        "pipeline": {
            "model_path": config.detection.model_path,
            "model_classes_detected_by_weights": sorted(set(detector.class_names.values())),
            "required_vehicle_classes_supported": sorted(set(REQUIRED_TEST_CLASSES).intersection(detector.class_names.values())),
            "confidence_threshold": config.detection.confidence_threshold,
            "iou_threshold": config.detection.iou_threshold,
            "inference_image_size": config.detection.image_size,
            "tracker": config.tracking.tracker_type,
            "tracker_settings": {
                "track_high_thresh": config.tracking.track_high_thresh,
                "track_low_thresh": config.tracking.track_low_thresh,
                "new_track_thresh": config.tracking.new_track_thresh,
                "track_buffer": config.tracking.track_buffer,
                "match_thresh": config.tracking.match_thresh,
            },
            "ambulance_supported_by_loaded_weights": "ambulance" in detector.class_names.values(),
            "warmup_ms_excluded_from_measured_inference": detector.warmup_ms,
        },
        "detections": {
            "raw_yolo_detection_count": raw_detections_total,
            "unique_tracked_vehicles_observed": len(track_frame_counts),
            "unique_tracked_vehicle_types": dict(sorted(Counter(track_class_names.values()).items())),
            "average_confidence": round(fmean(confidence_values), 5) if confidence_values else None,
            "active_vehicle_count_last_frame": end_metrics.get("active_vehicle_count"),
        },
        "tracking": {
            "tracker": "ByteTrack",
            "unique_track_ids": len(track_frame_counts),
            "assigned_id_frame_count_median": round(median(id_lengths), 2) if id_lengths else 0,
            "assigned_id_frame_count_max": max(id_lengths, default=0),
            "id_switches": None,
            "track_fragmentation": None,
            "duplicate_tracks": None,
            "missed_detections": None,
            "false_detections": None,
            "unavailable_reason": "Identity switches, fragments, duplicates, false detections, and misses require frame-level annotated ground truth; no such labels were supplied for these clips.",
        },
        "traffic_analytics": {
            "calibration_status": "camera_roi_and_flow_line_not_validated_for_this_source",
            "density_note": "Density uses the configured image ROI and capacity. No road-specific ROI/capacity was calibrated for this source, so this is a frame occupancy proxy, not a validated roadway density measure.",
            "average_density": round(fmean(densities), 5) if densities else None,
            "peak_density": round(max(densities), 5) if densities else None,
            "congestion_level_frame_counts": dict(sorted(congestion_levels.items())),
            "congestion_note": "Congestion labels use the configured full-frame ROI and generic capacity for this test. They are uncalibrated indicators and must not be interpreted as a site-validated congestion finding.",
            "flow_note": "Flow is counted at the configured virtual line. The line was not placed/calibrated for this camera view, so the values are not a validated roadway flow rate.",
            "speed_note": "No camera calibration is applied by this acceptance runner. Any speed value is relative image motion (px/s), not km/h.",
            "average_speed_last_frame": end_metrics.get("average_speed"),
            "speed_unit": end_metrics.get("speed_unit"),
            "flow_over_time": flow_samples,
        },
        "compliance": {
            "status": "not_evaluated",
            "violations_created": 0,
            "reason": "No source-specific calibrated camera, lane, direction, stop-line, and signal context was applied to these external test videos.",
        },
        "ambulance_test": {
            "status": "supported" if "ambulance" in detector.class_names.values() else "unsupported_by_loaded_model",
            "genuine_ambulance_footage_tested": False,
            "note": "No ambulance detection or emergency event is claimed without both an ambulance-capable model and footage that visibly contains an ambulance.",
        },
        "performance": {
            "average_inference_latency_ms": round(fmean(inference_latencies_ms), 3) if inference_latencies_ms else None,
            "max_inference_latency_ms": round(max(inference_latencies_ms), 3) if inference_latencies_ms else None,
            "average_processing_fps": round(processed / elapsed_seconds, 3) if elapsed_seconds > 0 else None,
            "processing_elapsed_seconds": round(elapsed_seconds, 3),
            "loop_includes_video_decode_and_evidence_encoding": True,
        },
        "ground_truth": {
            "available": False,
            "accuracy_claimed": False,
            "note": "Model confidence and observed counts are reported; precision, recall, IDF1, switches, false positives, and misses are not measurable without manual annotations.",
        },
        "evidence": {
            "original_sample_frames": [str(path.relative_to(PROJECT_ROOT)) for path in sorted(samples_dir.glob("*.jpg"))],
            "yolo_only_annotated_video": str((output_dir / "yolo_only_annotated.mp4").relative_to(PROJECT_ROOT)),
            "bytetrack_annotated_video": str((output_dir / "bytetrack_annotated.mp4").relative_to(PROJECT_ROOT)),
            "frame_metrics_csv": str((output_dir / "frame_metrics.csv").relative_to(PROJECT_ROOT)),
        },
    }

    output_dir.mkdir(parents=True, exist_ok=True)
    with (output_dir / "frame_metrics.csv").open("w", newline="", encoding="utf-8") as csv_file:
        if frame_rows:
            writer = csv.DictWriter(csv_file, fieldnames=list(frame_rows[0]))
            writer.writeheader()
            writer.writerows(frame_rows)
    (output_dir / "summary.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    LOGGER.info(
        "%s: processed=%d detections=%d unique_tracks=%d avg_inference_ms=%.2f processing_fps=%.2f",
        video_path.name,
        processed,
        raw_detections_total,
        len(track_frame_counts),
        report["performance"]["average_inference_latency_ms"] or 0,
        report["performance"]["average_processing_fps"] or 0,
    )
    return report


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Validate YOLO + ByteTrack using real traffic MP4 files.")
    parser.add_argument("--videos", nargs="+", type=Path, required=True, help="One or more genuine MP4 or WebM traffic videos")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG_PATH, help="Detector/analytics YAML configuration")
    parser.add_argument("--output", type=Path, default=DEFAULT_REPORT_ROOT, help="Evidence output directory")
    parser.add_argument("--max-frames", type=int, default=300, help="Frames per video (0 processes until video end)")
    parser.add_argument("--output-width", type=int, default=1280, help="Maximum width for saved annotated MP4 files")
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    args = build_argument_parser().parse_args(argv)
    if args.max_frames < 0 or args.output_width < 160:
        LOGGER.error("--max-frames must be non-negative and --output-width must be at least 160.")
        return 2
    try:
        config = load_config(args.config)
        analytics_settings = load_analytics_settings(args.config)
        detector = VehicleDetector(config.detection)
        detector.warmup()
        reports = []
        for video_path in args.videos:
            reports.append(process_video(
                video_path,
                config=config,
                analytics_settings=analytics_settings,
                detector=detector,
                max_frames=args.max_frames or None,
                output_root=args.output,
                output_max_width=args.output_width,
            ))
    except (PipelineError, OSError, ValueError) as exc:
        LOGGER.error("Real-world video validation failed: %s", exc)
        return 1
    print(json.dumps({"videos_tested": len(reports), "reports": [report["evidence"] for report in reports]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
