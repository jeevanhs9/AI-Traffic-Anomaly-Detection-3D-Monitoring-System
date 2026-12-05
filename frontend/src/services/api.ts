import type { AiHealth, Anomaly, Camera, CameraComplianceProfilesResponse, DetectionFrameResult, RealWorldVideoCatalogEntry, SimulationScenario, SimulationStatus, SystemStatus, TrafficMetric, VehicleRecord, VehicleTrackRecord, VehicleViolationRecord } from '../types'

const configuredApiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? ''

function apiUrl(path: string): string {
  return `${configuredApiBase}${path}`
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiUrl(path), {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`
    try {
      const payload = (await response.json()) as { detail?: string }
      if (payload.detail) detail = payload.detail
    } catch {
      // Retain the HTTP status when the server did not return a JSON error body.
    }
    throw new Error(detail)
  }
  return (await response.json()) as T
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined) search.set(key, String(value))
  })
  const serialized = search.toString()
  return serialized ? `?${serialized}` : ''
}

export const api = {
  health: (signal?: AbortSignal) => getJson<{ status: string }>('/health', signal),
  cameras: (signal?: AbortSignal) => getJson<Camera[]>('/api/cameras', signal),
  currentTraffic: (signal?: AbortSignal) => getJson<TrafficMetric[]>('/api/traffic/current', signal),
  trafficHistory: (cameraId: number, signal?: AbortSignal, hours = 6) => {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
    return getJson<TrafficMetric[]>(
      `/api/traffic/history${query({ camera_id: cameraId, since, limit: 500 })}`,
      signal,
    )
  },
  trafficMetricsNear: (cameraId: number, timestamp: string, signal?: AbortSignal) => {
    const eventTime = Date.parse(timestamp)
    if (!Number.isFinite(eventTime)) return Promise.resolve<TrafficMetric[]>([])
    const since = new Date(eventTime - 15 * 1000).toISOString()
    const until = new Date(eventTime + 15 * 1000).toISOString()
    return getJson<TrafficMetric[]>(
      `/api/traffic/history${query({ camera_id: cameraId, since, until, limit: 2000 })}`,
      signal,
    )
  },
  anomalies: (cameraId: number, signal?: AbortSignal) =>
    getJson<Anomaly[]>(`/api/anomalies${query({ camera_id: cameraId, limit: 500 })}`, signal),
  vehicles: (cameraId?: number, signal?: AbortSignal) =>
    getJson<VehicleRecord[]>(`/api/vehicles${query({ camera_id: cameraId, limit: 500 })}`, signal),
  vehicleTracks: (vehicleId: number, signal?: AbortSignal) =>
    getJson<VehicleTrackRecord[]>(`/api/vehicles/${vehicleId}/tracks${query({ limit: 1000 })}`, signal),
  violations: (cameraId?: number, signal?: AbortSignal) =>
    getJson<VehicleViolationRecord[]>(`/api/violations${query({ camera_id: cameraId, limit: 1000 })}`, signal),
  createViolation: (payload: Omit<VehicleViolationRecord, 'id'>) =>
    postJson<VehicleViolationRecord>('/api/violations', payload),
  simulationScenarios: (signal?: AbortSignal) => getJson<SimulationScenario[]>('/api/simulation/scenarios', signal),
  simulationStatus: (signal?: AbortSignal) => getJson<SimulationStatus>('/api/simulation/status', signal),
  systemStatus: (signal?: AbortSignal) => getJson<SystemStatus>('/api/system/status', signal),
  aiHealth: (signal?: AbortSignal) => getJson<AiHealth>('/ai/health', signal),
  realWorldVideos: (signal?: AbortSignal) => getJson<{ videos: RealWorldVideoCatalogEntry[] }>('/api/real-world-videos', signal),
  realWorldVideoUrl: (videoId: string) => apiUrl(`/api/real-world-videos/${encodeURIComponent(videoId)}/video`),
  cameraComplianceProfiles: (signal?: AbortSignal) => getJson<CameraComplianceProfilesResponse>('/api/compliance/camera-profiles', signal),
  closeDetectionSession: async (sessionId: string) => {
    const response = await fetch(apiUrl(`/api/detection/sessions/${encodeURIComponent(sessionId)}`), {
      method: 'DELETE',
      keepalive: true,
    })
    if (!response.ok) throw new Error(`Detection session close failed (${response.status}).`)
  },
  createCamera: (payload: { name: string; location: string; status: 'ACTIVE'; source_type: 'LIVE_VIDEO' }) =>
    postJson<Camera>('/api/cameras', payload),
  detectFrame: (
    cameraId: number,
    sessionId: string,
    frameNumber: number,
    frame: Blob,
    frameRate = 5,
    videoTimeSeconds?: number,
    profileId?: string | null,
    signal?: AbortSignal,
    sourceMetadata?: {
      source: 'uploaded_video' | 'webcam' | 'webcam_validation' | 'live_camera' | 'real_world_video_test'
      sourceName?: string
      sourceWidth?: number
      sourceHeight?: number
      sourceDurationSeconds?: number
    },
  ) => {
    const params = new URLSearchParams({
      camera_id: String(cameraId),
      session_id: sessionId,
      frame_number: String(frameNumber),
      frame_rate: String(frameRate),
    })
    if (videoTimeSeconds !== undefined && Number.isFinite(videoTimeSeconds) && videoTimeSeconds >= 0) {
      params.set('video_time_seconds', String(videoTimeSeconds))
    }
    if (profileId) params.set('profile_id', profileId)
      if (sourceMetadata) {
        params.set('source', sourceMetadata.source)
        if (sourceMetadata.sourceName) params.set('source_name', sourceMetadata.sourceName)
        if (sourceMetadata.sourceWidth && sourceMetadata.sourceWidth >= 2) params.set('source_width', String(sourceMetadata.sourceWidth))
        if (sourceMetadata.sourceHeight && sourceMetadata.sourceHeight >= 2) params.set('source_height', String(sourceMetadata.sourceHeight))
        if (sourceMetadata.sourceDurationSeconds !== undefined && Number.isFinite(sourceMetadata.sourceDurationSeconds) && sourceMetadata.sourceDurationSeconds >= 0) {
          params.set('source_duration_seconds', String(sourceMetadata.sourceDurationSeconds))
        }
      }
    return postBlob<DetectionFrameResult>(`/api/detection/frame?${params}`, frame, signal)
  },
  ingestFrame: (payload: unknown, signal?: AbortSignal) => postJson<{ accepted: boolean; duplicate: boolean }>('/api/ingest/frame', payload, signal),
  startSimulation: (scenario: string) => postJson<SimulationStatus>('/api/simulation/start', { scenario }),
  stopSimulation: () => postJson<SimulationStatus>('/api/simulation/stop', {}),
  videoStreamUrl: (cameraId: number) => apiUrl(`/api/cameras/${cameraId}/stream.mjpg`),
}

async function responseError(response: Response): Promise<Error> {
  let detail = `${response.status} ${response.statusText}`
  try {
    const payload = (await response.json()) as { detail?: string }
    if (payload.detail) detail = payload.detail
  } catch {
    // Retain the HTTP status when the endpoint didn't return JSON.
  }
  return new Error(detail)
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiUrl(path), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) throw await responseError(response)
  return (await response.json()) as T
}

async function postBlob<T>(path: string, body: Blob, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiUrl(path), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': body.type || 'image/jpeg' },
    body,
    signal,
  })
  if (!response.ok) throw await responseError(response)
  return (await response.json()) as T
}

export function websocketUrl(path: string): string {
  const configured = (import.meta.env.VITE_WS_BASE_URL as string | undefined)?.replace(/\/$/, '')
  const apiBase = configured || configuredApiBase || window.location.origin
  const url = new URL(path, apiBase)
  if (url.protocol === 'https:') url.protocol = 'wss:'
  else if (url.protocol === 'http:') url.protocol = 'ws:'
  return url.toString()
}
