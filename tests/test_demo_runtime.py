"""Runtime contract tests for the PostgreSQL-free API profile."""

from __future__ import annotations

import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

os.environ["DEMO_MODE"] = "true"

from fastapi.testclient import TestClient

from backend.app.demo_store import demo_store
from backend.app.main import app


class DemoRuntimeApiTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.old_path = demo_store.path
        self.old_initialized = demo_store._initialized
        demo_store.path = Path(self.tempdir.name) / "runtime-test.sqlite3"
        demo_store._initialized = False
        self.client = TestClient(app)
        self.client.__enter__()

    def tearDown(self) -> None:
        self.client.__exit__(None, None, None)
        demo_store.path = self.old_path
        demo_store._initialized = self.old_initialized
        self.tempdir.cleanup()

    def test_health_and_read_routes_work_without_postgres(self) -> None:
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json(), {"status": "ok", "mode": "demo", "database": "sqlite", "simulation": "ready"})

        cameras = self.client.get("/api/cameras")
        self.assertEqual(cameras.status_code, 200)
        self.assertEqual(cameras.json()[0]["status"], "OFFLINE")
        self.assertIn("not a live camera", cameras.json()[0]["location"])

        for path in (
            "/api/vehicles", "/api/traffic/current", "/api/traffic/history",
            "/api/anomalies", "/api/simulation/status", "/api/simulation/scenarios",
            "/api/system/status",
        ):
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertIsNotNone(response.json())

    def test_browser_frame_endpoint_rejects_invalid_jpeg_before_model_loading(self) -> None:
        response = self.client.post(
            "/api/detection/frame",
            params={"camera_id": 1, "session_id": str(uuid4()), "frame_number": 1},
            content=b"not a jpeg frame",
            headers={"Content-Type": "image/jpeg"},
        )
        self.assertEqual(response.status_code, 422)
        self.assertIn("complete JPEG frame", response.json()["detail"])

    def test_ingest_persists_real_payload_and_broadcasts_websocket_updates(self) -> None:
        camera_id = self.client.get("/api/cameras").json()[0]["id"]
        session_id = str(uuid4())
        timestamp = datetime.now(timezone.utc).isoformat()
        payload = {
            "camera_id": camera_id,
            "session_id": session_id,
            "frame_number": 1,
            "metrics": {
                "timestamp": timestamp,
                "vehicle_count": 1,
                "average_speed": 8.4,
                "speed_unit": "px/s",
                "density": 0.2,
                "flow_rate": 1.0,
                "congestion_level": "LOW",
                "stopped_vehicle_count": 0,
            },
            "tracked_vehicles": [{
                "track_id": 17, "vehicle_type": "car", "timestamp": timestamp,
                "speed": 8.4, "speed_unit": "px/s", "direction": "east",
                "latitude": None, "longitude": None,
            }],
            "anomalies": [{
                "type": "SPEED_ANOMALY", "severity": "MEDIUM", "confidence": 0.73,
                "detected_at": timestamp, "affected_vehicles": [17],
                "description": "Submitted detector event.",
            }],
        }

        with self.client.websocket_connect("/ws/traffic") as traffic_ws:
            with self.client.websocket_connect("/ws/anomalies") as anomaly_ws:
                response = self.client.post("/api/ingest/frame", json=payload)
                self.assertEqual(response.status_code, 202, response.text)
                traffic_message = traffic_ws.receive_json()
                anomaly_message = anomaly_ws.receive_json()

        self.assertEqual(traffic_message["event"], "TRAFFIC_UPDATE")
        self.assertEqual(traffic_message["tracked_vehicles"][0]["track_id"], 17)
        self.assertEqual(anomaly_message["event"], "ANOMALY_DETECTED")
        self.assertEqual(anomaly_message["type"], "SPEED_ANOMALY")
        self.assertEqual(self.client.get("/api/traffic/current").json()[0]["vehicle_count"], 1)
        self.assertEqual(self.client.get("/api/vehicles").json()[0]["tracker_id"], 17)
        self.assertEqual(len(self.client.get("/api/anomalies").json()), 1)

        duplicate = self.client.post("/api/ingest/frame", json=payload)
        self.assertEqual(duplicate.status_code, 202)
        self.assertTrue(duplicate.json()["duplicate"])


if __name__ == "__main__":
    unittest.main()
