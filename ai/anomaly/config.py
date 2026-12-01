"""Validated configuration for deterministic and statistical anomaly detection."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ai.detection.errors import PipelineError


class AnomalyConfigurationError(PipelineError):
    """Anomaly detection configuration is missing or invalid."""


@dataclass(frozen=True)
class AnomalySettings:
    enabled: bool
    isolation_forest_enabled: bool
    isolation_forest_model_path: Path | None
    isolation_forest_contamination: float
    isolation_forest_min_training_samples: int
    isolation_forest_random_state: int
    history_window_seconds: float
    minimum_baseline_samples: int
    event_cooldown_seconds: float
    sudden_stop_enabled: bool
    sudden_stop_minimum_moving_speed: float
    sudden_stop_speed_threshold: float
    sudden_stop_minimum_drop_ratio: float
    sudden_stop_lookback_seconds: float
    wrong_way_enabled: bool
    wrong_way_region_polygon_normalized: tuple[tuple[float, float], ...]
    wrong_way_expected_directions: tuple[str, ...]
    wrong_way_min_persistence_frames: int
    speed_anomaly_enabled: bool
    speed_anomaly_high_ratio: float
    speed_anomaly_low_ratio: float
    speed_anomaly_minimum_baseline_speed: float
    traffic_surge_enabled: bool
    traffic_surge_vehicle_count_ratio: float
    traffic_surge_minimum_vehicle_increase: int
    traffic_surge_flow_ratio: float
    traffic_surge_minimum_flow_increase: float
    sudden_congestion_enabled: bool
    sudden_congestion_min_density: float
    sudden_congestion_min_active_vehicles: int
    sudden_congestion_max_average_speed: float
    sudden_congestion_min_density_increase: float
    sudden_congestion_min_speed_drop_ratio: float
    possible_incident_enabled: bool
    possible_incident_min_sudden_stops: int
    possible_incident_window_seconds: float
    possible_incident_min_density_increase: float


def _mapping(value: Any, name: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' must be a mapping.")
    return value


def _required(values: dict[str, Any], key: str, section: str) -> Any:
    if key not in values:
        raise AnomalyConfigurationError(f"Missing anomaly setting: {section}.{key}")
    return values[key]


def _number(value: Any, name: str, minimum: float, maximum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' must be a number.")
    number = float(value)
    if not math.isfinite(number) or number < minimum or (maximum is not None and number > maximum):
        limits = f"between {minimum} and {maximum}" if maximum is not None else f"at least {minimum}"
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' must be {limits}.")
    return number


def _integer(value: Any, name: str, minimum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' must be an integer of at least {minimum}.")
    return value


def _boolean(value: Any, name: str) -> bool:
    if not isinstance(value, bool):
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' must be true or false.")
    return value


def _point(value: Any, name: str) -> tuple[float, float]:
    if not isinstance(value, list) or len(value) != 2:
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' must be a normalized [x, y] pair.")
    return (
        _number(value[0], f"{name}[0]", 0, 1),
        _number(value[1], f"{name}[1]", 0, 1),
    )


def _polygon(value: Any, name: str) -> tuple[tuple[float, float], ...]:
    if not isinstance(value, list) or len(value) < 3:
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' needs at least three polygon points.")
    points = tuple(_point(point, f"{name}[{index}]") for index, point in enumerate(value))
    area = sum(
        points[index][0] * points[(index + 1) % len(points)][1]
        - points[(index + 1) % len(points)][0] * points[index][1]
        for index in range(len(points))
    )
    if abs(area) < 1e-9:
        raise AnomalyConfigurationError(f"Anomaly setting '{name}' must have non-zero area.")
    return points


def load_anomaly_settings(path: Path) -> AnomalySettings:
    """Load anomaly thresholds from the project's shared YAML configuration."""
    path = path.expanduser()
    if not path.is_file():
        raise AnomalyConfigurationError(f"Configuration file was not found: {path}")
    try:
        import yaml
    except ImportError as exc:
        raise AnomalyConfigurationError(
            "PyYAML is missing. Install project dependencies with: python -m pip install -r requirements.txt"
        ) from exc

    try:
        with path.open("r", encoding="utf-8") as file:
            root = _mapping(yaml.safe_load(file), "root")
    except (OSError, yaml.YAMLError) as exc:
        raise AnomalyConfigurationError(f"Could not read anomaly configuration '{path}': {exc}") from exc

    anomaly = _mapping(_required(root, "anomaly", "root"), "anomaly")
    forest = _mapping(_required(anomaly, "isolation_forest", "anomaly"), "anomaly.isolation_forest")
    history = _mapping(_required(anomaly, "history", "anomaly"), "anomaly.history")
    sudden_stop = _mapping(_required(anomaly, "sudden_stop", "anomaly"), "anomaly.sudden_stop")
    wrong_way = _mapping(_required(anomaly, "wrong_way", "anomaly"), "anomaly.wrong_way")
    speed = _mapping(_required(anomaly, "speed_anomaly", "anomaly"), "anomaly.speed_anomaly")
    surge = _mapping(_required(anomaly, "traffic_surge", "anomaly"), "anomaly.traffic_surge")
    congestion = _mapping(_required(anomaly, "sudden_congestion", "anomaly"), "anomaly.sudden_congestion")
    incident = _mapping(_required(anomaly, "possible_road_incident", "anomaly"), "anomaly.possible_road_incident")

    directions = _required(wrong_way, "expected_directions", "anomaly.wrong_way")
    valid_directions = {"north", "south", "east", "west"}
    if not isinstance(directions, list) or not directions:
        raise AnomalyConfigurationError("anomaly.wrong_way.expected_directions must be a non-empty list.")
    normalized_directions = tuple(str(direction).lower() for direction in directions)
    if any(direction not in valid_directions for direction in normalized_directions):
        raise AnomalyConfigurationError(
            "anomaly.wrong_way.expected_directions may contain north, south, east, or west only."
        )

    model_value = _required(forest, "model_path", "anomaly.isolation_forest")
    model_path = None
    if model_value is not None:
        if not isinstance(model_value, str) or not model_value.strip():
            raise AnomalyConfigurationError("anomaly.isolation_forest.model_path must be a path or null.")
        configured_path = Path(model_value).expanduser()
        model_path = configured_path if configured_path.is_absolute() else path.resolve().parent / configured_path

    settings = AnomalySettings(
        enabled=_boolean(_required(anomaly, "enabled", "anomaly"), "anomaly.enabled"),
        isolation_forest_enabled=_boolean(
            _required(forest, "enabled", "anomaly.isolation_forest"), "anomaly.isolation_forest.enabled"
        ),
        isolation_forest_model_path=model_path,
        isolation_forest_contamination=_number(
            _required(forest, "contamination", "anomaly.isolation_forest"),
            "anomaly.isolation_forest.contamination",
            1e-6,
            0.5,
        ),
        isolation_forest_min_training_samples=_integer(
            _required(forest, "min_training_samples", "anomaly.isolation_forest"),
            "anomaly.isolation_forest.min_training_samples",
            2,
        ),
        isolation_forest_random_state=_integer(
            _required(forest, "random_state", "anomaly.isolation_forest"),
            "anomaly.isolation_forest.random_state",
            0,
        ),
        history_window_seconds=_number(
            _required(history, "window_seconds", "anomaly.history"), "anomaly.history.window_seconds", 1e-9
        ),
        minimum_baseline_samples=_integer(
            _required(history, "minimum_baseline_samples", "anomaly.history"),
            "anomaly.history.minimum_baseline_samples",
            2,
        ),
        event_cooldown_seconds=_number(
            _required(history, "event_cooldown_seconds", "anomaly.history"),
            "anomaly.history.event_cooldown_seconds",
            0,
        ),
        sudden_stop_enabled=_boolean(_required(sudden_stop, "enabled", "anomaly.sudden_stop"), "sudden_stop.enabled"),
        sudden_stop_minimum_moving_speed=_number(
            _required(sudden_stop, "minimum_moving_speed", "anomaly.sudden_stop"),
            "anomaly.sudden_stop.minimum_moving_speed",
            0,
        ),
        sudden_stop_speed_threshold=_number(
            _required(sudden_stop, "stop_speed_threshold", "anomaly.sudden_stop"),
            "anomaly.sudden_stop.stop_speed_threshold",
            0,
        ),
        sudden_stop_minimum_drop_ratio=_number(
            _required(sudden_stop, "minimum_speed_drop_ratio", "anomaly.sudden_stop"),
            "anomaly.sudden_stop.minimum_speed_drop_ratio",
            0,
            1,
        ),
        sudden_stop_lookback_seconds=_number(
            _required(sudden_stop, "lookback_seconds", "anomaly.sudden_stop"),
            "anomaly.sudden_stop.lookback_seconds",
            1e-9,
        ),
        wrong_way_enabled=_boolean(_required(wrong_way, "enabled", "anomaly.wrong_way"), "wrong_way.enabled"),
        wrong_way_region_polygon_normalized=_polygon(
            _required(wrong_way, "region_polygon_normalized", "anomaly.wrong_way"),
            "anomaly.wrong_way.region_polygon_normalized",
        ),
        wrong_way_expected_directions=normalized_directions,
        wrong_way_min_persistence_frames=_integer(
            _required(wrong_way, "minimum_persistence_frames", "anomaly.wrong_way"),
            "anomaly.wrong_way.minimum_persistence_frames",
            1,
        ),
        speed_anomaly_enabled=_boolean(_required(speed, "enabled", "anomaly.speed_anomaly"), "speed_anomaly.enabled"),
        speed_anomaly_high_ratio=_number(
            _required(speed, "high_speed_ratio", "anomaly.speed_anomaly"), "anomaly.speed_anomaly.high_speed_ratio", 1
        ),
        speed_anomaly_low_ratio=_number(
            _required(speed, "low_speed_ratio", "anomaly.speed_anomaly"),
            "anomaly.speed_anomaly.low_speed_ratio",
            0,
            1,
        ),
        speed_anomaly_minimum_baseline_speed=_number(
            _required(speed, "minimum_baseline_speed", "anomaly.speed_anomaly"),
            "anomaly.speed_anomaly.minimum_baseline_speed",
            0,
        ),
        traffic_surge_enabled=_boolean(_required(surge, "enabled", "anomaly.traffic_surge"), "traffic_surge.enabled"),
        traffic_surge_vehicle_count_ratio=_number(
            _required(surge, "vehicle_count_ratio", "anomaly.traffic_surge"), "anomaly.traffic_surge.vehicle_count_ratio", 1
        ),
        traffic_surge_minimum_vehicle_increase=_integer(
            _required(surge, "minimum_vehicle_increase", "anomaly.traffic_surge"),
            "anomaly.traffic_surge.minimum_vehicle_increase",
            1,
        ),
        traffic_surge_flow_ratio=_number(
            _required(surge, "flow_ratio", "anomaly.traffic_surge"), "anomaly.traffic_surge.flow_ratio", 1
        ),
        traffic_surge_minimum_flow_increase=_number(
            _required(surge, "minimum_flow_increase", "anomaly.traffic_surge"),
            "anomaly.traffic_surge.minimum_flow_increase",
            0,
        ),
        sudden_congestion_enabled=_boolean(
            _required(congestion, "enabled", "anomaly.sudden_congestion"), "sudden_congestion.enabled"
        ),
        sudden_congestion_min_density=_number(
            _required(congestion, "minimum_density", "anomaly.sudden_congestion"),
            "anomaly.sudden_congestion.minimum_density",
            0,
            1,
        ),
        sudden_congestion_min_active_vehicles=_integer(
            _required(congestion, "minimum_active_vehicles", "anomaly.sudden_congestion"),
            "anomaly.sudden_congestion.minimum_active_vehicles",
            1,
        ),
        sudden_congestion_max_average_speed=_number(
            _required(congestion, "maximum_average_speed", "anomaly.sudden_congestion"),
            "anomaly.sudden_congestion.maximum_average_speed",
            0,
        ),
        sudden_congestion_min_density_increase=_number(
            _required(congestion, "minimum_density_increase", "anomaly.sudden_congestion"),
            "anomaly.sudden_congestion.minimum_density_increase",
            0,
            1,
        ),
        sudden_congestion_min_speed_drop_ratio=_number(
            _required(congestion, "minimum_speed_drop_ratio", "anomaly.sudden_congestion"),
            "anomaly.sudden_congestion.minimum_speed_drop_ratio",
            0,
            1,
        ),
        possible_incident_enabled=_boolean(
            _required(incident, "enabled", "anomaly.possible_road_incident"), "possible_road_incident.enabled"
        ),
        possible_incident_min_sudden_stops=_integer(
            _required(incident, "minimum_sudden_stops", "anomaly.possible_road_incident"),
            "anomaly.possible_road_incident.minimum_sudden_stops",
            2,
        ),
        possible_incident_window_seconds=_number(
            _required(incident, "window_seconds", "anomaly.possible_road_incident"),
            "anomaly.possible_road_incident.window_seconds",
            1e-9,
        ),
        possible_incident_min_density_increase=_number(
            _required(incident, "minimum_density_increase", "anomaly.possible_road_incident"),
            "anomaly.possible_road_incident.minimum_density_increase",
            0,
            1,
        ),
    )
    if settings.sudden_stop_speed_threshold >= settings.sudden_stop_minimum_moving_speed:
        raise AnomalyConfigurationError(
            "anomaly.sudden_stop.stop_speed_threshold must be below minimum_moving_speed."
        )
    return settings
