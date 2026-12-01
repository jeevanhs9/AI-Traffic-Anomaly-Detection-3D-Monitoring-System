# Detailed Project Reference

For the concise project overview and quick start, see [README.md](../README.md). This file preserves the full setup, API, AI-pipeline, simulation, and troubleshooting reference.

---

# AI Traffic Anomaly Detection & 3D Monitoring System

An academic mini-project for traffic video analysis. The backend pipeline includes pretrained YOLO vehicle detection, ByteTrack IDs, traffic analytics, deterministic anomaly rules, an optional Isolation Forest, and a FastAPI service. Local demonstration mode uses SQLite; PostgreSQL/PostGIS remains available for production-style runs.

## Current scope

The local-video pipeline detects cars, buses, trucks, and motorcycles, tracks them across frames, calculates traffic metrics, and reports configured abnormal traffic signals. When the optional publisher is configured, it sends actual frame output to the backend for durable storage and live WebSocket delivery. An optional SUMO/TraCI source can also publish simulated telemetry through the same analytics, anomaly, backend, WebSocket, and map flow. The local demo has a SQLite repository and does not require PostgreSQL, PostGIS, or SUMO to open the main pages.

The system does not definitively identify accidents. Composite alerts use wording such as **possible road incident**. The React frontend provides a live monitoring view and a separate 3D traffic map. Live-video tracks are plotted only when geographic coordinates are supplied. The optional SUMO mode uses synthetic network coordinates and labels them as simulated; it does not claim real-world observations.

## Architecture

```text
LIVE VIDEO: OpenCV → YOLO → ByteTrack → Analytics → AnomalyEngine ┐
                                                                   ├→ UnifiedTrafficFrame → FastAPI ingestion
SUMO/TraCI → SimulationAdapter → same Analytics + AnomalyEngine ──┘               ↓
Live video additionally → FrameAnnotator → VideoOutput + annotated MJPEG      PostgreSQL/PostGIS
Backend → REST + WebSockets → React source selector → monitor / MapLibre + Three.js map
```

- `VideoSource` opens a local video and provides its FPS metadata (or the configured fallback FPS).
- `VehicleDetector` returns structured vehicle detections and the YOLO box batch.
- `VehicleTracker` assigns ByteTrack IDs and keeps bounded center-point trajectories with frame and video-time data.
- `TrafficAnalyzer` consumes tracks and calculates metrics independently of any UI.
- `AnomalyEngine` compares current metrics and tracks with configured deterministic rules and, when a trained model is available, Isolation Forest.
- `FrameAnnotator` overlays track details, traffic metrics, and current anomaly alerts.
- `VideoOutput` displays frames and listens for **Q** to stop.
- `TrafficMetricsCsvWriter` can append actual per-frame features to a local CSV for later model training.
- `BackendPublisher` optionally forwards each processed frame to the FastAPI ingestion route and rate-limited annotated JPEG frames when configured in `.env`.
- FastAPI stores records with SQLAlchemy; Alembic manages the PostGIS schema. WebSocket messages publish only after a database commit succeeds. The MJPEG video fan-out keeps the newest frame in memory per camera.

## Project structure

```text
backend/app/          FastAPI routes, request schemas, DB models/session, and WebSocket managers
backend/migrations/   Alembic environment and initial PostgreSQL/PostGIS schema
backend/publisher.py  Optional AI pipeline-to-API HTTP publisher
alembic.ini           Alembic migration configuration
ai/detection/         YOLO detection, input, annotation, and display pipeline
ai/tracking/          ByteTrack integration and trajectory history
ai/analytics/         Direction, speed, density, flow, and congestion metrics
ai/anomaly/           Rule engine, Isolation Forest, training CLI, and metrics CSV export
config/config.yaml    Detector, tracker, analytics, and anomaly settings
data/videos/          Place local traffic videos here
data/datasets/        Datasets and optional exported traffic-metrics CSV
data/models/          Local YOLO and Isolation Forest weights
frontend/             React + TypeScript + Vite monitoring dashboard and isolated 3D map components
scripts/dev.mjs      Starts the local FastAPI + Vite demo with free-port selection
frontend/src/components/map/  MapLibre layers, Three.js vehicles, controls, and traffic data adapter
frontend/src/components/map/AnomalyInspector.tsx  Backend anomaly details, affected tracks, conditions, and map timeline
frontend/src/demo/    Development-only local signal-control demonstration and road-network simulation
simulation/sumo/      Optional SUMO network, scenarios, TraCI adapter, and controller
requirements-simulation.txt  Optional Python SUMO bindings (SUMO binaries installed separately)
tests/                Import/configuration, analytics, and anomaly unit tests
```

## Installation

Use Python 3.11 or newer. Confirm `py -3 --version` on Windows or `python3 --version` on macOS/Linux reports Python 3.11 or newer. Install the Python dependencies from `requirements.txt`, including FastAPI and the AI pipeline packages. Local demo mode uses SQLite from the Python standard library; PostgreSQL/PostGIS is optional.

The live dashboard uses Node.js 20.19+ or 22.12+ and npm. Install its separate JavaScript dependencies from `frontend/package-lock.json` as described below.

### Windows PowerShell

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

### macOS or Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Ultralytics provides the YOLO and ByteTrack implementations; `lap` provides ByteTrack's assignment solver. scikit-learn provides Isolation Forest. The default `yolo11n.pt` weights download on first use if not already cached. If automatic download is blocked in your environment, point the config or `--model` option at a trusted local weights file.

Install the frontend packages once from the repository root:

```bash
npm --prefix frontend install
```

## Configuration

Edit [config/config.yaml](../config/config.yaml). Analytics and anomaly thresholds are parsed and validated at startup.

