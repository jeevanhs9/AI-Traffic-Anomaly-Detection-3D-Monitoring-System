"""Run reproducible YOLO-before-ByteTrack diagnostics on a local video file.

This command is intended for an actual uploaded file saved locally. It does not
use the simulation or the frontend's illustrative demo clip unless that path is
explicitly supplied by the operator.
"""

from __future__ import annotations

import argparse
import logging
import math
import sys
import time
from collections import Counter
from dataclasses import replace
from pathlib import Path
from typing import Any, Sequence

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ai.detection.config import AppConfig, load_config
from ai.analytics.config import load_analytics_settings
from ai.detection.detector import VehicleDetector
from ai.detection.errors import PipelineError
from ai.tracking.tracker import VehicleTracker


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG_PATH = PROJECT_ROOT / "config" / "config.yaml"
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / "debug"
DEFAULT_SAMPLE_FRAMES = (0, 30, 60, 90, 120, 180)
DEFAULT_THRESHOLDS = (0.05, 0.10, 0.15, 0.20, 0.25)


def parse_thresholds(values: Sequence[float]) -> tuple[float, ...]:
    """Validate and normalize confidence thresholds supplied to the CLI."""
    if not values:
        raise ValueError("Provide at least one confidence threshold.")
    thresholds = tuple(float(value) for value in values)
    if any(not math.isfinite(value) or value < 0 or value > 1 for value in thresholds):
        raise ValueError("Confidence thresholds must be finite numbers between 0 and 1.")
    return tuple(dict.fromkeys(thresholds))


def _format_confidence_range(detections: list[dict[str, Any]]) -> str:
    if not detections:
        return "none"
    scores = [float(item["confidence"]) for item in detections]
    return f"{min(scores):.3f}-{max(scores):.3f}"


def _draw_raw_detections(frame: Any, detections: list[dict[str, Any]], cv2: Any) -> Any:
    """Draw YOLO output before any tracker operation."""
    output = frame.copy()
    for item in detections:
        box = item["bbox"]
        x1, y1, x2, y2 = box["x1"], box["y1"], box["x2"], box["y2"]
        color = (40, 220, 40)
        cv2.rectangle(output, (x1, y1), (x2, y2), color, 2)
        label = f"{item['class_name'].upper()} {item['confidence']:.2f}"
        cv2.putText(output, label, (x1, max(18, y1 - 7)), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 2, cv2.LINE_AA)
    return output


def _draw_tracks(frame: Any, tracks: list[dict[str, Any]], cv2: Any) -> Any:
    output = frame.copy()
    for item in tracks:
        box = item["bbox"]
        x1, y1, x2, y2 = box["x1"], box["y1"], box["x2"], box["y2"]
        color = (0, 190, 255)
        cv2.rectangle(output, (x1, y1), (x2, y2), color, 2)
        label = f"{item['class_name'].upper()} ID:{item['track_id']} {item['confidence']:.2f}"
        cv2.putText(output, label, (x1, max(18, y1 - 7)), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 2, cv2.LINE_AA)
    return output


def _video_metadata(capture: Any, cv2: Any, source: Path, fallback_fps: float) -> dict[str, float | int]:
    width = int(round(capture.get(cv2.CAP_PROP_FRAME_WIDTH)))
    height = int(round(capture.get(cv2.CAP_PROP_FRAME_HEIGHT)))
    frame_rate = float(capture.get(cv2.CAP_PROP_FPS))
    frame_count = int(round(capture.get(cv2.CAP_PROP_FRAME_COUNT)))
    if width < 2 or height < 2:
        raise PipelineError(f"Video metadata has an invalid resolution ({width}x{height}): {source}")
    if not math.isfinite(frame_rate) or frame_rate <= 0:
        LOGGER.warning("Video metadata has no valid FPS; using configured fallback %.3f", fallback_fps)
        frame_rate = fallback_fps
    duration = frame_count / frame_rate if frame_count > 0 else 0.0
    return {"width": width, "height": height, "fps": frame_rate, "frame_count": frame_count, "duration": duration}


