"""Inference-only endpoint for rate-limited browser camera frames."""

from __future__ import annotations

import logging
import mimetypes
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse

from ai.detection.errors import PipelineError
from ai.detection.live_frame_processor import live_frame_processor
from ai.detection.real_world_catalog import CatalogError, load_catalog, resolve_catalog_video


LOGGER = logging.getLogger(__name__)
router = APIRouter()
MAX_FRAME_BYTES = 8 * 1024 * 1024


@router.get("/api/real-world-videos")
async def real_world_video_catalog() -> dict:
    """List only manifest-attributed test videos; demo clips are never included."""
    try:
        return {"videos": load_catalog()}
    except CatalogError as exc:
        LOGGER.error("Real-world video catalog is invalid: %s", exc)
        raise HTTPException(status_code=500, detail="The real-world video catalog could not be loaded.") from exc


@router.get("/api/real-world-videos/{video_id}/video")
async def serve_real_world_test_video(video_id: str) -> FileResponse:
    """Stream a catalog-listed MP4 from the dedicated test folder."""
    try:
        path, _ = resolve_catalog_video(video_id)
    except (CatalogError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail="The requested real-world test video is unavailable.") from exc
    media_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type, filename=path.name, headers={"Cache-Control": "public, max-age=3600"})


@router.get("/ai/health")
async def ai_health() -> dict:
    """Initialize once and report actual model classes, device, and tracker readiness."""
    try:
        return await run_in_threadpool(live_frame_processor.prepare)
    except PipelineError as exc:
        LOGGER.warning("AI pipeline is not ready: %s", exc)
        return JSONResponse(
            status_code=503,
            content={
                "status": "unavailable",
                "model_loaded": live_frame_processor.model_loaded,
                "tracker": "ByteTrack",
                "tracker_ready": False,
                "ambulance_detection_supported": False,
                "detail": str(exc),
            },
        )


@router.get("/api/compliance/camera-profiles")
async def compliance_camera_profiles() -> dict:
    """List explicitly enabled, calibrated camera road/lane profiles."""
    try:
        return await run_in_threadpool(live_frame_processor.camera_compliance_profiles)
    except PipelineError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.delete("/api/detection/sessions/{session_id}")
async def close_detection_session(session_id: UUID) -> dict[str, bool]:
    """Explicitly discard state for an ended upload or webcam session."""
    closed = await run_in_threadpool(live_frame_processor.close_session, str(session_id))
    return {"closed": closed}


@router.post("/api/detection/frame")
async def detect_browser_frame(
    request: Request,
    # 0 is an ephemeral identifier reserved for isolated validation sessions.
    camera_id: int = Query(ge=0),
    session_id: UUID = Query(),
    frame_number: int = Query(ge=1),
    frame_rate: float = Query(default=5.0, ge=1.0, le=15.0),
    video_time_seconds: float | None = Query(default=None, ge=0),
    profile_id: str | None = Query(default=None, min_length=1, max_length=120),
    source: Literal["uploaded_video", "webcam", "webcam_validation", "live_camera", "real_world_video_test"] = Query(default="live_camera"),
    source_name: str | None = Query(default=None, max_length=255),
    source_width: int | None = Query(default=None, ge=2, le=100_000),
    source_height: int | None = Query(default=None, ge=2, le=100_000),
    source_duration_seconds: float | None = Query(default=None, ge=0),
) -> dict:
    """Run the configured YOLO + ByteTrack + analytics pipeline on one JPEG."""
    if camera_id == 0 and source not in {"real_world_video_test", "webcam_validation"}:
        raise HTTPException(status_code=422, detail="Camera ID 0 is reserved for isolated webcam or real-world video test sessions.")
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "image/jpeg":
        raise HTTPException(status_code=415, detail="Frame requests must use image/jpeg content type.")

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_FRAME_BYTES:
            raise HTTPException(status_code=413, detail="The frame exceeds the 8 MiB limit.")
        body.extend(chunk)
    jpeg = bytes(body)
    if len(jpeg) < 4 or not jpeg.startswith(b"\xff\xd8") or not jpeg.endswith(b"\xff\xd9"):
        raise HTTPException(status_code=422, detail="The request body is not a complete JPEG frame.")

    try:
        result = await run_in_threadpool(
            live_frame_processor.process_jpeg,
            jpeg,
            session_id=str(session_id),
            frame_number=frame_number,
            frame_rate=frame_rate,
            video_time_seconds=video_time_seconds,
            profile_id=profile_id,
            source=source,
            source_name=source_name,
            source_width=source_width,
            source_height=source_height,
            source_duration_seconds=source_duration_seconds,
        )
    except PipelineError as exc:
        message = str(exc)
        LOGGER.warning("Browser frame inference unavailable: %s", message)
        status = 422 if "could not be decoded" in message.lower() or "too small" in message.lower() else 503
        raise HTTPException(status_code=status, detail=message) from exc
    except Exception as exc:
        LOGGER.exception("Unexpected browser frame inference failure")
        raise HTTPException(status_code=500, detail="The AI frame processor failed unexpectedly.") from exc

    return {"camera_id": camera_id, **result}