| Setting | Purpose | Default |
| --- | --- | --- |
| `detection.model_path` | Pretrained model or local weights path | `yolo11n.pt` |
| `detection.confidence_threshold` | Minimum YOLO confidence passed to ByteTrack | `0.08` |
| `detection.iou_threshold` | YOLO non-maximum suppression IoU threshold; higher values retain more overlapping boxes in dense scenes | `0.65` |
| `detection.image_size` | YOLO inference image size; a larger size retains detail for small/distant vehicles | `960` |
| `detection.max_detections` | Upper bound for YOLO results in one frame; no small fixed vehicle limit is applied | `500` |
| `detection.vehicle_classes` | COCO classes selected from the model; must include car, bus, truck and motorcycle | car, bus, truck, motorcycle, bicycle |
| `tracking.*` | ByteTrack association thresholds and lost-track buffer | listed in YAML |
| `tracking.max_trajectory_length` | Center points retained per track | `30` |
| `analytics.fallback_frame_rate` | Video FPS fallback when file metadata is missing | `30` |
| `analytics.roi.polygon_normalized` | ROI polygon as normalized `[x, y]` points | whole frame |
| `analytics.roi.capacity_vehicles` | Vehicle count that represents full ROI occupancy | `20` |
| `analytics.roi.density_thresholds` | LOW/MEDIUM/HIGH/CRITICAL occupancy boundaries | `0.25 / 0.5 / 0.75` |
| `analytics.flow.line_start_normalized`, `line_end_normalized` | Virtual line endpoints in normalized coordinates | vertical center line |
| `analytics.flow.interval_seconds` | Rolling window for flow count | `60` |
| `analytics.flow.capacity_per_minute` | Flow reference used by congestion score | `60` |
| `analytics.speed.meters_per_pixel` | Optional calibrated image scale; `null` means relative pixel speed | `null` |
| `analytics.speed.history_points` | Trajectory points used for speed and direction | `5` |
| `analytics.congestion.weights` | Weights for count, density, speed, and flow components | listed in YAML |
| `analytics.congestion.score_thresholds` | Score boundaries for congestion level | `25 / 50 / 75` |
| `anomaly.history.*` | Baseline window, minimum samples, event cooldown | `60s / 10 / 5s` |
| `anomaly.sudden_stop.*` | Moving/stop speeds, required drop, and lookback | `25 / 4` speed units, `70%`, `2s` |
| `anomaly.wrong_way.*` | Region, expected image directions, persistence | disabled until camera directions are configured |
| `anomaly.speed_anomaly.*` | High/low ratios against recent traffic speed | `2.0× / 0.35×` |
| `anomaly.traffic_surge.*` | Minimum count and flow rise against recent baseline | `1.75×` and configured absolute increases |
| `anomaly.sudden_congestion.*` | Density, vehicle count, speed, and change thresholds | `0.70 / 8 / 12 / 0.20 / 0.50` |
| `anomaly.possible_road_incident.*` | Stop count, time window, and density rise | `2 / 5s / 0.20` |
| `anomaly.isolation_forest.*` | Model enablement, saved path, contamination and training minimum | `data/models/isolation_forest.joblib`, `0.03`, `50 rows` |

ROI and line coordinates are normalized from 0 to 1, so the same configuration works at different video resolutions. The ROI capacity should be chosen for the region you configure.

## PostgreSQL/PostGIS setup

1. Install PostgreSQL and its PostGIS extension, or use an existing PostgreSQL database where PostGIS is available.
2. Create an application role and database with your local PostgreSQL administrator. In `psql`, `\password` prompts securely rather than putting a password into a command or source file:

```sql
CREATE ROLE traffic_app LOGIN;
\password traffic_app
CREATE DATABASE traffic_anomaly OWNER traffic_app;
\connect traffic_anomaly
CREATE EXTENSION IF NOT EXISTS postgis;
```

3. Copy `.env.example` to `.env`, set `DEMO_MODE=false`, and set `DATABASE_URL` to a SQLAlchemy psycopg URL for that database, using the password you set locally. `.env` is ignored by Git.
4. From the project root, apply the schema migration:

```bash
alembic upgrade head
```

The initial migration enables PostGIS and creates the tables, foreign keys, coordinate checks, idempotency constraints, B-tree indexes, and GiST geography indexes. Migration `20261124_0002_simulation_source` adds indexed `cameras.source_type` so the UI distinguishes `LIVE_VIDEO` from `SIMULATION`. Camera `location` is a descriptive label. Camera, track, and anomaly geographic points are stored as PostGIS `geography(Point,4326)` alongside latitude/longitude fields.

## Start the backend

### Local demo mode (recommended)

From the repository root, run:

```bash
npm run dev
```

This starts FastAPI in `DEMO_MODE=true` with a local SQLite file at `data/traffic-demo.sqlite3`, and starts Vite. If a default port is busy, the launcher selects a free backend port and Vite selects a free frontend port; read both URLs in the terminal output. PostgreSQL/PostGIS and SUMO are not needed for this mode. The project environment and frontend packages must be installed first.

The demo API seeds an offline camera entry for the local clip. It does not insert pretend vehicle detections or anomaly events. Metrics and events appear in SQLite only when the actual detector/SUMO publisher submits them. The interactive `/simulation` page has its own clearly labeled local traffic simulation.

### PostgreSQL/PostGIS backend

With the virtual environment active, `.env` configured with `DEMO_MODE=false`, and migrations applied:

```bash
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload
```

The API docs are available at `http://127.0.0.1:8000/docs`. Health check:

```bash
curl http://127.0.0.1:8000/api/health
```

In demo mode the response includes `{"status":"ok","mode":"demo","database":"sqlite","simulation":"ready"}`. The current WebSocket manager and MJPEG frame hub are in-process, so run one Uvicorn worker for live broadcasts and video. REST routes include:

| Method and route | Purpose |
| --- | --- |
| `GET /api/cameras` | List configured cameras |
| `POST /api/cameras` | Register a camera and optional geographic point |
| `GET /api/cameras/{id}/stream.mjpg` | Stream the camera's latest annotated frames to a browser |
| `POST /api/cameras/{id}/stream/frame` | Accept a JPEG from the local annotated-video pipeline |
| `GET /api/vehicles` | List observed vehicles; optional `camera_id` and `limit` |
| `GET /api/vehicles/{id}/tracks` | Read timestamped track history |
| `GET /api/traffic/current` | Most recent metric row per camera |
| `GET /api/traffic/history` | Time-filtered metrics; optional `camera_id`, `since`, `until`, and `limit` |
| `GET /api/anomalies` | Filter event history by camera, severity, status, or time |
| `GET /api/anomalies/{id}` | Read one anomaly event |
| `GET /api/system/status` | API, database, and optional SUMO health indicators |
| `GET /api/health` | API, database mode, and local simulation readiness |
| `GET /api/simulation/scenarios` | List simulation scenario controls |
| `GET /api/simulation/status` | Simulation controller and prerequisite status |
| `POST /api/simulation/start` | Start or switch the SUMO scenario |
| `POST /api/simulation/stop` | Stop the SUMO controller |
| `POST /api/ingest/frame` | Persist a frame's metrics, active tracks, and anomalies atomically |
| `GET /health` | Process health status |

