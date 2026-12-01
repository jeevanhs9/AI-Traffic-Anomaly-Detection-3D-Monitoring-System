"""Validated settings for the traffic analytics engine."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ai.detection.errors import PipelineError


class AnalyticsConfigurationError(PipelineError):
    """Analytics configuration is missing or invalid."""


@dataclass(frozen=True)
class TrafficAnalyticsSettings:
    fallback_frame_rate: float
    roi_polygon_normalized: tuple[tuple[float, float], ...]
    roi_capacity_vehicles: int
    density_thresholds: dict[str, float]
    flow_line_start_normalized: tuple[float, float]
    flow_line_end_normalized: tuple[float, float]
    flow_interval_seconds: float
    flow_capacity_per_minute: float
    flow_max_frame_gap: int
    flow_line_deadband_pixels: float
    meters_per_pixel: float | None
    speed_history_points: int
    minimum_displacement_pixels: float
    stopped_speed_threshold: float
    minimum_stopped_duration_seconds: float
    max_stopped_observation_gap_seconds: float
    direction_deadband_pixels: float
    relative_speed_reference_pixels_per_second: float
    calibrated_speed_reference_kmh: float
    active_vehicle_capacity: int
    congestion_weights: dict[str, float]
    congestion_thresholds: dict[str, float]


def _mapping(value: Any, name: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise AnalyticsConfigurationError(f"Analytics setting '{name}' must be a mapping.")
    return value


def _required(values: dict[str, Any], key: str, section: str) -> Any:
    if key not in values:
        raise AnalyticsConfigurationError(f"Missing analytics setting: {section}.{key}")
    return values[key]


def _number(value: Any, name: str, minimum: float, maximum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise AnalyticsConfigurationError(f"Analytics setting '{name}' must be a number.")
    number = float(value)
    if not math.isfinite(number) or number < minimum or (maximum is not None and number > maximum):
        limit = f"between {minimum} and {maximum}" if maximum is not None else f"at least {minimum}"
        raise AnalyticsConfigurationError(f"Analytics setting '{name}' must be {limit}.")
    return number


def _integer(value: Any, name: str, minimum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise AnalyticsConfigurationError(f"Analytics setting '{name}' must be an integer of at least {minimum}.")
    return value


def _point(value: Any, name: str) -> tuple[float, float]:
    if not isinstance(value, list) or len(value) != 2:
        raise AnalyticsConfigurationError(f"Analytics setting '{name}' must be a normalized [x, y] pair.")
    return (
        _number(value[0], f"{name}[0]", 0, 1),
        _number(value[1], f"{name}[1]", 0, 1),
    )


def _polygon(value: Any) -> tuple[tuple[float, float], ...]:
    if not isinstance(value, list) or len(value) < 3:
        raise AnalyticsConfigurationError("analytics.roi.polygon_normalized needs at least three points.")
    points = tuple(_point(point, f"analytics.roi.polygon_normalized[{index}]") for index, point in enumerate(value))
    double_area = sum(
        points[index][0] * points[(index + 1) % len(points)][1]
        - points[(index + 1) % len(points)][0] * points[index][1]
        for index in range(len(points))
    )
    if abs(double_area) < 1e-9:
        raise AnalyticsConfigurationError("analytics.roi.polygon_normalized must have non-zero area.")
    return points


def _thresholds(value: Any, name: str, maximum: float) -> dict[str, float]:
    values = _mapping(value, name)
    thresholds = {
        level: _number(_required(values, level, name), f"{name}.{level}", 0, maximum)
        for level in ("medium", "high", "critical")
    }
    if not thresholds["medium"] < thresholds["high"] < thresholds["critical"]:
        raise AnalyticsConfigurationError(f"{name} thresholds must increase from medium to critical.")
    return thresholds


def load_analytics_settings(path: Path) -> TrafficAnalyticsSettings:
    """Read analytics settings from the project's shared YAML configuration."""
    path = path.expanduser()
    if not path.is_file():
        raise AnalyticsConfigurationError(f"Configuration file was not found: {path}")
    try:
        import yaml
    except ImportError as exc:
        raise AnalyticsConfigurationError(
            "PyYAML is missing. Install project dependencies with: python -m pip install -r requirements.txt"
        ) from exc

    try:
        with path.open("r", encoding="utf-8") as file:
            raw = yaml.safe_load(file)
    except (OSError, yaml.YAMLError) as exc:
        raise AnalyticsConfigurationError(f"Could not read analytics configuration '{path}': {exc}") from exc

    root = _mapping(raw, "root")
    analytics = _mapping(_required(root, "analytics", "root"), "analytics")
    roi = _mapping(_required(analytics, "roi", "analytics"), "analytics.roi")
    density = _mapping(_required(roi, "density_thresholds", "analytics.roi"), "analytics.roi.density_thresholds")
    flow = _mapping(_required(analytics, "flow", "analytics"), "analytics.flow")
    speed = _mapping(_required(analytics, "speed", "analytics"), "analytics.speed")
    congestion = _mapping(_required(analytics, "congestion", "analytics"), "analytics.congestion")

    weights_raw = _mapping(
        _required(congestion, "weights", "analytics.congestion"),
        "analytics.congestion.weights",
    )
    weight_names = ("vehicle_count", "density", "speed", "flow")
    weights = {
        name: _number(_required(weights_raw, name, "analytics.congestion.weights"), f"weights.{name}", 0, 1)
        for name in weight_names
    }
    if not math.isclose(sum(weights.values()), 1.0, rel_tol=0, abs_tol=1e-6):
        raise AnalyticsConfigurationError("analytics.congestion.weights must sum to 1.")

    calibration_value = _required(speed, "meters_per_pixel", "analytics.speed")
    meters_per_pixel = (
        None
        if calibration_value is None
        else _number(calibration_value, "analytics.speed.meters_per_pixel", 1e-9)
    )
    line_start = _point(_required(flow, "line_start_normalized", "analytics.flow"), "analytics.flow.line_start_normalized")
    line_end = _point(_required(flow, "line_end_normalized", "analytics.flow"), "analytics.flow.line_end_normalized")
    if line_start == line_end:
        raise AnalyticsConfigurationError("analytics.flow line endpoints must be different.")

    return TrafficAnalyticsSettings(
        fallback_frame_rate=_number(
            _required(analytics, "fallback_frame_rate", "analytics"),
            "analytics.fallback_frame_rate",
            1e-9,
        ),
        roi_polygon_normalized=_polygon(_required(roi, "polygon_normalized", "analytics.roi")),
        roi_capacity_vehicles=_integer(
            _required(roi, "capacity_vehicles", "analytics.roi"),
            "analytics.roi.capacity_vehicles",
            1,
        ),
        density_thresholds=_thresholds(density, "analytics.roi.density_thresholds", 1),
        flow_line_start_normalized=line_start,
        flow_line_end_normalized=line_end,
        flow_interval_seconds=_number(
            _required(flow, "interval_seconds", "analytics.flow"),
            "analytics.flow.interval_seconds",
            1e-9,
        ),
        flow_capacity_per_minute=_number(
            _required(flow, "capacity_per_minute", "analytics.flow"),
            "analytics.flow.capacity_per_minute",
            1e-9,
        ),
        flow_max_frame_gap=_integer(
            _required(flow, "max_frame_gap", "analytics.flow"),
            "analytics.flow.max_frame_gap",
            1,
        ),
        flow_line_deadband_pixels=_number(
            _required(flow, "line_deadband_pixels", "analytics.flow"),
            "analytics.flow.line_deadband_pixels",
            0,
        ),
        meters_per_pixel=meters_per_pixel,
        speed_history_points=_integer(
            _required(speed, "history_points", "analytics.speed"),
            "analytics.speed.history_points",
            2,
        ),
        minimum_displacement_pixels=_number(
            _required(speed, "minimum_displacement_pixels", "analytics.speed"),
            "analytics.speed.minimum_displacement_pixels",
            0,
        ),
        stopped_speed_threshold=_number(
            _required(speed, "stopped_speed_threshold", "analytics.speed"),
            "analytics.speed.stopped_speed_threshold",
            0,
        ),
        minimum_stopped_duration_seconds=_number(
            _required(speed, "minimum_stopped_duration_seconds", "analytics.speed"),
            "analytics.speed.minimum_stopped_duration_seconds",
            0,
        ),
        max_stopped_observation_gap_seconds=_number(
            _required(speed, "max_stopped_observation_gap_seconds", "analytics.speed"),
            "analytics.speed.max_stopped_observation_gap_seconds",
            1e-9,
        ),
        direction_deadband_pixels=_number(
            _required(speed, "direction_deadband_pixels", "analytics.speed"),
            "analytics.speed.direction_deadband_pixels",
            0,
        ),
        relative_speed_reference_pixels_per_second=_number(
            _required(speed, "relative_reference_pixels_per_second", "analytics.speed"),
            "analytics.speed.relative_reference_pixels_per_second",
            1e-9,
        ),
        calibrated_speed_reference_kmh=_number(
            _required(speed, "calibrated_reference_kmh", "analytics.speed"),
            "analytics.speed.calibrated_reference_kmh",
            1e-9,
        ),
        active_vehicle_capacity=_integer(
            _required(congestion, "active_vehicle_capacity", "analytics.congestion"),
            "analytics.congestion.active_vehicle_capacity",
            1,
        ),
        congestion_weights=weights,
        congestion_thresholds=_thresholds(
            _required(congestion, "score_thresholds", "analytics.congestion"),
            "analytics.congestion.score_thresholds",
            100,
        ),
    )
