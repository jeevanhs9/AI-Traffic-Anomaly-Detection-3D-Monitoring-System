"""API routes backed by local SQLite for a PostgreSQL-free demonstration."""

from __future__ import annotations

import asyncio
import logging
import os
import sqlite3
from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, WebSocket
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from backend.app.demo_store import demo_store
from backend.app.schemas import (
    AnomalyRead, AnomalyStatus, CameraCreate, CameraRead, FrameIngestInput,
    FrameIngestResponse, Severity, SimulationStartRequest, TrafficMetricRead,
    VehicleRead, VehicleTrackRead, VehicleViolationInput, VehicleViolationRead,
)
from backend.app.simulation_manager import simulation_manager
from backend.app.video_stream import video_stream_hub
from backend.app.websocket_manager import WebSocketManager
from simulation.sumo.scenarios import SCENARIOS


LOGGER = logging.getLogger(__name__)
router = APIRouter()
traffic_websockets = WebSocketManager("traffic-demo")
anomaly_websockets = WebSocketManager("anomalies-demo")


def _check_range(since: datetime | None, until: datetime | None) -> None:
    for field, value in (("since", since), ("until", until)):
        if value is not None and (value.tzinfo is None or value.utcoffset() is None):
            raise HTTPException(status_code=422, detail=f"{field} must include a timezone.")
    if since is not None and until is not None and since >= until:
        raise HTTPException(status_code=422, detail="since must be earlier than until.")


@router.get("/health")
@router.get("/api/health")
def demo_health() -> dict[str, str]:
    """Expose a process and SQLite health check for the local demo profile."""
    try:
        demo_store.initialize()
    except Exception as exc:
        LOGGER.exception("Local demo database is unavailable")
        raise HTTPException(status_code=503, detail="Local demo database could not be opened.") from exc
    return {"status": "ok", "mode": "demo", "database": "sqlite", "simulation": "ready"}


@router.get("/api/system/status")
def demo_system_status() -> dict:
    try:
        demo_store.initialize()
        database = {"status": "ok", "engine": "sqlite"}
    except Exception as exc:
        LOGGER.warning("Local demo database health check failed: %s", exc)
        database = {"status": "unavailable", "engine": "sqlite"}
    return {
        "api": "ok",
        "mode": "demo",
        "database": database,
        "sumo": simulation_manager.prerequisites(),
        "simulation": {"status": "READY", "mode": "LOCAL_DEMO", "simulated_data": True},
    }


@router.get("/api/cameras", response_model=list[CameraRead])
def cameras() -> list[dict]:
    return demo_store.cameras()


@router.post("/api/cameras", response_model=CameraRead, status_code=201)
def create_camera(payload: CameraCreate) -> dict:
    try:
        return demo_store.create_camera(payload.model_dump())
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="A camera with this name already exists.") from exc


@router.post("/api/cameras/{camera_id}/stream/frame", status_code=202)
async def ingest_camera_frame(camera_id: int, request: Request) -> dict[str, bool | int]:
    if camera_id <= 0:
        raise HTTPException(status_code=422, detail="camera_id must be a positive integer.")
    if await run_in_threadpool(demo_store.camera, camera_id) is None:
        raise HTTPException(status_code=404, detail="Camera was not found.")
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "image/jpeg":
        raise HTTPException(status_code=415, detail="The video frame must use image/jpeg content type.")
    buffer = bytearray()
    async for chunk in request.stream():
        if len(buffer) + len(chunk) > 8 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="The video frame exceeds the 8 MiB limit.")
        buffer.extend(chunk)
    frame = bytes(buffer)
    if len(frame) < 4 or not frame.startswith(b"\xff\xd8") or not frame.endswith(b"\xff\xd9"):
        raise HTTPException(status_code=422, detail="The request body is not a complete JPEG frame.")
    video_stream_hub.publish(camera_id, frame)
    return {"accepted": True, "camera_id": camera_id}


@router.get("/api/cameras/{camera_id}/stream.mjpg")
def stream_camera(camera_id: int, request: Request) -> StreamingResponse:
    if camera_id <= 0:
        raise HTTPException(status_code=422, detail="camera_id must be a positive integer.")
    if demo_store.camera(camera_id) is None:
        raise HTTPException(status_code=404, detail="Camera was not found.")

    async def frames():
        subscriber = video_stream_hub.subscribe(camera_id, asyncio.get_running_loop())
        try:
            while True:
                try:
                    frame = await asyncio.wait_for(subscriber.queue.get(), timeout=15)
                except TimeoutError:
                    if await request.is_disconnected():
                        break
                    continue
                yield (
                    b"--frame\r\nContent-Type: image/jpeg\r\n"
                    + f"Content-Length: {len(frame)}\r\n\r\n".encode("ascii")
                    + frame + b"\r\n"
                )
        finally:
            video_stream_hub.unsubscribe(camera_id, subscriber)

    return StreamingResponse(
        frames(), media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate", "X-Accel-Buffering": "no"},
    )


@router.get("/api/vehicles", response_model=list[VehicleRead])
def vehicles(
    camera_id: int | None = Query(default=None, gt=0), limit: int = Query(default=500, ge=1, le=2000),
) -> list[dict]:
    return demo_store.vehicles(camera_id, limit)