Create a camera before publishing to it. For example:

```bash
curl -X POST http://127.0.0.1:8000/api/cameras \
  -H "Content-Type: application/json" \
  -d '{"name":"Main Road Camera","location":"Example intersection","latitude":12.9716,"longitude":77.5946}'
```

Subscribe with WebSocket clients at `ws://127.0.0.1:8000/ws/traffic` and `ws://127.0.0.1:8000/ws/anomalies`. Traffic messages use `event: TRAFFIC_UPDATE`. Newly committed anomaly rows are broadcast with `event: ANOMALY_DETECTED`, including type, severity, confidence, camera, optional geographic coordinates, and description.

### Connect the video pipeline to the backend

Set these optional values in the project root `.env` using the API base URL and the `id` returned when registering a camera:

```dotenv
TRAFFIC_BACKEND_URL=http://127.0.0.1:8000
TRAFFIC_BACKEND_CAMERA_ID=1
TRAFFIC_STREAM_FPS=8
```

Then run the existing detector command. It sends one idempotent metrics/tracks/anomalies ingestion request per processed frame and rate-limited annotated JPEGs to the in-memory MJPEG stream (`TRAFFIC_STREAM_FPS`, default 8; set to `0` to disable browser video publishing). Network errors are logged with bounded retry backoff and do not stop local video processing; failed frames are not queued for replay. The publisher records current active count, not cumulative unique track count, as the time-series `vehicle_count`.

## Phase 7 live monitoring dashboard

The React + TypeScript dashboard shows the selected camera's annotated video, current traffic metrics, loaded anomaly alerts, traffic history, and an anomaly timeline. It reads real records from the API and updates without page refresh through the traffic and anomaly WebSockets. When the backend has no camera, metrics, events, or video frames, the interface shows an empty/waiting state instead of sample results.

Install dependencies once as described above. For the complete local demo, from the project root:

```bash
npm run dev
```

Open the Vite URL printed by the command (normally `http://127.0.0.1:5173`). The launcher directs REST and WebSocket proxy traffic to the backend port it selected. For a manual split start, run `python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000` from the root in one terminal, and `npm run dev --prefix frontend` in another. Vite proxies `/api`, `/health`, and `/ws`; set `VITE_API_PROXY_TARGET` in `frontend/.env` only when the backend uses another port.

To create a production frontend bundle, run `npm run build` from `frontend/`; Vite writes the static site to `frontend/dist/`.

The camera image comes from `GET /api/cameras/{id}/stream.mjpg`. The existing detector sends its already-annotated frames to `POST /api/cameras/{id}/stream/frame`; the backend retains only the newest JPEG per camera in process memory. The UI also requests `GET /api/cameras`, `GET /api/traffic/current`, `GET /api/traffic/history`, and `GET /api/anomalies`. WebSocket messages from `/ws/traffic` update the metric cards and chart, while `/ws/anomalies` adds events to the alert panel and timeline. WebSocket connections reconnect automatically.

### Upload and webcam analysis

The Live Traffic Monitor also supports browser-local video files (`.mp4`, `.webm`, `.mov`, `.avi`, `.mkv`) and a webcam preview. A selected file is decoded in the browser from a local object URL; the full video is not uploaded. Webcam access uses `navigator.mediaDevices.getUserMedia` and is available on `localhost` or HTTPS. Stop/source changes release webcam tracks and revoke temporary video URLs.

Playback and webcam preview do not require FastAPI or PostgreSQL. For actual AI processing, select **Start detection** while the backend is online. The browser samples frames at the configured rate, scales them to the configured maximum width, JPEG-encodes them, and sends them to `POST /api/detection/frame`; the video itself stays local. Configure the browser sampler in `frontend/.env` with `VITE_DETECTION_FRAME_RATE` (default `5`, accepted range `1–15`) and `VITE_DETECTION_MAX_FRAME_WIDTH` (default `1280`, accepted range `320–1920`). The backend lazily loads `detection.model_path`, reuses `VehicleDetector`, `VehicleTracker` (Ultralytics ByteTrack), `TrafficAnalyzer`, and `AnomalyEngine`, and keeps tracker/analytics state in a per-session buffer. YOLO's `image_size`, confidence threshold, IoU threshold, and per-frame maximum detections come from [config/config.yaml](../config/config.yaml); current defaults are `960`, `0.08`, `0.65`, and `500`. Frames are capped at 8 MiB. Browser media time is supplied to the backend so track speed, stop duration, and anomaly history follow the source clip rather than inference latency. Tracks, metrics, and rule-based anomaly events come from that sampled frame pipeline and are returned to the page; the same values are sent through `POST /api/ingest/frame` for persistence and WebSocket delivery to other views. YOLO weights must exist locally or be downloadable on the first inference request.

The bundled `yolo11n.pt` COCO weights support `car`, `bus`, `truck`, `motorcycle`, and `bicycle`; the detector only selects configured classes available in the loaded model. A generic COCO model does not detect ambulances as their own class. A larger image size helps retain small-object detail but does not guarantee recall: results still depend on source resolution, camera angle, occlusion, lighting, and model suitability. The tracked overlays use backend-returned boxes and trails; the UI scales those coordinates from the sampled JPEG dimensions to the displayed video's native dimensions.

**Backend stream** is a server-published MJPEG stream from a registered backend pipeline. It is separate from the browser webcam. **Browser webcam** uses `getUserMedia`, sends sampled JPEG frames to the same backend detector endpoint, and does not open a camera device on the server.

