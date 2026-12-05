# Live AI Dashboard Acceptance Report

**Latest verification:** 2026-12-04  
**Inference measurement date:** 2026-12-03  
**Purpose:** Record what the current local live YOLO + ByteTrack pipeline actually did. This report is not an accuracy claim.

## Setup inspected

- Configured weights: `yolo11n.pt` (YOLO11 nano pretrained weights already present in the repository).
- Runtime device: CPU; CUDA was unavailable.
- Model classes: `car`, `bus`, `truck`, `motorcycle`, and `bicycle`.
- Tracker: Ultralytics' official `BYTETracker`, initialized per video/webcam session using values in `config/config.yaml`.
- The model does not expose an `ambulance` class. No ambulance-trained weights or dataset configuration were found.
- `data/videos/` contains no sample video. The checked-in `frontend/public/demo/traffic.mp4` was used; it is a stylized animation, not CCTV footage.

## Measurements

### Reproducible diagnostic on the checked-in clips (2026-12-04)

The `ai.detection.diagnose_video` command was added to inspect the actual source frame before tracking and produce separate YOLO-only and ByteTrack outputs. The only video files available in the checkout are the two labeled frontend demos; neither is real CCTV footage. Both report 960×540, 20 FPS, 240 frames, and 12 seconds. Running the configured `yolo11n.pt` model on the first 181 frames of each file produced **zero raw detections and zero ByteTrack IDs** at configured confidence 0.08. On frames 0, 30, 60, 90, 120, and 180, each threshold (0.05, 0.10, 0.15, 0.20, 0.25) also produced zero detections. Mean configured-threshold YOLO time was 56.40 ms on `traffic.mp4` and 69.31 ms on `traffic-demo.mp4`; ByteTrack averaged 0.43 ms and 0.47 ms respectively. These are tests on stylized demo images, not traffic-detection accuracy measurements.

Diagnostic input image and raw/tracked videos are generated in ignored `debug/` directories. The exact YOLO class list, mapped class IDs, ByteTrack configuration, per-frame threshold output, and timing are recorded in the corresponding `debug/traffic-landing.log` and `debug/traffic-demo.log` files.

**Real-upload acceptance remains unverified:** no user-provided traffic video is present in `data/videos/` or the current workspace. Run the diagnostic command from the README with the same original MP4 used in the browser. Do not mark detections, track stability, or the full live dashboard path as accepted until that run shows vehicles on the actual traffic footage.

`GET /ai/health` loaded the model and initialized a ByteTrack probe successfully. The discarded model warm-up took **2728.54 ms** on this CPU. Its blank-frame output is not returned as a detection and does not enter tracking, analytics, persistence, or the UI.

| Input | Frames processed | Detections / IDs | Mean YOLO inference | Mean ByteTrack | Mean AI pipeline | Pipeline throughput |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Checked-in stylized clip, first 20 frames | 20 | 0 / 0 | 42.62 ms | 0.27 ms | 43.01 ms | 23.25 frames/s |
| Local webcam device 0, first 10 frames | 10 | 0 / 0 | 45.22 ms | 0.29 ms | 45.63 ms | 21.92 frames/s |

A separate temporary-SQLite API integration run returned AI health `ready`, processed one actual JPEG at **118.43 ms server-side pipeline time**, accepted its zero-track result, emitted `TRAFFIC_UPDATE` over `/ws/traffic`, and closed the source session. Its cold warm-up was **2319.22 ms**. Timing differs between runs and is reported separately; the 118.43 ms figure is not browser-to-dashboard latency.

Throughput is calculated from the local AI processing duration only. It excludes browser JPEG encoding, HTTP transport, database writes, WebSocket delivery, and rendering. The dashboard defaults to sampling at 5 FPS; `VITE_DETECTION_FRAME_RATE` can configure this between 1 and 15 FPS. These runs did not yield detected vehicles, so they demonstrate that the source and processing paths ran, but they do **not** validate vehicle recall, class accuracy, ID stability, ID switches, occlusion recovery, or anomaly quality. The webcam test saved no camera frames; scene contents were not independently labeled.

## Integration checks

