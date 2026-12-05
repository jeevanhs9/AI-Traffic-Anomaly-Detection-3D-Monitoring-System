"""Small SQLite repository used when the API runs in local demo mode.

The demo database stores only submitted camera, metric, track, and anomaly data.
It never invents AI detections or anomaly events. The seeded camera row points to
the explicitly labeled synthetic clip served by the frontend.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator
from uuid import UUID

from backend.app.settings import PROJECT_ROOT, demo_database_path
from backend.app.schemas import FrameIngestInput


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class DemoStore:
    """SQLite-backed implementation of the existing backend data contract."""

    def __init__(self) -> None:
        self.path = demo_database_path()
        if not self.path.is_absolute():
            self.path = PROJECT_ROOT / self.path
        self._lock = threading.RLock()
        self._initialized = False

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        self.initialize()
        connection = sqlite3.connect(self.path, timeout=5)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def initialize(self) -> None:
        with self._lock:
            if self._initialized:
                return
            self.path.parent.mkdir(parents=True, exist_ok=True)
            connection = sqlite3.connect(self.path, timeout=5)
            try:
                connection.executescript(
                    """
                    PRAGMA journal_mode = WAL;
                    PRAGMA foreign_keys = ON;
                    CREATE TABLE IF NOT EXISTS cameras (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name TEXT NOT NULL UNIQUE,
                        location TEXT,
                        latitude REAL,
                        longitude REAL,
                        status TEXT NOT NULL,
                        source_type TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    );
                    CREATE TABLE IF NOT EXISTS vehicles (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        camera_id INTEGER NOT NULL REFERENCES cameras(id),
                        session_id TEXT NOT NULL,
                        tracker_id INTEGER NOT NULL,
                        vehicle_type TEXT NOT NULL,
                        first_seen TEXT NOT NULL,
                        last_seen TEXT NOT NULL,
                        UNIQUE(camera_id, session_id, tracker_id)
                    );
                    CREATE TABLE IF NOT EXISTS vehicle_tracks (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
                        timestamp TEXT NOT NULL,
                        latitude REAL,
                        longitude REAL,
                        speed REAL,
                        speed_unit TEXT NOT NULL,
                        direction TEXT,
                        lane TEXT,
                        confidence REAL,
                        bbox TEXT,
                        center TEXT,
                        trajectory TEXT,
                        is_emergency INTEGER NOT NULL DEFAULT 0,
                        road_id TEXT,
                        lane_id TEXT,
                        lane_index INTEGER,
                        lane_count INTEGER,
                        lane_type TEXT,
                        speed_limit_kmh REAL,
                        expected_direction TEXT,
                        intersection_id TEXT,
                        allowed_vehicle_types TEXT NOT NULL DEFAULT '[]',
                        active_violations TEXT NOT NULL DEFAULT '[]',
                        violation_severity TEXT,
                        compliance_vehicle_id TEXT,
                        compliance_context_status TEXT NOT NULL DEFAULT 'not_configured'
                    );
                    CREATE TABLE IF NOT EXISTS traffic_metrics (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        camera_id INTEGER NOT NULL REFERENCES cameras(id),
                        session_id TEXT NOT NULL,
                        frame_number INTEGER NOT NULL,
                        timestamp TEXT NOT NULL,
                        vehicle_count INTEGER NOT NULL,
                        average_speed REAL,
                        speed_unit TEXT NOT NULL,
                        density REAL NOT NULL,
                        flow_rate REAL NOT NULL,
                        congestion_level TEXT NOT NULL,
                        stopped_vehicle_count INTEGER NOT NULL,
                        UNIQUE(camera_id, session_id, frame_number)
                    );
                    CREATE TABLE IF NOT EXISTS anomalies (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        camera_id INTEGER NOT NULL REFERENCES cameras(id),
                        vehicle_id INTEGER REFERENCES vehicles(id),
                        type TEXT NOT NULL,
                        severity TEXT NOT NULL,
                        confidence REAL NOT NULL,
                        confidence_semantics TEXT,
                        latitude REAL,
                        longitude REAL,
                        image_location TEXT,
                        affected_vehicle_ids TEXT NOT NULL,
                        detected_at TEXT NOT NULL,
                        description TEXT NOT NULL,
                        status TEXT NOT NULL,
                        source_event_key TEXT NOT NULL UNIQUE
                    );
                    CREATE TABLE IF NOT EXISTS vehicle_violations (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        event_key TEXT NOT NULL UNIQUE,
                        vehicle_id TEXT NOT NULL,
                        registration_number TEXT NOT NULL,
                        vehicle_type TEXT NOT NULL,
                        violation_type TEXT NOT NULL CHECK(violation_type IN ('OVER_SPEEDING', 'WRONG_WAY', 'WRONG_LANE', 'RED_LIGHT')),
                        speed REAL CHECK(speed IS NULL OR speed >= 0),
                        speed_limit REAL CHECK(speed_limit IS NULL OR speed_limit >= 0),
                        lane TEXT,
                        expected_lane TEXT,
                        direction TEXT,
                        expected_direction TEXT,
                        camera_id INTEGER REFERENCES cameras(id) ON DELETE SET NULL,
                        location TEXT,
                        intersection TEXT,
                        latitude REAL,
                        longitude REAL,
                        timestamp TEXT NOT NULL,
                        severity TEXT NOT NULL CHECK(severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
                        evidence_reference TEXT,
                        challan_status TEXT NOT NULL DEFAULT 'DEMO ONLY' CHECK(challan_status = 'DEMO ONLY'),
                        source_mode TEXT NOT NULL CHECK(source_mode IN ('LIVE_VIDEO', 'SIMULATION')),
                        CHECK((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL))
                    );
                    CREATE INDEX IF NOT EXISTS ix_demo_metrics_camera_time ON traffic_metrics(camera_id, timestamp);
                    CREATE INDEX IF NOT EXISTS ix_demo_vehicles_camera_seen ON vehicles(camera_id, last_seen);
                    CREATE INDEX IF NOT EXISTS ix_demo_tracks_vehicle_time ON vehicle_tracks(vehicle_id, timestamp);
                    CREATE INDEX IF NOT EXISTS ix_demo_anomalies_camera_time ON anomalies(camera_id, detected_at);
                    CREATE INDEX IF NOT EXISTS ix_demo_anomalies_severity ON anomalies(severity, status);
                    CREATE INDEX IF NOT EXISTS ix_demo_violations_vehicle_time ON vehicle_violations(vehicle_id, timestamp);
                    CREATE INDEX IF NOT EXISTS ix_demo_violations_camera_time ON vehicle_violations(camera_id, timestamp);
                    CREATE INDEX IF NOT EXISTS ix_demo_violations_type_time ON vehicle_violations(violation_type, timestamp);
                    """
                )
                violation_columns = {row[1] for row in connection.execute("PRAGMA table_info(vehicle_violations)")}
                if "expected_lane" not in violation_columns:
                    connection.execute("ALTER TABLE vehicle_violations ADD COLUMN expected_lane TEXT")
                if "expected_direction" not in violation_columns:
                    connection.execute("ALTER TABLE vehicle_violations ADD COLUMN expected_direction TEXT")
                if "intersection" not in violation_columns:
                    connection.execute("ALTER TABLE vehicle_violations ADD COLUMN intersection TEXT")
                track_columns = {row[1] for row in connection.execute("PRAGMA table_info(vehicle_tracks)")}
                for column, declaration in (
                    ("confidence", "REAL"),
                    ("bbox", "TEXT"),
                    ("center", "TEXT"),
                    ("trajectory", "TEXT"),
                    ("is_emergency", "INTEGER NOT NULL DEFAULT 0"),
                    ("road_id", "TEXT"),
                    ("lane_id", "TEXT"),
                    ("lane_index", "INTEGER"),
                    ("lane_count", "INTEGER"),
                    ("lane_type", "TEXT"),
                    ("speed_limit_kmh", "REAL"),
                    ("expected_direction", "TEXT"),
                    ("intersection_id", "TEXT"),
                    ("allowed_vehicle_types", "TEXT NOT NULL DEFAULT '[]'"),
                    ("active_violations", "TEXT NOT NULL DEFAULT '[]'"),
                    ("violation_severity", "TEXT"),
                    ("compliance_vehicle_id", "TEXT"),
                    ("compliance_context_status", "TEXT NOT NULL DEFAULT 'not_configured'"),
                ):
                    if column not in track_columns:
                        connection.execute(f"ALTER TABLE vehicle_tracks ADD COLUMN {column} {declaration}")
                connection.execute(
                    "CREATE INDEX IF NOT EXISTS ix_demo_violations_intersection_time "
                    "ON vehicle_violations(intersection, timestamp)"
                )
                count = connection.execute("SELECT count(*) FROM cameras").fetchone()[0]
                if count == 0:
                    connection.execute(
                        "INSERT INTO cameras(name, location, latitude, longitude, status, source_type, created_at) "
                        "VALUES (?, ?, NULL, NULL, 'OFFLINE', 'LIVE_VIDEO', ?)",
                        ("Local generated video demo", "Synthetic local clip · not a live camera", _now()),
                    )
                connection.commit()
                self._initialized = True
            finally:
                connection.close()

    @staticmethod
    def _camera(row: sqlite3.Row) -> dict:
        return dict(row)

    @staticmethod
    def _metric(row: sqlite3.Row) -> dict:
        return dict(row)

    @staticmethod
    def _anomaly(row: sqlite3.Row) -> dict:
        item = dict(row)
        item["image_location"] = json.loads(item["image_location"]) if item["image_location"] else None
        item["affected_vehicle_ids"] = json.loads(item["affected_vehicle_ids"])
        return item

    def cameras(self) -> list[dict]:
        with self._connection() as db:
            return [self._camera(row) for row in db.execute("SELECT * FROM cameras ORDER BY name")]

    def camera(self, camera_id: int) -> dict | None:
        with self._connection() as db:
            row = db.execute("SELECT * FROM cameras WHERE id = ?", (camera_id,)).fetchone()
            return self._camera(row) if row else None

    def create_camera(self, values: dict) -> dict:
        created_at = _now()
        with self._connection() as db:
            cursor = db.execute(
                "INSERT INTO cameras(name, location, latitude, longitude, status, source_type, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (values["name"], values["location"], values["latitude"], values["longitude"],
                 values["status"], values["source_type"], created_at),
            )
            row = db.execute("SELECT * FROM cameras WHERE id = ?", (cursor.lastrowid,)).fetchone()
            assert row is not None
            return self._camera(row)

    def ensure_simulation_camera(self, defaults: dict) -> dict:
        with self._connection() as db:
            row = db.execute("SELECT * FROM cameras WHERE source_type = 'SIMULATION' ORDER BY id LIMIT 1").fetchone()
            if row:
                return self._camera(row)
            cursor = db.execute(
                "INSERT INTO cameras(name, location, latitude, longitude, status, source_type, created_at) "
                "VALUES (?, ?, ?, ?, 'ACTIVE', 'SIMULATION', ?)",
                (defaults["name"], defaults["location"], defaults["latitude"], defaults["longitude"], _now()),
            )
            row = db.execute("SELECT * FROM cameras WHERE id = ?", (cursor.lastrowid,)).fetchone()
            assert row is not None
            return self._camera(row)

    def vehicles(self, camera_id: int | None, limit: int) -> list[dict]:
        sql = "SELECT * FROM vehicles"
        args: list[object] = []
        if camera_id is not None:
            sql += " WHERE camera_id = ?"
            args.append(camera_id)
        sql += " ORDER BY last_seen DESC, id DESC LIMIT ?"
        args.append(limit)
        with self._connection() as db:
            return [dict(row) for row in db.execute(sql, args)]

    def tracks(self, vehicle_id: int, since: datetime | None, until: datetime | None, limit: int) -> list[dict]:
        sql = "SELECT * FROM vehicle_tracks WHERE vehicle_id = ?"
        args: list[object] = [vehicle_id]
        if since is not None:
            sql += " AND timestamp >= ?"
            args.append(since.isoformat())
        if until is not None:
            sql += " AND timestamp <= ?"
            args.append(until.isoformat())
        sql += " ORDER BY timestamp DESC, id DESC LIMIT ?"
        args.append(limit)
        with self._connection() as db:
            results = []
            for row in reversed(list(db.execute(sql, args))):
                item = dict(row)
                for column in ("bbox", "center", "trajectory", "allowed_vehicle_types", "active_violations"):
                    item[column] = json.loads(item[column]) if item.get(column) else None
                item["is_emergency"] = bool(item.get("is_emergency", False))
                results.append(item)
            return results

    def current_metrics(self) -> list[dict]:
        with self._connection() as db:
            rows = db.execute(
                "SELECT m.* FROM traffic_metrics m WHERE m.id = (SELECT recent.id FROM traffic_metrics recent "
                "WHERE recent.camera_id = m.camera_id ORDER BY recent.timestamp DESC, recent.id DESC LIMIT 1) "
                "ORDER BY m.camera_id"
            )
            return [self._metric(row) for row in rows]

    def metrics(self, camera_id: int | None, since: datetime | None, until: datetime | None, limit: int) -> list[dict]:
        sql = "SELECT * FROM traffic_metrics WHERE 1 = 1"
        args: list[object] = []
        if camera_id is not None:
            sql += " AND camera_id = ?"
            args.append(camera_id)
        if since is not None:
            sql += " AND timestamp >= ?"
            args.append(since.isoformat())
        if until is not None:
            sql += " AND timestamp <= ?"
            args.append(until.isoformat())
        sql += " ORDER BY timestamp DESC, id DESC LIMIT ?"
        args.append(limit)
        with self._connection() as db:
            return [self._metric(row) for row in reversed(list(db.execute(sql, args)))]

    def anomalies(
        self, camera_id: int | None, severity: str | None, status: str | None,
        since: datetime | None, until: datetime | None, limit: int,
    ) -> list[dict]:
        sql = "SELECT * FROM anomalies WHERE 1 = 1"
        args: list[object] = []
        for column, value in (("camera_id", camera_id), ("severity", severity), ("status", status)):
            if value is not None:
                sql += f" AND {column} = ?"
                args.append(value)
        if since is not None:
            sql += " AND detected_at >= ?"
            args.append(since.isoformat())
        if until is not None:
            sql += " AND detected_at <= ?"
            args.append(until.isoformat())
        sql += " ORDER BY detected_at DESC, id DESC LIMIT ?"
        args.append(limit)
        with self._connection() as db:
            return [self._anomaly(row) for row in db.execute(sql, args)]

    def anomaly(self, anomaly_id: int) -> dict | None:
        with self._connection() as db:
            row = db.execute("SELECT * FROM anomalies WHERE id = ?", (anomaly_id,)).fetchone()
            return self._anomaly(row) if row else None

    def violations(self, camera_id: int | None, limit: int) -> list[dict]:
        sql = "SELECT * FROM vehicle_violations"
        args: list[object] = []
        if camera_id is not None:
            sql += " WHERE camera_id = ?"
            args.append(camera_id)
        sql += " ORDER BY timestamp DESC, id DESC LIMIT ?"
        args.append(limit)
        with self._connection() as db:
            return [dict(row) for row in db.execute(sql, args)]

    def create_violation(self, values: dict) -> dict:
        with self._connection() as db:
            db.execute(
                "INSERT INTO vehicle_violations(event_key, vehicle_id, registration_number, vehicle_type, violation_type, "
                "speed, speed_limit, lane, expected_lane, direction, expected_direction, camera_id, location, intersection, latitude, longitude, timestamp, severity, "
                "evidence_reference, challan_status, source_mode) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(event_key) DO NOTHING",
                (values["event_key"], values["vehicle_id"], values["registration_number"], values["vehicle_type"],
                 values["violation_type"], values["speed"], values["speed_limit"], values["lane"], values["expected_lane"], values["direction"], values["expected_direction"],
                 values["camera_id"], values["location"], values["intersection"], values["latitude"], values["longitude"],
                 values["timestamp"].isoformat(), values["severity"], values["evidence_reference"],
                 values["challan_status"], values["source_mode"]),
            )
            row = db.execute("SELECT * FROM vehicle_violations WHERE event_key = ?", (values["event_key"],)).fetchone()
            assert row is not None
            return dict(row)

    def ingest(self, payload: FrameIngestInput) -> tuple[dict, list[dict]]:
        camera_id = payload.camera_id
        session_id = str(payload.session_id)
        timestamp = payload.metrics.timestamp.isoformat()
        metrics = payload.metrics
        with self._connection() as db:
            if db.execute("SELECT 1 FROM cameras WHERE id = ?", (camera_id,)).fetchone() is None:
                raise KeyError("Camera was not found. Create it before sending frame data.")
            existing = db.execute(
                "SELECT id FROM traffic_metrics WHERE camera_id = ? AND session_id = ? AND frame_number = ?",
                (camera_id, session_id, payload.frame_number),
            ).fetchone()
            if existing:
                return {"duplicate": True, "metric_id": existing["id"], "anomaly_ids": []}, []

            cursor = db.execute(
                "INSERT INTO traffic_metrics(camera_id, session_id, frame_number, timestamp, vehicle_count, average_speed, speed_unit, density, flow_rate, congestion_level, stopped_vehicle_count) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (camera_id, session_id, payload.frame_number, timestamp, metrics.vehicle_count,
                 metrics.average_speed, metrics.speed_unit, metrics.density, metrics.flow_rate,
                 metrics.congestion_level, metrics.stopped_vehicle_count),
            )
            metric_id = cursor.lastrowid
            vehicle_ids: dict[int, int] = {}
            for track in payload.tracked_vehicles:
                track_time = (track.timestamp or metrics.timestamp).isoformat()
                db.execute(
                    "INSERT INTO vehicles(camera_id, session_id, tracker_id, vehicle_type, first_seen, last_seen) "
                    "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(camera_id, session_id, tracker_id) DO UPDATE SET "
                    "vehicle_type = excluded.vehicle_type, first_seen = min(first_seen, excluded.first_seen), last_seen = max(last_seen, excluded.last_seen)",
                    (camera_id, session_id, track.track_id, track.vehicle_type, track_time, track_time),
                )
                vehicle_id = db.execute(
                    "SELECT id FROM vehicles WHERE camera_id = ? AND session_id = ? AND tracker_id = ?",
                    (camera_id, session_id, track.track_id),
                ).fetchone()["id"]
                vehicle_ids[track.track_id] = vehicle_id
                db.execute(
                    "INSERT INTO vehicle_tracks(vehicle_id, timestamp, latitude, longitude, speed, speed_unit, direction, lane, confidence, bbox, center, trajectory, is_emergency, road_id, lane_id, lane_index, lane_count, lane_type, speed_limit_kmh, expected_direction, intersection_id, allowed_vehicle_types, active_violations, violation_severity, compliance_vehicle_id, compliance_context_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (vehicle_id, track_time, track.latitude, track.longitude, track.speed,
                     track.speed_unit, track.direction, track.lane, track.confidence,
                     json.dumps(track.bbox) if track.bbox else None,
                     json.dumps(track.center) if track.center else None,
                     json.dumps(track.trajectory) if track.trajectory else None,
                     int(track.vehicle_type.lower() == "ambulance"), track.road_id, track.lane_id,
                     track.lane_index, track.lane_count, track.lane_type, track.speed_limit_kmh,
                     track.expected_direction, track.intersection_id,
                     json.dumps(track.allowed_vehicle_types), json.dumps(track.active_violations),
                     track.violation_severity, track.compliance_vehicle_id, track.compliance_context_status),
                )

            anomaly_ids: list[int] = []
            anomaly_messages: list[dict] = []
            for index, event in enumerate(payload.anomalies):
                event_time = (event.detected_at or metrics.timestamp).isoformat()
                affected = sorted(set(event.affected_vehicles))
                linked_vehicle = next((vehicle_ids[item] for item in affected if item in vehicle_ids), None)
                source_key = f"{session_id}:{payload.frame_number}:{index}:{event.type}"
                anomaly_cursor = db.execute(
                    "INSERT INTO anomalies(camera_id, vehicle_id, type, severity, confidence, confidence_semantics, latitude, longitude, image_location, affected_vehicle_ids, detected_at, description, status, source_event_key) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_event_key) DO NOTHING",
                    (camera_id, linked_vehicle, event.type, event.severity, event.confidence,
                     event.confidence_semantics, event.latitude, event.longitude,
                     json.dumps(event.image_location) if event.image_location else None,
                     json.dumps(affected), event_time, event.description, event.status, source_key),
                )
                if not anomaly_cursor.lastrowid:
                    continue
                anomaly_id = anomaly_cursor.lastrowid
                anomaly_ids.append(anomaly_id)
                anomaly_messages.append({
                    "event": "ANOMALY_DETECTED", "id": anomaly_id, "camera_id": camera_id,
                    "source_type": "LIVE_VIDEO", "vehicle_id": linked_vehicle, "type": event.type,
                    "severity": event.severity, "confidence": event.confidence,
                    "confidence_semantics": event.confidence_semantics, "latitude": event.latitude,
                    "longitude": event.longitude, "detected_at": event_time,
                    "description": event.description, "status": event.status,
                    "affected_vehicles": affected,
                    "traffic_conditions": {
                        "timestamp": timestamp, "vehicle_count": metrics.vehicle_count,
                        "average_speed": metrics.average_speed, "speed_unit": metrics.speed_unit,
                        "density": metrics.density, "flow_rate": metrics.flow_rate,
                        "congestion_level": metrics.congestion_level,
                        "stopped_vehicle_count": metrics.stopped_vehicle_count,
                    },
                    "image_location": event.image_location,
                })

            traffic_message = {
                "event": "TRAFFIC_UPDATE", "camera_id": camera_id, "source_type": "LIVE_VIDEO",
                "session_id": session_id, "frame_number": payload.frame_number,
                "frame_index": payload.frame_number, "source": payload.source,
                "video_time_seconds": payload.video_time_seconds, "timestamp": timestamp,
                "metrics": metrics.model_dump(mode="json"),
                "active_vehicles": len(payload.tracked_vehicles),
                "tracked_vehicles": [
                    {
                        "vehicle_id": vehicle_ids.get(track.track_id), "track_id": track.track_id,
                        "vehicle_type": track.vehicle_type, "latitude": track.latitude,
                        "longitude": track.longitude,
                        "timestamp": (track.timestamp or metrics.timestamp).isoformat(),
                        "speed": track.speed, "speed_unit": track.speed_unit,
                        "direction": track.direction, "lane": track.lane,
                        "confidence": track.confidence, "bbox": track.bbox,
                        "center": track.center, "trajectory": track.trajectory,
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
            return {"duplicate": False, "metric_id": metric_id, "anomaly_ids": anomaly_ids, "traffic": traffic_message}, anomaly_messages


demo_store = DemoStore()
