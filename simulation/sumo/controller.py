"""Run SUMO, shared analytics/anomaly logic, and the existing FastAPI publisher."""

from __future__ import annotations

import argparse
import logging
import signal
import sys
import time
from pathlib import Path
from uuid import uuid4

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.publisher import BackendPublisher
from simulation.sumo.adapter import DEFAULT_SIMULATION_CONFIG, SumoTrafficAdapter, load_simulation_config
from simulation.sumo.scenarios import SCENARIOS, ScenarioController


LOGGER = logging.getLogger(__name__)
_stop_requested = False


def _request_stop(_signum: int, _frame: object) -> None:
    global _stop_requested
    _stop_requested = True


def run(
    *,
    camera_id: int,
    backend_url: str,
    scenario: str,
    config_path: Path = DEFAULT_SIMULATION_CONFIG,
) -> int:
    if scenario not in SCENARIOS:
        raise RuntimeError(f"Unknown scenario '{scenario}'.")
    config = load_simulation_config(config_path)
    adapter = SumoTrafficAdapter(camera_id, scenario, config)
    publisher = BackendPublisher(backend_url, camera_id, timeout_seconds=2.0, stream_fps=0)
    scenario_controller = None
    processed_steps = 0
    publish_every = max(1, int(config["publish_every_steps"]))
    signal.signal(signal.SIGINT, _request_stop)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _request_stop)
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, _request_stop)

    try:
        adapter.start()
        scenario_controller = ScenarioController(adapter.traci, scenario, config)
        step_delay = float(config["step_seconds"])
        LOGGER.info("SUMO scenario %s started (SIMULATED DATA; not real-world measurements)", scenario)
        while not _stop_requested:
            started = time.monotonic()
            frame = adapter.step()
            simulation_time = float(adapter.traci.simulation.getTime())
            scenario_controller.update(simulation_time)
            processed_steps += 1
            if processed_steps % publish_every == 0:
                publisher.publish_traffic_frame(frame)
            for event in frame.anomalies:
                LOGGER.warning(
                    "SUMO anomaly %s severity=%s affected=%s",
                    event["type"], event["severity"], event.get("affected_vehicles", []),
                )
            if simulation_time >= 7199:
                LOGGER.info("SUMO demo demand horizon reached; restarting traffic simulation")
                return processed_steps
            remaining = step_delay - (time.monotonic() - started)
            if remaining > 0:
                time.sleep(remaining)
    finally:
        publisher.close()
        adapter.close()
        LOGGER.info("Stopped SUMO source after %d simulation step(s)", processed_steps)
    return processed_steps


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--camera-id", type=int, required=True)
    parser.add_argument("--backend-url", required=True)
    parser.add_argument("--scenario", choices=tuple(SCENARIOS), default="NORMAL_TRAFFIC")
    parser.add_argument("--config", type=Path, default=DEFAULT_SIMULATION_CONFIG)
    args = parser.parse_args(argv)
    try:
        run(camera_id=args.camera_id, backend_url=args.backend_url, scenario=args.scenario, config_path=args.config)
    except KeyboardInterrupt:
        return 130
    except Exception as exc:
        LOGGER.error("SUMO simulation could not start or continue: %s", exc)
        LOGGER.debug("SUMO controller failure details", exc_info=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
