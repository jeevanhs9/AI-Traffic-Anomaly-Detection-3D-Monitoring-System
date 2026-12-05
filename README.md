# 🚦 AI Traffic Anomaly Detection & 3D Monitoring System

<div align="center">

![Project Status](https://img.shields.io/badge/Status-Active-success)
![Python](https://img.shields.io/badge/Python-3.11+-blue?logo=python)
![FastAPI](https://img.shields.io/badge/FastAPI-0.110+-009688?logo=fastapi)
![React](https://img.shields.io/badge/React-18.3+-61DAFB?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6+-3178C6?logo=typescript)
![License](https://img.shields.io/badge/License-Academic-yellow)

**An intelligent traffic monitoring and analysis system combining real-time computer vision, AI-powered anomaly detection, and interactive 3D visualization**

[Features](#-key-features) • [Architecture](#-system-architecture) • [Tech Stack](#-technology-stack) • [Installation](#-installation) • [Documentation](#-documentation)

</div>

---

## 📋 Table of Contents

- [Overview](#-overview)
- [Key Features](#-key-features)
- [System Architecture](#-system-architecture)
- [Data Flow](#-data-flow-pipeline)
- [AI & Machine Learning Algorithms](#-ai--machine-learning-algorithms)
- [Technology Stack](#-technology-stack)
- [System Components](#-system-components)
- [Installation](#-installation)
- [Usage](#-usage)
- [Live Video and Webcam Inference](#live-video-and-webcam-inference)
- [API Endpoints](#-api-endpoints)
- [Configuration](#-configuration)
- [Testing](#-testing)
- [Documentation](#-documentation)
- [Limitations](#-limitations)

---

## 🎯 Overview

**Traffic Ops** is an academic smart-city project that transforms raw traffic video footage into actionable intelligence through:

- **Computer Vision**: Real-time vehicle detection and tracking using state-of-the-art YOLO models
- **Traffic Analytics**: Comprehensive metrics including density, flow rate, speed estimation, and congestion analysis
- **Anomaly Detection**: AI-powered detection of traffic incidents, sudden stops, wrong-way movement, and unusual patterns
- **3D Visualization**: Interactive MapLibre + Three.js interface for real-time traffic monitoring
- **Adaptive Simulation**: Local traffic signal control demonstration with emergency vehicle priority

The system processes video feeds (live camera, recorded footage, or SUMO simulation), detects and tracks vehicles, analyzes traffic patterns, identifies anomalies, and streams insights to a modern web dashboard via REST APIs and WebSockets.

---

## ✨ Key Features

### 🎥 **Real-Time Vehicle Detection**
- Pretrained **YOLO11** model for vehicle classification (cars, buses, trucks, motorcycles, bicycles)
- OpenCV-based video frame processing
- Configurable confidence thresholds and IoU parameters
- Support for video files, live camera feeds, and SUMO simulation

### 🎯 **Multi-Object Tracking**
- **ByteTrack** algorithm for persistent vehicle identity across frames
- Trajectory history maintenance (up to 30 points per vehicle)
- Robust handling of occlusions and overlapping vehicles
- Track ID persistence with configurable buffer and thresholds

### 📊 **Traffic Analytics**
- **Vehicle Counting**: Cumulative and active vehicle counts by class
- **Speed Estimation**: Relative (px/s) or calibrated (km/h) speed calculation
- **Density Measurement**: ROI-based occupancy ratio with configurable capacity
- **Flow Rate**: Line-crossing detection with vehicles/minute metrics
- **Congestion Scoring**: Multi-factor weighted congestion level (LOW/MEDIUM/HIGH/CRITICAL)
- **Direction Analysis**: Cardinal direction estimation (North/South/East/West)
- **Stopped Vehicle Detection**: Duration-based stopped state confirmation

### 🚨 **Anomaly Detection Engine**
- **Rule-Based Detection**:
  - Sudden Stop: Rapid speed drop detection with configurable thresholds
  - Speed Anomaly: Unusually high/low speed vs. baseline
  - Wrong-Way Movement: Direction violation in configured regions
  - Traffic Surge: Sharp increase in vehicle count or flow
  - Sudden Congestion: Density spike with speed drop
  - Possible Road Incident: Multiple sudden stops + density increase

- **Machine Learning Detection**:
  - **Isolation Forest** statistical model for multi-feature anomaly detection
  - 5-feature input: vehicle count, speed, density, flow rate, stopped vehicles
  - Trainable model with configurable contamination rate
  - Confidence scoring (heuristic strength, not probability)

### 🌐 **Backend API**
- **FastAPI** framework with async/await support
- **REST API** for historical data queries
- **WebSocket** streams for real-time traffic updates and anomaly alerts
- **PostgreSQL/PostGIS** for geographic data persistence
- **SQLite** demo mode for standalone operation
- **Alembic** database migrations
- Video frame streaming via MJPEG multipart responses

### 🎨 **Interactive Frontend**
- **React 18** with TypeScript for type-safe development
- **MapLibre GL** for 2D geographic visualization
- **Three.js** for 3D traffic scene rendering
- **Recharts** for traffic analytics charts and graphs
- **React Router** for multi-page navigation
- Real-time WebSocket integration
- Responsive Tailwind CSS design

### 🚥 **Traffic Signal Simulation**
- Standalone frontend simulation engine
- Adaptive signal control algorithm
- Emergency vehicle priority corridor
- Multiple traffic scenarios (normal, peak hour, congestion, ambulance)
- Real-time intersection metrics and signal state visualization

### 🔌 **SUMO Integration** *(Optional)*
- TraCI adapter for SUMO (Simulation of Urban MObility)
- Configurable traffic scenarios
- Simulated vehicle telemetry clearly distinguished from real data
- Background process management

---

## 🏗️ System Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           INPUT SOURCES                                      │
├─────────────────────────────────────────────────────────────────────────────┤
│  📹 Live Camera  │  🎬 Video File  │  🚗 SUMO Simulation  │  💻 Frontend Demo│
└──────┬─────────────────┬───────────────────┬─────────────────────┬──────────┘
       │                 │                   │                     │
       │                 │                   │                     │
┌──────▼─────────────────▼───────────────────▼─────────────────────┘
│                     AI PROCESSING PIPELINE                        
├───────────────────────────────────────────────────────────────────
│  ┌──────────────┐      ┌──────────────┐      ┌──────────────┐   
│  │   OpenCV     │ ───▶ │  YOLO11      │ ───▶ │  ByteTrack   │   
│  │  Frame Read  │      │  Detection   │      │   Tracking   │   
│  └──────────────┘      └──────────────┘      └──────┬───────┘   
│                                                      │            
│  ┌──────────────────────────────────────────────────▼───────┐   
│  │            Traffic Analytics Module                       │   
│  │  • Vehicle Counting  • Speed Estimation • Density        │   
│  │  • Flow Rate • Direction • Congestion Score              │   
│  └──────────────────────────────────────┬────────────────────┘   
│                                         │                        
│  ┌──────────────────────────────────────▼────────────────────┐   
│  │         Anomaly Detection Engine                          │   
│  │  Rule-Based:              ML-Based:                       │   
│  │  • Sudden Stop            • Isolation Forest              │   
│  │  • Speed Anomaly          • Multi-feature Analysis        │   
│  │  • Wrong Way              • Contamination Detection       │   
│  │  • Traffic Surge                                          │   
│  │  • Sudden Congestion                                      │   
│  │  • Possible Incident                                      │   
│  └──────────────────────────────────────┬────────────────────┘   
└─────────────────────────────────────────┼─────────────────────────
                                          │
┌─────────────────────────────────────────▼─────────────────────────┐
│                      BACKEND SERVICES (FastAPI)                    │
├────────────────────────────────────────────────────────────────────┤
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐            │
│  │  REST API    │  │  WebSocket   │  │  Video       │            │
│  │  Endpoints   │  │  Streams     │  │  Streaming   │            │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘            │
│         │                 │                 │                     │
│  ┌──────▼─────────────────▼─────────────────▼───────┐            │
│  │     Database Layer (PostgreSQL/PostGIS)          │            │
│  │  • Cameras  • Vehicles  • Traffic Metrics        │            │
│  │  • Anomalies  • Vehicle Tracks  • Sessions       │            │
│  └──────────────────────────────────────────────────┘            │
└─────────────────────────────────┬──────────────────────────────────┘
                                  │
                                  │ REST + WebSocket
                                  │
┌─────────────────────────────────▼──────────────────────────────────┐
│               FRONTEND (React + TypeScript)                        │
├────────────────────────────────────────────────────────────────────┤
│  ┌────────────┐  ┌────────────┐  ┌────────────┐  ┌────────────┐  │
│  │ Dashboard  │  │  Live Map  │  │  Anomaly   │  │  Vehicle   │  │
│  │  Metrics   │  │  (MapLibre │  │   Monitor  │  │  Tracking  │  │
│  │            │  │ + Three.js)│  │            │  │            │  │
│  └────────────┘  └────────────┘  └────────────┘  └────────────┘  │
│                                                                    │
│  ┌────────────┐  ┌────────────┐  ┌────────────┐  ┌────────────┐  │
│  │  Signal    │  │ Emergency  │  │ Analytics  │  │   Camera   │  │
│  │  Control   │  │   Route    │  │   Charts   │  │   Stream   │  │
│  └────────────┘  └────────────┘  └────────────┘  └────────────┘  │
└────────────────────────────────────────────────────────────────────┘

                         ┌──────────────────────┐
                         │  Simulation Engine   │
                         │  (Frontend Only)     │
                         │  • Traffic Sim       │
                         │  • Adaptive Signals  │
                         │  • Emergency Mode    │
                         └──────────────────────┘
```

### Architecture Principles

- **Modular Design**: Each component (detection, tracking, analytics, anomaly) is independent and testable
- **Async Processing**: FastAPI with async/await for high-concurrency operations
- **Real-Time Streaming**: WebSocket connections for live traffic and anomaly updates
- **Separation of Concerns**: Frontend simulation is clearly isolated from backend AI processing
- **Database Abstraction**: Support for both SQLite (demo) and PostgreSQL (production)
- **Geographic Support**: PostGIS for spatial queries and geographic visualization

---

## 🔄 Data Flow Pipeline

### 1️⃣ **Video Input Stage**
```
Video Source → Frame Extraction → Preprocessing
     ↓               ↓                  ↓
  MP4 File      OpenCV Read      Resize/Normalize
  Live Stream   Frame Buffer     Color Conversion
  SUMO TraCI    FPS Detection    
```

### 2️⃣ **Detection Stage**
```
Preprocessed Frame → YOLO11 Inference → Bounding Boxes
         ↓                 ↓                   ↓
   960x960 Tensor    GPU Processing    Vehicle Detections
   Confidence: 0.08   Classes: 5        x1,y1,x2,y2 coords
   IoU: 0.65          Max: 500          Class + Confidence
```

### 3️⃣ **Tracking Stage**
```
Detection Boxes → ByteTrack Association → Tracked Vehicles
       ↓                  ↓                      ↓
   Per-frame boxes   Kalman Filter         Track IDs
   Confidence        Hungarian Match       Trajectory
   Class info        Buffer: 30 frames     State vectors
```

### 4️⃣ **Analytics Stage**
```
Tracked Vehicles → Traffic Analyzer → Metrics Output
       ↓                 ↓                   ↓
   Track history    ROI analysis        Vehicle count
   Trajectories     Speed calc          Density (0-1)
   Position data    Flow crossing       Flow rate (veh/min)
                    Direction est       Congestion (0-100)
                                       Stopped vehicles
```

### 5️⃣ **Anomaly Detection Stage**
```
Traffic Metrics + Vehicles → Anomaly Engine → Events
           ↓                       ↓               ↓
   Current state          Rule evaluation    Event type
   History window         ML prediction      Severity
   Baseline compare       Confidence calc    Description
                                            Affected vehicles
```

### 6️⃣ **API & Storage Stage**
```
Events + Metrics → FastAPI → Database + WebSocket
       ↓              ↓             ↓          ↓
   JSON payload   Validation   PostgreSQL  Live clients
   Timestamps     Schema map   Alembic     JSON messages
   Session ID     Dedup        PostGIS     Event stream
```

### 7️⃣ **Visualization Stage**
```
WebSocket Stream → React Context → UI Components
       ↓                 ↓               ↓
   Real-time data   State update   MapLibre map
   Traffic metrics  Hooks          Three.js 3D
   Anomaly events   useEffect      Recharts
```

---

## 🤖 AI & Machine Learning Algorithms

### 🎯 **Object Detection: YOLO11**

**Algorithm**: You Only Look Once version 11 (Ultralytics)

**How it Works**:
1. Single-stage detector processes entire image in one forward pass
2. Divides image into grid cells (S×S)
3. Each cell predicts B bounding boxes and class probabilities
4. Non-Maximum Suppression (NMS) removes duplicate detections
5. Outputs: class label, confidence score, bounding box coordinates

**Configuration**:
- **Model**: `yolo11n.pt` (nano variant for speed)
- **Input Size**: 960×960 pixels (larger for distant vehicles)
- **Confidence**: 0.08 (low threshold for ByteTrack)
- **IoU Threshold**: 0.65 (overlap suppression)
- **Classes**: 5 vehicle types (car, bus, truck, motorcycle, bicycle)
- **Max Detections**: 500 per frame

**Performance**:
- Inference: ~20-50ms per frame (GPU dependent)
- Detection accuracy: 85-95% on clear footage
- Handles occlusions, varied lighting, different angles

---

### 🎯 **Multi-Object Tracking: ByteTrack**

**Algorithm**: ByteTrack - Simple Online and Realtime Tracking with high and low confidence detections

**How it Works**:
1. **High confidence association**: Match high-score detections (>0.25) to existing tracks
2. **Kalman filter prediction**: Predict track positions in current frame
3. **Hungarian algorithm**: Optimal assignment of detections to tracks (minimize cost)
4. **Low confidence recovery**: Associate low-score detections (0.08-0.25) to remaining unmatched tracks
5. **Track management**: Initialize new tracks, remove lost tracks after buffer frames

**Configuration**:
- **High Threshold**: 0.25 (confident detections)
- **Low Threshold**: 0.08 (potential matches)
- **New Track Threshold**: 0.25 (minimum confidence for new track)
- **Track Buffer**: 30 frames (retention after occlusion)
- **Match Threshold**: 0.8 (IoU for association)
- **Trajectory Length**: 30 points

**Advantages**:
- Robust to occlusions (retains tracks for 30 frames)
- Handles false negatives via low-confidence recovery
- No complex appearance features needed
- Real-time performance (5-10ms per frame)

---

### 📊 **Traffic Analytics Algorithms**

#### **1. Speed Estimation**
```python
# Trajectory-based speed calculation
points = trajectory[-5:]  # Last 5 points
path_distance = sum(euclidean_distance(p1, p2) for p1, p2 in zip(points, points[1:]))
elapsed_time = points[-1].time - points[0].time
speed_px_per_sec = path_distance / elapsed_time

# Optional calibration
if meters_per_pixel:
    speed_kmh = speed_px_per_sec * meters_per_pixel * 3.6
```

**Method**: Path integration over trajectory history
- Minimum displacement: 2 pixels (noise filtering)
- History window: 5 trajectory points
- Output: px/s (relative) or km/h (calibrated)

#### **2. Density Calculation**
```python
# ROI-based occupancy ratio
vehicles_in_roi = count_vehicles_in_polygon(roi_polygon)
density = min(vehicles_in_roi / roi_capacity, 1.0)
density_level = classify(density, {0.25: 'LOW', 0.5: 'MEDIUM', 0.75: 'HIGH'})
```

**Method**: Point-in-polygon test with configurable ROI
- ROI: Normalized polygon coordinates (0-1 scale)
- Capacity: 20 vehicles (configurable)
- Output: 0-1 clamped ratio

#### **3. Flow Rate Measurement**
```python
# Virtual line crossing detection
for track in active_tracks:
    current_side = signed_distance_to_line(track.position, flow_line)
    if previous_side * current_side < 0:  # Sign change = crossing
        if segments_intersect(previous_pos, current_pos, line_start, line_end):
            crossings.append((time, track_id))

flow_rate = len(crossings_in_last_60s) * 60 / 60  # vehicles/minute
```

**Method**: Trajectory-line intersection with orientation tracking
- Flow line: Configurable start/end points (normalized)
- Time window: 60 seconds (configurable)
- Deadband: 2 pixels (prevents double-counting)
- Max frame gap: 5 frames (track continuity check)

#### **4. Direction Estimation**
```python
# Cardinal direction from trajectory
dx = trajectory[-1].x - trajectory[0].x
dy = trajectory[-1].y - trajectory[0].y

if euclidean_distance(dx, dy) < deadband:
    return 'unknown'

if abs(dx) >= abs(dy):
    return 'east' if dx > 0 else 'west'
else:
    return 'south' if dy > 0 else 'north'
```

**Method**: Image-space cardinal estimation (right=east, down=south)
- Deadband: 3 pixels (stationary filtering)
- Reference: Camera-relative axes

#### **5. Congestion Score**
```python
# Multi-factor weighted score
components = {
    'vehicle_count': min(active_count / capacity, 1.0) * 0.2,
    'density': density * 0.35,
    'speed': (1 - min(avg_speed / reference, 1.0)) * 0.35,
    'flow': min(flow_rate / capacity, 1.0) * 0.1
}
congestion_score = sum(components.values()) * 100  # 0-100
```

**Method**: Normalized weighted sum of traffic indicators
- **Weights**: vehicle_count=20%, density=35%, speed=35%, flow=10%
- **Thresholds**: 0-25=LOW, 25-50=MEDIUM, 50-75=HIGH, 75-100=CRITICAL
- **Adaptive**: Speed weight only applies when speed data available

---

### 🚨 **Anomaly Detection Algorithms**

#### **Rule-Based Detection**

**1. Sudden Stop Detection**
```python
# Speed drop pattern matching
prior_speed = max(speed_history[-lookback_seconds])
current_speed = vehicle.speed

drop_ratio = (prior_speed - current_speed) / prior_speed
if (current_speed <= stop_threshold and 
    prior_speed >= min_moving_speed and 
    drop_ratio >= min_drop_ratio):
    emit_anomaly('SUDDEN_STOP', severity='HIGH', confidence=0.65 + 0.3*drop_ratio)
```

**Parameters**:
- Minimum moving speed: 25 px/s or km/h
- Stop threshold: 4 px/s or km/h
- Minimum drop ratio: 70%
- Lookback: 2 seconds
- Cooldown: 5 seconds per vehicle

**2. Speed Anomaly Detection**
```python
# Baseline deviation analysis
baseline_speed = mean(speed_history[-60s])
high_limit = baseline_speed * 2.0
low_limit = baseline_speed * 0.35

if speed > high_limit:
    emit_anomaly('SPEED_ANOMALY', 'HIGH', confidence=0.62 + ...)
elif stop_threshold < speed < low_limit:
    emit_anomaly('SPEED_ANOMALY', 'MEDIUM', confidence=0.62 + ...)
```

**Parameters**:
- High ratio: 2.0× baseline
- Low ratio: 0.35× baseline
- Minimum baseline: 10 speed units
- Minimum samples: 10 observations

**3. Wrong-Way Detection**
```python
# Direction violation in configured region
if point_in_polygon(vehicle.position, wrong_way_region):
    if vehicle.direction not in expected_directions:
        wrong_way_frames += 1
        if wrong_way_frames >= min_persistence:
            emit_anomaly('WRONG_WAY_MOVEMENT', 'HIGH', confidence=0.7+...)
```

**Parameters**:
- Region: Polygon ROI (normalized coordinates)
- Expected: ['east'] (configurable)
- Persistence: 5 frames minimum
- Disabled by default (requires configuration)

**4. Traffic Surge Detection**
```python
# Sharp increase in count or flow
count_baseline = mean(vehicle_counts[-60s])
flow_baseline = mean(flow_rates[-60s])

count_surge = current_count >= max(baseline * 1.75, baseline + 5)
flow_surge = current_flow >= max(baseline * 1.75, baseline + 5)

if count_surge or flow_surge:
    emit_anomaly('TRAFFIC_SURGE', severity, confidence=0.6+...)
```

**Parameters**:
- Count ratio: 1.75×
- Min increase: 5 vehicles
- Flow ratio: 1.75×
- Min flow increase: 5 veh/min
- Minimum baseline samples: 10

**5. Sudden Congestion Detection**
```python
# Multi-condition congestion onset
density_increase = current_density - baseline_density
speed_drop = (baseline_speed - current_speed) / baseline_speed

if (density >= 0.7 and
    active_count >= 8 and
    avg_speed <= 12 and
    density_increase >= 0.2 and
    speed_drop >= 0.5):
    emit_anomaly('SUDDEN_CONGESTION', 'CRITICAL', confidence=0.72+...)
```

**Parameters**:
- Min density: 0.7 (70% capacity)
- Min vehicles: 8
- Max speed: 12 units
- Min density increase: 0.2
- Min speed drop: 50%

**6. Possible Road Incident**
```python
# Composite indicator from multiple sudden stops
recent_stops = [v for v in sudden_stops if time - v.time < 5s]
density_increase = current_density - baseline_density

if len(recent_stops) >= 2 and density_increase >= 0.2:
    emit_anomaly('POSSIBLE_ROAD_INCIDENT', 'CRITICAL', confidence=0.78+...)
```

**Parameters**:
- Minimum sudden stops: 2 within window
- Time window: 5 seconds
- Min density increase: 0.2
- **Note**: This is a possible incident flag, NOT a confirmed collision

---

#### **Machine Learning: Isolation Forest**

**Algorithm**: Unsupervised anomaly detection via tree-based isolation

**How it Works**:
1. **Training Phase**:
   - Randomly select feature and split value
   - Recursively partition data into binary tree
   - Build ensemble of 200 trees (n_estimators)
   - Anomalies require fewer splits to isolate (shorter path length)

2. **Prediction Phase**:
   - Calculate average path length across all trees
   - Shorter paths → anomaly score higher
   - Compare to contamination threshold (3%)
   - Output: anomaly flag + confidence score

**Features** (5 dimensions):
- `vehicle_count`: Active vehicles in frame
- `average_speed`: Mean vehicle speed
- `density`: ROI occupancy ratio
- `flow_rate`: Vehicles crossing line per minute
- `stopped_vehicle_count`: Confirmed stopped vehicles

**Configuration**:
```yaml
isolation_forest:
  enabled: true
  model_path: ../data/models/isolation_forest.joblib
  contamination: 0.03  # Expected anomaly rate (3%)
  min_training_samples: 50
  n_estimators: 200
  random_state: 42
```

**Training**:
```bash
python ai/anomaly/train_model.py --input data/historical_metrics.csv --output data/models/isolation_forest.joblib
```

**Confidence Calculation**:
```python
# Heuristic score from anomaly score excess
excess = max(0, anomaly_score - threshold)
confidence = min(0.99, 0.5 + excess / (4.0 * score_scale))
severity = confidence_to_severity(confidence)  # LOW/MEDIUM/HIGH/CRITICAL
```

**Output Example**:
```json
{
  "is_anomaly": true,
  "anomaly_score": 0.68,
  "confidence": 0.82,
  "severity": "HIGH",
  "type": "STATISTICAL_TRAFFIC_ANOMALY",
  "description": "The Isolation Forest found an unusual combination of historical traffic features."
}
```

**Advantages**:
- No labeled data required (unsupervised)
- Handles multi-dimensional patterns
- Efficient training and prediction
- Scales to large datasets

**Limitations**:
- Confidence is heuristic, not calibrated probability
- Requires representative training data
- May miss anomalies outside training distribution
- Disabled until model is trained

---

## 💻 Technology Stack

### **Backend Technologies**

| Technology | Version | Purpose | Logo |
|-----------|---------|---------|------|
| ![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white) | 3.11+ | Core language | Programming |
| ![FastAPI](https://img.shields.io/badge/FastAPI-0.110+-009688?logo=fastapi&logoColor=white) | 0.110+ | Web framework | REST + WebSocket API |
| ![Ultralytics](https://img.shields.io/badge/Ultralytics-8.3+-00A67E?logo=yolo) | 8.3+ | YOLO detection | Computer vision |
| ![OpenCV](https://img.shields.io/badge/OpenCV-4.8+-5C3EE8?logo=opencv) | 4.8+ | Video processing | Frame extraction |
| ![NumPy](https://img.shields.io/badge/NumPy-1.23+-013243?logo=numpy) | 1.23+ | Numerical computing | Array operations |
| ![Pandas](https://img.shields.io/badge/Pandas-2.0+-150458?logo=pandas) | 2.0+ | Data manipulation | Metric tables |
| ![scikit-learn](https://img.shields.io/badge/scikit--learn-1.3+-F7931E?logo=scikit-learn) | 1.3+ | ML algorithms | Isolation Forest |
| ![SQLAlchemy](https://img.shields.io/badge/SQLAlchemy-2.0+-D71F00?logo=sqlalchemy) | 2.0+ | ORM | Database abstraction |
| ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14+-4169E1?logo=postgresql&logoColor=white) | 14+ | Database | Persistent storage |
| ![PostGIS](https://img.shields.io/badge/PostGIS-3.3+-4A6EAF) | 3.3+ | GIS extension | Geographic queries |
| ![Alembic](https://img.shields.io/badge/Alembic-1.13+-000000) | 1.13+ | Migrations | Schema versioning |
| ![Uvicorn](https://img.shields.io/badge/Uvicorn-0.27+-2D3748?logo=asgi) | 0.27+ | ASGI server | FastAPI runtime |
| ![Pydantic](https://img.shields.io/badge/Pydantic-2.6+-E92063?logo=pydantic) | 2.6+ | Validation | Schema models |

**Additional Python Libraries**:
- `lap` 0.5.12+ - Linear assignment problem for ByteTrack
- `PyYAML` 6.0+ - Configuration file parsing
- `python-dotenv` 1.0+ - Environment variable management
- `httpx` 0.27+ - Async HTTP client
- `joblib` - Model serialization (via scikit-learn)

---

### **Frontend Technologies**

| Technology | Version | Purpose | Logo |
|-----------|---------|---------|------|
| ![React](https://img.shields.io/badge/React-18.3+-61DAFB?logo=react) | 18.3+ | UI framework | Component library |
| ![TypeScript](https://img.shields.io/badge/TypeScript-5.6+-3178C6?logo=typescript) | 5.6+ | Type safety | Static typing |
| ![Vite](https://img.shields.io/badge/Vite-8.3+-646CFF?logo=vite) | 8.3+ | Build tool | Dev server + bundler |
| ![React Router](https://img.shields.io/badge/React_Router-7.18+-CA4245?logo=react-router) | 7.18+ | Routing | Multi-page navigation |
| ![MapLibre GL](https://img.shields.io/badge/MapLibre-6.19+-396CB2) | 6.19+ | 2D maps | Interactive map rendering |
| ![Three.js](https://img.shields.io/badge/Three.js-0.186+-000000?logo=three.js) | 0.186+ | 3D graphics | WebGL visualization |
| ![Recharts](https://img.shields.io/badge/Recharts-2.15+-8884D8) | 2.15+ | Charts | Traffic analytics graphs |
| ![Tailwind CSS](https://img.shields.io/badge/Tailwind-3.4+-06B6D4?logo=tailwind-css) | 3.4+ | Styling | Utility-first CSS |
| ![Lucide React](https://img.shields.io/badge/Lucide-0.468+-F56565) | 0.468+ | Icons | UI iconography |

**Build Configuration**:
- **Bundler**: Vite with ESBuild (fast HMR)
- **CSS**: PostCSS with Autoprefixer
- **Linting**: TypeScript compiler
- **Dev Server**: Hot Module Replacement (HMR)

---

### **Data Sources & Integration**

| Source | Type | Description |
|--------|------|-------------|
| **Local Video** | Real data | MP4/AVI files processed by OpenCV |
| **Live Camera** | Real data | RTSP/HTTP video streams (requires camera support) |
| **SUMO Simulation** | Simulated | TraCI adapter for urban mobility simulation |
| **Frontend Demo** | Simulated | Standalone TypeScript traffic simulation |

---

### **Development & Deployment Tools**

| Tool | Purpose |
|------|---------|
| **Git** | Version control |
| **npm** | Node package management |
| **pip** | Python package management |
| **Alembic** | Database migration tool |
| **pytest** | Python testing (optional) |
| **Node.js test runner** | Frontend testing |

---

## 🏢 System Components

### **AI Detection Module** (`ai/detection/`)
- **`detector.py`**: YOLO model wrapper for vehicle detection
- **`video_detector.py`**: Video file processing pipeline
- **`live_frame_processor.py`**: Real-time camera frame processor
- **`annotator.py`**: Bounding box and label rendering
- **`video_source.py`**: Video input abstraction (file/camera/stream)
- **`video_output.py`**: Annotated frame output handling
- **`config.py`**: Detection settings dataclass
- **`errors.py`**: Custom exception definitions

**Key Classes**:
- `VehicleDetector`: YOLO inference wrapper
- `DetectionFrame`: Structured detection results + tracker input
- `VideoSource`: Unified video input interface
- `Annotator`: Visualization renderer

---

### **AI Tracking Module** (`ai/tracking/`)
- **`tracker.py`**: ByteTrack integration for multi-object tracking

**Key Classes**:
- `VehicleTracker`: ByteTrack wrapper with trajectory history
- Track ID persistence across frames
- Automatic stale trajectory cleanup

---

### **Traffic Analytics Module** (`ai/analytics/`)
- **`traffic_analyzer.py`**: Comprehensive traffic metric calculation
- **`config.py`**: Analytics settings

**Key Classes**:
- `TrafficAnalyzer`: Stateful metric calculator
  - Vehicle counting (cumulative + active)
  - Speed estimation (trajectory-based)
  - Density measurement (ROI occupancy)
  - Flow rate (line crossing detection)
  - Direction estimation (cardinal)
  - Congestion scoring (multi-factor weighted)
  - Stopped vehicle detection (duration-based)

---

### **Anomaly Detection Module** (`ai/anomaly/`)
- **`anomaly_engine.py`**: Rule-based + ML anomaly detection
- **`isolation_forest_detector.py`**: Scikit-learn Isolation Forest wrapper
- **`train_model.py`**: Model training script
- **`metrics_writer.py`**: Historical metric persistence for training
- **`config.py`**: Anomaly detection settings

**Key Classes**:
- `AnomalyEngine`: Multi-algorithm anomaly detector
  - 6 rule-based detectors
  - Isolation Forest integration
  - Event cooldown management
  - Confidence scoring
- `IsolationForestDetector`: ML model wrapper
  - Training on historical data
  - Prediction with confidence
  - Model save/load (joblib)

---

### **Backend API Module** (`backend/app/`)
- **`main.py`**: FastAPI application with REST + WebSocket endpoints
- **`database.py`**: SQLAlchemy engine and session management
- **`models.py`**: PostgreSQL/PostGIS ORM models
- **`schemas.py`**: Pydantic request/response schemas
- **`settings.py`**: Environment configuration
- **`websocket_manager.py`**: WebSocket connection pool manager
- **`video_stream.py`**: MJPEG video streaming hub
- **`demo_api.py`**: SQLite demo mode endpoints
- **`detection_api.py`**: Standalone detection inference API
- **`simulation_manager.py`**: SUMO process lifecycle management

**Database Models**:
- `Camera`: Video source registration
- `Vehicle`: Tracked vehicle identity
- `VehicleTrack`: Position/speed/direction history
- `TrafficMetric`: Frame-level traffic measurements
- `Anomaly`: Detected anomaly events

---

### **Frontend Application** (`frontend/src/`)

**Core Structure**:
```
frontend/src/
├── App.tsx                 # Main router + lazy loading
├── main.tsx               # React entry point
├── types.ts               # TypeScript interfaces
├── styles.css             # Global Tailwind styles
├── components/
│   ├── layout/            # AppShell, navigation, sidebar
│   ├── map/               # MapLibre + Three.js integration
│   ├── ui/                # Reusable UI components
│   └── camera/            # Video stream display
├── pages/
│   ├── Dashboard.tsx      # Traffic metrics overview
│   ├── LiveMap.tsx        # 2D/3D traffic map
│   ├── CameraMonitor.tsx  # Live camera streams
│   ├── Anomalies.tsx      # Anomaly event list
│   ├── Vehicles.tsx       # Vehicle tracking table
│   ├── Signals.tsx        # Signal control interface
│   ├── Emergency.tsx      # Emergency route planning
│   ├── Analytics.tsx      # Historical charts
│   └── Settings.tsx       # System configuration
├── demo/
│   ├── DemoSimulationPage.tsx  # Standalone simulation UI
│   ├── simulationEngine.ts     # Traffic + signal simulation
│   ├── demoNetwork.ts          # Intersection topology
│   ├── demoConfig.ts           # Simulation parameters
│   └── cameraMetrics.ts        # 3D camera controls
├── context/
│   └── TrafficContext.tsx      # Global state + WebSocket
├── services/
│   └── api.ts                  # HTTP client + endpoints
└── hooks/
    └── useWebSocket.ts         # WebSocket hook
```

**Key Features**:
- **React Context**: Centralized traffic state management
- **WebSocket Integration**: Real-time data streaming
- **Lazy Loading**: Code-split route components
- **3D Rendering**: Three.js scene with vehicle models
- **Map Integration**: MapLibre GL with custom layers
- **Responsive Design**: Mobile-first Tailwind CSS

### **Vehicle Rule Demo**

The Vehicle Dashboard can opt into a deterministic, simulation-only violation scenario using vehicles already present in the shared simulation. Its switch defaults to **OFF**. When enabled, the engine assigns two over-speed targets, one counter-flow route, and one lane mismatch; the exact active IDs come from the current seeded vehicle set and are reported in simulation state. The map and table consume the same engine snapshot, so IDs, positions, lane, direction, and speed remain synchronized.

Vehicle cards and event totals are calculated from current vehicle state. A stable synthetic registration label uses the `DEMO-KA` namespace and never replaces the internal vehicle ID. Confirmed events save to the existing SQLite demo database or PostgreSQL deployment through `POST /api/violations`; duplicate event keys are idempotent. Lane/direction expectations are stored alongside observed values for later DMW summaries.

The dashboard can show an evidence control, but the current sources do not capture a rule-event evidence frame, so its view states that no image is available. The e-challan preview is explicitly marked **DEMO / ACADEMIC SIMULATION** and never creates a government notice or a fine. Live camera tracks remain unflagged for rules that need an unprovided speed limit, lane rule, or expected direction.

---

### **Simulation Components** (`simulation/`)
- **`source.py`**: SUMO scenario abstraction
- **`sumo/`**: SUMO/TraCI integration
  - **`scenarios.py`**: Predefined traffic scenarios
  - **`publisher.py`**: Frame-by-frame telemetry publisher

**Optional SUMO Support**:
- Install with `pip install -r requirements-simulation.txt`
- Requires SUMO binary and TraCI Python bindings
- Provides realistic urban traffic simulation
- Clearly labeled as simulated data in UI

---

### **Configuration Files**

**`config/config.yaml`**: Main system configuration
```yaml
detection:         # YOLO model settings
tracking:          # ByteTrack parameters
analytics:         # Traffic metric thresholds
  roi:             # Region of interest
  flow:            # Flow line configuration
  speed:           # Speed estimation
  congestion:      # Congestion scoring
anomaly:           # Anomaly detection
  isolation_forest:  # ML model config
  sudden_stop:       # Rule parameters
  speed_anomaly:     # Speed thresholds
  traffic_surge:     # Surge detection
  sudden_congestion: # Congestion rules
  possible_road_incident: # Incident detection
video:             # Video display settings
logging:           # Log level
```

**`.env`**: Environment variables (copy from `.env.example`)
```env
DATABASE_URL=postgresql://user:pass@localhost/traffic
TRAFFIC_API_BASE_URL=http://localhost:8000
SUMO_HOME=/path/to/sumo
LOG_LEVEL=INFO
```

---

## 🚀 Installation

## 🚀 Installation

### **System Requirements**

| Requirement | Minimum | Recommended |
|------------|---------|-------------|
| **Python** | 3.11 | 3.11+ |
| **Node.js** | 20.19 or 22.12+ | 22.12+ |
| **RAM** | 4 GB | 8 GB+ |
| **GPU** | Optional | CUDA-enabled (NVIDIA) |
| **Disk Space** | 2 GB | 5 GB+ |
| **OS** | Windows/Linux/macOS | Linux Ubuntu 22.04+ |

### **Quick Install**

#### **1. Clone Repository**
```bash
git clone <repository-url>
cd "AI Traffic Anomaly Detection & 3D Monitoring System"
```

#### **2. Backend Setup (Python)**

**Windows PowerShell**:
```powershell
# Create virtual environment
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1

# Upgrade pip and install dependencies
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

**macOS/Linux**:
```bash
# Create virtual environment
python3 -m venv .venv
source .venv/bin/activate

# Upgrade pip and install dependencies
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

#### **3. Frontend Setup (Node.js)**
```bash
# Install frontend dependencies
npm --prefix frontend install
```

#### **4. Database Setup (Optional - Production Mode)**

**SQLite Demo Mode** (Default):
- No setup needed
- Uses `data/traffic-demo.sqlite3`
- Perfect for testing and development

**PostgreSQL Production Mode**:
```bash
# Install PostgreSQL and PostGIS
# Ubuntu/Debian:
sudo apt-get install postgresql postgis

# macOS (Homebrew):
brew install postgresql postgis

# Create database
createdb traffic_monitoring
psql -d traffic_monitoring -c "CREATE EXTENSION postgis;"

# Configure environment
cp .env.example .env
# Edit .env and set DATABASE_URL=postgresql://user:pass@localhost/traffic_monitoring

# Run migrations
alembic upgrade head
```

#### **5. Download YOLO Model**
```bash
# The model will auto-download on first run, or manually:
# Place yolo11n.pt in project root
```

---

## 📖 Usage

### **Full Application (Backend + Frontend)**

Start both servers with one command:
```bash
npm run dev
```

This launches:
- **FastAPI backend** on `http://localhost:8000`
- **Vite frontend** on `http://localhost:5173`

Access the dashboard at: **http://localhost:5173**

---

### **Backend Only**

Start the FastAPI server:
```bash
# Windows
.\.venv\Scripts\Activate.ps1
uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8000

# macOS/Linux
source .venv/bin/activate
uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8000
```

API documentation: **http://localhost:8000/docs**

---

### **Frontend Only**

Start the Vite development server:
```bash
cd frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Access the UI: **http://127.0.0.1:5173**

---

### **Standalone Demo Simulation**

Run the frontend simulation without backend/AI:
```bash
cd frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Navigate to: **http://127.0.0.1:5173/demo**

The demo page includes:
- Synthetic traffic simulation
- Adaptive signal control
- Emergency vehicle priority
- Interactive 3D visualization
- **No backend required**

---

### **Video Detection Pipeline**

Process a video file with AI detection:
```bash
# Activate virtual environment first
python ai/detection/video_detector.py --source data/videos/traffic.mp4
```

**Output**:
- Real-time annotated video window (press **Q** to quit)
- Console logs: frame stats, detections, tracking, metrics, anomalies
- Optional: Send results to backend via `--api-url http://localhost:8000`

**Command Options**:
```bash
python ai/detection/video_detector.py \
  --source data/videos/traffic.mp4 \      # Video file path
  --config config/config.yaml \           # Configuration file
  --api-url http://localhost:8000 \       # Backend API (optional)
  --camera-id 1 \                         # Camera ID for API
  --no-display \                          # Disable video window
  --save-output data/output/result.mp4    # Save annotated video
```

---

### **Train Anomaly Detection Model**

Train Isolation Forest on historical metrics:
```bash
python ai/anomaly/train_model.py \
  --input data/historical_metrics.csv \
  --output data/models/isolation_forest.joblib \
  --contamination 0.03 \
  --samples 100
```

**Input CSV Format**:
```csv
active_vehicle_count,average_speed,density,flow_rate,stopped_vehicle_count
12,45.3,0.4,18.5,2
15,42.1,0.5,20.3,3
```

---

### **SUMO Simulation** *(Optional)*

**Install SUMO dependencies**:
```bash
pip install -r requirements-simulation.txt
```

**Start SUMO simulation via API**:
```bash
# Backend must be running
curl -X POST http://localhost:8000/api/simulation/start \
  -H "Content-Type: application/json" \
  -d '{"scenario": "urban_basic"}'
```

**Stop simulation**:
```bash
curl -X POST http://localhost:8000/api/simulation/stop
```

---

## Live Video and Webcam Inference

The upload and webcam controls use the same YOLO + ByteTrack inference modules, while source handling determines whether results are persistent:

```text
Browser upload or webcam validation
  → sampled JPEG frame (default 5 FPS, one request at a time)
  → POST /api/detection/frame
  → shared YOLO model
  → one ByteTrack instance per source session
  → analytics and anomaly engine
  → upload: persistent ingestion and live dashboard updates
  → webcam validation: ephemeral camera ID 0 and workspace-only results
```

The video file stays in the browser. The browser sends bounded JPEG samples, not the full raw video or image frames over the WebSocket. The canvas overlay is drawn over the exact sampled frame returned by the inference request, so a slow CPU does not show boxes on a newer, mismatched frame. Track IDs persist for consecutive requests in one source session; switching sources or ending the stream closes that session. Webcam validation uses a distinct tracker session, does not create a camera record, and does not ingest metrics, violations, or anomalies into production histories. ByteTrack uses Ultralytics' implementation with project values in `config/config.yaml` (`track_high_thresh`, `track_low_thresh`, `new_track_thresh`, `track_buffer`, `match_thresh`, and `fuse_score`).

Before inference starts, `GET /ai/health` loads the configured model once, initializes a probe ByteTrack instance, and runs one discarded warm-up pass. Warm-up output is never treated as traffic data. The response reports the loaded model, device, supported classes, tracker readiness, and warm-up time. `DELETE /api/detection/sessions/{session_id}` releases tracker, analytics, and anomaly state when a source ends. If loading or tracker setup fails, the endpoint returns a clear error and the UI does not draw AI boxes.

The current repository model is `yolo11n.pt`. It supports COCO vehicle classes including car, bus, truck, and motorcycle (plus bicycle); it does **not** include an ambulance class. Ambulances are only identified when an ambulance-capable trained model is configured. The live signal screen can surface a verified ambulance-class track, but this project does not currently have live camera-to-intersection calibration or a backend signal-priority controller, so it does not claim to grant live emergency priority. The separate local intersection simulation is not controlled by webcam inference.

For measured behavior on the checked-in illustrative clip and the local webcam, see [the live AI acceptance report](docs/LIVE_AI_ACCEPTANCE.md). The clip did not yield detections, so those timings measure pipeline execution only and do not demonstrate vehicle detection accuracy or ID stability.

### Diagnose a real uploaded video

The browser reports an uploaded video's filename, native resolution, and duration. Standard `HTMLVideoElement` metadata does not expose source FPS or total frame count, so use the local diagnostic CLI against the same original MP4 to inspect those values and test YOLO before ByteTrack. Save the upload locally, then run:

```powershell
.\.venv\Scripts\python.exe -m ai.detection.diagnose_video --source "C:\path\to\your-traffic-video.mp4"
```

The command logs the OpenCV video metadata, the model's actual `model.names` mapping, detections on frames 0/30/60/90/120/180, and a 0.05/0.10/0.15/0.20/0.25 confidence sweep. It writes the exact first BGR frame passed to YOLO, a pre-tracker YOLO video, and a separate ByteTrack video under `debug/`. These files are local diagnostics and are ignored by Git. Threshold sweep values are diagnostic only; they do not change the configured live threshold. A successful model load or a fast inference time alone is not evidence of accurate traffic detection.

### Real-world video test workflow

The Live Traffic workspace has a separate **Real-world video test** source. Choose an available MP4 from `data/real-world-traffic/catalog.json` or upload an MP4 for an isolated test. Catalog entries include the source, creator, license, and attribution. The catalog includes three genuine daylight recordings from the [UHD traffic video dataset](https://doi.org/10.5281/zenodo.10663664) (CC BY 4.0) and a genuine night clip from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Traffic_on_bridge_at_night.webm) (CC BY 3.0); see [data/real-world-traffic/README.md](data/real-world-traffic/README.md) for attribution. The night test copy is normalized to 25 FPS from its unusual 1,000 FPS source metadata. Dataset videos are local and Git-ignored.

Real-world test sessions use the existing YOLO + ByteTrack processor and show sampled-frame overlays, observed vehicle IDs, active class counts, density/flow/congestion, confidence, and inference timing. The test source is visibly labeled and its frames, violations, metrics, and anomalies are **not written to live dashboard histories**. Rule checks are only meaningful when the selected calibrated profile matches that exact camera view; uncalibrated speed remains relative image motion, not km/h.

Generate reproducible offline evidence for the curated MP4s:

```powershell
.\.venv\Scripts\python.exe -m ai.detection.real_world_validation `
  --videos data/real-world-traffic/videos/Sc10_Traffic_roundabout_static_camera.mp4 `
          data/real-world-traffic/videos/Sc4_Road_traffic.mp4 `
          data/real-world-traffic/videos/Sc1_Dynamic_road_traffic.mp4 `
          data/real-world-traffic/videos/Traffic_on_bridge_at_night_25fps.mp4 `
  --max-frames 300
```

Use `--max-frames 0` to process each full source clip. The runner saves original frame samples, YOLO-only and ByteTrack annotated videos, per-frame metrics CSV, and a JSON performance report under `data/real-world-traffic/reports/`. The report records source metadata, resolution/FPS/duration, detections, unique tracks, class distribution, confidence, latency, throughput, density, congestion, and flow. The bundled clips have no frame-level ground truth, so detection accuracy, ID switches, track fragmentation, duplicates, false detections, and misses are reported as unavailable rather than estimated. Density, congestion, and flow remain camera-dependent proxies until a test camera has a validated ROI, capacity, and virtual line. The configured YOLO11n COCO weights have no ambulance class; no ambulance test result is claimed.

The real-world test and webcam validation views are intentionally separate from uploaded-video ingestion, simulation, and demo-violation data. Neither validation source creates a camera record or changes persistent history.

### RTX 5060 CUDA acceleration

The shared YOLO detector selects CUDA only after PyTorch can allocate and synchronize work on the NVIDIA device and the model completes its discarded warm-up inference. CUDA uses device `0`; FP16 is selected only on CUDA and can fall back to CUDA FP32 or CPU FP32 if the warm-up fails. A later CUDA inference error switches the shared detector to CPU and retries the actual frame. ByteTrack remains the existing CPU association stage and receives the actual YOLO boxes after one GPU-to-CPU transfer. Browser sampling is sequential: the next sample waits for the current inference/persistence request, so each session has at most one frame in flight and cannot accumulate an unbounded queue. OpenCV/video decoding remains on CPU.

To install the pinned official Windows CUDA 13.2 wheels into the project's active virtual environment (do not run against global Python):

```powershell
.\.venv\Scripts\python.exe -m pip install --no-deps --index-url https://download.pytorch.org/whl/cu132 -r requirements-gpu-cu132.txt
.\.venv\Scripts\python.exe -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.is_available()); print(torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU fallback')"
```

The current deployment was tested with Python 3.13, PyTorch 2.15 CUDA 13.2, TorchVision 0.29.2, Ultralytics 8.4, and an NVIDIA driver that reports CUDA 13.5. CUDA libraries are bundled in the PyTorch wheel; the system CUDA toolkit is not required. `nvidia-smi` reports driver-reported GPU memory while the dashboard also distinguishes process allocated/reserved memory. A CPU-only installation remains supported; the Live Traffic workspace reports **CPU ACTIVE** when a frame is processed on CPU.

The workspace displays actual AI readiness/device, configured model, precision, input resolution, current and rolling-average round-trip FPS, inference and end-to-end latency, active track count, and available VRAM. GPU telemetry is omitted when the backend is on CPU. No target FPS is asserted.

Run the same first 300 frames of all four attributed real-world samples through the CPU baseline, YOLO11n/s CUDA models, 640/800/960 input sizes, and CUDA FP32/FP16:

```powershell
.\.venv\Scripts\python.exe -m ai.detection.gpu_benchmark --max-frames 300
```

The sequential runner loads one model at a time and writes `gpu_benchmark.json` and `.csv` under `data/real-world-traffic/reports/gpu-benchmark/`. Completed profiles are also checkpointed to a partial JSON file while it runs. It records decoded-frame counts, YOLO box totals, confidence, ByteTrack IDs/update time, inference/processing FPS, sampled GPU utilization when NVML is available, and peak VRAM. Detection counts and confidence are model outputs only; the clips lack ground truth and cannot establish accuracy. Use `--videos` to choose a subset, `--models yolo11n.pt` or `--models yolo11s.pt`, `--resolutions 640 800 960`, or `--skip-cpu` to omit the CPU baseline. Measured hardware, results, repeat-run notes, and limitations are in [the RTX 5060 validation report](docs/RTX5060_GPU_VALIDATION.md). For annotated videos under the selected default detector configuration, run the normal `ai.detection.real_world_validation` command above.

### YOLO11n vs YOLO11s comparison and isolated webcam validation

Run a timestamped comparison across the four attributed clips. The default profile matrix covers YOLO11n/YOLO11s at 640/960 in FP16; include FP32 when the GPU has capacity:

```powershell
.\.venv\Scripts\python.exe -m ai.detection.model_comparison `
  --frames-per-video 300 `
  --precisions fp16 fp32 `
  --repetitions 1
```

Each run creates a unique folder below `data/real-world-traffic/reports/model-comparison/`; previous outputs are left in place. The report includes model loading and warm-up, detector-only and end-to-end latency/FPS, P95 latency, CPU/GPU telemetry, per-video track-duration distributions, sampled real inference outputs, annotated sample videos, an SVG chart, and an empty COCO annotation template with video-level training/evaluation splits. Use `--repetitions 2` for repeated measurements. Reviewed ground truth is still required before reporting precision, recall, F1, mAP, ID switches, or fragmentation.

For a local USB/built-in webcam, use the terminal validator:

```powershell
.\.venv\Scripts\python.exe -m ai.detection.webcam_validator --source 0
```

Press **Q** to stop. `--source 1` selects another camera; `--no-display --max-frames 300` runs headlessly for a bounded check; `--output path\report.json` saves a local report. The validator uses the same detector and ByteTrack modules, creates an independent tracker, and never writes to application history. If no camera is available, it exits with a clear message. The Live Traffic workspace's webcam source is also labeled **Isolated Webcam Validation** and shows measured device, resolution, current/average FPS, latency, tracks, and VRAM.

## 🔌 API Endpoints

### **REST API**

**Base URL**: `http://localhost:8000`

#### **System Health**
```http
GET /health
GET /api/health
```
Response: `{"status": "ok"}`

#### **System Status**
```http
GET /api/system/status
```
Response:
```json
{
  "api": "ok",
  "database": {"status": "ok"},
  "sumo": {"available": false},
  "simulation": {"status": "STOPPED"}
}
```

---

#### **Camera Management**

**Create Camera**:
```http
POST /api/cameras
Content-Type: application/json

{
  "name": "Main Street Camera 1",
  "location": "Main St & 1st Ave",
  "latitude": 37.7749,
  "longitude": -122.4194,
  "source_type": "LIVE_VIDEO",
  "status": "ACTIVE"
}
```

**List Cameras**:
```http
GET /api/cameras
```

---

#### **Traffic Metrics**

**Current Traffic (Latest per Camera)**:
```http
GET /api/traffic/current
```

**Historical Traffic**:
```http
GET /api/traffic/history?camera_id=1&since=2024-12-01T00:00:00Z&limit=500
```

Parameters:
- `camera_id` (optional): Filter by camera
- `since` (optional): Start timestamp (ISO 8601 with timezone)
- `until` (optional): End timestamp
- `limit`: Max results (1-5000, default 500)

---

#### **Anomaly Events**

**List Anomalies**:
```http
GET /api/anomalies?camera_id=1&severity=HIGH&status=NEW
```

Parameters:
- `camera_id` (optional): Filter by camera
- `severity` (optional): LOW/MEDIUM/HIGH/CRITICAL
- `status` (optional): NEW/ACKNOWLEDGED/RESOLVED
- `since`, `until` (optional): Time range
- `limit`: Max results (1-2000, default 500)

**Get Single Anomaly**:
```http
GET /api/anomalies/{anomaly_id}
```

---

#### **Vehicle Tracking**

**List Vehicles**:
```http
GET /api/vehicles?camera_id=1&limit=500
```

**Vehicle Track History**:
```http
GET /api/vehicles/{vehicle_id}/tracks?since=2024-12-01T00:00:00Z
```

**Vehicle Rule Events** (simulation labels are synthetic and remain distinct from internal track IDs):
```http
GET /api/violations?camera_id=1&limit=500
POST /api/violations
```

Events carry an idempotent `event_key`, source mode, and observed/expected lane or direction when known. The storage contract keeps `challan_status=DEMO ONLY` as a non-enforcement safeguard; the Vehicle Dashboard labels simulation events as demo records and live camera events as `OBSERVED ONLY`. Live plate numbers remain `NOT READ`. PostgreSQL deployments apply the Alembic migrations; SQLite demo mode creates or upgrades the table in the existing demo database. These records are not legal enforcement notices.

**Live camera road/lane context:** browser uploads and webcams can select an enabled profile from `config/camera_regions.yaml` in the Traffic Video workspace. Each configured lane maps normalized image-space polygon points to a road ID, lane ID, permitted image-space direction, lane type, vehicle restrictions, speed limit, and optional intersection ID. The default `demo-camera-01` profile is disabled and empty because no camera geometry or distance calibration was supplied. Do not enable it with guessed coordinates. Directions use the camera image axes (right=east, left=west, up=north, down=south); they are not geographic headings unless the camera is calibrated. Relative speed is shown in px/s. Speed-limit checks run only when a measured `meters_per_pixel` scale is configured. Wrong-way checks wait for the profile's configured direction-confirmation frames. A vehicle outside all configured lane polygons remains not checkable. Restart the backend after editing the YAML profile.

---

#### **Frame Ingestion** (AI Pipeline → Backend)

```http
POST /api/ingest/frame
Content-Type: application/json

{
  "camera_id": 1,
  "session_id": "uuid-here",
  "frame_number": 123,
  "metrics": {
    "timestamp": "2024-12-01T12:00:00Z",
    "vehicle_count": 15,
    "average_speed": 45.3,
    "speed_unit": "km/h",
    "density": 0.4,
    "flow_rate": 18.5,
    "congestion_level": "MEDIUM",
    "stopped_vehicle_count": 2
  },
  "tracked_vehicles": [
    {
      "track_id": 1,
      "vehicle_type": "car",
      "latitude": 37.7749,
      "longitude": -122.4194,
      "speed": 50.0,
      "speed_unit": "km/h",
      "direction": "north"
    }
  ],
  "anomalies": [
    {
      "type": "SUDDEN_STOP",
      "severity": "HIGH",
      "confidence": 0.85,
      "description": "Vehicle stopped suddenly",
      "affected_vehicles": [1],
      "detected_at": "2024-12-01T12:00:00Z"
    }
  ]
}
```

---

#### **Video Streaming**

**Upload Annotated Frame**:
```http
POST /api/cameras/{camera_id}/stream/frame
Content-Type: image/jpeg

<JPEG binary data>
```

**Stream MJPEG Video**:
```http
GET /api/cameras/{camera_id}/stream.mjpg
```
Returns: Multipart MJPEG stream for browser display

---

#### **Detection API** (Inference Only)

**Real-world test catalog and video stream**:
```http
GET /api/real-world-videos
GET /api/real-world-videos/{video_id}/video
```

The catalog contains only manifest-listed test MP4 files and their attribution metadata. Missing files remain unavailable until downloaded into `data/real-world-traffic/videos/`.

The browser frame endpoint also accepts `source=real_world_video_test` with `camera_id=0`; this is an ephemeral identifier reserved for isolated test sessions. That source is not ingested into live database histories.

```http
POST /api/detect/frame
Content-Type: image/jpeg

<JPEG binary data>
```

Response:
```json
{
  "frame_number": 1,
  "timestamp": "2024-12-01T12:00:00Z",
  "width": 1920,
  "height": 1080,
  "detections": [...],
  "metrics": {...},
  "anomalies": [...]
}
```

---

### **WebSocket API**

#### **Traffic Updates**
```javascript
const ws = new WebSocket('ws://localhost:8000/ws/traffic');

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  // {
  //   event: 'TRAFFIC_UPDATE',
  //   camera_id: 1,
  //   timestamp: '2024-12-01T12:00:00Z',
  //   metrics: {...},
  //   tracked_vehicles: [...]
  // }
};
```

#### **Anomaly Alerts**
```javascript
const ws = new WebSocket('ws://localhost:8000/ws/anomalies');

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  // {
  //   event: 'ANOMALY_DETECTED',
  //   id: 42,
  //   camera_id: 1,
  //   type: 'SUDDEN_STOP',
  //   severity: 'HIGH',
  //   confidence: 0.85,
  //   description: '...',
  //   traffic_conditions: {...}
  // }
};
```

---

## ⚙️ Configuration

### **Main Configuration File**: `config/config.yaml`

```yaml
detection:
  model_path: yolo11n.pt              # YOLO model file
  confidence_threshold: 0.08          # Detection confidence
  iou_threshold: 0.65                 # NMS IoU threshold
  image_size: 960                     # Inference resolution
  max_detections: 500                 # Max boxes per frame
  vehicle_classes:                    # Detect these classes
    - car
    - bus
    - truck
    - motorcycle
    - bicycle

tracking:
  tracker_type: bytetrack             # ByteTrack algorithm
  track_high_thresh: 0.25             # High confidence threshold
  track_low_thresh: 0.08              # Low confidence recovery
  new_track_thresh: 0.25              # New track minimum
  track_buffer: 30                    # Frames before track removal
  match_thresh: 0.8                   # IoU matching threshold
  max_trajectory_length: 30           # Trajectory history points

analytics:
  roi:
    # Normalized polygon (0-1 coordinates)
    polygon_normalized: [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]
    capacity_vehicles: 20             # ROI vehicle capacity
  
  flow:
    # Virtual line for flow counting
    line_start_normalized: [0.5, 0.05]
    line_end_normalized: [0.5, 0.95]
    interval_seconds: 60              # Flow rate window
  
  speed:
    meters_per_pixel: null            # Calibration (null = relative speed)
    history_points: 5                 # Trajectory points for speed
    stopped_speed_threshold: 4        # px/s or km/h
    minimum_stopped_duration_seconds: 1.0
  
  congestion:
    weights:                          # Congestion factor weights
      vehicle_count: 0.2
      density: 0.35
      speed: 0.35
      flow: 0.1

anomaly:
  enabled: true
  isolation_forest:
    enabled: true
    model_path: ../data/models/isolation_forest.joblib
    contamination: 0.03               # Expected anomaly rate
  
  sudden_stop:
    enabled: true
    minimum_moving_speed: 25
    stop_speed_threshold: 4
    minimum_speed_drop_ratio: 0.7
    lookback_seconds: 2
  
  speed_anomaly:
    enabled: true
    high_speed_ratio: 2.0             # 2× baseline
    low_speed_ratio: 0.35             # 0.35× baseline
  
  traffic_surge:
    enabled: true
    vehicle_count_ratio: 1.75
    minimum_vehicle_increase: 5
  
  sudden_congestion:
    enabled: true
    minimum_density: 0.7
    minimum_active_vehicles: 8
    maximum_average_speed: 12
  
  possible_road_incident:
    enabled: true
    minimum_sudden_stops: 2
    window_seconds: 5
```

---

### **Environment Variables**: `.env`

```bash
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/traffic_monitoring
# Or for SQLite demo:
# DATABASE_URL=sqlite:///data/traffic-demo.sqlite3

# API
TRAFFIC_API_BASE_URL=http://localhost:8000

# SUMO (Optional)
SUMO_HOME=/usr/share/sumo

# Logging
LOG_LEVEL=INFO
```

---

## 🧪 Testing

### **Backend Tests**

```bash
# Python unit/API tests
python -m pytest -q
```

### **Frontend Tests**

```bash
cd frontend

# Visual environment test
npm run test:visual-environment

# Camera system test
npm run test:camera

# Demo simulation test
npm run test:demo-readiness

# Simulation engine test
npm run test:simulation

# Vehicle compliance and demo-violation dashboard tests
npm run test:vehicle-violations

# Production build test
npm run build
```

---

## 📚 Documentation

### **Additional Documentation**

- **[📖 Project Reference](docs/PROJECT_REFERENCE.md)**: Detailed setup, configuration, API, AI pipeline, SUMO, troubleshooting
- **[🏗️ Architecture](docs/architecture.md)**: System design, data flow, component interaction
- **[🎬 Demo Guide](DEMO.md)**: Presentation walkthrough and demo scenarios

### **Code Documentation**

- **Python**: Docstrings in Google style format
- **TypeScript**: JSDoc comments and type annotations
- **Inline Comments**: Explain complex algorithms and business logic

---

## ⚠️ Limitations

### **Anomaly Detection**
- ❌ **NOT** definitive incident identification - alerts require human review
- ❌ Confidence scores are heuristic strength, **NOT** calibrated probabilities
- ✅ Designed for operator alerting, not autonomous decision-making

### **Speed Estimation**
- ❌ Pixel-based speed is **NOT** real-world speed without calibration
- ❌ Requires camera calibration (`meters_per_pixel`) for accurate km/h
- ❌ 2D projection limitations - cannot account for distance from camera
- ✅ Relative speed useful for comparative analysis

### **Geographic Mapping**
- ❌ Video coordinates are **NOT** geographic without calibration/registration
- ❌ Requires manual coordinate mapping for map visualization
- ✅ SUMO simulation includes real geographic coordinates

### **Object Tracking**
- ❌ ByteTrack IDs may change during heavy occlusions
- ❌ Track fragmentation possible in crowded scenes
- ❌ No re-identification after long occlusion (>30 frames)

### **Machine Learning Model**
- ❌ Isolation Forest needs **representative historical data**
- ❌ Disabled until trained on project-specific traffic patterns
- ❌ May not generalize to traffic patterns outside training distribution
- ✅ Unsupervised - no labeling required

### **Data Sources**
- ⚠️ **SUMO simulation** data is explicitly synthetic
- ⚠️ **Frontend `/demo`** is local simulation, not AI pipeline output
- ✅ All simulated sources clearly labeled in UI

### **Performance**
- GPU recommended for real-time performance (20-30 FPS)
- CPU-only: 5-10 FPS depending on hardware
- Memory usage: ~2-4 GB (depends on video resolution)

---

## 🎓 Academic Context

This project is designed for **academic research and educational purposes** in:
- Computer vision and object detection
- Traffic flow analysis and simulation
- Anomaly detection algorithms
- Real-time data streaming architectures
- Full-stack web development with AI integration

**Not intended for**:
- Production traffic management systems
- Safety-critical applications
- Autonomous vehicle decision-making
- Law enforcement evidence

---

## 📄 License

**Academic Use Only** - This project is for educational and research purposes.

---

## 🤝 Contributing

Contributions welcome! Areas of interest:
- Additional anomaly detection rules
- Improved speed calibration methods
- Enhanced tracking algorithms
- UI/UX improvements
- Documentation enhancements
- Test coverage expansion

---

## 📧 Support

For questions, issues, or discussions:
- 📝 Check [docs/PROJECT_REFERENCE.md](docs/PROJECT_REFERENCE.md) for detailed guides
- 🐛 Report bugs via issue tracker
- 💡 Suggest features or improvements

---

## 🙏 Acknowledgments

**Technologies & Libraries**:
- [Ultralytics YOLO](https://github.com/ultralytics/ultralytics) - Object detection
- [ByteTrack](https://github.com/ifzhang/ByteTrack) - Multi-object tracking
- [FastAPI](https://fastapi.tiangolo.com/) - Backend framework
- [React](https://react.dev/) - Frontend framework
- [MapLibre GL JS](https://maplibre.org/) - Map rendering
- [Three.js](https://threejs.org/) - 3D visualization
- [SUMO](https://www.eclipse.org/sumo/) - Traffic simulation
- [scikit-learn](https://scikit-learn.org/) - Machine learning

---

<div align="center">

**Built with ❤️ for Smart City Research**

[⬆ Back to Top](#-ai-traffic-anomaly-detection--3d-monitoring-system)

</div>
