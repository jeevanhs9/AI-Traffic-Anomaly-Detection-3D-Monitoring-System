# Phase 10 architecture: live video and SUMO

The development-only `/demo` signal presentation is a separate frontend path. It constructs a local synthetic road fallback only when the map's road graph cannot supply a connected corridor, and its local engine feeds the same reusable MapLibre/Three.js presentation layers. It does not call the live AI pipeline or backend and is disabled in production.

## Shared data path

```mermaid
flowchart LR
  subgraph live[Live video source]
    V[OpenCV video] --> Y[YOLO detection] --> B[ByteTrack]
  end
  subgraph sim[Optional SUMO source]
    S[SUMO simulation] --> T[TraCI adapter]
  end
  B --> A[TrafficAnalyzer]
  T --> A
  A --> E[AnomalyEngine]
  E --> U[UnifiedTrafficFrame]
  U --> P[BackendPublisher]
  P --> I[FastAPI frame ingestion]
  I --> D[(PostgreSQL / PostGIS)]
  I --> W[Traffic and anomaly WebSockets]
  W --> R[React dashboard and 3D map]
  B --> N[Live frame annotation and MJPEG]
```

Both sources produce normalized tracked vehicles for the same `TrafficAnalyzer` and `AnomalyEngine` implementations, then package a common [`UnifiedTrafficFrame`](../ai/traffic_frame.py) contract with frame number, traffic metrics, tracks, and engine-produced anomaly events. The publisher translates it into the established backend ingestion schema. FastAPI stores records and broadcasts them through the same WebSockets; the React dashboard filters cameras by the persisted `source_type`.

## SUMO source boundary

- `simulation/sumo/adapter.py` is a source adapter. It reads the live TraCI state, maintains stable demo vehicle IDs and short trajectories, derives positions and speeds through the shared analyzer, and asks the existing anomaly engine for events.
- `simulation/sumo/scenarios.py` applies interventions to SUMO state. It does not insert anomaly events. The engine must observe a configured signal before an alert is published.
- `simulation/sumo/controller.py` owns the simulation loop and publishes normalized frames with the existing `BackendPublisher`.
- `backend/app/simulation_manager.py` owns one isolated controller process per API worker, writes its logs under `data/logs/`, and handles shutdown.
- `backend/app/main.py` exposes `/api/simulation/scenarios`, `/api/simulation/status`, `/api/simulation/start`, `/api/simulation/stop`, and `/api/system/status`.
- `source_type` is persisted on cameras (`LIVE_VIDEO` or `SIMULATION`) so the dashboard can separate source modes. The migration is `20261124_0002_simulation_source`.

## Simulation coordinate and measurement limits

SUMO positions and speeds are simulation outputs. The demo adapter maps local network coordinates to small WGS84 offsets around `map_origin` for 3D map rendering. The default anchor is a visualization convenience and does not assert that the simulated road layout or vehicles exist at that real-world location. All simulation panels and camera records identify the source as simulated. SUMO speed values remain simulation-derived; the dashboard must not claim real-world traffic measurements or camera-calibrated speed.

Map vehicle and anomaly updates arrive through backend WebSockets; no second simulation-only frontend data model is introduced. SUMO has no annotated video stream, so the monitor displays an explicit no-video state while retaining metrics, history, anomaly details, and map telemetry.

## Operations and limits

- SUMO and `netconvert` binaries are optional and installed separately from the main Python requirements. The Python `traci` and `sumolib` bindings are listed in `requirements-simulation.txt`.
- The sample network is built from checked-in `.nod.xml`, `.edg.xml`, and `.rou.xml` sources when the generated `demo.net.xml` is missing.
- One simulation camera is shared by scenarios. Starting a different scenario stops and replaces the running controller process.
- Each controller is a separate process, but the current manager is in-memory per FastAPI worker. For multiple workers or multiple API replicas, use a single simulation-control service or a distributed lease before deployment.
- The demo uses one API process and local PostgreSQL/PostGIS. Authentication, distributed WebSocket broadcast, and multi-user simulation ownership are outside this academic implementation.
- Scenario detection depends on the same configurable rule thresholds used by the AI engine. The optional Isolation Forest is off by default for simulation; it can be enabled in `simulation/sumo/config.yaml` after training on representative simulation features. A scenario can run without emitting the expected alert if the signal does not satisfy those rules; no alert is synthesized for a demonstration.

## Source references

SUMO defines network and route input separately, uses TraCI for Python integration and state control, and represents the network in metric Cartesian coordinates before optional geo projection. See the [SUMO TraCI guide](https://sumo.dlr.de/docs/TraCI/Interfacing_TraCI_from_Python.html), [simulation input overview](https://sumo.dlr.de/docs/Simulation/Basic_Definition.html), and [geo-coordinate documentation](https://sumo.dlr.de/docs/Geo-Coordinates.html).
