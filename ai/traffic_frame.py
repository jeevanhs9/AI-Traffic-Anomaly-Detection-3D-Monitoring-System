"""Common source-to-backend traffic frame contract."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class UnifiedTrafficFrame:
    """One normalized analytics result from either live video or a simulator."""

    frame_number: int
    metrics: dict[str, Any]
    tracked_vehicles: list[dict[str, Any]]
    anomalies: list[dict[str, Any]]
