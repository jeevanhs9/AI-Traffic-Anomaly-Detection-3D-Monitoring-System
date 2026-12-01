"""Source-neutral interface and frame contract for traffic producers."""

from __future__ import annotations

from typing import Protocol

from ai.traffic_frame import UnifiedTrafficFrame


class TrafficSource(Protocol):
    """A source that supplies normalized output from the shared analytics pipeline."""

    def start(self) -> None: ...

    def step(self) -> UnifiedTrafficFrame: ...

    def close(self) -> None: ...