@router.get("/api/violations", response_model=list[VehicleViolationRead])
def vehicle_violations(
    camera_id: int | None = Query(default=None, gt=0),
    limit: int = Query(default=500, ge=1, le=2000),
) -> list[dict]:
    return demo_store.violations(camera_id, limit)


@router.post("/api/violations", response_model=VehicleViolationRead)
def create_vehicle_violation(payload: VehicleViolationInput) -> dict:
    try:
        return demo_store.create_violation(payload.model_dump())
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=422, detail="Violation could not be stored against the selected camera.") from exc


@router.get("/api/vehicles/{vehicle_id}/tracks", response_model=list[VehicleTrackRead])
def vehicle_tracks(
    vehicle_id: int, since: datetime | None = None, until: datetime | None = None,
    limit: int = Query(default=1000, ge=1, le=5000),
) -> list[dict]:
    _check_range(since, until)
    return demo_store.tracks(vehicle_id, since, until, limit)


@router.get("/api/traffic/current", response_model=list[TrafficMetricRead])
def current_traffic() -> list[dict]:
    return demo_store.current_metrics()


@router.get("/api/traffic/history", response_model=list[TrafficMetricRead])
def traffic_history(
    camera_id: int | None = Query(default=None, gt=0), since: datetime | None = None,
    until: datetime | None = None, limit: int = Query(default=500, ge=1, le=5000),
) -> list[dict]:
    _check_range(since, until)
    return demo_store.metrics(camera_id, since, until, limit)


@router.get("/api/anomalies", response_model=list[AnomalyRead])
def anomalies(
    camera_id: int | None = Query(default=None, gt=0), severity: Severity | None = None,
    status: AnomalyStatus | None = None, since: datetime | None = None,
    until: datetime | None = None, limit: int = Query(default=500, ge=1, le=2000),
) -> list[dict]:
    _check_range(since, until)
    return demo_store.anomalies(camera_id, severity, status, since, until, limit)


@router.get("/api/anomalies/{anomaly_id}", response_model=AnomalyRead)
def anomaly(anomaly_id: int) -> dict:
    row = demo_store.anomaly(anomaly_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Anomaly event was not found.")
    return row


@router.get("/api/simulation/scenarios")
def simulation_scenarios() -> list[dict[str, str]]:
    return [{"id": key, **value} for key, value in SCENARIOS.items()]


@router.get("/api/simulation/status")
def simulation_status() -> dict:
    return {
        **simulation_manager.status(),
        "mode": "demo",
        "local_demo_available": True,
        "prerequisites": simulation_manager.prerequisites(),
    }


@router.post("/api/simulation/start")
def start_simulation(payload: SimulationStartRequest, request: Request) -> dict:
    prerequisites = simulation_manager.prerequisites()
    if not prerequisites["available"]:
        # SUMO stays optional; the frontend's deterministic local simulation is available at /demo.
        return {
            **simulation_manager.status(),
            "mode": "demo",
            "local_demo_available": True,
            "message": "SUMO is not installed. Open /demo for the local three-intersection simulation.",
            "prerequisites": prerequisites,
        }
    camera = demo_store.ensure_simulation_camera(simulation_manager.camera_defaults())
    backend_url = os.getenv("TRAFFIC_API_BASE_URL", "").strip() or str(request.base_url).rstrip("/")
    try:
        return {
            **simulation_manager.start(camera["id"], backend_url, payload.scenario),
            "mode": "demo",
            "local_demo_available": True,
            "prerequisites": prerequisites,
        }
    except (OSError, RuntimeError, ValueError) as exc:
        LOGGER.warning("Optional SUMO start request failed: %s", exc)
        return {
            **simulation_manager.status(), "mode": "demo", "local_demo_available": True,
            "message": "SUMO could not start; open /demo for the local simulation.",
            "prerequisites": prerequisites,
        }


@router.post("/api/simulation/stop")
def stop_simulation() -> dict:
    return {
        **simulation_manager.stop(), "mode": "demo", "local_demo_available": True,
        "prerequisites": simulation_manager.prerequisites(),
    }


@router.post("/api/ingest/frame", response_model=FrameIngestResponse, status_code=202)
async def ingest_frame(payload: FrameIngestInput) -> FrameIngestResponse:
    try:
        result, anomaly_messages = await run_in_threadpool(demo_store.ingest, payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc).strip("'")) from exc
    except Exception as exc:
        LOGGER.exception("Could not persist submitted frame in local SQLite")
        raise HTTPException(status_code=500, detail="The submitted frame could not be stored in the local demo database.") from exc
    if result["duplicate"]:
        return FrameIngestResponse(accepted=True, duplicate=True)
    await traffic_websockets.broadcast(result["traffic"])
    for event in anomaly_messages:
        await anomaly_websockets.broadcast(event)
    return FrameIngestResponse(accepted=True, metric_id=result["metric_id"], anomaly_ids=result["anomaly_ids"])


@router.websocket("/ws/traffic")
async def traffic_socket(websocket: WebSocket) -> None:
    await traffic_websockets.connect(websocket)
    await traffic_websockets.listen_until_disconnect(websocket)


@router.websocket("/ws/anomalies")
async def anomaly_socket(websocket: WebSocket) -> None:
    await anomaly_websockets.connect(websocket)
    await anomaly_websockets.listen_until_disconnect(websocket)
