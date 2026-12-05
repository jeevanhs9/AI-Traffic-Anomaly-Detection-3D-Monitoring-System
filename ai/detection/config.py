"""Load and validate detector, tracker, video, and display settings from YAML."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .errors import PipelineError


class ConfigurationError(PipelineError):
    """The YAML settings file is missing or invalid."""


REQUIRED_VEHICLE_CLASSES = frozenset({"car", "bus", "truck", "motorcycle"})


@dataclass(frozen=True)
class DetectionSettings:
    model_path: str
    inference_device: str
    precision: str
    confidence_threshold: float
    iou_threshold: float
    image_size: int
    live_image_size: int
    max_detections: int
    vehicle_classes: tuple[str, ...]
    temporary_id_prefix: str


@dataclass(frozen=True)
class TrackerSettings:
    tracker_type: str
    track_high_thresh: float
    track_low_thresh: float
    new_track_thresh: float
    track_buffer: int
    match_thresh: float
    fuse_score: bool
    max_trajectory_length: int


@dataclass(frozen=True)
class DisplaySettings:
    enabled: bool
    window_name: str
    wait_ms: int


@dataclass(frozen=True)
class AnnotationSettings:
    font_scale: float
    box_thickness: int
    text_thickness: int
    line_spacing: int
    panel_padding: int
    box_color: tuple[int, int, int]
    trail_color: tuple[int, int, int]
    text_color: tuple[int, int, int]
    panel_color: tuple[int, int, int]
    trajectory_thickness: int
    class_count_labels: dict[str, str]


@dataclass(frozen=True)
class AppConfig:
    detection: DetectionSettings
    tracking: TrackerSettings
    video_source: Path
    display: DisplaySettings
    annotation: AnnotationSettings
    log_level: str


def _mapping(value: Any, section: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ConfigurationError(f"Configuration section '{section}' must be a mapping.")
    return value


def _required(mapping: dict[str, Any], key: str, section: str) -> Any:
    if key not in mapping:
        raise ConfigurationError(f"Missing configuration value: {section}.{key}")
    return mapping[key]


def _number(value: Any, key: str, *, minimum: float, maximum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ConfigurationError(f"Configuration value '{key}' must be a number.")
    result = float(value)
    if result < minimum or (maximum is not None and result > maximum):
        bounds = f"between {minimum} and {maximum}" if maximum is not None else f"at least {minimum}"
        raise ConfigurationError(f"Configuration value '{key}' must be {bounds}.")
    return result


def _integer(value: Any, key: str, *, minimum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise ConfigurationError(f"Configuration value '{key}' must be an integer of at least {minimum}.")
    return value


def _color(value: Any, key: str) -> tuple[int, int, int]:
    if not isinstance(value, list) or len(value) != 3:
        raise ConfigurationError(f"Configuration value '{key}' must be a three-item BGR color list.")
    channels = tuple(_integer(channel, key, minimum=0) for channel in value)
    if any(channel > 255 for channel in channels):
        raise ConfigurationError(f"Color channels in '{key}' must be between 0 and 255.")
    return channels  # type: ignore[return-value]


def load_config(path: Path) -> AppConfig:
    """Load the settings file and validate values before opening video/model resources."""
    path = path.expanduser()
    if not path.is_file():
        raise ConfigurationError(f"Configuration file was not found: {path}")

    try:
        import yaml
    except ImportError as exc:
        raise ConfigurationError(
            "PyYAML is missing. Install project dependencies with: python -m pip install -r requirements.txt"
        ) from exc

    try:
        with path.open("r", encoding="utf-8") as config_file:
            raw = yaml.safe_load(config_file)
    except (OSError, yaml.YAMLError) as exc:
        raise ConfigurationError(f"Could not read configuration file '{path}': {exc}") from exc

    root = _mapping(raw, "root")
    detection = _mapping(_required(root, "detection", "root"), "detection")
    tracking = _mapping(_required(root, "tracking", "root"), "tracking")
    video = _mapping(_required(root, "video", "root"), "video")
    display = _mapping(_required(video, "display", "video"), "video.display")
    annotation = _mapping(_required(video, "annotation", "video"), "video.annotation")
    logging_settings = _mapping(_required(root, "logging", "root"), "logging")

    model_path = _required(detection, "model_path", "detection")
    if not isinstance(model_path, str) or not model_path.strip():
        raise ConfigurationError("Configuration value 'detection.model_path' must be a non-empty string.")

    inference_device = str(detection.get("device", "auto")).strip().lower()
    if inference_device not in {"auto", "cpu", "cuda"}:
        raise ConfigurationError("Configuration value 'detection.device' must be 'auto', 'cpu', or 'cuda'.")
    precision = str(detection.get("precision", "auto")).strip().lower()
    if precision not in {"auto", "fp16", "fp32"}:
        raise ConfigurationError("Configuration value 'detection.precision' must be 'auto', 'fp16', or 'fp32'.")

    classes_value = _required(detection, "vehicle_classes", "detection")
    if not isinstance(classes_value, list) or not all(isinstance(name, str) for name in classes_value):
        raise ConfigurationError("Configuration value 'detection.vehicle_classes' must be a list of class names.")
    vehicle_classes = tuple(name.strip().lower() for name in classes_value)
    if len(set(vehicle_classes)) != len(vehicle_classes) or any(not name for name in vehicle_classes):
        raise ConfigurationError("Configured vehicle classes must be non-empty and unique.")
    missing_classes = REQUIRED_VEHICLE_CLASSES.difference(vehicle_classes)
    if missing_classes:
        missing = ", ".join(sorted(missing_classes))
        raise ConfigurationError(f"detection.vehicle_classes must include: {missing}.")

    confidence_threshold = _number(
        _required(detection, "confidence_threshold", "detection"),
        "detection.confidence_threshold",
        minimum=0,
        maximum=1,
    )
    iou_threshold = _number(
        _required(detection, "iou_threshold", "detection"),
        "detection.iou_threshold",
        minimum=0,
        maximum=1,
    )
    image_size = _integer(_required(detection, "image_size", "detection"), "detection.image_size", minimum=32)
    if image_size > 2048:
        raise ConfigurationError("Configuration value 'detection.image_size' must not exceed 2048 pixels.")
    live_image_size = _integer(detection.get("live_image_size", min(image_size, 640)), "detection.live_image_size", minimum=32)
    if live_image_size > 2048:
        raise ConfigurationError("Configuration value 'detection.live_image_size' must not exceed 2048 pixels.")
    max_detections = _integer(
        _required(detection, "max_detections", "detection"), "detection.max_detections", minimum=1
    )
    if max_detections > 2_000:
        raise ConfigurationError("Configuration value 'detection.max_detections' must not exceed 2000.")
    temporary_id_prefix = _required(detection, "temporary_id_prefix", "detection")
    if not isinstance(temporary_id_prefix, str) or not temporary_id_prefix.strip():
        raise ConfigurationError("Configuration value 'detection.temporary_id_prefix' must be a non-empty string.")

    tracker_type = _required(tracking, "tracker_type", "tracking")
    if not isinstance(tracker_type, str) or tracker_type.lower() != "bytetrack":
        raise ConfigurationError("tracking.tracker_type must be 'bytetrack'.")
    track_high_thresh = _number(
        _required(tracking, "track_high_thresh", "tracking"),
        "tracking.track_high_thresh",
        minimum=0,
        maximum=1,
    )
    track_low_thresh = _number(
        _required(tracking, "track_low_thresh", "tracking"),
        "tracking.track_low_thresh",
        minimum=0,
        maximum=1,
    )
    if track_low_thresh >= track_high_thresh:
        raise ConfigurationError("tracking.track_low_thresh must be lower than tracking.track_high_thresh.")
    new_track_thresh = _number(
        _required(tracking, "new_track_thresh", "tracking"),
        "tracking.new_track_thresh",
        minimum=0,
        maximum=1,
    )
    match_thresh = _number(
        _required(tracking, "match_thresh", "tracking"),
        "tracking.match_thresh",
        minimum=0,
        maximum=1,
    )
    track_buffer = _integer(_required(tracking, "track_buffer", "tracking"), "tracking.track_buffer", minimum=1)
    max_trajectory_length = _integer(
        _required(tracking, "max_trajectory_length", "tracking"),
        "tracking.max_trajectory_length",
        minimum=2,
    )
    fuse_score = _required(tracking, "fuse_score", "tracking")
    if not isinstance(fuse_score, bool):
        raise ConfigurationError("Configuration value 'tracking.fuse_score' must be boolean.")

    source = _required(video, "source", "video")
    if not isinstance(source, str) or not source.strip():
        raise ConfigurationError("Configuration value 'video.source' must be a non-empty path.")

    enabled = _required(display, "enabled", "video.display")
    window_name = _required(display, "window_name", "video.display")
    if not isinstance(enabled, bool) or not isinstance(window_name, str) or not window_name.strip():
        raise ConfigurationError("video.display.enabled must be boolean and window_name must be a non-empty string.")
    wait_ms = _integer(_required(display, "wait_ms", "video.display"), "video.display.wait_ms", minimum=1)

    labels_value = _mapping(
        _required(annotation, "class_count_labels", "video.annotation"),
        "video.annotation.class_count_labels",
    )
    labels = {str(name).lower(): str(label) for name, label in labels_value.items()}
    if any(name not in labels for name in vehicle_classes):
        raise ConfigurationError("video.annotation.class_count_labels must define a label for each vehicle class.")

    log_level = _required(logging_settings, "level", "logging")
    if not isinstance(log_level, str) or log_level.upper() not in {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}:
        raise ConfigurationError("logging.level must be DEBUG, INFO, WARNING, ERROR, or CRITICAL.")

    return AppConfig(
        detection=DetectionSettings(
            model_path=model_path.strip(),
            inference_device=inference_device,
            precision=precision,
            confidence_threshold=confidence_threshold,
            iou_threshold=iou_threshold,
            image_size=image_size,
            live_image_size=live_image_size,
            max_detections=max_detections,
            vehicle_classes=vehicle_classes,
            temporary_id_prefix=temporary_id_prefix.strip(),
        ),
        tracking=TrackerSettings(
            tracker_type=tracker_type.lower(),
            track_high_thresh=track_high_thresh,
            track_low_thresh=track_low_thresh,
            new_track_thresh=new_track_thresh,
            track_buffer=track_buffer,
            match_thresh=match_thresh,
            fuse_score=fuse_score,
            max_trajectory_length=max_trajectory_length,
        ),
        video_source=Path(source).expanduser(),
        display=DisplaySettings(
            enabled=enabled,
            window_name=window_name.strip(),
            wait_ms=wait_ms,
        ),
        annotation=AnnotationSettings(
            font_scale=_number(
                _required(annotation, "font_scale", "video.annotation"),
                "video.annotation.font_scale",
                minimum=0.1,
                maximum=3,
            ),
            box_thickness=_integer(
                _required(annotation, "box_thickness", "video.annotation"),
                "video.annotation.box_thickness",
                minimum=1,
            ),
            text_thickness=_integer(
                _required(annotation, "text_thickness", "video.annotation"),
                "video.annotation.text_thickness",
                minimum=1,
            ),
            line_spacing=_integer(
                _required(annotation, "line_spacing", "video.annotation"),
                "video.annotation.line_spacing",
                minimum=1,
            ),
            panel_padding=_integer(
                _required(annotation, "panel_padding", "video.annotation"),
                "video.annotation.panel_padding",
                minimum=0,
            ),
            box_color=_color(_required(annotation, "box_color", "video.annotation"), "video.annotation.box_color"),
            trail_color=_color(_required(annotation, "trail_color", "video.annotation"), "video.annotation.trail_color"),
            text_color=_color(_required(annotation, "text_color", "video.annotation"), "video.annotation.text_color"),
            panel_color=_color(_required(annotation, "panel_color", "video.annotation"), "video.annotation.panel_color"),
            trajectory_thickness=_integer(
                _required(annotation, "trajectory_thickness", "video.annotation"),
                "video.annotation.trajectory_thickness",
                minimum=1,
            ),
            class_count_labels=labels,
        ),
        log_level=log_level.upper(),
    )
