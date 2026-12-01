import { api } from './api'
import type { DetectionFrameResult, DetectedVehicle } from '../types'

function boundedSetting(value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback
}

export const DETECTION_FRAME_RATE = boundedSetting(import.meta.env.VITE_DETECTION_FRAME_RATE, 5, 1, 15)
export const DETECTION_MAX_FRAME_WIDTH = boundedSetting(import.meta.env.VITE_DETECTION_MAX_FRAME_WIDTH, 1280, 320, 1920)

export interface DetectionProvider {
  start(cameraId: number, sessionId: string): void
  stop(): void
  processFrame(video: HTMLVideoElement, frameNumber: number): Promise<DetectionFrameResult | null>
  getDetections(): DetectedVehicle[]
}

/** Sends sampled browser frames through the existing YOLO + ByteTrack backend. */
export class BackendYoloDetectionProvider implements DetectionProvider {
  private cameraId: number | null = null
  private sessionId: string | null = null
  private controller: AbortController | null = null
  private latest: DetectedVehicle[] = []

  start(cameraId: number, sessionId: string) {
    this.stop()
    this.cameraId = cameraId
    this.sessionId = sessionId
    this.controller = new AbortController()
  }

  stop() {
    this.controller?.abort()
    this.controller = null
    this.cameraId = null
    this.sessionId = null
    this.latest = []
  }

  getDetections() {
    return this.latest
  }

  async processFrame(video: HTMLVideoElement, frameNumber: number): Promise<DetectionFrameResult | null> {
    if (!this.controller || this.cameraId === null || !this.sessionId) return null
    if (video.videoWidth < 2 || video.videoHeight < 2 || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null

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
      controller.signal,
    )
    this.latest = result.detections

    try {
      await api.ingestFrame({
        camera_id: result.camera_id,
        session_id: this.sessionId,
        frame_number: result.frame_number,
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
    } catch (error) {
      // Keep the actual inference overlay usable if persistence is temporarily unavailable.
      if (error instanceof DOMException && error.name === 'AbortError') return result
      result.persistence_error = error instanceof Error ? error.message : 'Traffic data could not be synchronized.'
    }
    return result
  }
}