If the backend is unavailable, local playback and webcam preview remain available, while AI detection is explicitly marked **AI DETECTION BACKEND OFFLINE**. Detection is marked active only after the first successful AI frame result. The built-in **Local demo** uses synthetic generated footage and an illustrative overlay; it is explicitly labeled **DEMO DATA — NOT LIVE TRAFFIC**. It is not YOLO inference, and its overlay values are not sent to the backend.

Camera permission errors, missing devices, unsupported codecs, model-load errors, and backend failures are surfaced in the Live Traffic workspace. Browser codec support varies; H.264 MP4 and WebM are the most portable choices. Before the first AI response, metrics explicitly state that results are waiting; zeroes are shown only after the backend returns measured zero values. Average speed remains unavailable until enough tracked motion exists; without camera calibration, it is reported as relative `px/s`, not km/h.

The monitor's **Local demo** source uses the bundled generated clip at `frontend/public/demo/traffic-demo.mp4` and its poster at `frontend/public/demo/traffic-poster.jpg`. The clip and illustrative boxes are not YOLO/ByteTrack results; demo-only values are not reported as measured analytics and are never sent to the backend. To regenerate the assets, run `.venv\Scripts\python.exe frontend/tools/generate_demo_video.py` from the project root.

The dashboard displays the current API history window (up to 500 metric points from six hours) and up to 500 anomaly records for the selected camera. Severity totals describe those loaded events. The camera badge reports **LIVE** only after an annotated frame and a fresh metric arrive for an active camera. The video hub and WebSocket fan-out are process-local; use one Uvicorn worker. There is no authentication or cross-worker message broker in this academic project.

The current AI pipeline has image-space centers but no camera calibration that maps pixels to geographic coordinates. It therefore leaves track/anomaly latitude and longitude null unless calibrated coordinates are supplied; image-space anomaly locations are kept separately. It does not infer a vehicle's latitude/longitude from the camera's coordinates.

## Phase 8 3D traffic map

The frontend has an isolated `TrafficMap3D` view built with MapLibre GL JS and a Three.js custom layer. In Vite development, the map is the initial view so the development visualization can be inspected immediately; production opens the live monitor. The map supports pan, zoom, rotation, pitch, smooth camera transitions, a 2D/3D toggle, road/traffic, vehicle, density, flow, trail, building, and anomaly layer toggles, fullscreen, a camera overview, selected-vehicle follow, and anomaly fly-to/follow controls.

MapLibre supplies the road basemap and vector building extrusions. The optional OpenFreeMap style is used when remote tiles are enabled; DEM terrain is disabled until `VITE_MAP_TERRAIN_URL` points to a raster DEM source that covers the selected location. The one-command local demo uses a labeled procedural street/building style centered on Bengaluru, avoiding an external tile dependency and its style/filter warnings. It does not claim to be surveyed Bengaluru geometry. Outside that setting, tile errors/timeouts switch to the same procedural fallback. Actual traffic markers still come from the selected source. On WebGL context loss, a local 2D street view keeps available vehicle coordinates visible while the renderer recovers.

### Map components and rendering

| Component | Responsibility |
| --- | --- |
| `TrafficMap3D` | Map lifecycle, dark style, terrain/buildings, empty/error states, and composition |
| `VehicleLayer3D` | Instanced Three.js vehicle bodies/wheels, smooth interpolation, bounded fading trails, anomaly pulses, and selectable map labels |
| `roadPaths` | Extracts real road geometry, lane/class metadata, and direction from loaded Bengaluru vector tiles |
| `TrafficFlowLayer` | Density-colored real-road overlays and animated flow particles |
| `RoadTrafficLayer` | Recent vehicle trails and directional flow arrows |
| `TrafficDensityLayer` | Vehicle heat layer and the camera's density-level marker |
| `MapControls` | 2D/3D, data source, fullscreen, and traffic layer controls |
| `CameraController` | Smooth focus, overview, vehicle-follow, anomaly-follow, and camera controls |
| `AnomalyMapLayer` | Interactive anomaly markers and pulses only when events have GPS coordinates |
| `dataAdapter` | Backend WebSocket adapter and development-only road-following mock adapter |

Vehicle shapes use type-specific lightweight Three.js bodies and simplified wheels for cars, SUVs, buses, trucks, and motorcycles. Bodies, cabins, and other parts use `InstancedMesh`; the renderer caps the map at 500 vehicles and uses one bounded fading line buffer for recent trails. Incoming geographic positions are interpolated between observations. Labels and density/trail overlays are MapLibre GeoJSON layers, not extra Three.js objects.

The backend adapter consumes `TRAFFIC_UPDATE` messages from `/ws/traffic`, including `tracked_vehicles` with `track_id`, `vehicle_type`, timestamp, and optional latitude/longitude. The backend was extended to include those actual persisted track fields in each traffic update. The adapter filters to the selected camera, carries bounded recent GPS points for trails, and expires stale vehicles. Anomaly records come from the existing anomaly WebSocket and are mapped only when latitude and longitude are present.

Vehicle and anomaly coordinates must be real geographic coordinates in WGS84 longitude/latitude. Current detections are in image coordinates, and this project does not project image pixels to GPS. Until camera calibration/georeferencing supplies track coordinates, the map reports that tracks are unmapped instead of placing vehicles at guessed locations. A camera GPS point can locate its density indicator, but it does not locate individual vehicles.

### Map configuration and development data

Copy `frontend/.env.example` to `frontend/.env` as part of frontend setup. Map values are:

| Variable | Purpose |
| --- | --- |
| `VITE_MAP_STYLE_URL` | Optional MapLibre style URL; blank uses the public dark style |
| `VITE_MAP_TERRAIN_URL` | Optional raster DEM TileJSON URL; blank disables terrain |
| `VITE_MAP_DENSITY_THRESHOLDS` | Three ascending boundaries for MEDIUM, HIGH, and CRITICAL, default `0.25,0.5,0.75`; set these to match the backend ROI density thresholds |
| `VITE_TRAFFIC_MAP_MOCK` | Enables labeled local demo traffic; defaults on in Vite development, and can be explicitly set to `true` in a production build. Set `false` to disable |
| `VITE_SIMULATION_DEMO` | Enables the local adaptive signal simulation; development defaults on unless set to `false`, production requires `true` |
| `VITE_CAMERA_DEMO` | Enables the clearly labeled offline synthetic camera and demo overlay; development defaults on unless set to `false`, production requires `true` |
| `VITE_MAP_MOCK_CENTER` | Local mock center as `longitude,latitude`; default `77.5946,12.9716` |

