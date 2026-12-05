"""Run an isolated local webcam validation with the production YOLO + ByteTrack modules.

This CLI talks directly to OpenCV and the existing detector/tracker. It does not
connect to FastAPI, write application histories, or create demo violations.
"""

from __future__ import annotations

import argparse
import json
import logging
import time
from collections import Counter, deque
from datetime import datetime, timezone
from pathlib import Path
from statistics import fmean
from typing import Any

import cv2

from ai.detection.annotator import FrameAnnotator
from ai.detection.config import load_config
from ai.detection.detector import VehicleDetector
from ai.detection.errors import PipelineError
from ai.tracking.tracker import VehicleTracker


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _optional_process_cpu() -> float | None:
    try:
        import psutil

        return float(psutil.Process().cpu_percent(interval=None))
    except Exception:
        return None


def _parse_source(value: str) -> int | str:
    try:
        return int(value)
    except ValueError:
        return value


def run_webcam(
    source: int | str = 0,
    *,
    config_path: Path = PROJECT_ROOT / "config/config.yaml",
    display: bool = True,
    max_frames: int = 0,
    capture_factory: Any = None,
    detector_factory: Any = None,
    tracker_factory: Any = None,
) -> dict[str, Any]:
    """Validate webcam inference; injected factories keep hardware tests deterministic."""
    make_capture = capture_factory or cv2.VideoCapture
    try:
        capture = make_capture(source)
    except Exception as exc:
        raise PipelineError(f"OpenCV could not initialize camera source '{source}': {exc}") from exc
    if not capture.isOpened():
        capture.release()
        raise PipelineError(f"No webcam/camera could be opened for source '{source}'. Check connection, permissions, or try --source 1.")

    detector = None
    tracker = None
    processed = 0
    detections_total = 0
    track_observations = 0
    observed_ids: set[int] = set()
    track_frames: Counter[int] = Counter()
    inference_ms_values: list[float] = []
    tracking_ms_values: list[float] = []
    end_to_end_ms_values: list[float] = []
    cpu_values: list[float] = []
    recent_frame_durations: deque[float] = deque(maxlen=30)
    disconnected = False
    started_all: float | None = None
    cv2_window_created = False

    try:
        config = load_config(config_path)
        detector = (detector_factory or VehicleDetector)(config.detection)
        model_load_ms = getattr(detector, "model_load_ms", None)
        warmup_ms = detector.warmup()
        tracker = (tracker_factory or VehicleTracker)(config.tracking, detector.class_names)
        annotator = FrameAnnotator(config.detection, config.annotation)
        # Runtime FPS excludes model loading and the discarded warm-up pass.
        started_all = time.perf_counter()
        LOGGER.info(
            "Webcam validation ready: model=%s device=%s precision=%s; application history persistence is disabled.",
            config.detection.model_path,
            detector.device_label,
            detector.precision,
        )

        while not max_frames or processed < max_frames:
            loop_started = time.perf_counter()
            try:
                ok, frame = capture.read()
            except cv2.error as exc:
                disconnected = True
                LOGGER.warning("Webcam capture failed after %d processed frames: %s", processed, exc)
                break
            if not ok or frame is None or getattr(frame, "size", 0) == 0:
                disconnected = True
                LOGGER.warning("Webcam disconnected or returned an empty frame after %d processed frames.", processed)
                break
            processed += 1
            inference_started = time.perf_counter()
            detections = detector.detect_frame(frame)
            if detector.device != "cpu":
                detector._torch.cuda.synchronize(0)
            inference_ms = (time.perf_counter() - inference_started) * 1000
            inference_ms_values.append(inference_ms)

            tracking_started = time.perf_counter()
            tracked = tracker.update(detections, frame, frame_number=processed)
            tracking_ms = (time.perf_counter() - tracking_started) * 1000
            tracking_ms_values.append(tracking_ms)
            detections_total += len(detections.detections)
            track_observations += len(tracked)
            for vehicle in tracked:
                track_id = int(vehicle["track_id"])
                observed_ids.add(track_id)
                track_frames[track_id] += 1

            end_to_end_ms = (time.perf_counter() - loop_started) * 1000
            end_to_end_ms_values.append(end_to_end_ms)
            recent_frame_durations.append(end_to_end_ms / 1000)
            cpu_value = _optional_process_cpu()
            if cpu_value is not None:
                cpu_values.append(cpu_value)
            current_fps = 1000 / end_to_end_ms if end_to_end_ms > 0 else 0
            rolling_fps = len(recent_frame_durations) / sum(recent_frame_durations) if recent_frame_durations else 0
            average_fps = processed / max(time.perf_counter() - started_all, 1e-9)

            if display:
                annotated = annotator.annotate(frame.copy(), tracked, rolling_fps)
                telemetry = [
                    f"WEBCAM VALIDATION | {detector.device_label} | {detector.precision}",
                    f"CURRENT {current_fps:.1f} FPS | ROLLING {rolling_fps:.1f} | AVG {average_fps:.1f}",
                    f"YOLO {inference_ms:.1f} ms | E2E {end_to_end_ms:.1f} ms | DET {len(detections.detections)} | TRACKS {len(tracked)}",
                ]
                for index, text in enumerate(telemetry):
                    y = 24 + index * 23
                    cv2.putText(annotated, text, (12, y), cv2.FONT_HERSHEY_SIMPLEX, 0.57, (15, 15, 15), 4, cv2.LINE_AA)
                    cv2.putText(annotated, text, (12, y), cv2.FONT_HERSHEY_SIMPLEX, 0.57, (90, 255, 190), 1, cv2.LINE_AA)
                cv2.imshow("Traffic Ops · Webcam Validation (Q to stop)", annotated)
                cv2_window_created = True
                if cv2.waitKey(1) & 0xFF in {ord("q"), ord("Q")}:
                    break

        elapsed = time.perf_counter() - started_all if started_all is not None else 0.0
        memory = detector.gpu_memory_status() if detector else None
        return {
            "source": str(source),
            "source_mode": "isolated_webcam_validation",
            "history_persistence": False,
            "model": config.detection.model_path,
            "device": detector.device_label,
            "precision": detector.precision,
            "resolution": {"width": int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0), "height": int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)},
            "model_load_ms": model_load_ms,
            "warmup_ms": warmup_ms,
            "frames_processed": processed,
            "detection_count": detections_total,
            "track_observations": track_observations,
            "track_ids_observed": len(observed_ids),
            "active_tracks_last_frame": len(tracked) if processed else 0,
            "track_duration_frames": {
                "min": min(track_frames.values()) if track_frames else None,
                "median": sorted(track_frames.values())[len(track_frames) // 2] if track_frames else None,
                "max": max(track_frames.values()) if track_frames else None,
            },
            "average_inference_latency_ms": round(fmean(inference_ms_values), 3) if inference_ms_values else None,
            "average_tracking_latency_ms": round(fmean(tracking_ms_values), 3) if tracking_ms_values else None,
            "average_end_to_end_latency_ms": round(fmean(end_to_end_ms_values), 3) if end_to_end_ms_values else None,
            "average_fps": round(processed / elapsed, 3) if elapsed else None,
            "cpu_process_utilization_mean_percent": round(fmean(cpu_values), 2) if cpu_values else None,
            "gpu_memory": memory,
            "camera_disconnected": disconnected,
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        }
    finally:
        capture.release()
        # Dropping both objects releases session-local tracker history and model references.
        tracker = None
        detector = None
        if cv2_window_created:
            try:
                cv2.destroyAllWindows()
            except cv2.error:
                LOGGER.debug("No OpenCV preview window was available to close.", exc_info=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run local webcam detection with isolated YOLO + ByteTrack state.")
    parser.add_argument("--source", default="0", help="Webcam index (0, 1, ...) or OpenCV camera source.")
    parser.add_argument("--config", type=Path, default=PROJECT_ROOT / "config/config.yaml")
    parser.add_argument("--no-display", action="store_true", help="Run headless; useful for a short capture validation.")
    parser.add_argument("--max-frames", type=int, default=0, help="Stop after this many frames; 0 means until Q/disconnect.")
    parser.add_argument("--output", type=Path, help="Optional local JSON report; never writes to application histories.")
    args = parser.parse_args(argv)
    if args.max_frames < 0:
        parser.error("--max-frames cannot be negative.")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        result = run_webcam(_parse_source(args.source), config_path=args.config, display=not args.no_display, max_frames=args.max_frames)
    except (PipelineError, OSError, ValueError, cv2.error) as exc:
        LOGGER.error("Webcam validation could not start: %s", exc)
        return 2
    serialized = json.dumps(result, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(serialized, encoding="utf-8")
    print(serialized)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
