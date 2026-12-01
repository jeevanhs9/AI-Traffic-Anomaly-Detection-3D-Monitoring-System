"""Orchestrate configured video input, vehicle detection, annotation, and display."""

from __future__ import annotations

import argparse
import logging
import sys
import time
from contextlib import nullcontext
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

# Keep the original Phase 1 direct-script command working as well as module execution.
if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ai.analytics.config import TrafficAnalyticsSettings, load_analytics_settings
from ai.analytics.traffic_analyzer import TrafficAnalyzer
from ai.anomaly.anomaly_engine import AnomalyEngine
from ai.anomaly.config import AnomalySettings, load_anomaly_settings
from ai.anomaly.metrics_writer import TrafficMetricsCsvWriter
from backend.publisher import BackendPublisher
from ai.traffic_frame import UnifiedTrafficFrame
from ai.detection.annotator import FrameAnnotator
from ai.detection.config import AppConfig, load_config
from ai.detection.detector import VehicleDetector
from ai.detection.errors import PipelineError
from ai.detection.video_output import VideoOutput
from ai.detection.video_source import VideoSource
from ai.tracking.tracker import VehicleTracker


DEFAULT_CONFIG_PATH = Path(__file__).resolve().parents[2] / "config" / "config.yaml"
LOGGER = logging.getLogger(__name__)


def run_pipeline(
    config: AppConfig,
    analytics_settings: TrafficAnalyticsSettings | None = None,
    anomaly_settings: AnomalySettings | None = None,
    metrics_csv_path: Path | None = None,
) -> int:
    """Run the frame pipeline and return the number of frames processed."""
    if analytics_settings is None:
        analytics_settings = load_analytics_settings(DEFAULT_CONFIG_PATH)
    if anomaly_settings is None:
        anomaly_settings = load_anomaly_settings(DEFAULT_CONFIG_PATH)
    processed_frames = 0
    LOGGER.info("Starting Phase 5 detection, tracking, analytics, and anomaly pipeline")

    # Video input, inference, tracking, analytics, annotation, and display stay separate stages.
    with VideoSource(config.video_source, analytics_settings.fallback_frame_rate) as source:
        detector = VehicleDetector(config.detection)
        tracker = VehicleTracker(config.tracking, detector.class_names)
        analyzer = TrafficAnalyzer(analytics_settings, config.detection.vehicle_classes)
        anomaly_engine = AnomalyEngine(anomaly_settings)
        annotator = FrameAnnotator(config.detection, config.annotation)
        metrics_writer_context = (
            TrafficMetricsCsvWriter(metrics_csv_path) if metrics_csv_path is not None else nullcontext(None)
        )
        backend_publisher = BackendPublisher.from_environment()
        backend_publisher_context = backend_publisher if backend_publisher is not None else nullcontext(None)
        with (
            metrics_writer_context as metrics_writer,
            backend_publisher_context as publisher,
            VideoOutput(config.display) as output,
        ):
            while True:
                frame = source.read()
                if frame is None:
                    break

                inference_started = time.perf_counter()
                detection_frame = detector.detect_frame(frame)
                frame_number = processed_frames + 1
                timestamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
                tracked_vehicles = tracker.update(
                    detection_frame,
                    frame,
                    frame_number=frame_number,
                    timestamp=timestamp,
                    video_time_seconds=(frame_number - 1) / source.frames_per_second,
                )
                inference_elapsed = time.perf_counter() - inference_started
                inference_fps = 1.0 / max(inference_elapsed, 1e-9)

                tracked_vehicles, traffic_metrics = analyzer.update(
                    tracked_vehicles,
                    frame_width=frame.shape[1],
                    frame_height=frame.shape[0],
                    frame_number=frame_number,
                    video_time_seconds=(frame_number - 1) / source.frames_per_second,
                    timestamp=timestamp,
                    frame_rate=source.frames_per_second,
                )
                anomalies, traffic_metrics = anomaly_engine.update(
                    traffic_metrics,
                    tracked_vehicles,
                    video_time_seconds=(frame_number - 1) / source.frames_per_second,
                    frame_width=frame.shape[1],
                    frame_height=frame.shape[0],
                )
                traffic_frame = UnifiedTrafficFrame(
                    frame_number=frame_number,
                    metrics=traffic_metrics,
                    tracked_vehicles=tracked_vehicles,
                    anomalies=anomalies,
                )
                if metrics_writer is not None:
                    metrics_writer.write(traffic_metrics)
                if publisher is not None:
                    publisher.publish_traffic_frame(traffic_frame)

                annotated_frame = annotator.annotate(
                    frame,
                    tracked_vehicles,
                    inference_fps,
                    traffic_metrics=traffic_metrics,
                    anomalies=anomalies,
                )
                if publisher is not None:
                    publisher.publish_video_frame(frame_number, annotated_frame)
                processed_frames += 1
                LOGGER.debug(
                    "Processed frame %d with %d active vehicle tracks and congestion %s",
                    processed_frames,
                    len(tracked_vehicles),
                    traffic_metrics["congestion_level"],
                )
                for anomaly in anomalies:
                    LOGGER.warning(
                        "Traffic anomaly %s severity=%s confidence=%.3f tracks=%s",
                        anomaly["type"],
                        anomaly["severity"],
                        anomaly["confidence"],
                        anomaly["affected_vehicles"],
                    )
                if not output.write(annotated_frame):
                    LOGGER.info("Stopped by user after frame %d", processed_frames)
                    break

        if processed_frames == 0:
            raise PipelineError(
                f"The video opened but contained no readable frames: {config.video_source}. The file may be invalid or empty."
            )

    LOGGER.info("Finished processing %d frame(s)", processed_frames)
    return processed_frames


def run_detector(
    source: Path | None = None,
    model_path: str | None = None,
    *,
    config_path: Path = DEFAULT_CONFIG_PATH,
    metrics_csv_path: Path | None = None,
) -> int:
    """Run configured detection, retaining Phase 1 source/model overrides."""
    config = load_config(config_path)
    analytics_settings = load_analytics_settings(config_path)
    anomaly_settings = load_anomaly_settings(config_path)
    if source is not None:
        config = replace(config, video_source=source.expanduser())
    if model_path is not None:
        config = replace(
            config,
            detection=replace(config.detection, model_path=model_path),
        )
    logging.getLogger().setLevel(config.log_level)
    return run_pipeline(config, analytics_settings, anomaly_settings, metrics_csv_path)


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Detect and annotate configured vehicle classes in a local video using pretrained YOLO."
    )
    parser.add_argument(
        "--config",
        type=Path,
        default=DEFAULT_CONFIG_PATH,
        help=f"Path to YAML settings (default: {DEFAULT_CONFIG_PATH})",
    )
    parser.add_argument(
        "--source",
        type=Path,
        help="Optional local video path override; otherwise video.source from the YAML config is used",
    )
    parser.add_argument(
        "--model",
        help="Optional YOLO model name or local weights path override",
    )
    parser.add_argument(
        "--metrics-csv",
        type=Path,
        help="Optionally append per-frame traffic features to a CSV for later Isolation Forest training",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    args = build_argument_parser().parse_args(argv)
    try:
        run_detector(args.source, args.model, config_path=args.config, metrics_csv_path=args.metrics_csv)
    except PipelineError as exc:
        LOGGER.error("%s", exc)
        return 1
    except KeyboardInterrupt:
        LOGGER.warning("Stopped by user")
        return 130
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
