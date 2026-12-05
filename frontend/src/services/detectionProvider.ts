import { api } from './api'
import { VehicleComplianceTracker, type VehicleViolationEvent } from '../domain/vehicleCompliance'
import type { CameraComplianceProfile, DetectionFrameResult, DetectedVehicle } from '../types'

function boundedSetting(value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback
}

export const DETECTION_FRAME_RATE = boundedSetting(import.meta.env.VITE_DETECTION_FRAME_RATE, 5, 1, 15)
export const DETECTION_MAX_FRAME_WIDTH = boundedSetting(import.meta.env.VITE_DETECTION_MAX_FRAME_WIDTH, 1280, 320, 1920)

export interface DetectionSourceMetadata {
  source: 'uploaded_video' | 'webcam' | 'webcam_validation' | 'live_camera' | 'real_world_video_test'
  sourceName?: string
  sourceWidth?: number
  sourceHeight?: number
  sourceDurationSeconds?: number
}

/** Keep test/validation observations isolated from persistent application histories. */
export function shouldPersistDetectionSource(source: DetectionSourceMetadata['source']): boolean {
  return source !== 'real_world_video_test' && source !== 'webcam_validation'
}

export interface DetectionProvider {
  start(cameraId: number, sessionId: string, profile: CameraComplianceProfile | null, source?: DetectionSourceMetadata): void
  stop(): void
  processFrame(video: HTMLVideoElement, frameNumber: number): Promise<DetectionFrameResult | null>
  getDetections(): DetectedVehicle[]
}

/** Sends sampled browser frames through the existing YOLO + ByteTrack backend. */
export class BackendYoloDetectionProvider implements DetectionProvider {
  private cameraId: number | null = null
  private sessionId: string | null = null
  private controller: AbortController | null = null
  private sessionIdForClose: string | null = null
  private latest: DetectedVehicle[] = []
  private profile: CameraComplianceProfile | null = null
  private source: DetectionSourceMetadata = { source: 'live_camera' }
  private compliance = new VehicleComplianceTracker()
  private pendingViolations = new Map<string, VehicleViolationEvent>()

  start(cameraId: number, sessionId: string, profile: CameraComplianceProfile | null = null, source: DetectionSourceMetadata = { source: 'live_camera' }) {
    this.stop()
    this.cameraId = cameraId
    this.sessionId = sessionId
    this.sessionIdForClose = sessionId
    this.controller = new AbortController()
    this.profile = profile
    this.source = source
    this.compliance = profile ? new VehicleComplianceTracker({
      speedToleranceKmh: profile.speed_tolerance_kmh,
      speedClearanceKmh: profile.speed_clearance_kmh,
      speedConfirmationSeconds: profile.speed_confirmation_seconds,
      directionConfirmationFrames: profile.direction_confirmation_frames,
    }) : new VehicleComplianceTracker()
  }

  stop() {
    const sessionId = this.sessionIdForClose
    this.controller?.abort()
    this.controller = null
    this.cameraId = null
    this.sessionId = null
    this.sessionIdForClose = null
    this.latest = []
    this.profile = null
    this.source = { source: 'live_camera' }
    this.pendingViolations.clear()
    this.compliance = new VehicleComplianceTracker()
    if (sessionId) void api.closeDetectionSession(sessionId).catch(() => undefined)
  }

  getDetections() {
    return this.latest
  }