def run_diagnostics(
    source: Path,
    config: AppConfig,
    *,
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    sample_frames: Sequence[int] = DEFAULT_SAMPLE_FRAMES,
    thresholds: Sequence[float] = DEFAULT_THRESHOLDS,
    max_frames: int | None = None,
    fallback_frame_rate: float = 30.0,
) -> dict[str, Any]:
    """Inspect one real local video and produce raw-YOLO and tracked MP4 outputs."""
    try:
        import cv2
    except ImportError as exc:
        raise PipelineError("OpenCV is required for video diagnostics. Install requirements.txt first.") from exc

    source = source.expanduser().resolve()
    if not source.exists() or not source.is_file():
        raise PipelineError(f"Input video file was not found: {source}")
    if max_frames is not None and max_frames < 1:
        raise PipelineError("--max-frames must be a positive integer when supplied.")
    sample_indices = tuple(sorted(set(int(index) for index in sample_frames if int(index) >= 0)))
    confidence_levels = parse_thresholds(thresholds)
    output_dir = output_dir.expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    try:
        capture = cv2.VideoCapture(str(source))
    except cv2.error as exc:
        raise PipelineError(f"OpenCV could not open video '{source}': {exc}") from exc
    if not capture.isOpened():
        capture.release()
        raise PipelineError(f"Could not open video: {source}. Check its format and codec support.")

    try:
        metadata = _video_metadata(capture, cv2, source, fallback_fps=fallback_frame_rate)
        LOGGER.info("VIDEO: %s", source.name)
        LOGGER.info("WIDTH: %d", metadata["width"])
        LOGGER.info("HEIGHT: %d", metadata["height"])
        LOGGER.info("FPS: %.3f", metadata["fps"])
        LOGGER.info("FRAME COUNT: %d%s", metadata["frame_count"], " (container metadata)" if metadata["frame_count"] else " (not reported)")
        LOGGER.info("DURATION: %.3f sec%s", metadata["duration"], " (derived from container frame count/FPS)" if metadata["frame_count"] else "")

        live_settings = replace(config.detection, image_size=config.detection.live_image_size)
        detector = VehicleDetector(live_settings)
        tracker = VehicleTracker(config.tracking, detector.class_names)
        LOGGER.info("DEVICE: %s", detector.device_label)
        LOGGER.info("MODEL: %s", live_settings.model_path)
        LOGGER.info("INPUT SIZE: %d", live_settings.image_size)
        LOGGER.info("TRACKER: ByteTrack")
        LOGGER.info("TRACKER SETTINGS: high=%.2f low=%.2f new=%.2f buffer=%d match=%.2f fuse_score=%s",
                    config.tracking.track_high_thresh, config.tracking.track_low_thresh,
                    config.tracking.new_track_thresh, config.tracking.track_buffer,
                    config.tracking.match_thresh, config.tracking.fuse_score)
        LOGGER.info("MODEL CLASS NAMES: %s", detector.model_names)
        LOGGER.info("SELECTED VEHICLE CLASSES: %s", detector.class_names)
        if "ambulance" not in detector.class_names.values():
            LOGGER.warning("AMBULANCE CLASS NOT AVAILABLE IN CURRENT MODEL")
        detector.warmup()

        raw_path = output_dir / "yolo_detection_test.mp4"
        tracked_path = output_dir / "bytetrack_detection_test.mp4"
        input_path = output_dir / "inference_input.jpg"
        raw_writer = None
        tracked_writer = None
        raw_fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        track_fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        frame_size = (int(metadata["width"]), int(metadata["height"]))

        frame_index = 0
        inference_times_ms: list[float] = []
        tracking_times_ms: list[float] = []
        total_raw_detections = 0
        raw_class_counts: Counter[str] = Counter()
        unique_tracks: set[int] = set()
        track_observations: Counter[int] = Counter()
        threshold_reports: dict[int, dict[float, list[dict[str, Any]]]] = {}
        configured_sample_reports: dict[int, list[dict[str, Any]]] = {}
        sample_set = set(sample_indices)

        while max_frames is None or frame_index < max_frames:
            try:
                success, frame = capture.read()
            except cv2.error as exc:
                raise PipelineError(f"OpenCV failed reading frame {frame_index} from '{source}': {exc}") from exc
            if not success:
                break
            if frame is None or frame.size == 0:
                raise PipelineError(f"Video returned an empty frame at frame index {frame_index}.")
            if frame.ndim != 3 or frame.shape[2] != 3 or frame.dtype.name != "uint8":
                raise PipelineError(f"Invalid decoded frame at index {frame_index}: shape={frame.shape}, dtype={frame.dtype}.")

            if raw_writer is None:
                raw_writer = cv2.VideoWriter(str(raw_path), raw_fourcc, float(metadata["fps"]), frame_size)
                tracked_writer = cv2.VideoWriter(str(tracked_path), track_fourcc, float(metadata["fps"]), frame_size)
                if not raw_writer.isOpened() or not tracked_writer.isOpened():
                    raise PipelineError("OpenCV could not create MP4 diagnostic outputs; check the mp4v codec installation.")

            if frame_index == 0:
                # This is the same BGR ndarray passed below to the detector, saved before inference.
                if not cv2.imwrite(str(input_path), frame):
                    raise PipelineError(f"Could not save exact inference input frame: {input_path}")
                LOGGER.info("INFERENCE INPUT: frame_index=0 timestamp=0.000 sec width=%d height=%d dtype=%s shape=%s min=%d max=%d mean=%.2f; saved=%s",
                            frame.shape[1], frame.shape[0], frame.dtype, frame.shape,
                            int(frame.min()), int(frame.max()), float(frame.mean()), input_path)

            if frame_index in sample_set:
                LOGGER.info("THRESHOLD SWEEP FRAME %d timestamp=%.3f sec shape=%s dtype=%s",
                            frame_index, frame_index / float(metadata["fps"]), frame.shape, frame.dtype)
                report_for_frame: dict[float, list[dict[str, Any]]] = {}
                for threshold in confidence_levels:
                    sweep_result = detector.detect_frame(frame, confidence_threshold=threshold, diagnostic=False)
                    report_for_frame[threshold] = sweep_result.detections
                    class_counts = Counter(item["class_name"] for item in sweep_result.detections)
                    class_summary = ", ".join(f"{name}:{count}" for name, count in sorted(class_counts.items())) or "none"
                    LOGGER.info("  conf=%.2f -> %d detections; classes=%s; confidence=%s",
                                threshold, len(sweep_result.detections), class_summary,
                                _format_confidence_range(sweep_result.detections))
                threshold_reports[frame_index] = report_for_frame

            inference_started = time.perf_counter()
            detection_frame = detector.detect_frame(frame, diagnostic=frame_index in sample_set)
            inference_times_ms.append((time.perf_counter() - inference_started) * 1000)
            total_raw_detections += len(detection_frame.detections)
            raw_class_counts.update(item["class_name"] for item in detection_frame.detections)
            configured_sample_reports[frame_index] = detection_frame.detections if frame_index in sample_set else []
            raw_writer.write(_draw_raw_detections(frame, detection_frame.detections, cv2))

            tracking_started = time.perf_counter()
            tracks = tracker.update(
                detection_frame,
                frame,
                frame_number=frame_index + 1,
                video_time_seconds=frame_index / float(metadata["fps"]),
            )
            tracking_times_ms.append((time.perf_counter() - tracking_started) * 1000)
            for vehicle in tracks:
                track_id = int(vehicle["track_id"])
                unique_tracks.add(track_id)
                track_observations[track_id] += 1
            tracked_writer.write(_draw_tracks(frame, tracks, cv2))
            frame_index += 1

        if frame_index == 0:
            raise PipelineError(f"The video opened but contained no readable frames: {source}")

        repeated_tracks = sum(1 for observations in track_observations.values() if observations >= 2)
        repeated_observations = sum(track_observations.values())
        LOGGER.info("SAMPLED FRAME SUMMARY (configured confidence %.2f)", live_settings.confidence_threshold)
        for index in sorted(configured_sample_reports):
            detections = configured_sample_reports[index]
            class_names = sorted({item["class_name"] for item in detections})
            LOGGER.info("Frame %d: detections=%d classes=%s confidence=%s",
                        index, len(detections), ", ".join(class_names) if class_names else "none",
                        _format_confidence_range(detections))
        for threshold in confidence_levels:
            total = sum(len(threshold_reports[index][threshold]) for index in threshold_reports)
            LOGGER.info("THRESHOLD TOTAL conf=%.2f across %d sampled frames -> %d detections",
                        threshold, len(threshold_reports), total)
        average_inference = sum(inference_times_ms) / len(inference_times_ms)
        average_tracking = sum(tracking_times_ms) / len(tracking_times_ms)
        LOGGER.info("FRAMES PROCESSED: %d", frame_index)
        LOGGER.info("TOTAL RAW YOLO DETECTIONS at conf=%.2f: %d; classes=%s",
                    live_settings.confidence_threshold, total_raw_detections,
                    ", ".join(f"{name}:{count}" for name, count in sorted(raw_class_counts.items())) or "none")
        LOGGER.info("AVERAGE YOLO INFERENCE: %.2f ms (%.2f calls/sec; diagnostic sweep calls excluded)",
                    average_inference, 1000 / average_inference if average_inference else 0)
        LOGGER.info("AVERAGE BYTETRACK UPDATE: %.2f ms", average_tracking)
        LOGGER.info("UNIQUE BYTE TRACK IDS: %d", len(unique_tracks))
        LOGGER.info("TRACK OBSERVATIONS: %d; tracks observed on 2+ processed frames: %d/%d",
                    repeated_observations, repeated_tracks, len(unique_tracks))
        LOGGER.warning("ID stability cannot be scored as identity switches without labeled ground-truth vehicle identities.")
        LOGGER.info("DIAGNOSTIC OUTPUTS: input=%s; raw_yolo=%s; tracked=%s", input_path, raw_path, tracked_path)
        return {
            "source": str(source),
            "metadata": metadata,
            "model": live_settings.model_path,
            "model_names": detector.model_names,
            "selected_classes": detector.class_names,
            "confidence_threshold": live_settings.confidence_threshold,
            "threshold_reports": threshold_reports,
            "sampled_detections": configured_sample_reports,
            "frames_processed": frame_index,
            "total_raw_detections": total_raw_detections,
            "raw_class_counts": dict(raw_class_counts),
            "average_inference_ms": average_inference,
            "average_tracking_ms": average_tracking,
            "unique_tracks": len(unique_tracks),
            "tracks_observed_multiple_frames": repeated_tracks,
            "outputs": {"input": str(input_path), "yolo": str(raw_path), "tracked": str(tracked_path)},
        }
    finally:
        capture.release()
        if "raw_writer" in locals() and raw_writer is not None:
            raw_writer.release()
        if "tracked_writer" in locals() and tracked_writer is not None:
            tracked_writer.release()


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Diagnose YOLO detections and ByteTrack on an actual local video file.")
    parser.add_argument("--source", required=True, type=Path, help="Path to the real uploaded video saved on this machine")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG_PATH)
    parser.add_argument("--model", help="Optional pretrained YOLO model name or local weights path")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--sample-frames", type=int, nargs="+", default=DEFAULT_SAMPLE_FRAMES)
    parser.add_argument("--thresholds", type=float, nargs="+", default=DEFAULT_THRESHOLDS)
    parser.add_argument("--max-frames", type=int, help="Optional positive limit for a short diagnostic run")
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    args = build_argument_parser().parse_args(argv)
    try:
        config = load_config(args.config)
        analytics = load_analytics_settings(args.config)
        if args.model:
            config = replace(config, detection=replace(config.detection, model_path=args.model))
        run_diagnostics(args.source, config, output_dir=args.output_dir,
                        sample_frames=args.sample_frames, thresholds=args.thresholds,
                        max_frames=args.max_frames, fallback_frame_rate=analytics.fallback_frame_rate)
    except (PipelineError, ValueError) as exc:
        LOGGER.error("%s", exc)
        return 1
    except KeyboardInterrupt:
        LOGGER.warning("Diagnostic stopped by user")
        return 130
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
