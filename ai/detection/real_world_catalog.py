"""Safe access to the explicitly attributed real-world video test catalog."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[2]
REAL_WORLD_DATA_DIR = PROJECT_ROOT / "data" / "real-world-traffic"
CATALOG_PATH = REAL_WORLD_DATA_DIR / "catalog.json"


class CatalogError(ValueError):
    """The catalog is missing or contains invalid video metadata."""


def load_catalog() -> list[dict[str, Any]]:
    """Load attributed videos and mark files that are available on this checkout."""
    try:
        raw = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise CatalogError(f"Could not read the real-world video catalog: {exc}") from exc
    if not isinstance(raw, dict) or not isinstance(raw.get("videos"), list):
        raise CatalogError("The real-world video catalog must contain a videos list.")

    catalog: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    data_root = REAL_WORLD_DATA_DIR.resolve()
    for entry in raw["videos"]:
        if not isinstance(entry, dict):
            raise CatalogError("Each real-world video entry must be an object.")
        video_id = entry.get("id")
        relative_path = entry.get("path")
        if not isinstance(video_id, str) or not video_id or video_id in seen_ids:
            raise CatalogError("Real-world video IDs must be unique non-empty strings.")
        if not isinstance(relative_path, str) or not relative_path:
            raise CatalogError(f"Real-world video '{video_id}' has no path.")
        path = (data_root / relative_path).resolve()
        if data_root not in path.parents or path.suffix.lower() not in {".mp4", ".webm"}:
            raise CatalogError(f"Real-world video '{video_id}' must be MP4 or WebM inside the dataset folder.")
        seen_ids.add(video_id)
        catalog.append({
            **entry,
            "available": path.is_file(),
            "video_url": f"/api/real-world-videos/{video_id}/video" if path.is_file() else None,
        })
    return catalog


def resolve_catalog_video(video_id: str) -> tuple[Path, dict[str, Any]]:
    """Resolve only a manifest-listed MP4, preventing arbitrary file access."""
    for entry in load_catalog():
        if entry["id"] != video_id:
            continue
        path = (REAL_WORLD_DATA_DIR.resolve() / entry["path"]).resolve()
        if not entry["available"] or not path.is_file():
            raise FileNotFoundError(f"Real-world test video '{video_id}' is not present in data/real-world-traffic.")
        return path, entry
    raise FileNotFoundError(f"Real-world test video '{video_id}' is not listed in the catalog.")
