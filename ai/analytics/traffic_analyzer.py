"""Calculate frame-level traffic metrics from ByteTrack vehicle records."""

from __future__ import annotations

import logging
import math
from collections import Counter, deque
from datetime import datetime, timezone
from statistics import fmean
from typing import Any

from ai.analytics.config import TrafficAnalyticsSettings


LOGGER = logging.getLogger(__name__)
VEHICLE_CLASSES = ("car", "bus", "truck", "motorcycle", "bicycle")


class TrafficAnalyzer:
    """Maintain cumulative counts and calculate ROI, motion, flow, and congestion metrics."""

    def __init__(self, settings: TrafficAnalyticsSettings, vehicle_classes: tuple[str, ...] = VEHICLE_CLASSES) -> None:
        self.settings = settings
        self.vehicle_classes = vehicle_classes
        self._seen_vehicle_classes: dict[int, str] = {}
        self._line_states: dict[int, tuple[tuple[float, float], int, int]] = {}
        self._flow_events: deque[tuple[float, int]] = deque()
        self._total_crossings = 0
        self._stopped_since: dict[int, tuple[float, float]] = {}

    def update(
        self,
        tracked_vehicles: list[dict[str, Any]],
        *,
        frame_width: int,
        frame_height: int,
        frame_number: int,
        video_time_seconds: float,
        timestamp: str | None = None,
        frame_rate: float,
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Enrich active tracks with motion estimates and return current traffic metrics."""
        if frame_width <= 0 or frame_height <= 0:
            raise ValueError("frame_width and frame_height must be positive.")
        if frame_rate <= 0 or not math.isfinite(frame_rate):
            raise ValueError("frame_rate must be a positive finite number.")

        active_counts: Counter[str] = Counter()
        direction_counts: Counter[str] = Counter()
        roi_tracks: list[dict[str, Any]] = []
        valid_speeds: list[float] = []
        enriched: list[dict[str, Any]] = []
        active_track_ids: set[int] = set()
        stopped_track_ids: set[int] = set()

        for vehicle in tracked_vehicles:
            track_id = int(vehicle["track_id"])
            active_track_ids.add(track_id)
            class_name = str(vehicle["class_name"]).lower()
            self._seen_vehicle_classes.setdefault(track_id, class_name)
            active_counts[class_name] += 1

            trajectory = vehicle.get("trajectory", [])
            direction = self.estimate_direction(trajectory)
            speed = self.estimate_speed(trajectory, frame_rate)
            stopped_confirmed = False
            if speed is not None:
                prior_stop = self._stopped_since.get(track_id)
                if speed <= self.settings.stopped_speed_threshold:
                    if prior_stop is None or video_time_seconds - prior_stop[1] > self.settings.max_stopped_observation_gap_seconds:
                        stopped_since = video_time_seconds
                    else:
                        stopped_since = prior_stop[0]
                    self._stopped_since[track_id] = (stopped_since, video_time_seconds)
                    stopped_confirmed = video_time_seconds - stopped_since >= self.settings.minimum_stopped_duration_seconds
                else:
                    self._stopped_since.pop(track_id, None)
            if stopped_confirmed:
                stopped_track_ids.add(track_id)
            enriched_vehicle = {
                **vehicle,
                "direction": direction,
                "direction_reference": "camera-relative image axes",
                "estimated_speed": None if speed is None else round(speed, 2),
                "stopped_confirmed": stopped_confirmed,
                "speed_unit": "km/h" if self.settings.meters_per_pixel is not None else "px/s",
                "speed_label": (
                    "Estimated speed (calibrated scale)"
                    if self.settings.meters_per_pixel is not None
                    else "Estimated relative speed"
                ),
            }
            enriched.append(enriched_vehicle)
            direction_counts[direction] += 1
            if speed is not None:
                valid_speeds.append(speed)

            center = vehicle.get("center")
            if center is None:
                bbox = vehicle["bbox"]
                center = {
                    "x": (bbox["x1"] + bbox["x2"]) / 2,
                    "y": (bbox["y1"] + bbox["y2"]) / 2,
                }
            normalized_center = (float(center["x"]) / frame_width, float(center["y"]) / frame_height)
            if self._point_in_polygon(normalized_center, self.settings.roi_polygon_normalized):
                roi_tracks.append(enriched_vehicle)

            self._update_flow_crossings(
                track_id=track_id,
                trajectory=trajectory,
                frame_number=frame_number,
                video_time_seconds=video_time_seconds,
                frame_width=frame_width,
                frame_height=frame_height,
            )

        # A missing track cannot accrue more stopped time; discard its state promptly.
        for track_id, (_, last_seen) in list(self._stopped_since.items()):
            if track_id not in active_track_ids and video_time_seconds - last_seen > self.settings.max_stopped_observation_gap_seconds:
                del self._stopped_since[track_id]

        self._expire_crossing_state(frame_number)
        self._expire_flow_events(video_time_seconds)

        cumulative_counts = Counter(self._seen_vehicle_classes.values())
        cumulative_counts_by_class = {name: cumulative_counts[name] for name in self.vehicle_classes}
        active_counts_by_class = {name: active_counts[name] for name in self.vehicle_classes}
        roi_count = len(roi_tracks)
        density = min(roi_count / self.settings.roi_capacity_vehicles, 1.0)
        density_level = self._classify(density, self.settings.density_thresholds)
        flow_count = len(self._flow_events)
        flow_rate = flow_count * 60.0 / self.settings.flow_interval_seconds
        average_speed = fmean(valid_speeds) if valid_speeds else None
        congestion_score = self._congestion_score(
            active_count=len(tracked_vehicles),
            density=density,
            average_speed=average_speed,
            flow_rate=flow_rate,
        )

        metrics = {
            "timestamp": timestamp or datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "frame_number": frame_number,
            # vehicle_count is cumulative unique tracks; active_vehicle_count is this frame only.
            "vehicle_count": len(self._seen_vehicle_classes),
            "vehicle_counts_by_class": cumulative_counts_by_class,
            "active_vehicle_count": len(tracked_vehicles),
            "active_vehicle_counts_by_class": active_counts_by_class,
            "stopped_vehicle_count": len(stopped_track_ids),
            "average_speed": None if average_speed is None else round(average_speed, 2),
            "speed_unit": "km/h" if self.settings.meters_per_pixel is not None else "px/s",
            "speed_label": (
                "Estimated speed (calibrated scale)"
                if self.settings.meters_per_pixel is not None
                else "Estimated relative speed"
            ),
            "speed_is_calibrated": self.settings.meters_per_pixel is not None,
            "speed_sample_count": len(valid_speeds),
            "direction_counts": {name: direction_counts[name] for name in (*self._directions, "unknown")},
            "direction_reference": "camera-relative image axes",
            "roi_vehicle_count": roi_count,
            # Density is a clamped occupancy ratio for the configured ROI, not vehicles/km/lane.
            "density": round(density, 4),
            "density_level": density_level,
            "flow_count": flow_count,
            "flow_interval_seconds": self.settings.flow_interval_seconds,
            "flow_rate": round(flow_rate, 2),
            "flow_rate_unit": "vehicles/minute",
            "flow_crossings_total": self._total_crossings,
            "congestion_score": congestion_score,
            "congestion_level": self._classify(congestion_score, self.settings.congestion_thresholds),
        }
        LOGGER.debug(
            "Traffic metrics frame=%d active=%d total=%d density=%.2f congestion=%s flow=%.2f/min",
            frame_number,
            len(tracked_vehicles),
            metrics["vehicle_count"],
            density,
            metrics["congestion_level"],
            flow_rate,
        )
        return enriched, metrics

    @property
    def _directions(self) -> tuple[str, str, str, str]:
        return ("north", "south", "east", "west")

    def estimate_direction(self, trajectory: list[dict[str, Any]]) -> str:
        """Estimate cardinal movement in image space; image-right is east and image-down is south."""
        points = trajectory[-self.settings.speed_history_points :]
        if len(points) < 2:
            return "unknown"
        dx = float(points[-1]["x"]) - float(points[0]["x"])
        dy = float(points[-1]["y"]) - float(points[0]["y"])
        if math.hypot(dx, dy) < self.settings.direction_deadband_pixels:
            return "unknown"
        if abs(dx) >= abs(dy):
            return "east" if dx > 0 else "west"
        return "south" if dy > 0 else "north"

    def estimate_speed(self, trajectory: list[dict[str, Any]], frame_rate: float) -> float | None:
        """Estimate path speed in px/s, or convert using a configured metres-per-pixel scale."""
        points = trajectory[-self.settings.speed_history_points :]
        if len(points) < 2:
            return None
        elapsed = self._point_time(points[-1], frame_rate) - self._point_time(points[0], frame_rate)
        if elapsed <= 0:
            return None
        path_pixels = sum(
            math.hypot(float(end["x"]) - float(start["x"]), float(end["y"]) - float(start["y"]))
            for start, end in zip(points, points[1:])
        )
        if path_pixels < self.settings.minimum_displacement_pixels:
            path_pixels = 0.0
        pixels_per_second = path_pixels / elapsed
        if self.settings.meters_per_pixel is None:
            return pixels_per_second
        return pixels_per_second * self.settings.meters_per_pixel * 3.6

    def _point_time(self, point: dict[str, Any], frame_rate: float) -> float:
        media_time = point.get("video_time_seconds")
        if isinstance(media_time, (int, float)) and math.isfinite(float(media_time)):
            return float(media_time)
        frame_number = point.get("frame_number")
        if isinstance(frame_number, (int, float)):
            return float(frame_number) / frame_rate
        raise ValueError("Trajectory points need video_time_seconds or frame_number for speed estimation.")

    def _update_flow_crossings(
        self,
        *,
        track_id: int,
        trajectory: list[dict[str, Any]],
        frame_number: int,
        video_time_seconds: float,
        frame_width: int,
        frame_height: int,
    ) -> None:
        if not trajectory:
            return
        center = trajectory[-1]
        point = (float(center["x"]) / frame_width, float(center["y"]) / frame_height)
        start = self.settings.flow_line_start_normalized
        end = self.settings.flow_line_end_normalized
        pixel_point = (float(center["x"]), float(center["y"]))
        pixel_start = (start[0] * frame_width, start[1] * frame_height)
        pixel_end = (end[0] * frame_width, end[1] * frame_height)
        signed_distance = self._signed_line_distance(pixel_point, pixel_start, pixel_end)
        if abs(signed_distance) <= self.settings.flow_line_deadband_pixels:
            return
        side = 1 if signed_distance > 0 else -1

        previous = self._line_states.get(track_id)
        if previous is not None:
            previous_point, previous_side, previous_frame = previous
            gap = frame_number - previous_frame
            if (
                side != previous_side
                and 0 < gap <= self.settings.flow_max_frame_gap
                and self._segments_intersect(previous_point, point, start, end)
            ):
                self._flow_events.append((video_time_seconds, track_id))
                self._total_crossings += 1
                LOGGER.debug("Track %d crossed the configured flow line on frame %d", track_id, frame_number)
        self._line_states[track_id] = (point, side, frame_number)

    def _expire_crossing_state(self, frame_number: int) -> None:
        stale_ids = [
            track_id
            for track_id, (_, _, previous_frame) in self._line_states.items()
            if frame_number - previous_frame > self.settings.flow_max_frame_gap
        ]
        for track_id in stale_ids:
            del self._line_states[track_id]

    def _expire_flow_events(self, video_time_seconds: float) -> None:
        cutoff = video_time_seconds - self.settings.flow_interval_seconds
        while self._flow_events and self._flow_events[0][0] < cutoff:
            self._flow_events.popleft()

    def _congestion_score(
        self,
        *,
        active_count: int,
        density: float,
        average_speed: float | None,
        flow_rate: float,
    ) -> int:
        components = {
            "vehicle_count": min(active_count / self.settings.active_vehicle_capacity, 1.0),
            "density": density,
            "flow": min(flow_rate / self.settings.flow_capacity_per_minute, 1.0),
        }
        if average_speed is not None:
            reference_speed = (
                self.settings.calibrated_speed_reference_kmh
                if self.settings.meters_per_pixel is not None
                else self.settings.relative_speed_reference_pixels_per_second
            )
            components["speed"] = 1.0 - min(average_speed / reference_speed, 1.0)

        active_weight = sum(self.settings.congestion_weights[name] for name in components)
        weighted_score = sum(self.settings.congestion_weights[name] * value for name, value in components.items())
        return round(100 * weighted_score / active_weight) if active_weight else 0

    @staticmethod
    def _classify(value: float, thresholds: dict[str, float]) -> str:
        if value < thresholds["medium"]:
            return "LOW"
        if value < thresholds["high"]:
            return "MEDIUM"
        if value < thresholds["critical"]:
            return "HIGH"
        return "CRITICAL"

    @staticmethod
    def _point_in_polygon(point: tuple[float, float], polygon: tuple[tuple[float, float], ...]) -> bool:
        x, y = point
        inside = False
        for index, (x1, y1) in enumerate(polygon):
            x2, y2 = polygon[(index + 1) % len(polygon)]
            if (y1 > y) != (y2 > y):
                crossing_x = (x2 - x1) * (y - y1) / (y2 - y1) + x1
                if x < crossing_x:
                    inside = not inside
        return inside

    @staticmethod
    def _orientation(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> float:
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    @classmethod
    def _segments_intersect(
        cls,
        first_start: tuple[float, float],
        first_end: tuple[float, float],
        second_start: tuple[float, float],
        second_end: tuple[float, float],
    ) -> bool:
        epsilon = 1e-12
        o1 = cls._orientation(first_start, first_end, second_start)
        o2 = cls._orientation(first_start, first_end, second_end)
        o3 = cls._orientation(second_start, second_end, first_start)
        o4 = cls._orientation(second_start, second_end, first_end)

        # Proper crossings require opposite orientations. Collinear cases also
        # need a bounding-box check so distant segments on the same line do not
        # create false vehicle-flow events.
        if ((o1 > epsilon and o2 < -epsilon) or (o1 < -epsilon and o2 > epsilon)) and (
            (o3 > epsilon and o4 < -epsilon) or (o3 < -epsilon and o4 > epsilon)
        ):
            return True

        def lies_on_segment(
            start: tuple[float, float],
            end: tuple[float, float],
            point: tuple[float, float],
        ) -> bool:
            return (
                min(start[0], end[0]) - epsilon <= point[0] <= max(start[0], end[0]) + epsilon
                and min(start[1], end[1]) - epsilon <= point[1] <= max(start[1], end[1]) + epsilon
            )

        return (
            (abs(o1) <= epsilon and lies_on_segment(first_start, first_end, second_start))
            or (abs(o2) <= epsilon and lies_on_segment(first_start, first_end, second_end))
            or (abs(o3) <= epsilon and lies_on_segment(second_start, second_end, first_start))
            or (abs(o4) <= epsilon and lies_on_segment(second_start, second_end, first_end))
        )

    @staticmethod
    def _signed_line_distance(
        point: tuple[float, float],
        start: tuple[float, float],
        end: tuple[float, float],
    ) -> float:
        length = math.hypot(end[0] - start[0], end[1] - start[1])
        return ((end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0])) / length