Mock traffic follows loaded road geometry when available and switches to a labeled local procedural grid when tiles fail. It draws no anomaly events and is not mixed with backend traffic. In production, each synthetic source requires its own explicit `true` flag; leave the flags `false` to prefer FastAPI/WebSocket data only.

The map is route-lazy-loaded, so MapLibre/Three.js assets are requested only when the map view is opened. The frontend still needs network access to the configured style, vector/raster tiles, glyphs, and sprites.

## Phase 9 real-time AI and map integration

The complete event path is:

```text
Video frame
  → YOLO detections
  → ByteTrack IDs and trajectories
  → traffic metrics + anomaly rules/model
  → BackendPublisher POST /api/ingest/frame
  → FastAPI validates and commits metrics, geolocated tracks, and anomaly rows
      ├─ /ws/traffic: frame metrics + active tracked vehicles
      └─ /ws/anomalies: committed anomaly + affected tracker IDs + event-time traffic snapshot
  → React dashboard data hook + selected-camera map adapter
      ├─ traffic updates → interpolate vehicle positions, trails, density and flow layers
      └─ anomaly updates → severity pulse, affected vehicle highlight, inspector and timeline
  → HIGH/CRITICAL or FOLLOW ANOMALY → eased MapLibre camera flight when coordinates exist
  → VIEW INCIDENT → selected camera's current annotated MJPEG stream in the live monitor
```

Historical context uses `GET /api/anomalies` and `GET /api/traffic/history`; selecting an older event moves the map to its stored location and loads its nearest metric rows. The shared dashboard hook retains the most recent real anomaly WebSocket message while the map view is closed, so opening the map can still focus a recent HIGH/CRITICAL event without keeping a hidden map renderer alive.

The 3D view consumes the existing FastAPI WebSockets. `/ws/traffic` updates current geolocated vehicles and traffic metrics. Each traffic update includes the camera/session track key, ByteTrack ID, vehicle type, timestamp, speed/direction fields, and coordinates when calibration supplied them. The map interpolates between observed GPS points, keeps a bounded trail, and removes tracks after they go stale.

`/ws/anomalies` publishes an `ANOMALY_DETECTED` message after the frame transaction commits. The message includes the persisted event identity, camera, severity, confidence, timestamp, description, affected ByteTrack IDs, optional coordinates, and a `traffic_conditions` snapshot from the same frame. Historical anomaly rows do not store that snapshot; when one is selected, the map looks up nearby stored traffic metrics around the event timestamp. If no metric is available, the inspector states that rather than substituting current values.

Every anomaly marker and inspector record comes from the backend API or anomaly WebSocket. Events with real geographic coordinates receive severity-colored map pulses. HIGH and CRITICAL live events trigger a smooth zoom, pitch, and bearing transition. **FOLLOW ANOMALY** keeps the map following incoming events; selecting a historical timeline row also moves to its recorded coordinates. Affected tracks are emphasized with instanced 3D ground rings and highlighted labels when those tracks currently have mapped positions.

The inspector shows event type, severity, confidence, time, supplied location, affected tracker IDs, and event-time traffic metrics. Current 3D vehicles are highlighted only when their tracker ID and observed timestamp match the event window, which avoids confusing a reused ByteTrack ID with an older event. **VIEW INCIDENT** selects that event's camera and opens its annotated stream in the existing live monitor. The backend currently exposes a live MJPEG frame, not archived recordings, so this action cannot seek the video back to the event timestamp; the monitor labels it as the camera's current stream.

Both WebSocket services reconnect after close/error with bounded exponential backoff. The map reports connecting, disconnected/retrying, and waiting states, and provides a manual retry action. REST loading and errors are surfaced separately. Mock mode remains limited to development vehicle motion and never fabricates anomaly events.

Real-time map placement still depends on georeferenced vehicle and event coordinates. The AI currently produces image-space points when no calibration is configured. Such anomaly events remain visible in the inspector and timeline, but cannot pulse at a geographic map position or drive a geographic camera flight until the backend supplies latitude and longitude.

## Add and run a traffic video

Copy an MP4 file into `data/videos/`, for example `data/videos/traffic.mp4`. Video files are ignored by Git to avoid committing large media files.

Run from the project root using the configured source:

```bash
python ai/detection/video_detector.py
```

The source, model, and configuration can also be overridden:

```bash
python ai/detection/video_detector.py --source data/videos/traffic.mp4
python ai/detection/video_detector.py --source data/videos/traffic.mp4 --model yolo11s.pt
python ai/detection/video_detector.py --config config/config.yaml
```

Press **Q** in the video window to stop processing.

To record real metrics from a run for later Isolation Forest training, provide an optional CSV path:

```bash
python ai/detection/video_detector.py --source data/videos/traffic.mp4 --metrics-csv data/datasets/traffic_metrics.csv
```

## Analytics calculations

- **Vehicle counts:** `vehicle_count` and `vehicle_counts_by_class` are cumulative unique ByteTrack IDs observed during the current run. `active_vehicle_count` and `active_vehicle_counts_by_class` describe the current frame.
- **Direction:** The analyzer compares recent trajectory centers and selects the dominant image-axis movement. Right is east, left is west, up is north, and down is south. These are relative to the camera view; geographic directions need camera calibration. Small/no movement is `unknown`.
- **Speed:** The analyzer sums recent pixel movement and divides by elapsed video time, using source FPS or `analytics.fallback_frame_rate`. With no calibration it reports a value in `px/s` and labels it **Estimated relative speed**. If `meters_per_pixel` is configured, it converts to an approximate `km/h` value using `px/s × meters_per_pixel × 3.6`. A single scale cannot correct for perspective, so use a calibrated road plane for meaningful physical speeds.
- **Density:** `roi_vehicle_count / roi.capacity_vehicles`, clamped to 0–1. This is a normalized occupancy proxy for the configured ROI, not vehicles per kilometre or lane.
- **Density level:** The occupancy ratio is mapped to `LOW`, `MEDIUM`, `HIGH`, or `CRITICAL` using the ROI thresholds.
- **Flow:** Each tracked vehicle crossing the configured finite line is counted once per crossing. `flow_count` is crossings in the rolling interval and `flow_rate` is normalized to vehicles per minute.
- **Congestion:** A 0–100 heuristic combines active count load, ROI density, inverse normalized speed, and flow load using configured weights. If speed samples are not ready, the remaining component weights are renormalized. It is an indicator for this video/configuration, not a calibrated traffic-engineering measure.

