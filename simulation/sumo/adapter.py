"""Convert live TraCI state into the shared analytics and anomaly data contract."""

from __future__ import annotations

import logging
import math
from collections import deque
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ai.analytics.config import TrafficAnalyticsSettings, load_analytics_settings
from ai.analytics.traffic_analyzer import TrafficAnalyzer
from ai.anomaly.anomaly_engine import AnomalyEngine
from ai.anomaly.config import load_anomaly_settings
from ai.traffic_frame import UnifiedTrafficFrame
from simulation.source import TrafficSource
from simulation.sumo.runtime import load_traci, sumo_binary


LOGGER = logging.getLogger(__name__)
ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SIMULATION_CONFIG = Path(__file__).resolve().parent / "config.yaml"
DEFAULT_AI_CONFIG = ROOT / "config" / "config.yaml"
VEHICLE_CLASS_MAP = {
    "car": "car", "passenger": "car", "taxi": "car",
    "bus": "bus", "coach": "bus",
    "truck": "truck", "trailer": "truck",
    "motorcycle": "motorcycle", "moped": "motorcycle",
}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def load_simulation_config(path: Path = DEFAULT_SIMULATION_CONFIG) -> dict[str, Any]:
    try:
        import yaml
    except ImportError as exc:
        raise RuntimeError("PyYAML is required by the optional SUMO source.") from exc
    try:
        with path.open("r", encoding="utf-8") as file:
            config = yaml.safe_load(file)
    except (OSError, yaml.YAMLError) as exc:
        raise RuntimeError(f"Could not read SUMO configuration {path}: {exc}") from exc
    if not isinstance(config, dict) or not isinstance(config.get("sumo"), dict):
        raise RuntimeError("SUMO config must contain a 'sumo' mapping.")
    return config["sumo"]


def _simulation_analytics(base: TrafficAnalyticsSettings, config: dict[str, Any]) -> TrafficAnalyticsSettings:
    world = config["world"]
    return replace(
        base,
        fallback_frame_rate=1.0 / float(config["step_seconds"]),
        roi_capacity_vehicles=int(world["roi_capacity_vehicles"]),
        meters_per_pixel=1.0,  # The SUMO center coordinates below are metres, not camera pixels.
        flow_line_start_normalized=tuple(world["flow_line_start_normalized"]),
        flow_line_end_normalized=tuple(world["flow_line_end_normalized"]),
        flow_line_deadband_pixels=0.5,
        minimum_displacement_pixels=0.2,
        direction_deadband_pixels=0.5,
    )


