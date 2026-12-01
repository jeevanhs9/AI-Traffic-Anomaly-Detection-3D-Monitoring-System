# Judge demo: AI Traffic Anomaly Detection & 3D Monitoring System

## Phase 11: full-app local demo integration

The app-level provider owns one local traffic simulation shared across Dashboard, Vehicles, Signals, Analytics, Anomaly History, Emergency, and the 3D map. Start the frontend, open **http://127.0.0.1:5173/dashboard**, and click **Start Demo**. The source switches to **SIMULATION** and the PEAK HOUR preset runs from the same engine used by the other pages. Open Vehicles or Signals to inspect current state, then use **3D Map** to follow a vehicle or inspect an intersection. Return to Dashboard; its metrics and event history still reflect that same run.

The **Start Auto Demo** control on the 3D simulation starts the eight-stage sequence from the app provider. It keeps progressing when you navigate away from the map. Reopen the map to see the current stage and follow its local camera view. Choose **Stop Auto Demo** to cancel the schedule, or **Reset Simulation** to clear engine events and sampled history and reseed the run. Switching to **LIVE VIDEO** restores the backend camera source and cancels the remaining local scenario schedule. Local simulation messages are labeled as engine events; they are not AI anomaly detections. In simulation mode the anomaly list is empty unless/until real backend events are selected from live mode.

The shared runtime integration check is `cd frontend && npm run test:demo-readiness`. This checks shared provider state, the live/simulation source adapter, route ownership of the persistent demo timer, and vehicle-to-map navigation. It is not a browser-rendering test.

**Length:** about 4 minutes. The SUMO segment requires SUMO, `netconvert`, TraCI, a running FastAPI backend, and PostgreSQL/PostGIS. If SUMO is unavailable, demonstrate the live-video path with a local clip and disclose that the simulation controller is not enabled in that environment.

## Local 3D signal simulation (no backend required)

To show the interactive frontend simulation independently of SUMO and the backend, run these commands from the project root:

```powershell
Set-Location frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://127.0.0.1:5173/demo**. The simulation route is enabled automatically in Vite development mode; no API, WebSocket, PostgreSQL/PostGIS, YOLO, or SUMO service is required for its local vehicles, signals, clock, and metrics. If port 5173 is already occupied, stop the other Vite process or choose a free port in both the command and URL. The page uses local synthetic traffic and must be described as a frontend demonstration, not recorded or measured traffic.

### Quick local verification

1. On page load, confirm **SIMULATION RUNNING**, a changing **SIM TIME**, a rendered FPS value, vehicles on the 3D road scene, and changing engine metrics. FPS remains a dash until the Three.js render loop reports its measurement.
2. Press **PAUSE** and confirm the status changes to **SIMULATION PAUSED** and simulation time stops; press **RESUME**.
3. Select **PEAK HOUR**, **TRAFFIC SURGE**, or **UNBALANCED** and confirm the scenario label, approach demand, and vehicle/queue metrics respond. Choose **ADAPTIVE** and inspect the decision/reason panel.
4. Select **CONGESTION** using **CREATE CONGESTION** and inspect the signal queue; then choose **AMBULANCE** and confirm the simulated emergency vehicle and corridor controls appear.
5. Press **RESET SIMULATION** and confirm the engine returns to normal demand, adaptive signals, a zeroed simulation clock, and its clean seeded starting traffic. **START DEMO** performs the same clean reset and starts running.
6. The page opens in **DEMO MODE**, which hides developer diagnostics. Toggle it to **DEV MODE** to reveal the collapsible debug panel and Three.js renderer diagnostics.

1. Let the map finish loading; its labels identify loaded Bengaluru roads or the local demo-grid fallback and basemap/procedural buildings.
2. Show the moving 3D vehicles, signal heads, countdown, queue and telemetry. Switch density shading off if it obscures the vehicles; turn it back on to show the computed occupancy proxy.
3. Choose **UNBALANCED** and point out the changed local demand and the adaptive signal decision. Switch between **FIXED** and **ADAPTIVE** after the comparison cards collect sample intervals.
4. Click **START AUTO DEMO** and follow its configurable 8-stage sequence. Each stage shows its configured arrival rate, expected behavior, and current engine counts. It includes the ambulance scenario and green corridor; route completion may take longer on different loaded road graphs.
5. Switch between **DARK/LIGHT**, **2D/3D**, follow modes, and fullscreen to show the map controls.

Use the separate judge walkthrough below for actual YOLO/live video and backend-fed SUMO data. Do not describe this local frontend demo's event labels or metric values as backend AI anomaly detections.

## Before the presentation

1. Install the main app requirements, optional SUMO bindings, and SUMO binaries. Add the SUMO `bin` directory to `PATH` or configure `SUMO_HOME`.
2. Configure `.env` with a working PostGIS `DATABASE_URL`, then run `alembic upgrade head` from the project root.
3. In terminal 1, start the API: `python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload`.
4. In terminal 2, start the UI: `cd frontend` then `npm run dev`. Open the Vite URL shown in the terminal.
5. Confirm the API and DB health indicators are healthy and the simulation readiness panel reports SUMO, TraCI, and netconvert ready. On first start, the adapter builds its local synthetic network.
6. To show live video first, register a `LIVE_VIDEO` camera through `POST /api/cameras`, put an MP4 in `data/videos/`, configure `.env` with `TRAFFIC_BACKEND_URL=http://127.0.0.1:8000` and that camera ID, then run `python ai/detection/video_detector.py --source data/videos/traffic.mp4`. If no clip/camera is prepared, skip the live-stream step and state that clearly.

## Timed walkthrough

### 0:00–0:40 — Explain the two sources

Open the dashboard in **LIVE VIDEO** mode and identify the live monitor, traffic metrics, anomaly history, and 3D map. Explain that the AI camera pipeline and the SUMO simulation are separate inputs to one unified backend contract. If a live camera/clip is configured, point out the annotated stream and note that no historical video replay is claimed.

### 0:40–1:20 — Switch to simulation

Select **SIMULATION**. Read the visible simulated-data label and readiness status aloud. Start **NORMAL TRAFFIC** and show vehicle tracks/metrics arriving through the backend. Open **3D map** to show that SUMO coordinates drive map vehicles through the same traffic WebSocket.

### 1:20–2:45 — Trigger behavior scenarios

Return to **Live monitor** and select **HEAVY CONGESTION** or **TRAFFIC SURGE**. Let the configured warm-up/intervention run, then point to the resulting time-series metrics and any alerts the existing rules actually emit. Next select **SUDDEN STOP** or **ROAD BLOCKAGE**; inspect the active traffic data and, if the anomaly engine reports an event, select it to view its actual location and affected IDs on the map.

Do not promise a specific alert type or confidence value. Scenario interventions change SUMO state; anomaly cards and map pulses appear only when the AI engine returns an event.

### 2:45–3:30 — Explain traceability and limitations

Show the source label, camera/source record, system-health indicator, and the backend event/history flow. Explain that the map's location is a synthetic network placement near a visualization anchor, not a survey of a real road. Explain that simulation speeds/metrics are not real-world camera measurements.

### 3:30–4:00 — Close cleanly

Press **STOP**, confirm telemetry stops updating, and switch back to **LIVE VIDEO** to show the original source remains selectable. End with the shared flow: source adapter → analytics → anomaly engine → FastAPI → WebSockets → React/map.

## Fallback when SUMO is unavailable

The simulation controls report missing prerequisites and do not generate replacement traffic. Continue with a local real-video clip if available. State plainly that live-video detection works independently and that SUMO could not be run in the current demo environment.
