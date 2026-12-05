from __future__ import annotations

import json
from pathlib import Path

import pytest

from ai.detection import real_world_catalog


def _write_catalog(tmp_path: Path, path: str = "videos/road.mp4") -> None:
    (tmp_path / "videos").mkdir(exist_ok=True)
    (tmp_path / "videos" / "road.mp4").write_bytes(b"mp4-test-content")
    (tmp_path / "catalog.json").write_text(json.dumps({"videos": [{"id": "road", "path": path}]}), encoding="utf-8")


def test_catalog_only_exposes_manifest_files_and_builds_video_url(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _write_catalog(tmp_path)
    monkeypatch.setattr(real_world_catalog, "REAL_WORLD_DATA_DIR", tmp_path)
    monkeypatch.setattr(real_world_catalog, "CATALOG_PATH", tmp_path / "catalog.json")

    entries = real_world_catalog.load_catalog()
    assert entries[0]["available"] is True
    assert entries[0]["video_url"] == "/api/real-world-videos/road/video"
    video_path, metadata = real_world_catalog.resolve_catalog_video("road")
    assert video_path.name == "road.mp4"
    assert metadata["id"] == "road"


def test_catalog_rejects_paths_outside_the_data_folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _write_catalog(tmp_path, "../outside.mp4")
    monkeypatch.setattr(real_world_catalog, "REAL_WORLD_DATA_DIR", tmp_path)
    monkeypatch.setattr(real_world_catalog, "CATALOG_PATH", tmp_path / "catalog.json")

    with pytest.raises(real_world_catalog.CatalogError):
        real_world_catalog.load_catalog()