class SumoTrafficAdapter(TrafficSource):
    """SUMO is the motion source; shared project analyzers calculate every metric and alert."""

    def __init__(
        self,
        camera_id: int,
        scenario: str,
        simulation_config: dict[str, Any],
        ai_config_path: Path = DEFAULT_AI_CONFIG,
    ) -> None:
        self.camera_id = camera_id
        self.scenario = scenario
        self.config = simulation_config
        self.traci = load_traci()
        self.frame_number = 0
        self._next_track_id = 0
        self._track_ids: dict[str, int] = {}
        self._trajectories: dict[int, deque[dict[str, Any]]] = {}
        base_analytics = load_analytics_settings(ai_config_path)
        self.analyzer = TrafficAnalyzer(_simulation_analytics(base_analytics, simulation_config))

        anomaly = load_anomaly_settings(ai_config_path)
        wrong_way = simulation_config["wrong_way"]
        anomaly = replace(
            anomaly,
            isolation_forest_enabled=bool(simulation_config.get("anomaly", {}).get("isolation_forest_enabled", False)),
            wrong_way_enabled=scenario == "WRONG_WAY_SCENARIO",
            wrong_way_region_polygon_normalized=tuple(tuple(point) for point in wrong_way["region_polygon_normalized"]),
            wrong_way_expected_directions=tuple(str(value).lower() for value in wrong_way["expected_directions"]),
            wrong_way_min_persistence_frames=int(wrong_way["minimum_persistence_frames"]),
        )
        self.anomaly_engine = AnomalyEngine(anomaly)
        self._started = False

    def start(self) -> None:
        config_file = Path(__file__).resolve().parent / str(self.config["configuration"])
        network_file = Path(__file__).resolve().parent / str(self.config["network"])
        if not network_file.is_file():
            from simulation.sumo.build_network import build_network
            build_network(network_file)
        binary = sumo_binary()
        command = [binary, "-c", str(config_file), "--step-length", str(self.config["step_seconds"]), "--no-step-log", "true"]
        try:
            self.traci.start(command)
        except Exception as exc:
            raise RuntimeError(f"Could not start SUMO with {binary}: {exc}") from exc
        self._started = True
        LOGGER.info("Started SUMO source for camera %d with scenario %s", self.camera_id, self.scenario)

    def step(self) -> UnifiedTrafficFrame:
        if not self._started:
            raise RuntimeError("SUMO adapter has not started.")
        self.traci.simulationStep()
        self.frame_number += 1
        simulation_time = float(self.traci.simulation.getTime())
        timestamp = utc_now()
        width = float(self.config["world"]["width_m"])
        height = float(self.config["world"]["height_m"])
        tracked = self._tracked_vehicles(simulation_time, timestamp)
        tracked, metrics = self.analyzer.update(
            tracked,
            frame_width=int(width),
            frame_height=int(height),
            frame_number=self.frame_number,
            video_time_seconds=simulation_time,
            timestamp=timestamp,
            frame_rate=1.0 / float(self.config["step_seconds"]),
        )
        anomalies, metrics = self.anomaly_engine.update(
            metrics,
            tracked,
            video_time_seconds=simulation_time,
            frame_width=int(width),
            frame_height=int(height),
        )
        for event in anomalies:
            location = event.get("location")
            if isinstance(location, dict) and isinstance(location.get("x"), (int, float)) and isinstance(location.get("y"), (int, float)):
                event["latitude"], event["longitude"] = self._to_geo(float(location["x"]), float(location["y"]))
            else:
                event["latitude"] = float(self.config["map_origin"]["latitude"])
                event["longitude"] = float(self.config["map_origin"]["longitude"])
            # SUMO's network coordinates have no corresponding camera/image pixels.
            event["image_location"] = None
        return UnifiedTrafficFrame(self.frame_number, metrics, tracked, anomalies)

    def _tracked_vehicles(self, simulation_time: float, timestamp: str) -> list[dict[str, Any]]:
        vehicle_ids = list(self.traci.vehicle.getIDList())
        active_ids = set(vehicle_ids)
        for vehicle_id in list(self._track_ids):
            if vehicle_id not in active_ids:
                track_id = self._track_ids.pop(vehicle_id)
                self._trajectories.pop(track_id, None)

        output: list[dict[str, Any]] = []
        for vehicle_id in vehicle_ids:
            try:
                x, y = self.traci.vehicle.getPosition(vehicle_id)
                x, y = float(x), float(y)
                if not math.isfinite(x) or not math.isfinite(y):
                    continue
                track_id = self._track_ids.get(vehicle_id)
                if track_id is None:
                    self._next_track_id += 1
                    track_id = self._next_track_id
                    self._track_ids[vehicle_id] = track_id
                    self._trajectories[track_id] = deque(maxlen=30)
                trajectory = self._trajectories[track_id]
                trajectory.append({
                    "x": x,
                    "y": y,
                    "frame_number": self.frame_number + 1,
                    "timestamp": timestamp,
                    "video_time_seconds": simulation_time,
                })
                vehicle_type = self._vehicle_type(vehicle_id)
                latitude, longitude = self._to_geo(x, y)
                output.append({
                    "track_id": track_id,
                    "class_name": vehicle_type,
                    "bbox": {"x1": x - 2.2, "y1": y - 1.0, "x2": x + 2.2, "y2": y + 1.0},
                    "center": {"x": x, "y": y},
                    "timestamp": timestamp,
                    "frame_number": self.frame_number + 1,
                    "video_time_seconds": simulation_time,
                    "trajectory": list(trajectory),
                    "latitude": latitude,
                    "longitude": longitude,
                    "sumo_vehicle_id": vehicle_id,
                })
            except self.traci.exceptions.TraCIException as exc:
                LOGGER.debug("Skipping vehicle %s from this SUMO step: %s", vehicle_id, exc)
        return output

    def _vehicle_type(self, vehicle_id: str) -> str:
        raw = str(self.traci.vehicle.getTypeID(vehicle_id)).lower()
        if raw in VEHICLE_CLASS_MAP:
            return VEHICLE_CLASS_MAP[raw]
        try:
            sumo_class = str(self.traci.vehicle.getVehicleClass(vehicle_id)).lower()
        except self.traci.exceptions.TraCIException:
            sumo_class = "passenger"
        return VEHICLE_CLASS_MAP.get(sumo_class, "car")

    def _to_geo(self, x: float, y: float) -> tuple[float, float]:
        origin = self.config["map_origin"]
        latitude = float(origin["latitude"]) + (y - float(self.config["world"]["height_m"]) / 2) / 110_574
        longitude_scale = 111_320 * max(0.01, math.cos(math.radians(float(origin["latitude"]))))
        longitude = float(origin["longitude"]) + (x - float(self.config["world"]["width_m"]) / 2) / longitude_scale
        return latitude, longitude

    def close(self) -> None:
        if not self._started:
            return
        try:
            self.traci.close()
        except Exception:
            LOGGER.debug("SUMO TraCI close completed with a transport warning", exc_info=True)
        finally:
            self._started = False
