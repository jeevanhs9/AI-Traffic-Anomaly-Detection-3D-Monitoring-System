"""Reusable pretrained YOLO detector returning structured vehicle results."""

from __future__ import annotations

import logging
import time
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


def _all_class_names(names: Any) -> dict[int, str]:
    """Normalize model.names without assuming COCO class indices."""
    if isinstance(names, dict):
        entries = names.items()
    elif isinstance(names, (list, tuple)):
        entries = enumerate(names)
    else:
        raise PipelineError("The selected YOLO model does not expose a supported class-name list.")
    return {int(class_id): str(name).strip() for class_id, name in entries}


class VehicleDetector:
    """Load a YOLO model once and detect configured vehicle classes per frame."""

    def __init__(self, settings: DetectionSettings) -> None:
        self.settings = settings
        try:
            from ultralytics import YOLO
            import torch
            try:
                from ultralytics.cfg import DEFAULT_CFG_DICT

                self._supports_quantize_option = "quantize" in DEFAULT_CFG_DICT
            except (ImportError, TypeError):
                # Older supported Ultralytics releases expose only the deprecated
                # `half` prediction option; retain compatibility with those releases.
                self._supports_quantize_option = False
        except ImportError as exc:
            raise PipelineError(
                "Ultralytics is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc

        try:
            model_load_started = time.perf_counter()
            self.model = YOLO(settings.model_path)
            self.model_load_ms = (time.perf_counter() - model_load_started) * 1000
        except Exception as exc:
            raise PipelineError(
                f"YOLO MODEL NOT FOUND OR FAILED TO LOAD ('{settings.model_path}'): {exc}. "
                "Check the model name or file, network access for the first pretrained-weight download, and installed dependencies."
            ) from exc

        self._torch = torch
        self.device: int | str = "cpu"
        self.device_label = "CPU"
        self.gpu_name: str | None = None
        self.use_half_precision = False
        self.precision = "FP32"
        self._cuda_verified = False
        if settings.inference_device != "cpu":
            self._select_cuda_device(torch)
        else:
            LOGGER.info("CPU inference explicitly selected by detection.device=cpu.")
        self._warmup_ms: float | None = None

        self.model_names = _all_class_names(getattr(self.model, "names", None))
        self.class_names = _class_name_mapping(self.model_names, settings.vehicle_classes)
        self.class_ids = sorted(self.class_names)
        LOGGER.info(
            "Loaded YOLO model %s; requested device=%s, selected device=%s, precision=%s (imgsz=%d); "
            "model.names=%s; selected vehicle classes=%s (confidence=%.2f, IoU=%.2f)",
            settings.model_path,
            settings.inference_device,
            self.device_label,
            self.precision,
            settings.image_size,
            self.model_names,
            ", ".join(f"{class_id}:{name}" for class_id, name in self.class_names.items()),
            settings.confidence_threshold,
            settings.iou_threshold,
        )

    def _select_cuda_device(self, torch: Any) -> None:
        """Verify CUDA can execute a synchronized operation before selecting GPU inference."""
        try:
            if not torch.cuda.is_available():
                raise RuntimeError("PyTorch reports CUDA unavailable.")
            properties = torch.cuda.get_device_properties(0)
            probe = torch.ones((1,), device="cuda:0")
            probe.add_(1)
            torch.cuda.synchronize(0)
            self.device = 0
            self.gpu_name = str(properties.name)
            self.device_label = f"{self.gpu_name} (CUDA)"
            self._cuda_verified = True
            if self.settings.precision == "fp32":
                self.precision = "FP32"
            else:
                self.precision = "FP16"
                self.use_half_precision = True
        except Exception as exc:
            self.device = "cpu"
            self.device_label = "CPU FALLBACK"
            self.gpu_name = None
            self._cuda_verified = False
            self.use_half_precision = False
            self.precision = "FP32"
            LOGGER.warning("CUDA is unavailable or failed runtime verification; selecting CPU: %s", exc)

    @property
    def warmup_ms(self) -> float | None:
        return self._warmup_ms

    def warmup(self) -> float:
        """Run one discarded pass so the first user frame avoids cold-start work."""
        if self._warmup_ms is not None:
            return self._warmup_ms
        try:
            import numpy as np

            # This blank frame initializes the model runtime. Its output is discarded;
            # it is never returned as a detection or sent to analytics.
            warmup_frame = np.zeros((self.settings.image_size, self.settings.image_size, 3), dtype=np.uint8)
            attempts = []
            if self._cuda_verified and self.use_half_precision:
                attempts.append((0, True, "FP16"))
            if self._cuda_verified:
                attempts.append((0, False, "FP32"))
            attempts.append(("cpu", False, "FP32"))
            last_error: Exception | None = None
            for device, half, precision in attempts:
                self.device = device
                self.use_half_precision = half
                self.precision = precision
                if device == "cpu":
                    self.device_label = "CPU" if self.settings.inference_device == "cpu" else "CPU FALLBACK"
                    self.gpu_name = None
                    self._cuda_verified = False
                    self._reset_predictor()
                options = self._prediction_options(warmup_frame)
                started = time.perf_counter()
                try:
                    self._run_prediction(options)
                    if device != "cpu":
                        self._torch.cuda.synchronize(0)
                    self._warmup_ms = (time.perf_counter() - started) * 1000
                    LOGGER.info(
                        "AI STARTUP | GPU: %s | VRAM: %s | AI DEVICE: %s | YOLO MODEL: %s | "
                        "TRACKER: ByteTrack | PRECISION: %s",
                        self.gpu_name or "unavailable",
                        self._format_vram(),
                        "CUDA" if device != "cpu" else self.device_label,
                        self.settings.model_path,
                        self.precision,
                    )
                    LOGGER.info("YOLO warm-up completed in %.2f ms on %s", self._warmup_ms, self.device_label)
                    return self._warmup_ms
                except Exception as exc:
                    last_error = exc
                    LOGGER.warning("YOLO warm-up failed on %s %s: %s", device, precision, exc)
                    self._reset_predictor()
                    if device == "cpu":
                        break
            raise PipelineError(f"YOLO warm-up failed on CUDA and CPU: {last_error}")
        except PipelineError:
            raise
        except Exception as exc:
            raise PipelineError(f"YOLO warm-up failed: {exc}") from exc

    def _prediction_options(self, frame: Any) -> dict[str, Any]:
        options: dict[str, Any] = {
            "source": frame,
            "classes": self.class_ids,
            "conf": self.settings.confidence_threshold,
            "iou": self.settings.iou_threshold,
            "imgsz": self.settings.image_size,
            "max_det": self.settings.max_detections,
            "device": self.device,
            "verbose": False,
        }
        if self.use_half_precision and self.device != "cpu":
            if getattr(self, "_supports_quantize_option", False):
                options["quantize"] = 16
            else:
                options["half"] = True
        return options

    def _run_prediction(self, options: dict[str, Any]) -> Any:
        with self._torch.inference_mode():
            return self.model.predict(**options)

    def _reset_predictor(self) -> None:
        """Force Ultralytics to rebuild its backend when switching device."""
        if hasattr(self.model, "predictor"):
            self.model.predictor = None

    def _switch_to_cpu(self, reason: Exception) -> None:
        LOGGER.warning("CUDA inference failed; switching the shared detector to CPU: %s", reason)
        self.device = "cpu"
        self.device_label = "CPU FALLBACK"
        self.gpu_name = None
        self._cuda_verified = False
        self.use_half_precision = False
        self.precision = "FP32"
        self._reset_predictor()
        try:
            import numpy as np

            blank = np.zeros((self.settings.image_size, self.settings.image_size, 3), dtype=np.uint8)
            self._run_prediction(self._prediction_options(blank))
        except Exception as exc:
            raise PipelineError(f"CUDA failed ({reason}) and CPU fallback warm-up failed: {exc}") from exc

    def gpu_memory_status(self) -> dict[str, int] | None:
        """Return actual PyTorch CUDA memory values, or None when this process uses CPU."""
        if self.device == "cpu" or not self._cuda_verified:
            return None
        try:
            free_bytes, total_bytes = self._torch.cuda.mem_get_info(0)
            return {
                "total_mb": round(total_bytes / (1024 * 1024)),
                "used_mb": round((total_bytes - free_bytes) / (1024 * 1024)),
                "process_allocated_mb": round(self._torch.cuda.memory_allocated(0) / (1024 * 1024)),
                "process_reserved_mb": round(self._torch.cuda.memory_reserved(0) / (1024 * 1024)),
            }
        except Exception as exc:
            LOGGER.debug("CUDA memory telemetry is unavailable: %s", exc)
            return None

    def _format_vram(self) -> str:
        memory = self.gpu_memory_status()
        if memory is None:
            return "unavailable"
        return f"{memory['used_mb']} MiB used / {memory['total_mb']} MiB total"

    def detect_frame(
        self,
        frame: Any,
        *,
        confidence_threshold: float | None = None,
        diagnostic: bool = False,
    ) -> DetectionFrame:
        """Return structured detections and YOLO's CPU box batch for the tracker."""
        threshold = self.settings.confidence_threshold if confidence_threshold is None else confidence_threshold
        if isinstance(threshold, bool) or not isinstance(threshold, (float, int)) or not 0 <= threshold <= 1:
            raise PipelineError("YOLO confidence threshold must be between 0 and 1.")
        shape = getattr(frame, "shape", None)
        if shape is None or len(shape) != 3 or shape[2] != 3 or shape[0] < 2 or shape[1] < 2:
            raise PipelineError("YOLO input must be a non-empty OpenCV BGR image with shape (height, width, 3).")

        try:
            options = self._prediction_options(frame)
            options["conf"] = float(threshold)
            results = self._run_prediction(options)
            if self.device != "cpu":
                self._torch.cuda.synchronize(0)
        except Exception as exc:
            if self.device == "cpu":
                raise PipelineError(f"YOLO inference failed: {exc}") from exc
            self._switch_to_cpu(exc)
            try:
                results = self._run_prediction(self._prediction_options(frame))
            except Exception as fallback_exc:
                raise PipelineError(f"YOLO inference failed on CUDA and CPU fallback: {fallback_exc}") from fallback_exc

        if not results:
            raise PipelineError("YOLO returned no result for a video frame.")

        boxes = getattr(results[0], "boxes", None)
        if boxes is None:
            raise PipelineError("YOLO returned a result without bounding boxes.")

        detections: list[dict[str, Any]] = []
        # ByteTrack is CPU based. Transfer the Box object once, then parse the CPU
        # tensors and pass that same NumPy-backed object to ByteTrack.
        cpu_boxes = boxes.cpu()
        tracker_input = cpu_boxes.numpy()
        coordinates_list = cpu_boxes.xyxy.tolist()
        class_ids = cpu_boxes.cls.tolist()
        confidences = cpu_boxes.conf.tolist()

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

        if diagnostic:
            LOGGER.info(
                "YOLO RAW DETECTIONS: %d (configured vehicle classes, confidence >= %.2f)",
                len(detections),
                threshold,
            )
            for index, detection in enumerate(detections, start=1):
                LOGGER.info(
                    "Detection %d: class=%s confidence=%.3f bbox=[%d,%d,%d,%d]",
                    index,
                    detection["class_name"],
                    detection["confidence"],
                    detection["bbox"]["x1"],
                    detection["bbox"]["y1"],
                    detection["bbox"]["x2"],
                    detection["bbox"]["y2"],
                )
        else:
            LOGGER.debug("Frame detections: %d", len(detections))
        return DetectionFrame(
            detections=detections,
            tracker_input=tracker_input,
        )

    def detect(self, frame: Any) -> list[dict[str, Any]]:
        """Return structured detections for callers that do not need tracking."""
        return self.detect_frame(frame).detections