- The health route reports the configured model, device, supported classes, warm-up status, and ByteTrack readiness; model/tracker initialization errors are returned instead of synthetic boxes.
- Browser upload and webcam use the same sampled-JPEG inference endpoint and session-scoped ByteTrack pipeline.
- The exact JPEG that was inferred is shown under its annotations, avoiding overlays that drift onto a later video frame.
- Structured tracks include confidence, bounding box, center, track ID, and trajectory. Metadata is stored and included in traffic WebSocket updates.
- The existing ByteTrack unit test passes consecutive synthetic detector outputs and confirms an ID persists between those frames; it does not establish ID-switch rates on real video.
- Detection sessions are closed when the user stops or changes a source, the webcam ends, or an uploaded video ends.
- A temporary-SQLite end-to-end API check posted an actual sampled JPEG, persisted the true zero-detection result, received the corresponding `TRAFFIC_UPDATE`, and closed the source session. No project database file was used for that check.

## Live road/lane compliance context

- `config/camera_regions.yaml` defines opt-in profiles whose lane polygons are normalized image coordinates measured against the exact camera view. The checked-in default profile is disabled and contains no invented geometry.
- The uploaded-video/webcam workspace loads configured profiles from `GET /api/compliance/camera-profiles`. The chosen profile is pinned to the ByteTrack session; changing it requires a new source session.
- For each real tracked center, the backend assigns the first matching configured polygon and forwards its road, lane, lane type, allowed vehicle classes, speed limit, expected image-axis direction, and intersection ID through frame ingestion and the traffic WebSocket. A track outside all polygons is marked `outside_configured_lanes`.
- Direction comes from the track trajectory and is debounced by the configured frame count. The existing compliance engine only emits wrong-way when the stabilized direction opposes the profile direction. Configured lane vehicle restrictions can emit `WRONG_LANE`; ordinary lane movement alone is not considered a violation.
- Over-speeding requires both a measured `meters_per_pixel` scale and the configured speed tolerance and confirmation duration. With no scale, speeds remain relative px/s and are not passed to the km/h compliance check.
- The Vehicle Dashboard consumes live track metadata and active rule states from the existing traffic WebSocket. It loads persisted violation history on source/camera changes rather than polling for live tracks, and shows live records as `OBSERVED ONLY`; simulation records retain their separate demo-only challan preview.
- The current checked-in profile has no calibrated lanes or scale, so live road/lane checks are intentionally off by default. Supplying measured polygons and a valid scale requires camera-specific calibration and a backend restart.

## Verification after camera-context integration

- Python compile check passed; **36 backend tests passed**, including upload metadata forwarding, WebSocket source/frame timestamps, model class mapping, ByteTrack, analytics, anomaly, and camera-context cases.
- The production frontend build passed; **28 frontend tests passed** across camera, simulation, demo-readiness, and visual-environment suites.
- Alembic reports a single migration head at `20261203_0008`. `git diff --check` found no whitespace errors.
- No PostgreSQL instance or calibrated camera feed was available here, so the Alembic migration was not applied to a live PostgreSQL database and live violation precision was not measured on camera footage.
- The build still reports a large MapLibre bundle chunk. Frontend unit runs also log a Vite WebSocket HMR port-in-use warning in this environment; the tests exit successfully.

## Limits and follow-up needed

- No labeled CCTV footage was available, so detection and tracking quality still needs evaluation on representative traffic video with manually checked ground truth.
- Ambulance detection is unsupported by the configured COCO model. Configure a model trained with an actual `ambulance` class before expecting ambulance events.
- Live camera coordinates are image coordinates. There is no camera calibration, intersection mapping, or backend live signal-priority controller, so a webcam detection cannot safely request a real intersection phase. The existing local signal simulation remains separate.
- Speed and direction from an uncalibrated camera are relative estimates and cannot be treated as geographic direction or physical km/h.
- No live camera profile is enabled in the repository. Live violations cannot be observed until a user calibrates that specific camera view; no synthetic violations are generated to fill the gap.
- CPU timing varies with machine load and input dimensions; the figures above are one local run, not a real-time guarantee.
