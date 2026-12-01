"""Combine explicit traffic rules and an optional Isolation Forest signal."""

from __future__ import annotations

import logging
import math
from collections import deque
from datetime import datetime, timezone
from statistics import fmean
from typing import Any

from ai.anomaly.config import AnomalySettings
from ai.anomaly.isolation_forest_detector import IsolationForestDetector, IsolationForestError


LOGGER = logging.getLogger(__name__)


class AnomalyEngine:
    """Detect abnormal traffic signals from metrics and active tracked vehicles.

    Rule events are evidence-based alerts, not confirmed incidents. Confidence
    is a heuristic strength score and must not be read as a probability.
    """

    def __init__(
        self,
        settings: AnomalySettings,
        isolation_forest: IsolationForestDetector | None = None,
    ) -> None:
        self.settings = settings
        self._isolation_forest = isolation_forest
        self._metric_history: deque[dict[str, float]] = deque()
        self._track_state: dict[int, dict[str, Any]] = {}
        self._recent_sudden_stops: deque[tuple[float, int]] = deque()
        self._last_emitted: dict[tuple[str, int | str | None], float] = {}
        self._global_anomaly_latched: dict[str, bool] = {}

        if (
            settings.enabled
            and settings.isolation_forest_enabled
            and isolation_forest is None
            and settings.isolation_forest_model_path is not None
        ):
            model_path = settings.isolation_forest_model_path
            if model_path.is_file():
                try:
                    self._isolation_forest = IsolationForestDetector.load_model(model_path)
                except IsolationForestError:
                    LOGGER.exception("Could not load the configured Isolation Forest; rule detection remains active")
            else:
                LOGGER.info(
                    "No trained Isolation Forest found at %s; statistical model alerts stay inactive until trained",
                    model_path,
                )

    def update(
        self,
        traffic_metrics: dict[str, Any],
        tracked_vehicles: list[dict[str, Any]],
        *,
        video_time_seconds: float,
        frame_width: int,
        frame_height: int,
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Return this frame's anomaly events and an enriched metric snapshot."""
        if frame_width <= 0 or frame_height <= 0:
            raise ValueError("frame_width and frame_height must be positive.")
        if not math.isfinite(video_time_seconds) or video_time_seconds < 0:
            raise ValueError("video_time_seconds must be a finite, non-negative number.")

        enriched_metrics = dict(traffic_metrics)
        if not self.settings.enabled:
            enriched_metrics["stopped_vehicle_count"] = sum(
                1
                for vehicle in tracked_vehicles
                if vehicle.get("stopped_confirmed") is True
            )
            enriched_metrics["anomaly_count"] = 0
            enriched_metrics["anomalies"] = []
            return [], enriched_metrics

        timestamp = str(
            traffic_metrics.get("timestamp")
            or datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        )
        events: list[dict[str, Any]] = []
        current_active = self._numeric(traffic_metrics.get("active_vehicle_count"), 0.0)
        current_density = self._numeric(traffic_metrics.get("density"), 0.0)
        current_speed = self._optional_numeric(traffic_metrics.get("average_speed"))
        current_flow = self._numeric(traffic_metrics.get("flow_rate"), 0.0)

        prior_metrics = self._prior_metrics(video_time_seconds)
        stopped_vehicle_ids = {
            int(vehicle["track_id"])
            for vehicle in tracked_vehicles
            if vehicle.get("stopped_confirmed") is True
        }

        for vehicle in tracked_vehicles:
            track_id = int(vehicle["track_id"])
            state = self._track_state.setdefault(
                track_id,
                {
                    "speed_samples": deque(),
                    "sudden_stop_latched": False,
                    "speed_anomaly_latched": False,
                    "wrong_way_frames": 0,
                    "wrong_way_latched": False,
                    "last_seen": video_time_seconds,
                },
            )
            state["last_seen"] = video_time_seconds
            speed = self._optional_numeric(vehicle.get("estimated_speed"))
            if speed is not None:
                self._check_sudden_stop(vehicle, state, speed, video_time_seconds, timestamp, events)
                self._check_speed_anomaly(
                    vehicle,
                    state,
                    speed,
                    prior_metrics,
                    video_time_seconds,
                    timestamp,
                    events,
                )
            self._check_wrong_way(
                vehicle,
                state,
                video_time_seconds,
                timestamp,
                frame_width,
                frame_height,
                events,
            )

        enriched_metrics["stopped_vehicle_count"] = len(stopped_vehicle_ids)

        self._check_traffic_surge(
            current_active,
            current_flow,
            prior_metrics,
            video_time_seconds,
            timestamp,
            tracked_vehicles,
            events,
        )
        baseline_ready = len(prior_metrics) >= self.settings.minimum_baseline_samples
        density_baseline = self._mean(prior_metrics, "density") if baseline_ready else None
        speed_samples = [row for row in prior_metrics if math.isfinite(row["average_speed"])]
        speed_baseline = (
            self._mean(speed_samples, "average_speed")
            if len(speed_samples) >= self.settings.minimum_baseline_samples
            else None
        )
        density_increase = None if density_baseline is None else current_density - density_baseline

        self._check_sudden_congestion(
            current_active,
            current_density,
            current_speed,
            speed_baseline,
            density_increase,
            video_time_seconds,
            timestamp,
            tracked_vehicles,
            events,
        )
        self._prune_recent_sudden_stops(video_time_seconds)
        self._check_possible_incident(
            density_increase,
            current_density,
            video_time_seconds,
            timestamp,
            events,
        )

        if (
            self.settings.isolation_forest_enabled
            and self._isolation_forest is not None
            and current_speed is not None
        ):
            try:
                model_signal = self._isolation_forest.predict(enriched_metrics)
            except IsolationForestError:
                LOGGER.exception("Isolation Forest could not evaluate this frame")
            else:
                key = "STATISTICAL_TRAFFIC_ANOMALY"
                if not model_signal["is_anomaly"]:
                    self._global_anomaly_latched[key] = False
                elif not self._global_anomaly_latched.get(key, False):
                    self._global_anomaly_latched[key] = True
                    if self._can_emit(key, None, video_time_seconds):
                        events.append(
                            self._event(
                                key,
                                model_signal["severity"],
                                model_signal["confidence"] or 0.5,
                                timestamp,
                                self._global_location(),
                                [int(vehicle["track_id"]) for vehicle in tracked_vehicles],
                                "The Isolation Forest found an unusual combination of historical traffic features.",
                                anomaly_score=round(float(model_signal["anomaly_score"]), 6),
                            )
                        )

        current_row = {
            "time": video_time_seconds,
            "vehicle_count": current_active,
            "average_speed": math.nan if current_speed is None else current_speed,
            "density": current_density,
            "flow_rate": current_flow,
        }
        self._metric_history.append(current_row)
        self._prune_state(video_time_seconds)
        enriched_metrics["anomaly_count"] = len(events)
        enriched_metrics["anomalies"] = events
        LOGGER.debug(
            "Anomaly analysis frame=%s emitted=%d stopped=%d",
            traffic_metrics.get("frame_number", "?"),
            len(events),
            len(stopped_vehicle_ids),
        )
        return events, enriched_metrics

    def _check_sudden_stop(
        self,
        vehicle: dict[str, Any],
        state: dict[str, Any],
        speed: float,
        now: float,
        timestamp: str,
        events: list[dict[str, Any]],
    ) -> None:
        samples: deque[tuple[float, float]] = state["speed_samples"]
        prior_speeds = [
            sample_speed
            for sample_time, sample_speed in samples
            if 0 <= now - sample_time <= self.settings.sudden_stop_lookback_seconds
        ]
        if speed <= self.settings.sudden_stop_speed_threshold and prior_speeds:
            previous_speed = max(prior_speeds)
            drop_ratio = (previous_speed - speed) / max(previous_speed, 1e-9)
            qualifies = (
                previous_speed >= self.settings.sudden_stop_minimum_moving_speed
                and drop_ratio >= self.settings.sudden_stop_minimum_drop_ratio
            )
            if qualifies and not state["sudden_stop_latched"]:
                track_id = int(vehicle["track_id"])
                if self._can_emit("SUDDEN_STOP", track_id, now):
                    events.append(
                        self._event(
                            "SUDDEN_STOP",
                            "HIGH" if previous_speed >= 2 * self.settings.sudden_stop_minimum_moving_speed else "MEDIUM",
                            min(0.98, 0.65 + 0.3 * min(1.0, drop_ratio)),
                            timestamp,
                            self._vehicle_location(vehicle),
                            [track_id],
                            "A tracked vehicle's estimated movement dropped rapidly to near zero.",
                        )
                    )
                state["sudden_stop_latched"] = True
                self._recent_sudden_stops.append((now, track_id))
        elif speed > self.settings.sudden_stop_minimum_moving_speed:
            state["sudden_stop_latched"] = False

        samples.append((now, speed))
        while samples and now - samples[0][0] > max(
            self.settings.sudden_stop_lookback_seconds,
            self.settings.history_window_seconds,
        ):
            samples.popleft()

    def _check_wrong_way(
        self,
        vehicle: dict[str, Any],
        state: dict[str, Any],
        now: float,
        timestamp: str,
        frame_width: int,
        frame_height: int,
        events: list[dict[str, Any]],
    ) -> None:
        if not self.settings.wrong_way_enabled:
            return
        center = self._center(vehicle)
        point = (center[0] / frame_width, center[1] / frame_height)
        inside_region = self._point_in_polygon(point, self.settings.wrong_way_region_polygon_normalized)
        direction = str(vehicle.get("direction", "unknown")).lower()
        if not inside_region or direction in self.settings.wrong_way_expected_directions or direction not in {
            "north", "south", "east", "west"
        }:
            state["wrong_way_frames"] = 0
            state["wrong_way_latched"] = False
            return

        state["wrong_way_frames"] += 1
        if (
            state["wrong_way_frames"] >= self.settings.wrong_way_min_persistence_frames
            and not state["wrong_way_latched"]
        ):
            track_id = int(vehicle["track_id"])
            if self._can_emit("WRONG_WAY_MOVEMENT", track_id, now):
                events.append(
                    self._event(
                        "WRONG_WAY_MOVEMENT",
                        "HIGH",
                        min(0.97, 0.7 + 0.03 * state["wrong_way_frames"]),
                        timestamp,
                        self._vehicle_location(vehicle),
                        [track_id],
                        f"Vehicle movement persisted opposite to the configured direction ({direction}).",
                    )
                )
            state["wrong_way_latched"] = True

    def _check_speed_anomaly(
        self,
        vehicle: dict[str, Any],
        state: dict[str, Any],
        speed: float,
        prior_metrics: list[dict[str, float]],
        now: float,
        timestamp: str,
        events: list[dict[str, Any]],
    ) -> None:
        if not self.settings.speed_anomaly_enabled:
            return
        speed_samples = [row for row in prior_metrics if math.isfinite(row["average_speed"])]
        if len(speed_samples) < self.settings.minimum_baseline_samples:
            return
        baseline = self._mean(speed_samples, "average_speed")
        if baseline is None or baseline < self.settings.speed_anomaly_minimum_baseline_speed:
            return

        high_limit = baseline * self.settings.speed_anomaly_high_ratio
        low_limit = baseline * self.settings.speed_anomaly_low_ratio
        if speed > high_limit:
            event_type = "SPEED_ANOMALY"
            ratio = speed / max(baseline, 1e-9)
            confidence = min(0.98, 0.62 + 0.12 * min(3.0, ratio / self.settings.speed_anomaly_high_ratio - 1))
            description = "A vehicle's estimated speed is unusually high compared with the recent traffic baseline."
        elif self.settings.sudden_stop_speed_threshold < speed < low_limit:
            event_type = "SPEED_ANOMALY"
            ratio = speed / max(baseline, 1e-9)
            confidence = min(0.97, 0.62 + 0.12 * min(3.0, self.settings.speed_anomaly_low_ratio / max(ratio, 1e-9) - 1))
            description = "A vehicle's estimated speed is unusually low compared with the recent traffic baseline."
        else:
            state["speed_anomaly_latched"] = False
            return

        track_id = int(vehicle["track_id"])
        if state["speed_anomaly_latched"]:
            return
        state["speed_anomaly_latched"] = True
        if self._can_emit(event_type, track_id, now):
            events.append(
                self._event(
                    event_type,
                    self._severity_from_confidence(confidence),
                    confidence,
                    timestamp,
                    self._vehicle_location(vehicle),
                    [track_id],
                    description,
                )
            )

    def _check_traffic_surge(
        self,
        active_count: float,
        flow_rate: float,
        prior_metrics: list[dict[str, float]],
        now: float,
        timestamp: str,
        vehicles: list[dict[str, Any]],
        events: list[dict[str, Any]],
    ) -> None:
        if not self.settings.traffic_surge_enabled or len(prior_metrics) < self.settings.minimum_baseline_samples:
            return
        count_baseline = self._mean(prior_metrics, "vehicle_count")
        flow_baseline = self._mean(prior_metrics, "flow_rate")
        count_surge = count_baseline is not None and active_count >= max(
            count_baseline * self.settings.traffic_surge_vehicle_count_ratio,
            count_baseline + self.settings.traffic_surge_minimum_vehicle_increase,
        )
        flow_surge = flow_baseline is not None and flow_rate >= max(
            flow_baseline * self.settings.traffic_surge_flow_ratio,
            flow_baseline + self.settings.traffic_surge_minimum_flow_increase,
        )
        key = "TRAFFIC_SURGE"
        if not (count_surge or flow_surge):
            self._global_anomaly_latched[key] = False
            return
        if self._global_anomaly_latched.get(key, False):
            return
        self._global_anomaly_latched[key] = True
        if not self._can_emit(key, None, now):
            return

        increases: list[float] = []
        if count_surge and count_baseline is not None:
            increases.append((active_count - count_baseline) / max(count_baseline, 1.0))
        if flow_surge and flow_baseline is not None:
            increases.append((flow_rate - flow_baseline) / max(flow_baseline, 1.0))
        strength = max(increases, default=0.0)
        confidence = min(0.98, 0.6 + 0.12 * strength)
        events.append(
            self._event(
                "TRAFFIC_SURGE",
                self._severity_from_confidence(confidence),
                confidence,
                timestamp,
                self._global_location(),
                [int(vehicle["track_id"]) for vehicle in vehicles],
                "Active vehicle count or observed line-crossing flow increased sharply against its recent baseline.",
            )
        )

    def _check_sudden_congestion(
        self,
        active_count: float,
        density: float,
        average_speed: float | None,
        speed_baseline: float | None,
        density_increase: float | None,
        now: float,
        timestamp: str,
        vehicles: list[dict[str, Any]],
        events: list[dict[str, Any]],
    ) -> None:
        if not self.settings.sudden_congestion_enabled or average_speed is None or density_increase is None or speed_baseline is None:
            return
        speed_drop = (speed_baseline - average_speed) / max(speed_baseline, 1e-9)
        key = "SUDDEN_CONGESTION"
        qualifies = (
            density >= self.settings.sudden_congestion_min_density
            and active_count >= self.settings.sudden_congestion_min_active_vehicles
            and average_speed <= self.settings.sudden_congestion_max_average_speed
            and density_increase >= self.settings.sudden_congestion_min_density_increase
            and speed_drop >= self.settings.sudden_congestion_min_speed_drop_ratio
        )
        if not qualifies:
            self._global_anomaly_latched[key] = False
            return
        if self._global_anomaly_latched.get(key, False):
            return
        self._global_anomaly_latched[key] = True
        if not self._can_emit(key, None, now):
            return

        confidence = min(0.99, 0.72 + 0.15 * min(1.0, density_increase) + 0.1 * min(1.0, speed_drop))
        events.append(
            self._event(
                "SUDDEN_CONGESTION",
                "CRITICAL" if density >= 0.9 and speed_drop >= 0.75 else "HIGH",
                confidence,
                timestamp,
                self._global_location(),
                [int(vehicle["track_id"]) for vehicle in vehicles],
                "Vehicle density increased rapidly while average speed fell and active vehicle count remained high.",
            )
        )

    def _prune_recent_sudden_stops(self, now: float) -> None:
        # Stop candidates were added on state transitions; prune after allowing the composite window.
        cutoff = now - self.settings.possible_incident_window_seconds
        while self._recent_sudden_stops and self._recent_sudden_stops[0][0] < cutoff:
            self._recent_sudden_stops.popleft()

    def _check_possible_incident(
        self,
        density_increase: float | None,
        density: float,
        now: float,
        timestamp: str,
        events: list[dict[str, Any]],
    ) -> None:
        if (
            not self.settings.possible_incident_enabled
            or density_increase is None
        ):
            return
        recent_stopped_ids = sorted({track_id for _, track_id in self._recent_sudden_stops})
        key = "POSSIBLE_ROAD_INCIDENT"
        qualifies = (
            density_increase >= self.settings.possible_incident_min_density_increase
            and len(recent_stopped_ids) >= self.settings.possible_incident_min_sudden_stops
        )
        if not qualifies:
            self._global_anomaly_latched[key] = False
            return
        if self._global_anomaly_latched.get(key, False):
            return
        self._global_anomaly_latched[key] = True
        if not self._can_emit(key, None, now):
            return
        confidence = min(0.99, 0.78 + 0.05 * len(recent_stopped_ids) + 0.12 * min(1.0, density_increase))
        events.append(
            self._event(
                "POSSIBLE_ROAD_INCIDENT",
                "CRITICAL" if len(recent_stopped_ids) >= 4 and density >= 0.9 else "HIGH",
                confidence,
                timestamp,
                self._global_location(),
                recent_stopped_ids,
                "Multiple vehicles stopped suddenly while traffic density rose; this is a possible road incident, not a confirmed collision.",
            )
        )

    def _prior_metrics(self, now: float) -> list[dict[str, float]]:
        cutoff = now - self.settings.history_window_seconds
        return [row for row in self._metric_history if cutoff <= row["time"] < now]

    @staticmethod
    def _mean(rows: list[dict[str, float]], feature: str) -> float | None:
        values = [row[feature] for row in rows if math.isfinite(row[feature])]
        return fmean(values) if values else None

    def _can_emit(self, event_type: str, track_id: int | None, now: float) -> bool:
        key = (event_type, track_id)
        last_emitted = self._last_emitted.get(key)
        if last_emitted is not None and now - last_emitted < self.settings.event_cooldown_seconds:
            return False
        self._last_emitted[key] = now
        return True

    def _prune_state(self, now: float) -> None:
        cutoff = now - self.settings.history_window_seconds
        while self._metric_history and self._metric_history[0]["time"] < cutoff:
            self._metric_history.popleft()
        track_cutoff = now - max(self.settings.history_window_seconds, self.settings.sudden_stop_lookback_seconds)
        stale_ids = [track_id for track_id, state in self._track_state.items() if state["last_seen"] < track_cutoff]
        for track_id in stale_ids:
            del self._track_state[track_id]
        self._recent_sudden_stops = deque(
            (stop_time, track_id)
            for stop_time, track_id in self._recent_sudden_stops
            if stop_time >= now - self.settings.possible_incident_window_seconds
        )
        cooldown_cutoff = now - max(self.settings.event_cooldown_seconds, self.settings.history_window_seconds)
        self._last_emitted = {
            key: event_time for key, event_time in self._last_emitted.items() if event_time >= cooldown_cutoff
        }

    @staticmethod
    def _numeric(value: Any, default: float) -> float:
        numeric = AnomalyEngine._optional_numeric(value)
        return default if numeric is None else numeric

    @staticmethod
    def _optional_numeric(value: Any) -> float | None:
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
            return None
        return float(value)

    @staticmethod
    def _center(vehicle: dict[str, Any]) -> tuple[float, float]:
        center = vehicle.get("center")
        if center is not None:
            return float(center["x"]), float(center["y"])
        bbox = vehicle["bbox"]
        return ((float(bbox["x1"]) + float(bbox["x2"])) / 2, (float(bbox["y1"]) + float(bbox["y2"])) / 2)

    @staticmethod
    def _vehicle_location(vehicle: dict[str, Any]) -> dict[str, Any]:
        x, y = AnomalyEngine._center(vehicle)
        return {"coordinate_system": "image_pixels", "x": round(x, 2), "y": round(y, 2)}

    @staticmethod
    def _global_location() -> dict[str, Any]:
        return {"region": "traffic_view", "coordinate_system": "image_space"}

    @staticmethod
    def _event(
        event_type: str,
        severity: str,
        confidence: float,
        timestamp: str,
        location: dict[str, Any],
        affected_vehicles: list[int],
        description: str,
        **details: Any,
    ) -> dict[str, Any]:
        return {
            "type": event_type,
            "severity": severity,
            "confidence": round(max(0.0, min(0.99, confidence)), 3),
            "confidence_semantics": "heuristic score, not a calibrated probability",
            "timestamp": timestamp,
            "location": location,
            "affected_vehicles": sorted(set(affected_vehicles)),
            "description": description,
            **details,
        }

    @staticmethod
    def _severity_from_confidence(confidence: float) -> str:
        if confidence < 0.58:
            return "LOW"
        if confidence < 0.7:
            return "MEDIUM"
        if confidence < 0.86:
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
