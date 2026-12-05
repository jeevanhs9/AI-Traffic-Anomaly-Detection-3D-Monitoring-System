"""Create a human-labeling package from genuine traffic video frames.

The generated COCO template intentionally has no annotations. Model predictions
must never be copied into it and treated as ground truth.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import cv2

from .errors import PipelineError
from .real_world_catalog import load_catalog


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_VIDEOS = (
    PROJECT_ROOT / "data/real-world-traffic/videos/Sc10_Traffic_roundabout_static_camera.mp4",
    PROJECT_ROOT / "data/real-world-traffic/videos/Sc4_Road_traffic.mp4",
    PROJECT_ROOT / "data/real-world-traffic/videos/Sc1_Dynamic_road_traffic.mp4",
    PROJECT_ROOT / "data/real-world-traffic/videos/Traffic_on_bridge_at_night_25fps.mp4",
)
COCO_CATEGORIES = [
    {"id": 1, "name": "car", "supercategory": "vehicle"},
    {"id": 2, "name": "motorcycle", "supercategory": "vehicle"},
    {"id": 3, "name": "bus", "supercategory": "vehicle"},
    {"id": 4, "name": "truck", "supercategory": "vehicle"},
]


def _video_split(video_name: str, index: int, total: int) -> str:
    """Assign whole source videos to splits, never individual frames at random."""
    if total < 2:
        return "evaluation"
    return "training" if index < max(1, total // 2) else "evaluation"


def _attribution_by_filename() -> dict[str, dict[str, Any]]:
    try:
        entries = load_catalog()
    except Exception:
        return {}
    return {Path(str(item.get("path", ""))).name.lower(): item for item in entries}


def create_annotation_package(
    video_paths: list[Path],
    output_dir: Path,
    *,
    samples_per_video: int = 5,
) -> dict[str, Any]:
    """Extract representative source frames and write an empty COCO template."""
    if not video_paths:
        raise PipelineError("Provide at least one source traffic video for annotation sampling.")
    if samples_per_video < 1 or samples_per_video > 100:
        raise PipelineError("samples_per_video must be between 1 and 100.")

    output_dir.mkdir(parents=True, exist_ok=True)
    image_dir = output_dir / "images"
    image_dir.mkdir(parents=True, exist_ok=True)
    attributions = _attribution_by_filename()
    images: list[dict[str, Any]] = []
    video_metadata: list[dict[str, Any]] = []
    coco_licenses: dict[tuple[str, str], dict[str, Any]] = {}
    image_id = 1

    for video_index, source in enumerate(video_paths):
        path = source.expanduser().resolve()
        if not path.is_file():
            raise PipelineError(f"Annotation source video does not exist: {path}")
        attribution = attributions.get(path.name.lower(), {})
        license_name = str(attribution.get("license") or "")
        license_url = str(attribution.get("license_url") or "")
        license_id = None
        if license_name and license_url:
            license_key = (license_name, license_url)
            if license_key not in coco_licenses:
                coco_licenses[license_key] = {
                    "id": len(coco_licenses) + 1,
                    "name": license_name,
                    "url": license_url,
                }
            license_id = coco_licenses[license_key]["id"]
        capture = cv2.VideoCapture(str(path))
        if not capture.isOpened():
            capture.release()
            raise PipelineError(f"OpenCV could not open annotation source video: {path}")
        try:
            frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
            if frame_count < 1:
                raise PipelineError(f"Video has no readable frame count: {path.name}")
            positions = sorted({
                round((frame_count - 1) * fraction)
                for fraction in (
                    [0.0] if samples_per_video == 1
                    else [index / (samples_per_video - 1) for index in range(samples_per_video)]
                )
            })
            saved = 0
            for frame_index in positions:
                capture.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
                ok, frame = capture.read()
                if not ok or frame is None or frame.size == 0:
                    continue
                sample_name = f"{path.stem}_frame_{frame_index + 1:06d}.jpg"
                if not cv2.imwrite(str(image_dir / sample_name), frame):
                    raise PipelineError(f"Could not save annotation sample frame: {sample_name}")
                frame_height, frame_width = frame.shape[:2]
                images.append({
                    "id": image_id,
                    "file_name": f"images/{sample_name}",
                    "width": frame_width or width,
                    "height": frame_height or height,
                    "video_id": path.stem,
                    "frame_number": frame_index + 1,
                    "split": _video_split(path.name, video_index, len(video_paths)),
                    **({"license": license_id} if license_id is not None else {}),
                })
                image_id += 1
                saved += 1
            if saved == 0:
                raise PipelineError(f"No sample frames could be decoded from: {path.name}")
        finally:
            capture.release()
        video_metadata.append({
            "file_name": path.name,
            "split": _video_split(path.name, video_index, len(video_paths)),
            "source_url": attribution.get("source_url"),
            "license": attribution.get("license", "User-provided; confirm permission before publication."),
            "attribution": attribution.get("attribution"),
        })

    coco = {
        "info": {
            "description": "Human ground-truth template for traffic vehicle detection; annotations intentionally empty.",
            "version": "1.0",
            "ground_truth_status": "UNANNOTATED_TEMPLATE",
            "source_videos": video_metadata,
        },
        "licenses": list(sorted(coco_licenses.values(), key=lambda item: item["id"])),
        "images": images,
        "annotations": [],
        "categories": COCO_CATEGORIES,
    }
    (output_dir / "coco_template.json").write_text(json.dumps(coco, indent=2), encoding="utf-8")
    guide = """# Manual traffic frame annotation guide

`coco_template.json` is an empty COCO detection template. Its images are real sampled source frames; **there are no labels yet**. Do not copy YOLO output into the annotation list as ground truth.

## Classes and boxes

Annotate every clearly visible car, motorcycle, bus, and truck with one tight axis-aligned bounding box. Use COCO `[x, y, width, height]` pixel coordinates from the top-left. Set `area` to box area, `iscrowd` to `0`, and `category_id` to 1 (car), 2 (motorcycle), 3 (bus), or 4 (truck). Record partially occluded vehicles when the visible identity/class is unambiguous; omit ambiguous or non-target objects and note the rule consistently.

## Split and evaluation

The template assigns entire source videos to `training` or `evaluation` in `images[].split`; keep all frames from a source video in one split to prevent frame leakage. With four sources, the first half are training and the second half are evaluation. For only one source video, this template marks it evaluation-only; collect separate source videos before claiming generalization. Keep the evaluation annotations sealed while tuning model or confidence settings.

After annotations are independently reviewed, preserve the annotator, date, source license, and review notes in a separate audit record. Calculate precision, recall, F1, and COCO mAP only from reviewed evaluation labels and report the image/object sample sizes and matching thresholds.
"""
    (output_dir / "ANNOTATION_GUIDE.md").write_text(guide, encoding="utf-8")
    return {"images": len(images), "videos": video_metadata, "annotation_count": 0}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create an empty COCO human-annotation template from source videos.")
    parser.add_argument("--videos", nargs="+", type=Path, default=list(DEFAULT_VIDEOS))
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--samples-per-video", type=int, default=5)
    args = parser.parse_args(argv)
    try:
        result = create_annotation_package(args.videos, args.output, samples_per_video=args.samples_per_video)
    except (OSError, PipelineError, ValueError) as exc:
        parser.exit(1, f"Annotation package creation failed: {exc}\n")
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
