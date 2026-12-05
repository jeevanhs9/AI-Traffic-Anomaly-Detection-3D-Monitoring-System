"""FastAPI API for camera, vehicle, traffic metric, and anomaly records."""

from __future__ import annotations

import logging
import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime
from uuid import UUID, uuid5

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session
from geoalchemy2.elements import WKTElement

from backend.app.database import dispose_engine, get_db, get_engine
from backend.app.models import Anomaly, Camera, TrafficMetric, Vehicle, VehicleTrack, VehicleViolation
from backend.app.schemas import (
    AnomalyRead,
    AnomalyStatus,
    CameraCreate,
    CameraRead,
    FrameIngestInput,
    FrameIngestResponse,
    TrafficMetricRead,
    VehicleRead,
    VehicleTrackRead,
    Severity,
    SimulationStartRequest,
    VehicleViolationInput,
    VehicleViolationRead,
)
from backend.app.simulation_manager import simulation_manager
from simulation.sumo.scenarios import SCENARIOS
from backend.app.websocket_manager import WebSocketManager
from backend.app.video_stream import video_stream_hub
from backend.app.settings import demo_mode


LOGGER = logging.getLogger(__name__)
traffic_websockets = WebSocketManager("traffic")
anomaly_websockets = WebSocketManager("anomalies")


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Stop an optional simulator and release pooled database connections."""
    yield
    simulation_manager.stop()
    dispose_engine()


app = FastAPI(
    title="AI Traffic Monitoring API",
    description="Historical traffic metrics, vehicle tracks, anomaly events, and WebSocket updates.",
    version="0.6.0",
    lifespan=lifespan,
)

# Register the local SQLite routes before the PostgreSQL routes below. This keeps
# production behavior unchanged while making every demo API path DB-independent.
if demo_mode():
    from backend.app.demo_api import router as demo_router

    app.include_router(demo_router)

# This endpoint is inference-only and is available in both SQLite demo mode
# and PostgreSQL deployment mode. Its results can be sent through the existing
# `/api/ingest/frame` contract to update persistent metrics and WebSocket clients.
from backend.app.detection_api import router as detection_router

app.include_router(detection_router)


@app.exception_handler(SQLAlchemyError)
async def database_error_handler(_, exc: SQLAlchemyError) -> JSONResponse:
    LOGGER.error("Database request failed", exc_info=(type(exc), exc, exc.__traceback__))
    return JSONResponse(status_code=503, content={"detail": "Database operation failed or the database is unavailable."})


def _point(latitude: float | None, longitude: float | None) -> WKTElement | None:
    if latitude is None or longitude is None:
        return None
    # WKT uses x=longitude and y=latitude under SRID 4326.
    return WKTElement(f"POINT({longitude} {latitude})", srid=4326)


async def _broadcast_traffic_async(message: dict) -> None:
    await traffic_websockets.broadcast(message)


async def _broadcast_anomaly_async(message: dict) -> None:
    await anomaly_websockets.broadcast(message)


def _require_aware(value: datetime | None, field_name: str) -> None:
    if value is not None and (value.tzinfo is None or value.utcoffset() is None):
        raise HTTPException(status_code=422, detail=f"{field_name} must include a timezone.")


@app.get("/health")
@app.get("/api/health")
def health() -> dict[str, str]:
    """Simple process health endpoint, as requested for Phase 6."""
    return {"status": "ok"}


@app.get("/api/system/status")
def system_status() -> dict:
    """Report API, database, and optional SUMO availability without exposing secrets."""
    database = {"status": "ok"}
    try:
        with get_engine().connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception as exc:
        LOGGER.warning("Database health check failed: %s", exc)
        database = {"status": "unavailable", "detail": "PostgreSQL/PostGIS is unavailable or DATABASE_URL is not configured."}
    return {
        "api": "ok",
        "database": database,
        "sumo": simulation_manager.prerequisites(),
        "simulation": simulation_manager.status(),
    }


@app.get("/api/simulation/scenarios")
def simulation_scenarios() -> list[dict[str, str]]:
    return [{"id": key, **value} for key, value in SCENARIOS.items()]


@app.get("/api/simulation/status")
def simulation_status() -> dict:
    return {**simulation_manager.status(), "prerequisites": simulation_manager.prerequisites()}


@app.post("/api/simulation/start")
def start_simulation(
    payload: SimulationStartRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    prerequisites = simulation_manager.prerequisites()
    if not prerequisites["available"]:
        raise HTTPException(
            status_code=503,
            detail="SUMO is not ready. Install SUMO and the optional Python dependencies; see README.md.",
        )
    camera = db.scalar(select(Camera).where(Camera.source_type == "SIMULATION").order_by(Camera.id).limit(1))
    if camera is None:
        defaults = simulation_manager.camera_defaults()
        camera = Camera(**defaults, geom=_point(defaults["latitude"], defaults["longitude"]))
        db.add(camera)
        try:
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            camera = db.scalar(select(Camera).where(Camera.source_type == "SIMULATION").order_by(Camera.id).limit(1))
            if camera is None:
                raise HTTPException(status_code=409, detail="Could not create the SUMO simulation source.") from exc
        else:
            db.refresh(camera)
    camera.status = "ACTIVE"
    db.commit()
    backend_url = os.getenv("TRAFFIC_API_BASE_URL", "").strip() or str(request.base_url).rstrip("/")
    try:
        return {
            **simulation_manager.start(camera.id, backend_url, payload.scenario),
            "prerequisites": prerequisites,
        }
    except (OSError, RuntimeError, ValueError) as exc:
        LOGGER.warning("SUMO start request failed: %s", exc)
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/api/simulation/stop")
def stop_simulation() -> dict:
    return {**simulation_manager.stop(), "prerequisites": simulation_manager.prerequisites()}


@app.post("/api/cameras", response_model=CameraRead, status_code=201)
def create_camera(payload: CameraCreate, db: Session = Depends(get_db)) -> Camera:
    camera = Camera(
        name=payload.name.strip(),
        location=payload.location,
        latitude=payload.latitude,
        longitude=payload.longitude,
        geom=_point(payload.latitude, payload.longitude),
        status=payload.status,
        source_type=payload.source_type,
    )
    db.add(camera)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="A camera with this name already exists.") from exc
    db.refresh(camera)
    return camera


@app.get("/api/cameras", response_model=list[CameraRead])
def get_cameras(db: Session = Depends(get_db)) -> list[Camera]:
    return list(db.scalars(select(Camera).order_by(Camera.name)).all())


@app.post("/api/cameras/{camera_id}/stream/frame", status_code=202)
async def ingest_annotated_video_frame(
    camera_id: int,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, bool | int]:
    """Accept a JPEG produced by the existing annotation pipeline for browser streaming."""
    if camera_id <= 0:
        raise HTTPException(status_code=422, detail="camera_id must be a positive integer.")
    camera = await run_in_threadpool(db.get, Camera, camera_id)
    if camera is None:
        raise HTTPException(status_code=404, detail="Camera was not found.")
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "image/jpeg":
        raise HTTPException(status_code=415, detail="The video frame must use image/jpeg content type.")
    frame_buffer = bytearray()
    async for chunk in request.stream():
        if len(frame_buffer) + len(chunk) > 8 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="The video frame exceeds the 8 MiB limit.")
        frame_buffer.extend(chunk)
    frame = bytes(frame_buffer)
    if len(frame) < 4 or not frame.startswith(b"\xff\xd8") or not frame.endswith(b"\xff\xd9"):
        raise HTTPException(status_code=422, detail="The request body is not a complete JPEG frame.")
    video_stream_hub.publish(camera_id, frame)
    return {"accepted": True, "camera_id": camera_id}


@app.get("/api/cameras/{camera_id}/stream.mjpg")
def stream_annotated_video(
    camera_id: int,
    request: Request,
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """Serve the most recent annotated frames as an MJPEG response."""
    if camera_id <= 0:
        raise HTTPException(status_code=422, detail="camera_id must be a positive integer.")
    if db.get(Camera, camera_id) is None:
        raise HTTPException(status_code=404, detail="Camera was not found.")

    async def frame_generator():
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
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    + f"Content-Length: {len(frame)}\r\n\r\n".encode("ascii")
                    + frame
                    + b"\r\n"
                )
        finally:
            video_stream_hub.unsubscribe(camera_id, subscriber)

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate", "X-Accel-Buffering": "no"},
    )


@app.get("/api/vehicles", response_model=list[VehicleRead])
def get_vehicles(
    camera_id: int | None = Query(default=None, gt=0),
    limit: int = Query(default=500, ge=1, le=2000),
    db: Session = Depends(get_db),
) -> list[Vehicle]:
    statement = select(Vehicle)
    if camera_id is not None:
        statement = statement.where(Vehicle.camera_id == camera_id)
    statement = statement.order_by(Vehicle.last_seen.desc(), Vehicle.id.desc()).limit(limit)
    return list(db.scalars(statement).all())


@app.get("/api/violations", response_model=list[VehicleViolationRead])
def get_vehicle_violations(
    camera_id: int | None = Query(default=None, gt=0),
    limit: int = Query(default=500, ge=1, le=2000),
    db: Session = Depends(get_db),
) -> list[VehicleViolation]:
    statement = select(VehicleViolation)
    if camera_id is not None:
        statement = statement.where(VehicleViolation.camera_id == camera_id)
    statement = statement.order_by(VehicleViolation.timestamp.desc(), VehicleViolation.id.desc()).limit(limit)
    return list(db.scalars(statement).all())


@app.post("/api/violations", response_model=VehicleViolationRead)
def create_vehicle_violation(
    payload: VehicleViolationInput,
    db: Session = Depends(get_db),
) -> VehicleViolation:
    record = VehicleViolation(**payload.model_dump())
    db.add(record)
    try:
        db.commit()
        db.refresh(record)
        return record
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(VehicleViolation).where(VehicleViolation.event_key == payload.event_key))
        if existing is not None:
            return existing
        raise HTTPException(status_code=422, detail="Violation could not be stored. Check its camera reference and fields.")


@app.get("/api/vehicles/{vehicle_id}/tracks", response_model=list[VehicleTrackRead])
def get_vehicle_tracks(
    vehicle_id: int,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(default=1000, ge=1, le=5000),
    db: Session = Depends(get_db),
) -> list[VehicleTrack]:
    _require_aware(since, "since")
    _require_aware(until, "until")
    if since is not None and until is not None and since >= until:
        raise HTTPException(status_code=422, detail="since must be earlier than until.")
    statement = select(VehicleTrack).where(VehicleTrack.vehicle_id == vehicle_id)
    if since is not None:
        statement = statement.where(VehicleTrack.timestamp >= since)
    if until is not None:
        statement = statement.where(VehicleTrack.timestamp <= until)
    statement = statement.order_by(VehicleTrack.timestamp.desc()).limit(limit)
    return list(reversed(db.scalars(statement).all()))


@app.get("/api/traffic/current", response_model=list[TrafficMetricRead])
def get_current_traffic(db: Session = Depends(get_db)) -> list[TrafficMetric]:
    ranked = (
        select(
            TrafficMetric.id.label("metric_id"),
            func.row_number()
            .over(
                partition_by=TrafficMetric.camera_id,
                order_by=(TrafficMetric.timestamp.desc(), TrafficMetric.id.desc()),
            )
            .label("row_number"),
        )
        .subquery()
    )
    statement = (
        select(TrafficMetric)
        .join(ranked, ranked.c.metric_id == TrafficMetric.id)
        .where(ranked.c.row_number == 1)
        .order_by(TrafficMetric.camera_id)
    )
    return list(db.scalars(statement).all())


@app.get("/api/traffic/history", response_model=list[TrafficMetricRead])
def get_traffic_history(
    camera_id: int | None = Query(default=None, gt=0),
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(default=500, ge=1, le=5000),
    db: Session = Depends(get_db),
) -> list[TrafficMetric]:
    _require_aware(since, "since")
    _require_aware(until, "until")
    if since is not None and until is not None and since >= until:
        raise HTTPException(status_code=422, detail="since must be earlier than until.")
    statement = select(TrafficMetric)
    if camera_id is not None:
        statement = statement.where(TrafficMetric.camera_id == camera_id)
    if since is not None:
        statement = statement.where(TrafficMetric.timestamp >= since)
    if until is not None:
        statement = statement.where(TrafficMetric.timestamp <= until)
    statement = statement.order_by(TrafficMetric.timestamp.desc(), TrafficMetric.id.desc()).limit(limit)
    return list(reversed(db.scalars(statement).all()))


@app.get("/api/anomalies", response_model=list[AnomalyRead])
def get_anomalies(
    camera_id: int | None = Query(default=None, gt=0),
    severity: Severity | None = None,
    status: AnomalyStatus | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(default=500, ge=1, le=2000),
    db: Session = Depends(get_db),
) -> list[Anomaly]:
    _require_aware(since, "since")
    _require_aware(until, "until")
    if since is not None and until is not None and since >= until:
        raise HTTPException(status_code=422, detail="since must be earlier than until.")
    statement = select(Anomaly)
    if camera_id is not None:
        statement = statement.where(Anomaly.camera_id == camera_id)
    if severity is not None:
        statement = statement.where(Anomaly.severity == severity)
    if status is not None:
        statement = statement.where(Anomaly.status == status)
    if since is not None:
        statement = statement.where(Anomaly.detected_at >= since)
    if until is not None:
        statement = statement.where(Anomaly.detected_at <= until)
    statement = statement.order_by(Anomaly.detected_at.desc(), Anomaly.id.desc()).limit(limit)
    return list(db.scalars(statement).all())


@app.get("/api/anomalies/{anomaly_id}", response_model=AnomalyRead)
def get_anomaly(anomaly_id: int, db: Session = Depends(get_db)) -> Anomaly:
    anomaly = db.get(Anomaly, anomaly_id)
    if anomaly is None:
        raise HTTPException(status_code=404, detail="Anomaly event was not found.")
    return anomaly


@app.post("/api/ingest/frame", response_model=FrameIngestResponse, status_code=202)
def ingest_frame(
    payload: FrameIngestInput,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> FrameIngestResponse:
    """Persist one frame's actual AI output, then publish it to connected clients."""
    camera = db.get(Camera, payload.camera_id)
    if camera is None:
        raise HTTPException(status_code=404, detail="Camera was not found. Create it before sending frame data.")
    camera.status = "ACTIVE"

    metrics = payload.metrics
    metric_statement = (
        pg_insert(TrafficMetric)
        .values(
            camera_id=payload.camera_id,
            session_id=payload.session_id,
            frame_number=payload.frame_number,
            timestamp=metrics.timestamp,
            vehicle_count=metrics.vehicle_count,
            average_speed=metrics.average_speed,
            speed_unit=metrics.speed_unit,
            density=metrics.density,
            flow_rate=metrics.flow_rate,
            congestion_level=metrics.congestion_level,
            stopped_vehicle_count=metrics.stopped_vehicle_count,
        )
        .on_conflict_do_nothing(constraint="uq_metrics_camera_session_frame")
        .returning(TrafficMetric.id)
    )
    try:
        metric_id = db.scalar(metric_statement)
        if metric_id is None:
            db.rollback()
            return FrameIngestResponse(accepted=True, duplicate=True)

        vehicle_ids_by_tracker: dict[int, int] = {}
        for track in payload.tracked_vehicles:
            timestamp = track.timestamp or metrics.timestamp
            insert_vehicle = pg_insert(Vehicle).values(
                camera_id=payload.camera_id,
                session_id=payload.session_id,
                tracker_id=track.track_id,
                vehicle_type=track.vehicle_type,
                first_seen=timestamp,
                last_seen=timestamp,
            )
            vehicle_statement = (
                insert_vehicle.on_conflict_do_update(
                    constraint="uq_vehicles_camera_session_tracker",
                    set_={
                        "vehicle_type": insert_vehicle.excluded.vehicle_type,
                        "first_seen": func.least(Vehicle.first_seen, insert_vehicle.excluded.first_seen),
                        "last_seen": func.greatest(Vehicle.last_seen, insert_vehicle.excluded.last_seen),
                    },
                )
                .returning(Vehicle.id)
            )
            vehicle_id = db.scalar(vehicle_statement)
            vehicle_ids_by_tracker[track.track_id] = vehicle_id
            db.add(
                VehicleTrack(
                    vehicle_id=vehicle_id,
                    timestamp=timestamp,
                    latitude=track.latitude,
                    longitude=track.longitude,
                    geom=_point(track.latitude, track.longitude),
                    speed=track.speed,
                    speed_unit=track.speed_unit,
                    direction=track.direction,
                    lane=track.lane,
                    confidence=track.confidence,
                    bbox=track.bbox,
                    center=track.center,
                    trajectory=track.trajectory,
                    is_emergency=track.vehicle_type.lower() == "ambulance",
                    road_id=track.road_id,
                    lane_id=track.lane_id,
                    lane_index=track.lane_index,
                    lane_count=track.lane_count,
                    lane_type=track.lane_type,
                    speed_limit_kmh=track.speed_limit_kmh,
                    expected_direction=track.expected_direction,
                    intersection_id=track.intersection_id,
                    allowed_vehicle_types=track.allowed_vehicle_types,
                    active_violations=track.active_violations,
                    violation_severity=track.violation_severity,
                    compliance_vehicle_id=track.compliance_vehicle_id,
                    compliance_context_status=track.compliance_context_status,
                )
            )

        db.flush()
        anomaly_ids: list[int] = []
        anomaly_messages: list[dict] = []
        for index, event in enumerate(payload.anomalies):
            detected_at = event.detected_at or metrics.timestamp
            affected_ids = sorted(set(event.affected_vehicles))
            linked_vehicle_id = next(
                (vehicle_ids_by_tracker[tracker_id] for tracker_id in affected_ids if tracker_id in vehicle_ids_by_tracker),
                None,
            )
            source_key = uuid5(
                payload.session_id,
                f"{payload.frame_number}:{index}:{event.type}:{','.join(str(i) for i in affected_ids)}",
            )
            anomaly_row = Anomaly(
                camera_id=payload.camera_id,
                vehicle_id=linked_vehicle_id,
                type=event.type,
                severity=event.severity,
                confidence=event.confidence,
                confidence_semantics=event.confidence_semantics,
                latitude=event.latitude,
                longitude=event.longitude,
                geom=_point(event.latitude, event.longitude),
                image_location=event.image_location,
                affected_vehicle_ids=affected_ids,
                detected_at=detected_at,
                description=event.description,
                status=event.status,
                source_event_key=source_key,
            )
            db.add(anomaly_row)
            db.flush()
            anomaly_ids.append(anomaly_row.id)
            anomaly_messages.append(
                {
                    "event": "ANOMALY_DETECTED",
                    "id": anomaly_row.id,
                    "camera_id": payload.camera_id,
                    "source_type": camera.source_type,
                    "vehicle_id": linked_vehicle_id,
                    "type": event.type,
                    "severity": event.severity,
                    "confidence": event.confidence,
                    "confidence_semantics": event.confidence_semantics,
                    "latitude": event.latitude,
                    "longitude": event.longitude,
                    "detected_at": detected_at.isoformat(),
                    "description": event.description,
                    "status": event.status,
                    "affected_vehicles": affected_ids,
                    "traffic_conditions": {
                        "timestamp": metrics.timestamp.isoformat(),
                        "vehicle_count": metrics.vehicle_count,
                        "average_speed": metrics.average_speed,
                        "speed_unit": metrics.speed_unit,
                        "density": metrics.density,
                        "flow_rate": metrics.flow_rate,
                        "congestion_level": metrics.congestion_level,
                        "stopped_vehicle_count": metrics.stopped_vehicle_count,
                    },
                    "image_location": event.image_location,
                }
            )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        LOGGER.exception("Frame ingestion violated a database constraint")
        raise HTTPException(status_code=409, detail="Frame data conflicts with an existing database record.") from exc

    traffic_message = {
        "event": "TRAFFIC_UPDATE",
        "camera_id": payload.camera_id,
        "source_type": camera.source_type,
        "session_id": str(payload.session_id),
        "frame_number": payload.frame_number,
        "frame_index": payload.frame_number,
        "source": payload.source,
        "video_time_seconds": payload.video_time_seconds,
        "timestamp": metrics.timestamp.isoformat(),
        "metrics": metrics.model_dump(mode="json"),
        "active_vehicles": len(payload.tracked_vehicles),
        # Geographic coordinates stay null unless calibration supplied real lon/lat.
        "tracked_vehicles": [
            {
                "vehicle_id": vehicle_ids_by_tracker.get(track.track_id),
                "track_id": track.track_id,
                "vehicle_type": track.vehicle_type,
                "latitude": track.latitude,
                "longitude": track.longitude,
                "timestamp": (track.timestamp or metrics.timestamp).isoformat(),
                "speed": track.speed,
                "speed_unit": track.speed_unit,
                "direction": track.direction,
                "lane": track.lane,
                "confidence": track.confidence,
                "bbox": track.bbox,
                "center": track.center,
                "trajectory": track.trajectory,
                "is_emergency": track.vehicle_type.lower() == "ambulance",
                        "road_id": track.road_id, "lane_id": track.lane_id,
                        "lane_index": track.lane_index, "lane_count": track.lane_count,
                        "lane_type": track.lane_type, "speed_limit_kmh": track.speed_limit_kmh,
                        "expected_direction": track.expected_direction, "intersection_id": track.intersection_id,
                        "allowed_vehicle_types": track.allowed_vehicle_types,
                        "active_violations": track.active_violations,
                        "violation_severity": track.violation_severity,
                        "compliance_vehicle_id": track.compliance_vehicle_id,
                        "compliance_context_status": track.compliance_context_status,
            }
            for track in payload.tracked_vehicles
        ],
    }
    background_tasks.add_task(_broadcast_traffic_async, traffic_message)
    for anomaly_message in anomaly_messages:
        background_tasks.add_task(_broadcast_anomaly_async, anomaly_message)
    return FrameIngestResponse(accepted=True, metric_id=metric_id, anomaly_ids=anomaly_ids)


@app.websocket("/ws/traffic")
async def traffic_websocket(websocket: WebSocket) -> None:
    await traffic_websockets.connect(websocket)
    await traffic_websockets.listen_until_disconnect(websocket)


@app.websocket("/ws/anomalies")
async def anomalies_websocket(websocket: WebSocket) -> None:
    await anomaly_websockets.connect(websocket)
    await anomaly_websockets.listen_until_disconnect(websocket)
