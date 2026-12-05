"""Load per-camera road/lane geometry and attach context to real tracked boxes."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ai.detection.errors import PipelineError


@dataclass(frozen=True)
class LaneRegion:
    lane_id: str
    road_id: str
    polygon: tuple[tuple[float, float], ...]
    allowed_direction: str
    lane_type: str
    speed_limit_kmh: float
    allowed_vehicle_types: tuple[str, ...]
    intersection_id: str | None


@dataclass(frozen=True)
class CameraProfile:
    profile_id: str
    name: str
    meters_per_pixel: float | None
    speed_tolerance_kmh: float
    speed_clearance_kmh: float
    speed_confirmation_seconds: float
    direction_confirmation_frames: int
    lanes: tuple[LaneRegion, ...]


def _error(message: str) -> PipelineError:
    return PipelineError(f"Camera road/lane configuration is invalid: {message}")


def _non_empty_string(value: Any, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise _error(f"{name} must be a non-empty string.")
    return value.strip()


def _finite_number(value: Any, name: str, minimum: float = 0.0) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise _error(f"{name} must be a number.")
    number = float(value)
    if not math.isfinite(number) or number < minimum:
        raise _error(f"{name} must be finite and at least {minimum}.")
    return number


def _polygon(value: Any, name: str) -> tuple[tuple[float, float], ...]:
    if not isinstance(value, list) or len(value) < 3:
        raise _error(f"{name} needs at least three normalized [x, y] points.")
    points: list[tuple[float, float]] = []
    for index, point in enumerate(value):
        if not isinstance(point, list) or len(point) != 2:
            raise _error(f"{name}[{index}] must be a normalized [x, y] pair.")
        x = _finite_number(point[0], f"{name}[{index}].x")
        y = _finite_number(point[1], f"{name}[{index}].y")
        if x > 1 or y > 1:
            raise _error(f"{name}[{index}] coordinates must be between 0 and 1.")
        points.append((x, y))
    area = sum(points[i][0] * points[(i + 1) % len(points)][1]
               - points[(i + 1) % len(points)][0] * points[i][1]
               for i in range(len(points)))
    if abs(area) < 1e-9:
        raise _error(f"{name} must have non-zero area.")
    return tuple(points)


def load_camera_profiles(path: Path) -> dict[str, CameraProfile]:
    """Load only enabled profiles with manually configured, valid lane polygons."""
    if not path.is_file():
        return {}
    try:
        import yaml
    except ImportError as exc:
        raise PipelineError("PyYAML is required to read config/camera_regions.yaml.") from exc
    try:
        with path.open("r", encoding="utf-8") as handle:
            raw = yaml.safe_load(handle) or {}
    except (OSError, yaml.YAMLError) as exc:
        raise PipelineError(f"Could not read camera road/lane configuration '{path}': {exc}") from exc
    if not isinstance(raw, dict) or not isinstance(raw.get("profiles", {}), dict):
        raise _error("profiles must be a mapping.")

    profiles: dict[str, CameraProfile] = {}
    for profile_id, config in raw.get("profiles", {}).items():
        if not isinstance(config, dict):
            raise _error(f"profiles.{profile_id} must be a mapping.")
        if config.get("enabled") is not True:
            continue
        name = _non_empty_string(config.get("name"), f"profiles.{profile_id}.name")
        lanes_raw = config.get("lanes")
        if not isinstance(lanes_raw, list) or not lanes_raw:
            raise _error(f"enabled profile '{profile_id}' must define at least one lane polygon.")
        lanes: list[LaneRegion] = []
        seen_lane_ids: set[str] = set()
        for index, lane in enumerate(lanes_raw):
            lane_name = f"profiles.{profile_id}.lanes[{index}]"
            if not isinstance(lane, dict):
                raise _error(f"{lane_name} must be a mapping.")
            lane_id = _non_empty_string(lane.get("lane_id"), f"{lane_name}.lane_id")
            if lane_id in seen_lane_ids:
                raise _error(f"profile '{profile_id}' contains duplicate lane_id '{lane_id}'.")
            seen_lane_ids.add(lane_id)
            direction = _non_empty_string(lane.get("allowed_direction"), f"{lane_name}.allowed_direction").lower()
            if direction not in {"north", "south", "east", "west"}:
                raise _error(f"{lane_name}.allowed_direction must be north, south, east, or west.")
            allowed = lane.get("allowed_vehicle_types", [])
            if not isinstance(allowed, list) or any(not isinstance(item, str) or not item.strip() for item in allowed):
                raise _error(f"{lane_name}.allowed_vehicle_types must be a list of vehicle class names.")
            intersection = lane.get("intersection_id")
            if intersection is not None:
                intersection = _non_empty_string(intersection, f"{lane_name}.intersection_id")
            lanes.append(LaneRegion(
                lane_id=lane_id,
                road_id=_non_empty_string(lane.get("road_id"), f"{lane_name}.road_id"),
                polygon=_polygon(lane.get("polygon_normalized"), f"{lane_name}.polygon_normalized"),
                allowed_direction=direction,
                lane_type=_non_empty_string(lane.get("lane_type"), f"{lane_name}.lane_type"),
                speed_limit_kmh=_finite_number(lane.get("speed_limit_kmh"), f"{lane_name}.speed_limit_kmh"),
                allowed_vehicle_types=tuple(item.strip().lower() for item in allowed),
                intersection_id=intersection,
            ))

        scale = config.get("meters_per_pixel")
        meters_per_pixel = None if scale is None else _finite_number(
            scale, f"profiles.{profile_id}.meters_per_pixel", minimum=1e-9
        )
        direction_frames = config.get("direction_confirmation_frames", 5)
        if isinstance(direction_frames, bool) or not isinstance(direction_frames, int) or direction_frames < 1:
            raise _error(f"profiles.{profile_id}.direction_confirmation_frames must be a positive integer.")
        profiles[str(profile_id)] = CameraProfile(
            profile_id=str(profile_id),
            name=name,
            meters_per_pixel=meters_per_pixel,
            speed_tolerance_kmh=_finite_number(config.get("speed_tolerance_kmh", 5), f"profiles.{profile_id}.speed_tolerance_kmh"),
            speed_clearance_kmh=_finite_number(config.get("speed_clearance_kmh", 3), f"profiles.{profile_id}.speed_clearance_kmh"),
            speed_confirmation_seconds=_finite_number(config.get("speed_confirmation_seconds", 3), f"profiles.{profile_id}.speed_confirmation_seconds"),
            direction_confirmation_frames=direction_frames,
            lanes=tuple(lanes),
        )
    return profiles


def point_in_polygon(point: tuple[float, float], polygon: tuple[tuple[float, float], ...]) -> bool:
    """Return whether normalized image point (x, y) lies inside a lane polygon."""
    x, y = point
    inside = False
    previous_x, previous_y = polygon[-1]
    for current_x, current_y in polygon:
        if (current_y > y) != (previous_y > y):
            crossing_x = (previous_x - current_x) * (y - current_y) / (previous_y - current_y) + current_x
            if x < crossing_x:
                inside = not inside
        previous_x, previous_y = current_x, current_y
    return inside


class DirectionStabilizer:
    """Debounce noisy image-axis direction estimates per live tracker ID."""

    def __init__(self) -> None:
        self._state: dict[int, dict[str, Any]] = {}

    def update(self, track_id: int, observed: str | None, required_frames: int) -> str | None:
        if observed not in {"north", "south", "east", "west"}:
            state = self._state.get(track_id)
            return state.get("stable") if state else None
        state = self._state.setdefault(track_id, {"candidate": None, "frames": 0, "stable": None})
        if state["candidate"] == observed:
            state["frames"] += 1
        else:
            state["candidate"] = observed
            state["frames"] = 1
        if state["frames"] >= required_frames:
            state["stable"] = observed
        return state["stable"]

    def prune(self, active_track_ids: set[int]) -> None:
        for track_id in self._state.keys() - active_track_ids:
            del self._state[track_id]
