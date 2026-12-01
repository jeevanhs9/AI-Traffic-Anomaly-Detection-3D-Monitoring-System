"""Train an Isolation Forest from a CSV of historical traffic metrics."""

from __future__ import annotations

import argparse
import csv
import logging
import sys
from pathlib import Path
from typing import Any

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ai.anomaly.config import load_anomaly_settings
from ai.anomaly.isolation_forest_detector import FEATURE_NAMES, IsolationForestDetector
from ai.detection.errors import PipelineError


DEFAULT_CONFIG_PATH = Path(__file__).resolve().parents[2] / "config" / "config.yaml"
LOGGER = logging.getLogger(__name__)


def read_historical_metrics(path: Path) -> list[dict[str, Any]]:
    """Read CSV training rows and validate that the required feature columns exist."""
    path = path.expanduser()
    if not path.is_file():
        raise PipelineError(f"Historical metrics CSV was not found: {path}")
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as file:
            reader = csv.DictReader(file)
            if reader.fieldnames is None:
                raise PipelineError(f"Historical metrics CSV is empty: {path}")
            missing = set(FEATURE_NAMES) - set(reader.fieldnames)
            # Active count is preferred, while the required training field remains vehicle_count.
            if "active_vehicle_count" in reader.fieldnames:
                missing.discard("vehicle_count")
            if missing:
                raise PipelineError(
                    "Historical metrics CSV is missing required columns: " + ", ".join(sorted(missing))
                )
            rows: list[dict[str, Any]] = []
            skipped_incomplete = 0
            for row_number, row in enumerate(reader, start=2):
                normalized = dict(row)
                incomplete = False
                for feature_name in FEATURE_NAMES:
                    source_name = (
                        "active_vehicle_count"
                        if feature_name == "vehicle_count" and "active_vehicle_count" in normalized
                        else feature_name
                    )
                    raw_value = normalized.get(source_name)
                    if raw_value is None or not raw_value.strip():
                        incomplete = True
                        break
                    try:
                        normalized[source_name] = float(raw_value)
                    except (TypeError, ValueError) as exc:
                        raise PipelineError(
                            f"CSV row {row_number} has an invalid numeric value for '{source_name}'."
                        ) from exc
                if incomplete:
                    skipped_incomplete += 1
                    continue
                rows.append(normalized)
            if skipped_incomplete:
                LOGGER.info("Skipped %d row(s) with incomplete warm-up metrics", skipped_incomplete)
            return rows
    except OSError as exc:
        raise PipelineError(f"Could not read historical metrics CSV '{path}': {exc}") from exc


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Train the traffic Isolation Forest from historical metric rows.")
    parser.add_argument("--input", type=Path, required=True, help="CSV with traffic feature history")
    parser.add_argument("--output", type=Path, help="Model destination (defaults to anomaly config model_path)")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG_PATH, help="YAML project configuration")
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    args = build_argument_parser().parse_args(argv)
    try:
        settings = load_anomaly_settings(args.config)
        output_path = args.output or settings.isolation_forest_model_path
        if output_path is None:
            raise PipelineError("Set anomaly.isolation_forest.model_path or pass --output.")
        rows = read_historical_metrics(args.input)
        detector = IsolationForestDetector(
            contamination=settings.isolation_forest_contamination,
            minimum_training_samples=settings.isolation_forest_min_training_samples,
            random_state=settings.isolation_forest_random_state,
        )
        report = detector.train(rows)
        detector.save_model(output_path)
    except PipelineError as exc:
        LOGGER.error("%s", exc)
        return 1
    LOGGER.info(
        "Saved model to %s from %d historical rows with features: %s",
        output_path,
        report["training_samples"],
        ", ".join(report["feature_names"]),
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
