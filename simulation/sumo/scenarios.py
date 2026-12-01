"""TraCI interventions for the selectable SUMO demonstration scenarios."""

from __future__ import annotations

import logging
from typing import Any


LOGGER = logging.getLogger(__name__)
SCENARIOS: dict[str, dict[str, str]] = {
    "NORMAL_TRAFFIC": {"label": "Normal traffic", "description": "Baseline SUMO vehicle flows."},
    "HEAVY_CONGESTION": {"label": "Heavy congestion", "description": "Raised demand and a slow arterial lane."},
    "SUDDEN_STOP": {"label": "Sudden stop", "description": "One active simulated vehicle is held at zero speed."},
    "ROAD_BLOCKAGE": {"label": "Road blockage", "description": "A simulated road segment is throttled to near-stop speed."},
    "WRONG_WAY_SCENARIO": {"label": "Wrong-way scenario", "description": "TraCI drives one vehicle against the arterial direction."},
    "TRAFFIC_SURGE": {"label": "Traffic surge", "description": "Additional SUMO vehicles enter the network at a higher rate."},
    "SIGNAL_CONGESTION": {"label": "Signal-related congestion", "description": "The central traffic signal is held red."},
}


class ScenarioController:
    """Apply actual SUMO state changes; detected events still come from AnomalyEngine."""

    def __init__(self, traci: Any, scenario: str, config: dict[str, Any]) -> None:
        if scenario not in SCENARIOS:
            raise ValueError(f"Unknown SUMO scenario: {scenario}")
        self.traci = traci
        self.scenario = scenario
        self.config = config
        self.phase = "WARMUP" if scenario != "NORMAL_TRAFFIC" else "ACTIVE"
        self.started_at = 0.0
        self._applied = scenario == "NORMAL_TRAFFIC"
        self._vehicle_id: str | None = None
        self._vehicle_stop_until: float | None = None
        self._wrong_way_id: str | None = None
        self._spawn_counter = 0
        self._last_spawn_at = 0.0
        self._signal_id: str | None = None
        self._signal_original = ""
        self._blocked_lane_speeds: dict[str, float] = {}

    def update(self, simulation_time: float) -> None:
        if not self._applied and simulation_time - self.started_at >= float(self.config["warmup_seconds"]):
            self._apply_scenario(simulation_time)
        if not self._applied:
            return
        if self.scenario in {"TRAFFIC_SURGE", "HEAVY_CONGESTION"}:
            self._spawn_traffic(simulation_time)
        if self.scenario == "SUDDEN_STOP":
            self._hold_vehicle_stopped(simulation_time)
        if self.scenario == "WRONG_WAY_SCENARIO":
            self._drive_wrong_way()

    def _apply_scenario(self, simulation_time: float) -> None:
        self._applied = True
        self.phase = "ACTIVE"
        if self.scenario == "HEAVY_CONGESTION":
            self._set_lane_speed("e11_21", 4.0)
            self._last_spawn_at = simulation_time
        elif self.scenario == "ROAD_BLOCKAGE":
            speed = float(self.config["controller"]["blockage_speed_mps"])
            self._set_lane_speed(str(self.config["controller"]["blockage_edge"]), speed)
        elif self.scenario == "TRAFFIC_SURGE":
            self._last_spawn_at = simulation_time
        elif self.scenario == "SIGNAL_CONGESTION":
            self._hold_signal_red()
        elif self.scenario == "SUDDEN_STOP":
            self._vehicle_stop_until = simulation_time + float(self.config["controller"]["sudden_stop_seconds"])
        elif self.scenario == "WRONG_WAY_SCENARIO":
            self._wrong_way_id = self._find_arterial_vehicle()
            if self._wrong_way_id is None:
                self._spawn_vehicle("eastbound", "car")
            LOGGER.info("Wrong-way scenario armed; waiting for an eastbound SUMO vehicle on e01_11")

    def _set_lane_speed(self, edge_id: str, speed: float) -> None:
        try:
            lane_ids = self.traci.edge.getLaneIDs(edge_id)
            for lane_id in lane_ids:
                if lane_id not in self._blocked_lane_speeds:
                    self._blocked_lane_speeds[lane_id] = float(self.traci.lane.getMaxSpeed(lane_id))
                self.traci.lane.setMaxSpeed(lane_id, max(0.1, speed))
            LOGGER.info("Scenario %s changed %s speed to %.1f m/s", self.scenario, edge_id, speed)
        except self.traci.exceptions.TraCIException:
            LOGGER.exception("Could not apply speed intervention to SUMO edge %s", edge_id)

    def _hold_signal_red(self) -> None:
        try:
            ids = list(self.traci.trafficlight.getIDList())
            self._signal_id = "n11" if "n11" in ids else (ids[0] if ids else None)
            if self._signal_id is None:
                LOGGER.warning("No traffic light exists in the generated SUMO network")
                return
            self._signal_original = str(self.traci.trafficlight.getRedYellowGreenState(self._signal_id))
            self.traci.trafficlight.setRedYellowGreenState(self._signal_id, "r" * len(self._signal_original))
            LOGGER.info("Held SUMO signal %s red for the signal-congestion scenario", self._signal_id)
        except self.traci.exceptions.TraCIException:
            LOGGER.exception("Could not change the SUMO traffic-light state")

    def _hold_vehicle_stopped(self, simulation_time: float) -> None:
        if self._vehicle_id is not None:
            if self._vehicle_id not in self.traci.vehicle.getIDList():
                self._vehicle_id = None
            elif self._vehicle_stop_until is not None and simulation_time < self._vehicle_stop_until:
                try:
                    self.traci.vehicle.setSpeedMode(self._vehicle_id, 0)
                    self.traci.vehicle.setSpeed(self._vehicle_id, 0.0)
                except self.traci.exceptions.TraCIException:
                    self._vehicle_id = None
                return
            else:
                try:
                    self.traci.vehicle.setSpeed(self._vehicle_id, -1)
                except self.traci.exceptions.TraCIException:
                    pass
                LOGGER.info("Released stopped vehicle %s", self._vehicle_id)
                self._vehicle_id = None
                self._vehicle_stop_until = None

        candidates = list(self.traci.vehicle.getIDList())
        if not candidates:
            return
        self._vehicle_id = max(candidates, key=lambda item: float(self.traci.vehicle.getSpeed(item)))
        self._vehicle_stop_until = simulation_time + float(self.config["controller"]["sudden_stop_seconds"])
        try:
            self.traci.vehicle.setSpeedMode(self._vehicle_id, 0)
            self.traci.vehicle.setSpeed(self._vehicle_id, 0.0)
            LOGGER.info("Applied sudden-stop scenario to SUMO vehicle %s", self._vehicle_id)
        except self.traci.exceptions.TraCIException:
            self._vehicle_id = None

    def _find_arterial_vehicle(self) -> str | None:
        for vehicle_id in self.traci.vehicle.getIDList():
            try:
                if self.traci.vehicle.getRoadID(vehicle_id) == "e01_11":
                    return vehicle_id
            except self.traci.exceptions.TraCIException:
                continue
        return None

    def _drive_wrong_way(self) -> None:
        if self._wrong_way_id not in self.traci.vehicle.getIDList():
            self._wrong_way_id = self._find_arterial_vehicle()
        if self._wrong_way_id is None:
            return
        vehicle_id = self._wrong_way_id
        try:
            x, y = self.traci.vehicle.getPosition(vehicle_id)
            speed = max(4.0, float(self.traci.vehicle.getSpeed(vehicle_id)))
            step_seconds = float(self.config["step_seconds"])
            lane_index = int(self.traci.vehicle.getLaneIndex(vehicle_id))
            self.traci.vehicle.setSpeedMode(vehicle_id, 0)
            self.traci.vehicle.setSpeed(vehicle_id, speed)
            self.traci.vehicle.moveToXY(
                vehicle_id,
                "e01_11",
                lane_index,
                float(x) - speed * step_seconds,
                float(y),
                angle=270.0,
                keepRoute=2,
            )
        except self.traci.exceptions.TraCIException:
            LOGGER.debug("SUMO could not place the wrong-way vehicle on this step", exc_info=True)

    def _spawn_traffic(self, simulation_time: float) -> None:
        interval = float(self.config["controller"]["surge_vehicle_interval_seconds"])
        if simulation_time - self._last_spawn_at < interval:
            return
        if int(self.traci.vehicle.getIDCount()) >= int(self.config["max_simulated_vehicles"]):
            return
        self._last_spawn_at = simulation_time
        route_types = [("eastbound", "car"), ("northbound", "motorcycle"), ("southbound", "car"), ("eastbound", "truck")]
        route_id, type_id = route_types[self._spawn_counter % len(route_types)]
        self._spawn_vehicle(route_id, type_id)

    def _spawn_vehicle(self, route_id: str, type_id: str) -> None:
        self._spawn_counter += 1
        vehicle_id = f"scenario_{self.scenario.lower()}_{self._spawn_counter}"
        try:
            self.traci.vehicle.add(vehicle_id, route_id, typeID=type_id, depart="now", departLane="best", departSpeed="max")
        except self.traci.exceptions.TraCIException:
            LOGGER.debug("Could not inject scenario vehicle %s yet", vehicle_id)

    def status(self) -> dict[str, str]:
        return {"scenario": self.scenario, "phase": self.phase}