Each tracked vehicle is enriched with direction, estimated speed, units, and whether it is within the ROI. The metrics object includes a timestamp, cumulative and active vehicle counts by class, average speed, speed label/unit, density and level, interval flow and rate, and congestion score and level.

The on-video panel shows:

```text
VEHICLES: <active> ACTIVE / <unique total> TOTAL
AVG SPEED: Estimated relative speed <value> px/s
DENSITY: <occupancy> <LOW|MEDIUM|HIGH|CRITICAL>
CONGESTION: <level> (<score>/100)
FLOW: <vehicles/minute> (crossings in interval)
```

It also retains per-class counts, track IDs, bounding boxes, confidence, and trajectory trails.

## Anomaly detection

The anomaly engine receives each frame's traffic metrics and ByteTrack records. Its rules use recent history in **video time**, rather than machine processing time. `anomaly.history.minimum_baseline_samples` prevents baseline-based rules from firing before the configured warm-up. Per-track and global event latches emit once while a condition stays active; after a condition clears, the configurable cooldown prevents an immediate repeat. All thresholds are in [config/config.yaml](../config/config.yaml).

| Type | Rule |
| --- | --- |
| `SUDDEN_STOP` | A track previously moved at least `minimum_moving_speed`, then falls below `stop_speed_threshold` with the configured minimum drop within `lookback_seconds`. Repeats are latched until it moves again. |
| `WRONG_WAY_MOVEMENT` | A track moves opposite to all configured expected image directions, remains inside `region_polygon_normalized`, and persists for the configured frames. Disabled by default until a camera/lane's expected directions are set. |
| `SPEED_ANOMALY` | Per-vehicle speed is unusually high or low against the prior rolling average speed. Near-zero stops are handled by the sudden-stop rule. |
| `TRAFFIC_SURGE` | Active vehicle count or measured line-crossing flow exceeds both the configured baseline ratio and minimum absolute increase. |
| `SUDDEN_CONGESTION` | Density is high, active count is high, average speed is low, density has risen, and speed has dropped quickly from the prior baseline. |
| `POSSIBLE_ROAD_INCIDENT` | At least two distinct recent sudden-stop signals coincide with a rapid density increase. The alert describes a **possible road incident**; it does not confirm a collision. |
| `STATISTICAL_TRAFFIC_ANOMALY` | A trained Isolation Forest marks the five-feature traffic row as unusual. |

The default speed thresholds use the same units as `analytics.speed`: px/s when `meters_per_pixel` is null, and approximate km/h when a scale is configured. Wrong-way directions use image coordinates (right=east, left=west, up=north, down=south), so configure expectations for the camera view and a lane/road ROI. The sample default keeps wrong-way alerts disabled because the expected direction is camera-specific.

### Isolation Forest training

The forest is trained on historical rows with these features: active `vehicle_count`, `average_speed`, `density`, `flow_rate`, and `stopped_vehicle_count`. The CSV writer can collect those values during a real video run. Early rows without a speed estimate are left blank and skipped by the trainer.

```bash
python ai/anomaly/train_model.py --input data/datasets/traffic_metrics.csv
```

The CSV must contain `vehicle_count` (or `active_vehicle_count`), `average_speed`, `density`, `flow_rate`, and `stopped_vehicle_count`. When both count columns exist, the trainer uses `active_vehicle_count`; cumulative unique track IDs are not a useful per-frame count feature. By default, training requires 50 complete rows and uses contamination 0.03. Override the destination with `--output path/to/model.joblib`. The runtime loads the configured model automatically if it exists. Without a trained model, deterministic rules remain active and no Isolation Forest events are fabricated.

An event includes `type`, `severity`, `confidence`, timestamp, image-space location, affected track IDs, and a description. Confidence is a rule/model strength score, **not a calibrated probability**. Severity levels are `LOW`, `MEDIUM`, `HIGH`, and `CRITICAL`; rule-specific event severity also accounts for the size/persistence of the triggering signal.

When a rule produces an event, the video shows a severity-colored alert banner such as:

```text
ALERT: SUDDEN CONGESTION
HIGH | Confidence: <heuristic score>
```

No banner is generated just to demonstrate the UI; it appears only when an enabled rule or loaded model returns an event.

### Limitations and false positives

- A stop can be caused by a normal signal, a queue, occlusion, or tracker jitter. A sudden-stop signal alone is not evidence of a crash.
- Wrong-way checks are disabled until configured and can be wrong if the ROI includes opposing lanes or the camera direction is misunderstood.
- Speed alerts depend on the camera's scale and perspective. Relative px/s values are not real-world speeds.
- Count, flow, density, and speed baselines vary by camera, time of day, and scene. Thresholds need tuning and representative historical data.
- Isolation Forest is unsupervised and reports unusual feature combinations, not semantic causes. Its confidence and severity are not calibrated probabilities.
- The composite possible-incident alert can be triggered by unrelated stops and a coincident queue increase. It must be reviewed as a possible event, never treated as a confirmed incident.
- ByteTrack can switch IDs during overlaps or occlusions, affecting per-vehicle histories and affected ID lists.
- Model persistence uses joblib; only load model files from trusted sources.

## Backend storage notes

- `vehicles` are scoped by camera, pipeline session UUID, and ByteTrack ID so IDs can safely restart in later video sessions.
- `vehicle_tracks` persist observed per-frame speed, direction, optional lane, and optional geography. Current detection does not infer lanes or GPS positions, so those fields can remain null.
- `traffic_metrics.vehicle_count` is the active number of tracks in a frame. `speed_unit` is persisted so relative px/s is not mistaken for calibrated km/h.
- A camera/session/frame unique key makes frame ingestion idempotent. Event keys prevent the same frame retry from duplicating event records.
- Track and anomaly geography columns are nullable and use PostGIS geography with GiST indexes. No geographic projection is fabricated from pixel coordinates.
- This academic backend has no user authentication or distributed WebSocket broker. Keep it on a trusted local network and use a shared pub/sub service plus authentication before multi-worker or public deployment.

