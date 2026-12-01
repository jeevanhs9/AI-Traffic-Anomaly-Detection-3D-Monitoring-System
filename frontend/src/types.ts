export type CameraStatus = 'ACTIVE' | 'INACTIVE' | 'OFFLINE' | string
export type SourceMode = 'LIVE_VIDEO' | 'SIMULATION'
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | string

export interface Camera {
  id: number
  name: string
  location: string | null
  source_type: SourceMode
  latitude: number | null
  longitude: number | null
  status: CameraStatus
  created_at: string
}

export interface SimulationScenario {
  id: string
  label: string
  description: string
}

export interface SimulationStatus {
  status: 'STOPPED' | 'RUNNING' | 'ERROR'
  camera_id: number | null
  scenario: string | null
  controller_pid: number | null
  simulated_data: true
  error: string | null
  prerequisites: { available: boolean; binary: string | null; traci: boolean; netconvert: boolean }
  mode?: string
  local_demo_available?: boolean
  message?: string
}

export interface SystemStatus {
  api: string
  database: { status: string; engine?: string; detail?: string }
  sumo: { available: boolean; binary: string | null; traci: boolean; netconvert: boolean }
  simulation: Omit<SimulationStatus, 'prerequisites'>
}

export interface TrafficMetric {
  id?: number
  camera_id: number
  session_id?: string
  frame_number?: number
  timestamp: string
  vehicle_count: number
  average_speed: number | null
  speed_unit: string
  density: number
  flow_rate: number
  congestion_level: string
  stopped_vehicle_count?: number
}

/** Persisted vehicle identity. Position and speed are only available from live track updates. */
export interface VehicleRecord {
  id: number
  camera_id: number
  session_id: string
  tracker_id: number
  vehicle_type: string
  first_seen: string
  last_seen: string
}

export interface VehicleTrackRecord {
  id: number
  vehicle_id: number
  timestamp: string
  latitude: number | null
  longitude: number | null
  speed: number | null
  speed_unit: string
  direction: string | null
  lane: string | null
}

/** Latest camera observation received on the traffic WebSocket. */
export interface TrackedVehicleUpdate {
  vehicle_id?: number | null
  track_id: number
  vehicle_type: string
  latitude: number | null
  longitude: number | null
  timestamp: string
  speed: number | null
  speed_unit: string
  direction: string | null
  lane: string | null
}

export interface TrafficConditions {
  timestamp: string
  vehicle_count: number
  average_speed: number | null
  speed_unit: string
  density: number
  flow_rate: number
  congestion_level: string
  stopped_vehicle_count: number
}

export interface Anomaly {
  id: number | string
  camera_id: number
  vehicle_id?: number | null
  type: string
  severity: Severity
  confidence: number
  confidence_semantics?: string | null
  latitude: number | null
  longitude: number | null
  image_location?: Record<string, unknown> | null
  affected_vehicle_ids?: number[]
  affected_vehicles?: number[]
  traffic_conditions?: TrafficConditions | null
  detected_at: string
  description: string
  status?: string
}

export interface TrafficUpdateMessage {
  event: 'TRAFFIC_UPDATE'
  camera_id: number
  source_type?: SourceMode
  session_id?: string
  frame_number?: number
  timestamp: string
  metrics: Omit<TrafficMetric, 'camera_id'> & { camera_id?: number }
  active_vehicles?: number
  tracked_vehicles?: TrackedVehicleUpdate[]
}

export interface AnomalyMessage extends Anomaly {
  event: 'ANOMALY_DETECTED'
  source_type?: SourceMode
}

export type SocketState = 'connecting' | 'connected' | 'disconnected'

export interface DetectedVehicle {
  track_id: number
  class_name: string
  confidence: number
  bbox: { x1: number; y1: number; x2: number; y2: number }
  center: { x: number; y: number }
  timestamp: string
  frame_number: number
  trajectory: Array<{ x: number; y: number; frame_number: number; timestamp: string }>
  direction?: string
  estimated_speed?: number | null
  speed_unit?: string
}

export interface DetectionFrameMetrics {
  timestamp: string
  frame_number: number
  active_vehicle_count: number
  active_vehicle_counts_by_class: Record<string, number>
  average_speed: number | null
  speed_unit: string
  speed_label: string
  density: number
  density_level: string
  flow_rate: number
  congestion_level: string
  stopped_vehicle_count: number
}

export interface DetectionFrameAnomaly {
  type: string
  severity: Severity
  confidence: number
  timestamp: string
  description: string
  affected_vehicles: number[]
  image_location?: Record<string, unknown> | null
}

export interface DetectionFrameResult {
  camera_id: number
  frame_number: number
  timestamp: string
  width: number
  height: number
  detections: DetectedVehicle[]
  metrics: DetectionFrameMetrics
  anomalies: DetectionFrameAnomaly[]
  detection_source: string
  persistence_error?: string
}