  async processFrame(video: HTMLVideoElement, frameNumber: number): Promise<DetectionFrameResult | null> {
    if (!this.controller || this.cameraId === null || !this.sessionId) return null
    if (video.videoWidth < 2 || video.videoHeight < 2 || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null

    const requestStartedAt = performance.now()
    const scale = Math.min(1, DETECTION_MAX_FRAME_WIDTH / video.videoWidth)
    const width = Math.max(2, Math.round(video.videoWidth * scale))
    const height = Math.max(2, Math.round(video.videoHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: false })
    if (!context) throw new Error('This browser could not create a video frame encoder.')
    context.drawImage(video, 0, 0, width, height)

    const jpeg = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('The video frame could not be encoded as JPEG.')), 'image/jpeg', 0.78)
    })
    const controller = this.controller
    if (!controller) return null
    const result = await api.detectFrame(
      this.cameraId,
      this.sessionId,
      frameNumber,
      jpeg,
      DETECTION_FRAME_RATE,
      video.currentTime,
      this.profile?.id,
      controller.signal,
      this.source,
    )
    result.frame_preview_blob = jpeg
    result.performance = {
      ...(result.performance ?? { inference_ms: 0, tracking_ms: 0, analytics_ms: 0, anomaly_ms: 0, processing_ms: 0, device: 'unknown' }),
      end_to_end_ms: performance.now() - requestStartedAt,
    }
    const cameraId = this.cameraId
    const sessionId = this.sessionId
    if (cameraId === null || !sessionId) return null
    const complianceVehicles = result.detections.map((vehicle) => {
      const complianceVehicleId = `LIVE-${cameraId}-${sessionId}-${vehicle.track_id}`
      const isCalibrated = this.profile?.meters_per_pixel !== null && vehicle.speed_unit === 'km/h'
      return {
        vehicleId: complianceVehicleId,
        registrationNumber: 'NOT READ',
        vehicleType: vehicle.class_name,
        sourceMode: 'LIVE_VIDEO' as const,
        speedKmh: isCalibrated ? vehicle.estimated_speed ?? null : null,
        speedLimitKmh: vehicle.speed_limit_kmh ?? null,
        laneIndex: vehicle.lane_index ?? null,
        laneCount: vehicle.lane_count ?? null,
        expectedLane: null,
        direction: vehicle.direction ?? null,
        expectedDirection: vehicle.expected_direction ?? null,
        routeSegment: null,
        routeNodeIds: [],
        timestamp: vehicle.timestamp,
        elapsedSeconds: result.video_time_seconds ?? null,
        cameraId,
        location: vehicle.road_id ?? null,
        intersection: vehicle.intersection_id ?? null,
        latitude: null,
        longitude: null,
        turning: false,
        allowedVehicleTypes: vehicle.allowed_vehicle_types ?? null,
      }
    })
    const observation = this.compliance.observe(complianceVehicles)
    for (const event of observation.events) this.pendingViolations.set(event.event_key, event)
    while (this.pendingViolations.size > 100) {
      const oldest = this.pendingViolations.keys().next().value
      if (oldest === undefined) break
      this.pendingViolations.delete(oldest)
    }
    const severityByVehicle = new Map(observation.events.map((event) => [event.vehicle_id, event.severity]))
    const complianceIdByTrack = new Map(complianceVehicles.map((vehicle, index) => [result.detections[index].track_id, vehicle.vehicleId]))
    result.detections = result.detections.map((vehicle) => {
      const complianceVehicleId = complianceIdByTrack.get(vehicle.track_id) ?? ''
      const activeViolations = observation.currentByVehicle[complianceVehicleId] ?? []
      return {
        ...vehicle,
        compliance_vehicle_id: complianceVehicleId,
        active_violations: activeViolations,
        violation_severity: severityByVehicle.get(complianceVehicleId) ?? null,
      }
    })
    this.latest = result.detections

    // Validation frames stay in this workspace; they must not pollute live histories,
    // simulation metrics, anomaly stores, or the persistent violation dashboard.
    if (!shouldPersistDetectionSource(this.source.source)) return result

    try {
      const ingestion = api.ingestFrame({
        camera_id: result.camera_id,
        session_id: this.sessionId,
        frame_number: result.frame_number,
        source: result.source ?? this.source.source,
        video_time_seconds: result.video_time_seconds ?? null,
        metrics: {
          timestamp: result.timestamp,
          vehicle_count: result.metrics.active_vehicle_count,
          average_speed: result.metrics.average_speed,
          speed_unit: result.metrics.speed_unit,
          density: result.metrics.density,
          flow_rate: result.metrics.flow_rate,
          congestion_level: result.metrics.congestion_level,
          stopped_vehicle_count: result.metrics.stopped_vehicle_count,
        },
        tracked_vehicles: result.detections.map((vehicle) => ({
          track_id: vehicle.track_id,
          vehicle_type: vehicle.class_name,
          timestamp: vehicle.timestamp,
          speed: vehicle.estimated_speed ?? null,
          speed_unit: vehicle.speed_unit ?? result.metrics.speed_unit,
          direction: vehicle.direction ?? null,
          confidence: vehicle.confidence,
          bbox: vehicle.bbox,
          center: vehicle.center,
          trajectory: vehicle.trajectory,
          road_id: vehicle.road_id ?? null,
          lane_id: vehicle.lane_id ?? null,
          lane_index: vehicle.lane_index ?? null,
          lane_count: vehicle.lane_count ?? null,
          lane_type: vehicle.lane_type ?? null,
          speed_limit_kmh: vehicle.speed_limit_kmh ?? null,
          expected_direction: vehicle.expected_direction ?? null,
          intersection_id: vehicle.intersection_id ?? null,
          allowed_vehicle_types: vehicle.allowed_vehicle_types ?? [],
          active_violations: vehicle.active_violations ?? [],
          violation_severity: vehicle.violation_severity ?? null,
          compliance_vehicle_id: vehicle.compliance_vehicle_id ?? null,
          compliance_context_status: vehicle.compliance_context_status ?? 'not_configured',
          is_emergency: vehicle.class_name.toLowerCase() === 'ambulance',
        })),
        anomalies: result.anomalies.map((event) => ({
          type: event.type,
          severity: event.severity,
          confidence: event.confidence,
          detected_at: event.timestamp,
          image_location: event.image_location ?? null,
          affected_vehicles: event.affected_vehicles,
          description: event.description,
          status: 'NEW',
        })),
      }, controller.signal)
      const violations = [...this.pendingViolations.values()].map((event) =>
        api.createViolation(event).then(() => this.pendingViolations.delete(event.event_key)))
      await Promise.all([ingestion, ...violations])
    } catch (error) {
      // Keep the actual inference overlay usable if persistence is temporarily unavailable.
      if (error instanceof DOMException && error.name === 'AbortError') return result
      result.persistence_error = error instanceof Error ? error.message : 'Traffic data could not be synchronized.'
    }
    return result
  }
}