## Tests

Run from the project root:

```bash
python -m unittest discover -s tests -v
```

The tests cover cumulative/active counts, ROI density and classification, direction, relative and calibrated speed, line crossing flow, congestion scoring, synthetic anomaly-rule signals, alert drawing, CSV feature export, and Isolation Forest train/save/load behavior.

## Known limitations

- ByteTrack can switch IDs when vehicles overlap or disappear behind occlusions.
- Direction is camera-relative without geometric calibration.
- Pixel speed is not real-world speed. The optional single-scale calibration is still approximate when perspective changes across the frame.
- ROI density and congestion thresholds are configurable proxies and need tuning for each camera and scene.
- Flow counts observed line crossings; it does not infer total traffic demand or count vehicles that never cross the configured line.

## Troubleshooting

- **Video file was not found / could not be opened:** Check `video.source` or pass `--source`, and confirm OpenCV can read the file.
- **No readable frames:** The video may be empty, invalid, or damaged.
- **YOLO model could not be loaded:** Check `detection.model_path`; the first pretrained-weight download needs network access.
- **Automatic model download fails certificate verification:** Use a trusted local model path and keep HTTPS certificate verification enabled.
- **ByteTrack initialization/update failed:** Reinstall the listed dependencies and check tracker settings.
- **Few or no boxes on a traffic clip:** Check that the source is sharp enough, the road is visible, and the configured model supports the scene's classes. The included demo clip is geometric synthetic footage and is not a valid traffic-recall benchmark. Inspect several frames from the actual camera recording before judging recall; no model/threshold setting can recover vehicles that are obscured or too small in the source.
- **Boxes appear offset on a high-resolution upload:** Keep `VITE_DETECTION_MAX_FRAME_WIDTH` set to the current supported range; overlay coordinates are scaled from the backend result's `width` and `height` to the displayed video's native dimensions.
- **OpenCV window cannot be displayed:** Run in a desktop session that supports OpenCV windows, or set `video.display.enabled: false` to process without a display.
- **Dependencies are missing:** Activate the virtual environment and run `python -m pip install -r requirements.txt`.

## Phase 10: optional SUMO traffic source

SUMO is an optional second input source. The live video detector remains available and continues to use the same YOLO, ByteTrack, analytics, anomaly, publisher, and annotated-video flow. SUMO does not generate video frames: it sends TraCI vehicle telemetry through the shared analytics and anomaly engines to the same backend ingestion endpoint and WebSockets. The React monitor labels this mode **SIMULATED**, and no simulated values should be presented as real camera measurements.

The SUMO demo network is defined by portable node, edge, and route XML under [simulation/sumo](../simulation/sumo). Its generated `demo.net.xml` is ignored by Git and is built with `netconvert` the first time SUMO starts. SUMO's local metric coordinates are converted to nearby WGS84 points around a configurable map anchor solely to display a simulation scene on the map; these coordinates do not represent measured traffic at that location.

### Optional installation

1. Install the main project requirements and initialize the database, including the source-type migration:

   ```bash
   python -m pip install -r requirements.txt
   alembic upgrade head
   ```

2. Install SUMO (the `sumo` and `netconvert` executables) separately, then install the optional Python bindings:

   ```bash
   python -m pip install -r requirements-simulation.txt
   ```

   Add SUMO's `bin` directory to `PATH` or configure `SUMO_HOME` to the SUMO installation root. `SUMO_BINARY`, `NETCONVERT_BINARY`, and `TRAFFIC_API_BASE_URL` may override binary/API discovery. If SUMO is not installed, the live video mode is unaffected and simulation controls report the missing prerequisites.

### Starting a simulation

Start the existing FastAPI service and Vite dashboard as described above, then open the dashboard and select **SIMULATION**. Choose one of the backend-provided scenarios: Normal traffic, Heavy congestion, Sudden stop, Road blockage, Wrong-way scenario, Traffic surge, or Signal-related congestion. The start request creates a dedicated `SIMULATION` camera record, and SUMO vehicle tracks, traffic metrics, and actual anomaly-engine events arrive through the existing backend ingestion service. Use **STOP** to end the child SUMO/TraCI controller. Switch back to **LIVE VIDEO** to select cameras and resume the real annotated-video interface.

The simulation controls also show SUMO/TraCI/netconvert readiness and controller errors. The simulation monitor intentionally shows a no-video state instead of fabricating footage. The map uses SUMO-provided vehicle coordinates and will show only backend-reported alerts; scenario names do not automatically create alerts. Thresholds and warm-up are configured in [simulation/sumo/config.yaml](../simulation/sumo/config.yaml). In the synthetic network, wrong-way behavior is applied with TraCI and detection still depends on the configured anomaly engine region and persistence settings. The optional Isolation Forest is disabled in simulation by default; enable it only after training on representative simulation features.

### Source and data flow

See [docs/architecture.md](../docs/architecture.md) for the source-neutral frame contract and component flow. [DEMO.md](../DEMO.md) contains a 3–5 minute presentation sequence and notes the optional runtime prerequisites.

