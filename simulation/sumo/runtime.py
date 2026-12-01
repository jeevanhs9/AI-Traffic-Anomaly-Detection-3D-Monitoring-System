"""Optional SUMO and TraCI discovery with actionable prerequisite errors."""

from __future__ import annotations

import importlib
import os
import shutil
import sys
from pathlib import Path
from types import ModuleType


def sumo_home() -> Path | None:
    raw = os.getenv("SUMO_HOME", "").strip()
    return Path(raw).expanduser() if raw else None


def load_traci() -> ModuleType:
    home = sumo_home()
    if home is not None:
        tools_dir = home / "tools"
        if tools_dir.is_dir() and str(tools_dir) not in sys.path:
            sys.path.append(str(tools_dir))
    try:
        return importlib.import_module("traci")
    except ImportError as exc:
        raise RuntimeError(
            "TraCI is unavailable. Install the optional package with "
            "'python -m pip install -r requirements-simulation.txt' or set SUMO_HOME to a SUMO installation."
        ) from exc


def sumo_binary(*, gui: bool = False) -> str:
    env_name = "SUMO_GUI_BINARY" if gui else "SUMO_BINARY"
    configured = os.getenv(env_name, "").strip()
    if configured:
        return configured

    home = sumo_home()
    name = "sumo-gui" if gui else "sumo"
    suffix = ".exe" if os.name == "nt" else ""
    if home is not None:
        candidate = home / "bin" / f"{name}{suffix}"
        if candidate.is_file():
            return str(candidate)
    found = shutil.which(name)
    if found:
        return found
    raise RuntimeError(
        f"Could not find '{name}'. Install SUMO and add its bin directory to PATH, "
        "or set SUMO_HOME/SUMO_BINARY."
    )


def check_sumo_available() -> dict[str, object]:
    try:
        binary = sumo_binary()
        binary_available = Path(binary).is_file() or shutil.which(binary) is not None
    except RuntimeError:
        binary = None
        binary_available = False
    try:
        load_traci()
        traci_available = True
    except RuntimeError:
        traci_available = False
    netconvert_name = "netconvert.exe" if os.name == "nt" else "netconvert"
    netconvert_configured = os.getenv("NETCONVERT_BINARY", "").strip()
    netconvert_home = sumo_home()
    netconvert_candidate = (
        Path(netconvert_configured) if netconvert_configured else
        (netconvert_home / "bin" / netconvert_name if netconvert_home is not None else None)
    )
    netconvert_available = bool(
        (netconvert_candidate is not None and netconvert_candidate.is_file())
        or shutil.which(netconvert_configured or "netconvert")
    )
    return {
        "available": bool(binary_available and traci_available and netconvert_available),
        "binary": binary,
        "traci": traci_available,
        "netconvert": netconvert_available,
    }
