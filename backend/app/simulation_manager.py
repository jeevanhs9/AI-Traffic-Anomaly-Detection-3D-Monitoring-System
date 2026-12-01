"""Manage one optional SUMO controller process per API worker."""

from __future__ import annotations

import logging
import os
import signal
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any
from uuid import uuid4

from simulation.sumo.adapter import DEFAULT_SIMULATION_CONFIG, load_simulation_config
from simulation.sumo.runtime import check_sumo_available
from simulation.sumo.scenarios import SCENARIOS


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]


class SimulationManager:
    """Start, stop, and switch scenarios by restarting one isolated controller process."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._process: subprocess.Popen[bytes] | None = None
        self._camera_id: int | None = None
        self._scenario: str | None = None
        self._log_path = PROJECT_ROOT / "data" / "logs" / "sumo-controller.log"

    def start(self, camera_id: int, backend_url: str, scenario: str) -> dict[str, Any]:
        if scenario not in SCENARIOS:
            raise ValueError(f"Unknown SUMO scenario: {scenario}")
        availability = check_sumo_available()
        if not availability["available"]:
            raise RuntimeError(
                "SUMO simulation prerequisites are missing. Install SUMO, install requirements-simulation.txt, "
                "and configure SUMO_HOME/PATH."
            )
        with self._lock:
            self._stop_locked()
            self._camera_id = None
            self._scenario = None
            self._log_path.parent.mkdir(parents=True, exist_ok=True)
            command = [
                sys.executable,
                "-m", "simulation.sumo.controller",
                "--camera-id", str(camera_id),
                "--backend-url", backend_url.rstrip("/"),
                "--scenario", scenario,
                "--config", str(DEFAULT_SIMULATION_CONFIG),
            ]
            log_file = self._log_path.open("ab")
            kwargs: dict[str, Any] = {
                "cwd": PROJECT_ROOT,
                "stdin": subprocess.DEVNULL,
                "stdout": log_file,
                "stderr": subprocess.STDOUT,
                "env": os.environ.copy(),
            }
            if os.name == "nt":
                kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
            else:
                kwargs["start_new_session"] = True
            try:
                self._process = subprocess.Popen(command, **kwargs)
            except OSError:
                log_file.close()
                raise
            log_file.close()
            self._camera_id = camera_id
            self._scenario = scenario
            LOGGER.info("Started SUMO controller pid=%s scenario=%s camera=%d", self._process.pid, scenario, camera_id)
            return self.status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            self._stop_locked()
            self._camera_id = None
            self._scenario = None
            return self.status()

    def _stop_locked(self) -> None:
        process = self._process
        self._process = None
        if process is None or process.poll() is not None:
            return
        try:
            if os.name == "nt" and hasattr(signal, "CTRL_BREAK_EVENT"):
                process.send_signal(signal.CTRL_BREAK_EVENT)
            else:
                process.terminate()
            process.wait(timeout=8)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            LOGGER.warning("SUMO controller did not stop cleanly; terminating pid=%s", process.pid)
            process.kill()
            process.wait(timeout=3)
        LOGGER.info("Stopped SUMO controller pid=%s", process.pid)

    def status(self) -> dict[str, Any]:
        with self._lock:
            process = self._process
            code = process.poll() if process is not None else None
            if process is None:
                state = "STOPPED"
            elif code is None:
                state = "RUNNING"
            else:
                state = "ERROR" if code != 0 else "STOPPED"
                self._process = None
            return {
                "status": state,
                "camera_id": self._camera_id,
                "scenario": self._scenario,
                "controller_pid": process.pid if process is not None else None,
                "error": self._read_log_tail() if state == "ERROR" else None,
                "simulated_data": True,
            }

    @staticmethod
    def prerequisites() -> dict[str, Any]:
        return check_sumo_available()

    @staticmethod
    def camera_defaults() -> dict[str, Any]:
        config = load_simulation_config()
        origin = config["map_origin"]
        return {
            "name": "SUMO Simulation",
            "location": "SUMO demo network · simulated data, not a live camera",
            "latitude": float(origin["latitude"]),
            "longitude": float(origin["longitude"]),
            "source_type": "SIMULATION",
        }

    def _read_log_tail(self) -> str:
        try:
            lines = self._log_path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return "Simulation controller exited. Check SUMO prerequisites and its configuration."
        return "\n".join(lines[-12:]) or "Simulation controller exited without a log message."


simulation_manager = SimulationManager()