SUMO uses its own metric Cartesian network and TraCI state controls; Python support can be installed separately from the SUMO application binaries. See the [official SUMO TraCI integration guide](https://sumo.dlr.de/docs/TraCI/Interfacing_TraCI_from_Python.html) and [SUMO downloads guide](https://sumo.dlr.de/docs/Downloads.php).

## Local 3D signal-control demonstration

The `/demo` page is a separate, frontend-local presentation simulation. It uses a compact local signal/vehicle engine and either loaded Bengaluru road geometry or a clearly labeled grid fallback. From `/map`, use **Signal demo** to open the three-intersection adaptive signal and emergency-corridor simulation; its exit control returns to the map. It is independent from the YOLO video pipeline, the SUMO/TraCI backend source, PostgreSQL, and WebSockets; its values are synthetic demonstration output, never real traffic measurements. Development enables the route by default unless `VITE_SIMULATION_DEMO=false`; a production build requires `VITE_SIMULATION_DEMO=true`.

From the project root, install the frontend dependencies once and start Vite on its configured local port:

```bash
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://127.0.0.1:5173/demo**. The port is set in `frontend/vite.config.ts`; `--strictPort` makes Vite stop with an error if it is occupied instead of silently selecting another one. This page does not need FastAPI, WebSockets, the database, YOLO, or SUMO for its local simulation. It uses remote MapLibre tiles when available and switches to a local procedural map when road tiles are missing. If WebGL is unavailable, the simulation engine still runs and a local 2D scene shows its current vehicles and signal states. DEM terrain is optional and disabled by default.

In Vite development, the map and simulation start with the local procedural street/building style so external tile availability is not a startup requirement. Set `VITE_LOCAL_MAP_DEMO=false` in `frontend/.env.local` to exercise the remote basemap path; tile failures still fall back locally. A lost WebGL context shows the current local 2D scene while MapLibre attempts recovery. The page starts in **DEMO MODE** with developer diagnostics hidden. Switch to **DEV MODE** to open the collapsible diagnostics and Three.js renderer panel. The visible status, simulation clock, metrics, and FPS indicator are wired to the running engine and active render loop; FPS stays unavailable until a real render measurement arrives.

Use **START AUTO DEMO** for the configurable 8-stage walkthrough: normal traffic, peak demand, a traffic surge, congestion, adaptive recovery, ambulance dispatch, its emergency corridor, and normal-demand recovery. Each stage displays the configured arrival rate and expected behavior alongside live engine counts. Use **START DEMO** or **RESET SIMULATION** to reset the simulation clock, signals, scenario, and seeded traffic before running. Use **FIXED**, **ADAPTIVE**, or **MANUAL** to control signal timing; manual controls set either approach to green, yellow, or red, and signal selection chooses which intersection to operate. Set traffic volume, simulation speed, weather, and time of day from the top controls. **PEAK HOUR**, **TRAFFIC SURGE**, and **CREATE CONGESTION** change vehicle arrivals and signal holds. Select a vehicle in the inspector to pause/resume it, adjust target speed, attempt a safe lane change, reroute it, and follow its route. Click an asphalt road segment to inspect its simulated vehicle count, density, average speed, queue, and road transitions per simulated minute. Use overview, intersection, road-level, cinematic, top-down, reset-camera, and follow-vehicle controls to inspect the scene. **COMPARE MATCHED 120s RUNS** creates separate fixed and adaptive simulations from identical seeded traffic, network, volume, weather, and time-of-day conditions. Those figures are simulated output, not field measurements.

Adaptive control evaluates live per-intersection queues, approaching vehicles, their current and oldest waits, and time since each phase was served every 3 simulated seconds. Timing and score weights are centralized in `frontend/src/demo/demoConfig.ts`: minimum green 12s, maximum green 34s, 3s yellow, 1.5s all-red clearance, 5s green extensions, demand hysteresis, and a 24s starvation threshold. The development **DEBUG** panel shows the selected signal's phase age, demand scores, queue, approach count, wait summaries, last phase change, and decision reason. The renderer's FPS comes from the active Three.js render loop; when it is not rendering the panel reports that state instead of displaying simulation tick rate as FPS.

The matched validation suite runs five 120s PEAK HOUR trials (seeds 731–735) with identical initial signals and a shared scheduled demand plan for each fixed/adaptive pair. Mean results from the current validation run: fixed 4.445s wait, 32.403 average queue, 73 road crossings/minute, and 21.6 completed vehicles; adaptive 4.037s wait, 31.442 average queue, 74 road crossings/minute, and 21.2 completed vehicles. The scheduled origins, destinations, types, and arrival times match. Physical insertion can be delayed differently when an origin road is occupied; the comparison reports those admissions separately. During recovery, a queue may fall at 30s and refill by 60s under continuing arrivals, so recovery events indicate measured discharge, not a guarantee that the network is fully clear.

Run the local simulation-engine integration checks from `frontend/` with `npm run test:simulation`. These use the local fallback road graph and exercise real engine state, including the paired controller comparison; they do not test browser rendering. No Playwright, Puppeteer, or React DOM browser-testing package is installed, so use the **Quick local verification** steps in [DEMO.md](../DEMO.md) for the visual/UI smoke check instead of treating the engine suite or an HTTP 200 as a browser test.

The visual limitations are deliberate: the local demonstration is not fed by the actual AI anomaly engine and does not emit backend alerts. The simulation's lightweight car-following and signal-control rules are educational, and the public basemap/terrain services can vary by network and browser.

## Phase 11: application-wide demo runtime

The React app now keeps the local signal simulation in its top-level `TrafficProvider`. Dashboard, vehicles, signals, analytics, anomaly history, emergency status, and the 3D map read the same engine snapshot and history; changing routes does not create or reset another engine. The exported source-aware `runtime` view switches between local simulation state and the selected backend camera observations. When the source is simulation, `runtime.anomalies` is empty: local controller/scenario messages are exposed separately as `simulationEvents` and are never shown as AI detections.

From **Dashboard**, use **Start Demo** to switch to the local simulation and run the PEAK HOUR preset. Use **/demo** or **3D Map** to inspect the same vehicles, signals, routes, emergency corridor, and camera follow behavior. **Start Auto Demo** runs the eight configured scenario stages from the shared provider; it continues while navigating among app pages. **Stop Auto Demo** cancels its pending phase timer. **Reset Simulation** clears the engine state, events, and collected simulation history before reseeding the initial traffic. Switching to **LIVE VIDEO** restores the backend camera metrics, vehicle observations, and AI anomaly records without merging them with simulation output.

Run the frontend readiness tests and production build from `frontend/`:

```bash
npm run test:demo-readiness
npm run test:simulation
npm run build
```

The integration tests exercise one shared provider state across page consumers, live/simulation source projection, the provider's reset and auto-demo ownership, and the route-to-map vehicle follow link. They do not replace a visual browser check. The local auto-demo engine is still an educational frontend simulation; only backend anomaly records are AI anomaly events.

