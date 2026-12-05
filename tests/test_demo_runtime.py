"""Runtime contract tests for the PostgreSQL-free API profile."""

from __future__ import annotations

import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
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
        self.assertEqual(self.client.get("/api/compliance/camera-profiles").json()["status"], "unconfigured")

        for path in (
            "/api/vehicles", "/api/traffic/current", "/api/traffic/history",
            "/api/anomalies", "/api/simulation/status", "/api/simulation/scenarios",
            "/api/system/status", "/api/compliance/camera-profiles",
        ):
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertIsNotNone(response.json())

    def test_real_world_video_catalog_is_separate_and_attributed(self) -> None:
        response = self.client.get("/api/real-world-videos")
        self.assertEqual(response.status_code, 200, response.text)
        videos = response.json()["videos"]
        self.assertEqual(len(videos), 4)
        self.assertEqual(
            {video["id"] for video in videos},
            {"uhd-roundabout-static", "uhd-road-traffic", "uhd-dynamic-road-traffic", "commons-night-bridge"},
        )
        for video in videos:
            with self.subTest(video=video["id"]):
                self.assertTrue(video["source_url"])
                self.assertTrue(video["license"])
                self.assertTrue(video["attribution"])
                self.assertEqual(video["video_url"], f"/api/real-world-videos/{video['id']}/video" if video["available"] else None)

    def test_browser_frame_endpoint_rejects_invalid_jpeg_before_model_loading(self) -> None:
        response = self.client.post(
            "/api/detection/frame",
            params={"camera_id": 1, "session_id": str(uuid4()), "frame_number": 1},
            content=b"not a jpeg frame",
            headers={"Content-Type": "image/jpeg"},
        )
        self.assertEqual(response.status_code, 422)
        self.assertIn("complete JPEG frame", response.json()["detail"])

    def test_uploaded_video_metadata_reaches_live_frame_processor(self) -> None:
        import cv2
        import numpy as np

        encoded, buffer = cv2.imencode(".jpg", np.full((48, 64, 3), 90, dtype=np.uint8))
        self.assertTrue(encoded)
        session_id = str(uuid4())
        result = {
            "source": "uploaded_video", "source_name": "intersection.mp4",
            "source_width": 1920, "source_height": 1080, "source_duration_seconds": 12.5,
            "frame_number": 1, "timestamp": datetime.now(timezone.utc).isoformat(),
            "width": 64, "height": 48, "detections": [], "metrics": {}, "anomalies": [],
            "detection_source": "YOLO + ByteTrack", "performance": {},
        }
        with patch("backend.app.detection_api.live_frame_processor.process_jpeg", return_value=result) as process:
            response = self.client.post(
                "/api/detection/frame",
                params={
                    "camera_id": 1, "session_id": session_id, "frame_number": 1,
                    "video_time_seconds": 4.2, "source": "uploaded_video",
                    "source_name": "intersection.mp4", "source_width": 1920,
                    "source_height": 1080, "source_duration_seconds": 12.5,
                },
                content=buffer.tobytes(),
                headers={"Content-Type": "image/jpeg"},
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["source"], "uploaded_video")
        self.assertEqual(process.call_args.kwargs["video_time_seconds"], 4.2)
        self.assertEqual(process.call_args.kwargs["source_name"], "intersection.mp4")
        self.assertEqual(process.call_args.kwargs["source_width"], 1920)
        self.assertEqual(process.call_args.kwargs["source_duration_seconds"], 12.5)

    def test_isolated_webcam_validation_uses_ephemeral_camera_id(self) -> None:
        import cv2
        import numpy as np

        encoded, buffer = cv2.imencode(".jpg", np.full((48, 64, 3), 90, dtype=np.uint8))
        self.assertTrue(encoded)
        session_id = str(uuid4())
        result = {
            "source": "webcam_validation", "source_name": "browser-webcam-validation",
            "frame_number": 1, "timestamp": datetime.now(timezone.utc).isoformat(),
            "width": 64, "height": 48, "detections": [], "metrics": {}, "anomalies": [],
            "detection_source": "YOLO + ByteTrack", "performance": {},
        }
        with patch("backend.app.detection_api.live_frame_processor.process_jpeg", return_value=result) as process:
            response = self.client.post(
                "/api/detection/frame",
                params={
                    "camera_id": 0, "session_id": session_id, "frame_number": 1,
                    "source": "webcam_validation", "source_name": "browser-webcam-validation",
                    "source_width": 640, "source_height": 480,
                },
                content=buffer.tobytes(),
                headers={"Content-Type": "image/jpeg"},
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["camera_id"], 0)
        self.assertEqual(response.json()["source"], "webcam_validation")
        self.assertEqual(process.call_args.kwargs["source"], "webcam_validation")

    def test_ephemeral_camera_id_rejects_non_validation_source(self) -> None:
        response = self.client.post(
            "/api/detection/frame",
            params={"camera_id": 0, "session_id": str(uuid4()), "frame_number": 1, "source": "webcam"},
            content=b"not a jpeg frame",
            headers={"Content-Type": "image/jpeg"},
        )
        self.assertEqual(response.status_code, 422)
        self.assertIn("reserved for isolated webcam", response.json()["detail"])

    def test_ingest_persists_real_payload_and_broadcasts_websocket_updates(self) -> None:
        camera_id = self.client.get("/api/cameras").json()[0]["id"]
        session_id = str(uuid4())
        timestamp = datetime.now(timezone.utc).isoformat()
        payload = {
            "camera_id": camera_id,
            "session_id": session_id,
            "frame_number": 1,
            "source": "uploaded_video",
            "video_time_seconds": 4.2,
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
                "confidence": 0.93,
                "bbox": {"x1": 10, "y1": 20, "x2": 90, "y2": 70},
                "center": {"x": 50, "y": 45},
                "trajectory": [{"x": 45, "y": 44, "frame_number": 1, "timestamp": timestamp}],
                "road_id": "camera-road-1", "lane_id": "L1", "lane_index": 0, "lane_count": 2,
                "lane_type": "GENERAL", "speed_limit_kmh": 50, "expected_direction": "east",
                "intersection_id": "junction-1", "allowed_vehicle_types": ["car", "bus"],
                "compliance_context_status": "configured",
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
        self.assertEqual(traffic_message["source"], "uploaded_video")
        self.assertEqual(traffic_message["frame_index"], 1)
        self.assertEqual(traffic_message["video_time_seconds"], 4.2)
        self.assertEqual(traffic_message["tracked_vehicles"][0]["track_id"], 17)
        self.assertEqual(traffic_message["tracked_vehicles"][0]["confidence"], 0.93)
        self.assertEqual(traffic_message["tracked_vehicles"][0]["bbox"]["x2"], 90)
        self.assertEqual(traffic_message["tracked_vehicles"][0]["road_id"], "camera-road-1")
        self.assertEqual(traffic_message["tracked_vehicles"][0]["lane_id"], "L1")
        self.assertEqual(traffic_message["tracked_vehicles"][0]["compliance_context_status"], "configured")
        self.assertFalse(traffic_message["tracked_vehicles"][0]["is_emergency"])
        self.assertEqual(anomaly_message["event"], "ANOMALY_DETECTED")
        self.assertEqual(anomaly_message["type"], "SPEED_ANOMALY")
        self.assertEqual(self.client.get("/api/traffic/current").json()[0]["vehicle_count"], 1)
        self.assertEqual(self.client.get("/api/vehicles").json()[0]["tracker_id"], 17)
        vehicle_id = self.client.get("/api/vehicles").json()[0]["id"]
        stored_track = self.client.get(f"/api/vehicles/{vehicle_id}/tracks").json()[0]
        self.assertEqual(stored_track["confidence"], 0.93)
        self.assertEqual(stored_track["center"], {"x": 50, "y": 45})
        self.assertEqual(stored_track["road_id"], "camera-road-1")
        self.assertEqual(stored_track["speed_limit_kmh"], 50)
        self.assertEqual(stored_track["compliance_context_status"], "configured")
        self.assertEqual(len(stored_track["trajectory"]), 1)
        self.assertEqual(len(self.client.get("/api/anomalies").json()), 1)

        duplicate = self.client.post("/api/ingest/frame", json=payload)
        self.assertEqual(duplicate.status_code, 202)
        self.assertTrue(duplicate.json()["duplicate"])

    def test_vehicle_violation_records_are_demo_labeled_and_idempotent(self) -> None:
        timestamp = datetime.now(timezone.utc).isoformat()
        payload = {
            "event_key": "SIMULATION:SIM-5:OVER_SPEEDING:1",
            "vehicle_id": "SIM-5",
            "registration_number": "DEMO-KA 05 EV 6412",
            "vehicle_type": "car",
            "violation_type": "OVER_SPEEDING",
            "speed": 72,
            "speed_limit": 50,
            "lane": "L1",
            "expected_lane": "L1",
            "direction": "north",
            "expected_direction": "north",
            "camera_id": None,
            "location": "demo-road-9",
            "intersection": "INTERSECTION 01",
            "latitude": 12.9716,
            "longitude": 77.5946,
            "timestamp": timestamp,
            "severity": "HIGH",
            "evidence_reference": None,
            "challan_status": "DEMO ONLY",
            "source_mode": "SIMULATION",
        }
        created = self.client.post("/api/violations", json=payload)
        self.assertEqual(created.status_code, 200, created.text)
        self.assertEqual(created.json()["vehicle_id"], "SIM-5")
        self.assertEqual(created.json()["registration_number"], "DEMO-KA 05 EV 6412")
        self.assertEqual(created.json()["expected_lane"], "L1")
        self.assertEqual(created.json()["expected_direction"], "north")
        self.assertEqual(created.json()["intersection"], "INTERSECTION 01")
        self.assertEqual(created.json()["challan_status"], "DEMO ONLY")

        duplicate = self.client.post("/api/violations", json=payload)
        self.assertEqual(duplicate.status_code, 200, duplicate.text)
        self.assertEqual(duplicate.json()["id"], created.json()["id"])

        history = self.client.get("/api/violations?limit=20")
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual(len(history.json()), 1)
        self.assertEqual(history.json()[0]["event_key"], payload["event_key"])

    def test_live_rule_observations_keep_live_source_and_unread_registration(self) -> None:
        timestamp = datetime.now(timezone.utc).isoformat()
        payload = {
            "event_key": "LIVE_VIDEO:LIVE-1-session-17:WRONG_WAY:segment-unknown",
            "vehicle_id": "LIVE-1-session-17",
            "registration_number": "NOT READ",
            "vehicle_type": "car",
            "violation_type": "WRONG_WAY",
            "speed": None,
            "speed_limit": None,
            "lane": "L1",
            "expected_lane": None,
            "direction": "west",
            "expected_direction": "east",
            "camera_id": 1,
            "location": "camera-road-1",
            "intersection": "junction-1",
            "latitude": None,
            "longitude": None,
            "timestamp": timestamp,
            "severity": "HIGH",
            "evidence_reference": None,
            "challan_status": "DEMO ONLY",
            "source_mode": "LIVE_VIDEO",
        }
        created = self.client.post("/api/violations", json=payload)
        self.assertEqual(created.status_code, 200, created.text)
        self.assertEqual(created.json()["source_mode"], "LIVE_VIDEO")
        self.assertEqual(created.json()["vehicle_id"], "LIVE-1-session-17")
        self.assertEqual(created.json()["registration_number"], "NOT READ")
        self.assertEqual(created.json()["location"], "camera-road-1")


if __name__ == "__main__":
    unittest.main()
