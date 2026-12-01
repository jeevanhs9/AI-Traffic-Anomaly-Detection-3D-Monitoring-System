"""Append real per-frame traffic features to a local CSV for later model training."""

from __future__ import annotations

import csv
import logging
from pathlib import Path
from typing import Any

from ai.detection.errors import PipelineError


LOGGER = logging.getLogger(__name__)
METRIC_COLUMNS = (
    "timestamp",
    "vehicle_count",
    "active_vehicle_count",
    "average_speed",
    "density",
    "flow_rate",
    "stopped_vehicle_count",
)


class TrafficMetricsCsvWriter:
    """Write actual pipeline metrics, keeping early warm-up speeds blank."""

    def __init__(self, path: Path) -> None:
        self.path = path.expanduser()
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            needs_header = not self.path.exists() or self.path.stat().st_size == 0
            self._file = self.path.open("a", encoding="utf-8", newline="")
        except OSError as exc:
            raise PipelineError(f"Could not open metrics CSV '{self.path}': {exc}") from exc
        self._writer = csv.DictWriter(self._file, fieldnames=METRIC_COLUMNS)
        if needs_header:
            self._writer.writeheader()
        LOGGER.info("Appending traffic metrics to %s", self.path)

    def write(self, metrics: dict[str, Any]) -> None:
        """Append one metric row; no detections or event values are fabricated."""
        row = {column: metrics.get(column) for column in METRIC_COLUMNS}
        row["vehicle_count"] = metrics.get("active_vehicle_count", metrics.get("vehicle_count"))
        try:
            self._writer.writerow(row)
            self._file.flush()
        except OSError as exc:
            raise PipelineError(f"Could not append metrics to '{self.path}': {exc}") from exc

    def close(self) -> None:
        self._file.close()

    def __enter__(self) -> "TrafficMetricsCsvWriter":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()
