from __future__ import annotations

import sys
import unittest
from contextlib import AbstractContextManager
from types import ModuleType, SimpleNamespace
from unittest.mock import patch

import numpy as np

from ai.detection.config import load_config
from ai.detection.detector import VehicleDetector


class _Boxes:
    xyxy = SimpleNamespace(tolist=lambda: [])
    cls = SimpleNamespace(tolist=lambda: [])
    conf = SimpleNamespace(tolist=lambda: [])

    def cpu(self):
        return self

    def numpy(self):
        return self


class _Model:
    names = {2: "car", 3: "motorcycle", 5: "bus", 7: "truck"}
    predictor = None

    def __init__(self) -> None:
        self.predict_calls = []

    def predict(self, **options):
        self.predict_calls.append(options)
        return [SimpleNamespace(boxes=_Boxes())]


class _Context(AbstractContextManager):
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


def _runtime(cuda_available: bool) -> tuple[ModuleType, ModuleType, list[str], list[_Model], ModuleType]:
    loaded: list[str] = []
    models: list[_Model] = []

    def fake_yolo(model_path: str):
        loaded.append(model_path)
        model = _Model()
        models.append(model)
        return model

    ultralytics = ModuleType("ultralytics")
    ultralytics.YOLO = fake_yolo
    ultralytics_cfg = ModuleType("ultralytics.cfg")
    ultralytics_cfg.DEFAULT_CFG_DICT = {"quantize": None}

    class FakeCuda:
        @staticmethod
        def is_available():
            return cuda_available

        @staticmethod
        def get_device_properties(_index):
            return SimpleNamespace(name="Mock RTX 5060")

        @staticmethod
        def synchronize(_index=0):
            return None

        @staticmethod
        def mem_get_info(_index=0):
            return (6 * 1024**3, 8 * 1024**3)

        @staticmethod
        def memory_allocated(_index=0):
            return 512 * 1024**2

        @staticmethod
        def memory_reserved(_index=0):
            return 1024 * 1024**2

    class FakeTensor:
        def add_(self, _value):
            return self

    torch = ModuleType("torch")
    torch.cuda = FakeCuda
    torch.ones = lambda *_args, **_kwargs: FakeTensor()
    torch.inference_mode = lambda: _Context()
    return ultralytics, torch, loaded, models, ultralytics_cfg


class DetectorRuntimeProfileTest(unittest.TestCase):
    def setUp(self) -> None:
        self.config = load_config(__import__("pathlib").Path("config/config.yaml"))

    def _settings(self, model: str, *, device: str, precision: str):
        from dataclasses import replace

        return replace(self.config.detection, model_path=model, inference_device=device, precision=precision)

    def test_yolo11n_and_yolo11s_are_selected_once_and_cached_per_detector(self) -> None:
        ultra, torch, loaded, models, ultralytics_cfg = _runtime(cuda_available=False)
        with patch.dict(sys.modules, {"ultralytics": ultra, "ultralytics.cfg": ultralytics_cfg, "torch": torch}):
            n_model = VehicleDetector(self._settings("yolo11n.pt", device="cpu", precision="fp32"))
            s_model = VehicleDetector(self._settings("yolo11s.pt", device="cpu", precision="fp32"))
            n_model.warmup()
            n_model.detect_frame(np.zeros((24, 32, 3), dtype=np.uint8))
            n_model.detect_frame(np.zeros((24, 32, 3), dtype=np.uint8))

        self.assertEqual(loaded, ["yolo11n.pt", "yolo11s.pt"])
        self.assertEqual(len(models[0].predict_calls), 3)
        self.assertEqual(n_model.model_load_ms >= 0, True)
        self.assertEqual(s_model.settings.model_path, "yolo11s.pt")

    def test_cuda_fp16_and_fp32_options_are_applied_and_cpu_fallback_is_reported(self) -> None:
        ultra, cuda_torch, _loaded, models, ultralytics_cfg = _runtime(cuda_available=True)
        with patch.dict(sys.modules, {"ultralytics": ultra, "ultralytics.cfg": ultralytics_cfg, "torch": cuda_torch}):
            fp16_detector = VehicleDetector(self._settings("yolo11n.pt", device="cuda", precision="fp16"))
            fp16_detector.warmup()
            fp32_detector = VehicleDetector(self._settings("yolo11s.pt", device="cuda", precision="fp32"))
            fp32_detector.warmup()
        self.assertEqual(fp16_detector.device, 0)
        self.assertEqual(fp16_detector.precision, "FP16")
        self.assertEqual(models[0].predict_calls[-1]["quantize"], 16)
        self.assertEqual(fp32_detector.precision, "FP32")
        self.assertNotIn("half", models[1].predict_calls[-1])

        ultra, cpu_torch, _loaded, _models, ultralytics_cfg = _runtime(cuda_available=False)
        with patch.dict(sys.modules, {"ultralytics": ultra, "ultralytics.cfg": ultralytics_cfg, "torch": cpu_torch}):
            fallback = VehicleDetector(self._settings("yolo11s.pt", device="auto", precision="fp16"))
            fallback.warmup()
        self.assertEqual(fallback.device, "cpu")
        self.assertEqual(fallback.precision, "FP32")
        self.assertEqual(fallback.device_label, "CPU FALLBACK")


if __name__ == "__main__":
    unittest.main()
