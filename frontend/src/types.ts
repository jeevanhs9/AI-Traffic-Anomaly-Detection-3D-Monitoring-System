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

export interface AiHealth {
  status: 'ready' | 'unavailable'
  model?: string
  model_loaded: boolean
  device?: string
  inference_device?: 'cuda' | 'cpu'
  cuda_active?: boolean
  gpu_name?: string | null
  precision?: 'FP16' | 'FP32' | string
  gpu_memory?: GpuMemoryStatus | null
  tracker: 'ByteTrack' | string
  tracker_ready: boolean
  classes?: string[]
  ambulance_detection_supported: boolean
  warmup_complete?: boolean
  warmup_ms?: number
  active_sessions?: number
  detail?: string
}

export interface GpuMemoryStatus {
  total_mb: number
  used_mb: number
  process_allocated_mb: number
  process_reserved_mb: number
}

export interface CameraComplianceProfile {
  id: string
  name: string
  meters_per_pixel: number | null
  lane_count: number
  road_ids: string[]
  speed_tolerance_kmh: number
  speed_clearance_kmh: number
  speed_confirmation_seconds: number
  direction_confirmation_frames: number
}

export interface CameraComplianceProfilesResponse {
  status: 'configured' | 'unconfigured'
  detail: string | null
  profiles: CameraComplianceProfile[]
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
  confidence?: number | null
  bbox?: { x1: number; y1: number; x2: number; y2: number } | null
  center?: { x: number; y: number } | null
  trajectory?: Array<{ x: number; y: number; frame_number: number; timestamp: string }> | null
  is_emergency?: boolean
  road_id?: string | null
  lane_id?: string | null
  lane_index?: number | null
  lane_count?: number | null
  lane_type?: string | null
  speed_limit_kmh?: number | null
  expected_direction?: string | null
  intersection_id?: string | null
  active_violations?: VehicleViolationType[]
  compliance_vehicle_id?: string | null
  compliance_context_status?: 'configured' | 'outside_configured_lanes' | 'not_configured'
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
  confidence?: number | null
  bbox?: { x1: number; y1: number; x2: number; y2: number } | null
  center?: { x: number; y: number } | null
  trajectory?: Array<{ x: number; y: number; frame_number: number; timestamp: string }> | null
  is_emergency?: boolean
  road_id?: string | null
  lane_id?: string | null
  lane_index?: number | null
  lane_count?: number | null
  lane_type?: string | null
  speed_limit_kmh?: number | null
  expected_direction?: string | null
  intersection_id?: string | null
  active_violations?: VehicleViolationType[]
  violation_severity?: Severity | null
  compliance_vehicle_id?: string | null
  compliance_context_status?: 'configured' | 'outside_configured_lanes' | 'not_configured'
}

export type VehicleViolationType = 'OVER_SPEEDING' | 'WRONG_WAY' | 'WRONG_LANE' | 'RED_LIGHT'
export type ViolationSourceMode = 'LIVE_VIDEO' | 'SIMULATION'

export interface VehicleViolationRecord {
  id?: number
  event_key: string
  vehicle_id: string
  registration_number: string
  vehicle_type: string
  violation_type: VehicleViolationType
  speed: number | null
  speed_limit: number | null
  lane: string | null
  expected_lane: string | null
  direction: string | null
  expected_direction: string | null
  camera_id: number | null
  location: string | null
  intersection: string | null
  latitude: number | null
  longitude: number | null
  timestamp: string
  severity: Severity
  evidence_reference: string | null
  challan_status: 'DEMO ONLY'
  source_mode: ViolationSourceMode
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
  frame_index?: number
  source?: 'uploaded_video' | 'webcam' | 'live_camera'
  video_time_seconds?: number | null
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
  trajectory: Array<{ x: number; y: number; frame_number: number; timestamp: string; video_time_seconds?: number | null }>
  direction?: string
  estimated_speed?: number | null
  speed_unit?: string
  road_id?: string | null
  lane_id?: string | null
  lane_index?: number | null
  lane_count?: number | null
  lane_type?: string | null
  speed_limit_kmh?: number | null
  expected_direction?: string | null
  allowed_vehicle_types?: string[]
  intersection_id?: string | null
  compliance_context_status?: 'configured' | 'outside_configured_lanes' | 'not_configured'
  active_violations?: VehicleViolationType[]
  violation_severity?: Severity | null
  compliance_vehicle_id?: string | null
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
  source?: 'uploaded_video' | 'webcam' | 'webcam_validation' | 'live_camera' | 'real_world_video_test'
  source_name?: string | null
  source_width?: number | null
  source_height?: number | null
  source_duration_seconds?: number | null
  video_time_seconds?: number | null
  detections: DetectedVehicle[]
  metrics: DetectionFrameMetrics
  anomalies: DetectionFrameAnomaly[]
  detection_source: string
  camera_profile_id?: string | null
  compliance_context_status?: 'configured' | 'not_configured'
  /** Local-only JPEG from the exact sampled source frame; never sent over WebSocket. */
  frame_preview_blob?: Blob
  performance?: {
    inference_ms: number
    tracking_ms: number
    analytics_ms: number
    anomaly_ms: number
    processing_ms: number
    device: string
    inference_device?: 'cuda' | 'cpu'
    precision?: string
    processing_fps?: number
    active_tracks?: number
    gpu_memory?: GpuMemoryStatus | null
    end_to_end_ms?: number
  }
  persistence_error?: string
}

export interface RealWorldVideoCatalogEntry {
  id: string
  title: string
  path: string
  creator: string
  source_url: string
  license: string
  license_url: string
  attribution: string
  camera_view: string
  content_note: string
  available: boolean
  video_url: string | null
}
