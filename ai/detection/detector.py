"""Reusable pretrained YOLO detector returning structured vehicle results."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from .config import DetectionSettings
from .errors import PipelineError


LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class DetectionFrame:
    """Structured detections plus the native box batch used by ByteTrack."""

    detections: list[dict[str, Any]]
    tracker_input: Any


def _class_name_mapping(names: Any, vehicle_classes: tuple[str, ...]) -> dict[int, str]:
    if isinstance(names, dict):
        entries = names.items()
    elif isinstance(names, (list, tuple)):
        entries = enumerate(names)
    else:
        raise PipelineError("The selected YOLO model does not expose a supported class-name list.")

    wanted = set(vehicle_classes)
    mapping = {
        int(class_id): str(name).strip().lower()
        for class_id, name in entries
        if str(name).strip().lower() in wanted
    }
    if not mapping:
        expected = ", ".join(vehicle_classes)
        raise PipelineError(f"The selected YOLO model has none of the configured vehicle classes: {expected}.")
    return mapping


class VehicleDetector:
    """Load a YOLO model once and detect configured vehicle classes per frame."""

    def __init__(self, settings: DetectionSettings) -> None:
        self.settings = settings
        try:
            from ultralytics import YOLO
        except ImportError as exc:
            raise PipelineError(
                "Ultralytics is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc

        try:
            self.model = YOLO(settings.model_path)
        except Exception as exc:
            raise PipelineError(
                f"Could not load YOLO model '{settings.model_path}': {exc}. "
                "Check the model name or file, network access for the first pretrained-weight download, and installed dependencies."
            ) from exc

        self.class_names = _class_name_mapping(getattr(self.model, "names", None), settings.vehicle_classes)
        self.class_ids = sorted(self.class_names)
        LOGGER.info(
            "Loaded YOLO model %s for classes %s (confidence=%.2f, IoU=%.2f)",
            settings.model_path,
            ", ".join(self.class_names.values()),
            settings.confidence_threshold,
            settings.iou_threshold,
        )

    def detect_frame(self, frame: Any) -> DetectionFrame:
        """Return structured detections and YOLO's CPU box batch for the tracker."""
        try:
            results = self.model.predict(
                source=frame,
                classes=self.class_ids,
                conf=self.settings.confidence_threshold,
                iou=self.settings.iou_threshold,
                imgsz=self.settings.image_size,
                max_det=self.settings.max_detections,
                verbose=False,
            )
        except Exception as exc:
            raise PipelineError(f"YOLO inference failed: {exc}") from exc

        if not results:
            raise PipelineError("YOLO returned no result for a video frame.")

        boxes = getattr(results[0], "boxes", None)
        if boxes is None:
            raise PipelineError("YOLO returned a result without bounding boxes.")

        detections: list[dict[str, Any]] = []
        coordinates_list = boxes.xyxy.cpu().tolist()
        class_ids = boxes.cls.cpu().tolist()
        confidences = boxes.conf.cpu().tolist()

        for detection_index, (coordinates, raw_class_id, raw_confidence) in enumerate(
            zip(coordinates_list, class_ids, confidences), start=1
        ):
            class_id = int(raw_class_id)
            class_name = self.class_names.get(class_id)
            if class_name is None:
                continue

            x1, y1, x2, y2 = (int(round(float(value))) for value in coordinates)
            detections.append(
                {
                    "detection_id": f"{self.settings.temporary_id_prefix}-{detection_index:03d}",
                    "class_name": class_name,
                    "confidence": float(raw_confidence),
                    "bbox": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
                }
            )

        LOGGER.debug("Frame detections: %d", len(detections))
        return DetectionFrame(
            detections=detections,
            tracker_input=boxes.cpu().numpy(),
        )

    def detect(self, frame: Any) -> list[dict[str, Any]]:
        """Return structured detections for callers that do not need tracking."""
        return self.detect_frame(frame).detections
