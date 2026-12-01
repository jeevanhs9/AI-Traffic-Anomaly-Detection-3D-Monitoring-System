"""Build the small demo network from portable SUMO plain-XML source files."""

from __future__ import annotations

import argparse
import logging
import os
import subprocess
from pathlib import Path

from simulation.sumo.runtime import sumo_home


LOGGER = logging.getLogger(__name__)
SCENARIO_DIR = Path(__file__).resolve().parent


def find_netconvert() -> str:
    configured = os.getenv("NETCONVERT_BINARY", "").strip()
    if configured:
        return configured
    home = sumo_home()
    if home is not None:
        suffix = ".exe" if os.name == "nt" else ""
        candidate = home / "bin" / f"netconvert{suffix}"
        if candidate.is_file():
            return str(candidate)
    for name in ("netconvert", "netconvert.exe"):
        found = __import__("shutil").which(name)
        if found:
            return found
    raise RuntimeError("Could not find netconvert. Install SUMO and configure SUMO_HOME or NETCONVERT_BINARY.")


def build_network(output: Path | None = None) -> Path:
    destination = output or (SCENARIO_DIR / "demo.net.xml")
    command = [
        find_netconvert(),
        "--node-files", str(SCENARIO_DIR / "demo.nod.xml"),
        "--edge-files", str(SCENARIO_DIR / "demo.edg.xml"),
        "--output-file", str(destination),
        "--tls.guess", "true",
        "--junctions.join", "false",
        "--no-turnarounds", "true",
    ]
    completed = subprocess.run(command, capture_output=True, text=True, check=False)
    if completed.returncode != 0:
        details = (completed.stderr or completed.stdout).strip()
        raise RuntimeError(f"netconvert could not build the demo network: {details or 'unknown error'}")
    LOGGER.info("Built SUMO demo network at %s", destination)
    return destination


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        build_network(args.output)
    except RuntimeError as exc:
        LOGGER.error("%s", exc)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
