"""Train and apply an Isolation Forest to historical traffic feature records."""

from __future__ import annotations

import logging
import math
from pathlib import Path
from statistics import pstdev
from typing import Any, Iterable, Mapping

import numpy as np

from ai.detection.errors import PipelineError


LOGGER = logging.getLogger(__name__)
FEATURE_NAMES = (
    "vehicle_count",
    "average_speed",
    "density",
    "flow_rate",
    "stopped_vehicle_count",
)


class IsolationForestError(PipelineError):
    """An Isolation Forest could not be trained, loaded, or evaluated."""


class IsolationForestDetector:
    """A small persistence-friendly wrapper around scikit-learn's IsolationForest.

    Confidence values are relative anomaly-strength scores derived from the
    forest's decision boundary. They are not calibrated probabilities.
    """

    def __init__(
        self,
        *,
        contamination: float = 0.03,
        minimum_training_samples: int = 50,
        random_state: int = 42,
        n_estimators: int = 200,
    ) -> None:
        if not 0 < contamination <= 0.5:
            raise ValueError("contamination must be greater than 0 and at most 0.5.")
        if minimum_training_samples < 2:
            raise ValueError("minimum_training_samples must be at least 2.")
        if n_estimators < 1:
            raise ValueError("n_estimators must be positive.")

        self.contamination = float(contamination)
        self.minimum_training_samples = minimum_training_samples
        self.random_state = random_state
        self.n_estimators = n_estimators
        self._model: Any | None = None
        self._score_threshold: float | None = None
        self._score_scale: float = 1.0
        self.training_samples = 0

    @property
    def is_trained(self) -> bool:
        return self._model is not None

    def train(self, historical_metrics: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
        """Fit to historical metric rows and set the learned anomaly score boundary."""
        rows = list(historical_metrics)
        if len(rows) < self.minimum_training_samples:
            raise IsolationForestError(
                f"Training needs at least {self.minimum_training_samples} historical rows; received {len(rows)}."
            )

        features = np.asarray([self.features_from_metrics(row) for row in rows], dtype=np.float64)
        if not np.isfinite(features).all():
            raise IsolationForestError("Historical traffic features must all be finite numbers.")

        try:
            from sklearn.ensemble import IsolationForest

            model = IsolationForest(
                n_estimators=self.n_estimators,
                contamination=self.contamination,
                random_state=self.random_state,
                n_jobs=-1,
            )
            model.fit(features)
            anomaly_scores = -model.score_samples(features)
        except ImportError as exc:
            raise IsolationForestError(
                "scikit-learn is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc
        except Exception as exc:
            raise IsolationForestError(f"Could not train the Isolation Forest: {exc}") from exc

        self._model = model
        self._score_threshold = float(np.quantile(anomaly_scores, 1.0 - self.contamination))
        spread = float(pstdev(float(value) for value in anomaly_scores))
        self._score_scale = max(spread, 1e-6)
        self.training_samples = len(rows)
        LOGGER.info(
            "Trained Isolation Forest using %d historical traffic rows (contamination %.3f)",
            self.training_samples,
            self.contamination,
        )
        return {
            "training_samples": self.training_samples,
            "feature_names": list(FEATURE_NAMES),
            "contamination": self.contamination,
            "anomaly_score_threshold": self._score_threshold,
        }

    def predict(self, traffic_features: Mapping[str, Any]) -> dict[str, Any]:
        """Return the model signal for one metric row; the engine decides whether to emit it."""
        if self._model is None or self._score_threshold is None:
            raise IsolationForestError("Isolation Forest has no trained model. Train or load a model first.")
        row = np.asarray([self.features_from_metrics(traffic_features)], dtype=np.float64)
        if not np.isfinite(row).all():
            raise IsolationForestError("Traffic features must all be finite numbers.")
        try:
            decision = float(self._model.decision_function(row)[0])
            anomaly_score = float(-self._model.score_samples(row)[0])
        except Exception as exc:
            raise IsolationForestError(f"Could not evaluate Isolation Forest features: {exc}") from exc

        is_anomaly = decision < 0
        excess = max(0.0, anomaly_score - self._score_threshold)
        confidence = min(0.99, 0.5 + excess / (4.0 * self._score_scale)) if is_anomaly else None
        severity = "LOW"
        if is_anomaly and confidence is not None:
            severity = self._severity_from_confidence(confidence)
        return {
            "is_anomaly": is_anomaly,
            "anomaly_score": anomaly_score,
            "decision_value": decision,
            "confidence": None if confidence is None else round(confidence, 3),
            "severity": severity,
        }

    def save_model(self, path: Path) -> None:
        """Persist the fitted model and the feature order required to interpret it."""
        if self._model is None or self._score_threshold is None:
            raise IsolationForestError("Cannot save an untrained Isolation Forest.")
        path = path.expanduser()
        try:
            import joblib

            path.parent.mkdir(parents=True, exist_ok=True)
            joblib.dump(
                {
                    "model": self._model,
                    "feature_names": FEATURE_NAMES,
                    "contamination": self.contamination,
                    "minimum_training_samples": self.minimum_training_samples,
                    "random_state": self.random_state,
                    "n_estimators": self.n_estimators,
                    "score_threshold": self._score_threshold,
                    "score_scale": self._score_scale,
                    "training_samples": self.training_samples,
                },
                path,
            )
        except ImportError as exc:
            raise IsolationForestError(
                "joblib is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc
        except OSError as exc:
            raise IsolationForestError(f"Could not save Isolation Forest model to '{path}': {exc}") from exc
        LOGGER.info("Saved Isolation Forest model to %s", path)

    @classmethod
    def load_model(cls, path: Path) -> "IsolationForestDetector":
        """Load a previously saved model. Only load files from trusted sources."""
        path = path.expanduser()
        if not path.is_file():
            raise IsolationForestError(f"Isolation Forest model was not found: {path}")
        try:
            import joblib

            payload = joblib.load(path)
        except ImportError as exc:
            raise IsolationForestError(
                "joblib is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc
        except Exception as exc:
            raise IsolationForestError(f"Could not load Isolation Forest model '{path}': {exc}") from exc

        required_metadata = {
            "model",
            "feature_names",
            "contamination",
            "minimum_training_samples",
            "random_state",
            "n_estimators",
            "score_threshold",
            "score_scale",
        }
        if not isinstance(payload, dict) or not required_metadata.issubset(payload):
            raise IsolationForestError("Model file is missing required Isolation Forest metadata.")
        if tuple(payload.get("feature_names", ())) != FEATURE_NAMES:
            raise IsolationForestError("Model metadata is invalid or its feature layout does not match this project.")
        model = payload.get("model")
        threshold = payload.get("score_threshold")
        scale = payload.get("score_scale")
        if (
            model is None
            or not hasattr(model, "decision_function")
            or not hasattr(model, "n_features_in_")
            or model.n_features_in_ != len(FEATURE_NAMES)
            or isinstance(threshold, bool)
            or not isinstance(threshold, (int, float))
            or not math.isfinite(float(threshold))
            or isinstance(scale, bool)
            or not isinstance(scale, (int, float))
            or not math.isfinite(float(scale))
            or float(scale) <= 0
        ):
            raise IsolationForestError("Model file does not contain a valid trained Isolation Forest.")

        try:
            detector = cls(
                contamination=float(payload["contamination"]),
                minimum_training_samples=int(payload["minimum_training_samples"]),
                random_state=int(payload["random_state"]),
                n_estimators=int(payload["n_estimators"]),
            )
        except (TypeError, ValueError, KeyError) as exc:
            raise IsolationForestError("Model file has invalid Isolation Forest metadata.") from exc
        detector._model = model
        detector._score_threshold = float(threshold)
        detector._score_scale = max(float(scale), 1e-6)
        detector.training_samples = int(payload.get("training_samples", 0))
        LOGGER.info("Loaded Isolation Forest model from %s", path)
        return detector

    @staticmethod
    def features_from_metrics(metrics: Mapping[str, Any]) -> list[float]:
        """Extract a stable five-feature vector, preferring active over cumulative count."""
        vehicle_count = metrics.get("active_vehicle_count", metrics.get("vehicle_count"))
        values = (
            vehicle_count,
            metrics.get("average_speed"),
            metrics.get("density"),
            metrics.get("flow_rate"),
            metrics.get("stopped_vehicle_count"),
        )
        converted: list[float] = []
        for feature_name, value in zip(FEATURE_NAMES, values):
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
                raise IsolationForestError(
                    f"Traffic feature '{feature_name}' is missing or non-numeric in historical metrics."
                )
            converted.append(float(value))
        return converted

    @staticmethod
    def _severity_from_confidence(confidence: float) -> str:
        if confidence < 0.6:
            return "LOW"
        if confidence < 0.72:
            return "MEDIUM"
        if confidence < 0.87:
            return "HIGH"
        return "CRITICAL"
