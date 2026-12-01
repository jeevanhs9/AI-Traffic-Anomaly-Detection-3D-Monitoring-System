"""Inference-only endpoint for rate-limited browser camera frames."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool

from ai.detection.errors import PipelineError
from ai.detection.live_frame_processor import live_frame_processor


LOGGER = logging.getLogger(__name__)
router = APIRouter()
MAX_FRAME_BYTES = 8 * 1024 * 1024


@router.post("/api/detection/frame")
async def detect_browser_frame(
    request: Request,
    camera_id: int = Query(gt=0),
    session_id: UUID = Query(),
    frame_number: int = Query(ge=1),
    frame_rate: float = Query(default=5.0, ge=1.0, le=15.0),
    video_time_seconds: float | None = Query(default=None, ge=0),
) -> dict:
    """Run the configured YOLO + ByteTrack + analytics pipeline on one JPEG."""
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
