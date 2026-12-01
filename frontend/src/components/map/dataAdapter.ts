import { anomalySocket, trafficSocket } from '../../services/websocket'
import type { Anomaly, TrafficUpdateMessage } from '../../types'
import type { GeoPoint, MapAdapterState, MapVehicle, TrafficDataMode, TrafficDataProvider, TrafficMapSnapshot } from './types'
import { headingAlongRoad, pointAlongRoad, roadPathLength } from './roadPaths'
import type { RoadPath } from './roadPaths'

const TRAIL_LIMIT = 18
const TRACK_STALE_MS = 5_000
const MAP_ANOMALY_LIMIT = 500
const DEMO_VEHICLE_COUNT = 22
const VEHICLE_TYPES = ['car', 'suv', 'bus', 'truck', 'motorcycle']

interface StoredTrack {
  vehicle: MapVehicle
  lastSeenAt: number
}

function toGeoPoint(latitude: unknown, longitude: unknown): GeoPoint | null {
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -85 || latitude > 85) return null
  if (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null
  return { latitude, longitude }
}

function samePoint(left: GeoPoint, right: GeoPoint): boolean {
  return Math.abs(left.latitude - right.latitude) < 0.000001
    && Math.abs(left.longitude - right.longitude) < 0.000001
}

function copyAnomalies(anomalies: Anomaly[], cameraId: number): Anomaly[] {
  return anomalies.filter((event) => event.camera_id === cameraId).slice(0, 500)
}

export class RealTrafficDataProvider implements TrafficDataProvider {
  private readonly tracks = new Map<string, StoredTrack>()
  private readonly anomalies = new Map<string, Anomaly>()
  private anomalyList: Anomaly[] = []
  private density: number | null = null
  private congestionLevel: string | null = null
  private unmappedVehicleCount = 0
  private receivedAt: string | null = null

  constructor(private readonly cameraId: number, initialAnomalies: Anomaly[]) {
    for (const event of copyAnomalies(initialAnomalies, cameraId)) {
      this.anomalies.set(String(event.id), event)
    }
    this.anomalyList = [...this.anomalies.values()]
      .sort((a, b) => Date.parse(b.detected_at) - Date.parse(a.detected_at))
      .slice(0, MAP_ANOMALY_LIMIT)
  }

  connect(
    onSnapshot: (snapshot: TrafficMapSnapshot) => void,
    onState: (state: MapAdapterState) => void,
  ): () => void {
    let trafficState: 'connecting' | 'connected' | 'disconnected' = 'connecting'
    let anomalyState: 'connecting' | 'connected' | 'disconnected' = 'connecting'
    const notifyState = () => {
      onState(trafficState === 'disconnected' || anomalyState === 'disconnected'
        ? 'disconnected'
        : trafficState === 'connected' && anomalyState === 'connected' ? 'connected' : 'connecting')
    }
    const emit = () => {
      const now = Date.now()
      for (const [key, item] of this.tracks) {
        if (now - item.lastSeenAt > TRACK_STALE_MS) this.tracks.delete(key)
      }
      onSnapshot({
        source: 'backend',
        cameraId: this.cameraId,
        receivedAt: this.receivedAt,
        vehicles: [...this.tracks.values()].map((item) => item.vehicle),
        anomalies: this.anomalyList,
        density: this.density,
        congestionLevel: this.congestionLevel,
        unmappedVehicleCount: this.unmappedVehicleCount,
      })
    }
    const onTraffic = (message: TrafficUpdateMessage) => {
      if (message.camera_id !== this.cameraId) return
      this.receivedAt = message.timestamp
      this.density = Number.isFinite(message.metrics.density) ? message.metrics.density : null
      this.congestionLevel = message.metrics.congestion_level ?? null
      const now = Date.now()
      this.unmappedVehicleCount = 0
      for (const track of message.tracked_vehicles ?? []) {
        const point = toGeoPoint(track.latitude, track.longitude)
        if (!point) {
          this.unmappedVehicleCount += 1
          continue
        }
        const key = track.vehicle_id != null
          ? String(track.vehicle_id)
          : `${message.session_id ?? this.cameraId}:${track.track_id}`
        const previous = this.tracks.get(key)?.vehicle
        const trail = previous ? [...previous.trail] : []
        if (!trail.length || !samePoint(trail[trail.length - 1], point)) trail.push(point)
        const vehicle: MapVehicle = {
          id: key,
          cameraId: this.cameraId,
          trackId: track.track_id,
          vehicleType: track.vehicle_type.toLowerCase(),
          latitude: point.latitude,
          longitude: point.longitude,
          timestamp: track.timestamp || message.timestamp,
          speed: track.speed,
          speedUnit: track.speed_unit,
          direction: track.direction,
          trail: trail.slice(-TRAIL_LIMIT),
        }
        this.tracks.set(key, { vehicle, lastSeenAt: now })
      }
      emit()
    }
    const onAnomaly = (event: Anomaly) => {
      if (event.camera_id !== this.cameraId) return
      const key = String(event.id)
      const normalized: Anomaly = {
        ...event,
        affected_vehicle_ids: event.affected_vehicle_ids ?? event.affected_vehicles ?? [],
      }
      this.anomalies.set(key, normalized)
      this.anomalyList = [...this.anomalies.values()]
        .sort((a, b) => Date.parse(b.detected_at) - Date.parse(a.detected_at))
        .slice(0, MAP_ANOMALY_LIMIT)
      if (this.anomalies.size > MAP_ANOMALY_LIMIT) {
        const retained = new Set(this.anomalyList.map((item) => String(item.id)))
        for (const id of this.anomalies.keys()) {
          if (!retained.has(id)) this.anomalies.delete(id)
        }
      }
      emit()
    }

    onState('connecting')
    emit()
    const traffic = trafficSocket(onTraffic, (state) => { trafficState = state; notifyState() })
    const anomalies = anomalySocket(onAnomaly, (state) => { anomalyState = state; notifyState() })
    return () => {
      traffic.close()
      anomalies.close()
    }
  }
}

interface DemoVehicleState {
  vehicle: MapVehicle
  path: RoadPath
  distance: number
  direction: 1 | -1
  speedMetersPerSecond: number
}

function metersBetween(left: GeoPoint, right: GeoPoint): number {
  const radians = Math.PI / 180
  const dLat = (right.latitude - left.latitude) * radians
  const dLon = (right.longitude - left.longitude) * radians
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(left.latitude * radians) * Math.cos(right.latitude * radians) * Math.sin(dLon / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function nextConnectedPath(current: RoadPath, direction: 1 | -1, paths: RoadPath[], seed: number): { path: RoadPath; direction: 1 | -1 } | null {
  const endpoint = current.coordinates[direction === 1 ? current.coordinates.length - 1 : 0]
  const connected = paths.flatMap((path) => {
    const first = path.coordinates[0]
    const last = path.coordinates[path.coordinates.length - 1]
    const options: Array<{ path: RoadPath; direction: 1 | -1; gap: number }> = []
    const startGap = metersBetween(endpoint, first)
    const endGap = metersBetween(endpoint, last)
    if (startGap < 24) options.push({ path, direction: 1, gap: startGap })
    if (path.direction === 'two-way' && endGap < 24) options.push({ path, direction: -1, gap: endGap })
    return options.filter((option) => option.path.id !== current.id || option.gap > 1)
  })
  connected.sort((left, right) => left.gap - right.gap || left.path.id.localeCompare(right.path.id))
  const choice = connected[seed % Math.min(connected.length, 3)]
  if (choice) return { path: choice.path, direction: choice.direction }
  // A two-way dead-end is traversed back along its own real road geometry.
  if (current.direction === 'two-way') return { path: current, direction: direction === 1 ? -1 : 1 }
  // A one-way dead-end waits at its real endpoint; never jump it to a disconnected road.
  return null
}

export class MockTrafficDataProvider implements TrafficDataProvider {
  constructor(
    private readonly cameraId: number,
    private readonly center: GeoPoint,
    private readonly roadPaths: RoadPath[],
  ) {}

  connect(
    onSnapshot: (snapshot: TrafficMapSnapshot) => void,
    onState: (state: MapAdapterState) => void,
  ): () => void {
    if (!this.roadPaths.length) {
      onState('disconnected')
      onSnapshot({ source: 'development-mock', cameraId: this.cameraId, receivedAt: null, vehicles: [], anomalies: [], density: null, congestionLevel: null, unmappedVehicleCount: 0 })
      return () => undefined
    }
    const trailHistory = new Map<number, GeoPoint[]>()
    const localRoadPaths = this.roadPaths
      .map((path) => {
        const length = roadPathLength(path)
        const sampleCount = Math.max(8, Math.ceil(length / 25))
        let nearestDistance = 0
        let nearestGap = Number.POSITIVE_INFINITY
        for (let sample = 0; sample <= sampleCount; sample += 1) {
          const distance = length * sample / sampleCount
          const gap = metersBetween(this.center, pointAlongRoad(path, distance))
          if (gap < nearestGap) { nearestDistance = distance; nearestGap = gap }
        }
        return { path, length, nearestDistance, nearestGap }
      })
      .sort((left, right) => left.nearestGap - right.nearestGap)
      .slice(0, Math.min(60, this.roadPaths.length))
    const lengths = localRoadPaths.map((item) => item.length)
    const states: DemoVehicleState[] = Array.from({ length: DEMO_VEHICLE_COUNT }, (_, index) => {
      const pathIndex = index % localRoadPaths.length
      const { path, nearestDistance } = localRoadPaths[pathIndex]
      const distance = Math.max(0, Math.min(lengths[pathIndex], nearestDistance + ((index % 5) - 2) * 12))
      const direction: 1 | -1 = path.direction === 'one-way' || index % 2 === 0 ? 1 : -1
      const maxSpeed = path.speedLimit || 12
      const speedMetersPerSecond = Math.max(3.5, Math.min(19, maxSpeed * (0.42 + (index % 5) * 0.08)))
      const point = pointAlongRoad(path, distance)
      const initialVehicle: MapVehicle = {
        id: `demo-road-${index + 1}`,
        cameraId: this.cameraId,
        trackId: 9000 + index,
        vehicleType: VEHICLE_TYPES[index % VEHICLE_TYPES.length],
        longitude: point.longitude,
        latitude: point.latitude,
        timestamp: new Date().toISOString(),
        speed: speedMetersPerSecond * 3.6,
        speedUnit: 'simulated km/h',
        direction: null,
        trail: [],
      }
      return { vehicle: initialVehicle, path, distance, direction, speedMetersPerSecond }
    })
    let previousTick = performance.now()
    let tickIndex = 0
    const emit = () => {
      const now = Date.now()
      const tickTime = performance.now()
      const elapsed = Math.min(1, Math.max(0, (tickTime - previousTick) / 1000))
      previousTick = tickTime
      const vehicles = states.map((state, index) => {
        let remaining = state.speedMetersPerSecond * elapsed
        while (remaining > 0) {
          const length = lengths[this.roadPaths.indexOf(state.path)] ?? roadPathLength(state.path)
          const available = state.direction === 1 ? length - state.distance : state.distance
          if (remaining <= available) {
            state.distance += remaining * state.direction
            remaining = 0
          } else {
            remaining -= Math.max(available, 0)
            const next = nextConnectedPath(state.path, state.direction, this.roadPaths, index + tickIndex)
            if (!next) {
              state.distance = state.direction === 1 ? length : 0
              remaining = 0
              break
            }
            state.path = next.path
            state.direction = next.direction
            state.distance = state.direction === 1 ? 0 : roadPathLength(state.path)
            if (available < 0.1 && remaining > 0) remaining = 0
          }
        }
        const point = pointAlongRoad(state.path, state.distance)
        const trail = trailHistory.get(index) ?? []
        if (!trail.length || !samePoint(trail[trail.length - 1], point)) trail.push(point)
        trailHistory.set(index, trail.slice(-TRAIL_LIMIT))
        state.vehicle = {
          ...state.vehicle,
          longitude: point.longitude,
          latitude: point.latitude,
          timestamp: new Date(now).toISOString(),
          direction: (() => {
            const heading = headingAlongRoad(state.path, state.distance, state.direction)
            return heading >= -Math.PI / 4 && heading < Math.PI / 4 ? 'north'
              : heading >= Math.PI / 4 && heading < 3 * Math.PI / 4 ? 'east'
                : heading <= -Math.PI / 4 && heading > -3 * Math.PI / 4 ? 'west' : 'south'
          })(),
          trail: trailHistory.get(index) ?? [],
        }
        return state.vehicle
      })
      tickIndex += 1
      const density = Math.min(1, vehicles.filter((vehicle) => metersBetween(this.center, vehicle) < 420).length / 24)
      onSnapshot({
        source: 'development-mock',
        cameraId: this.cameraId,
        receivedAt: new Date(now).toISOString(),
        vehicles,
        anomalies: [],
        density,
        congestionLevel: density >= 0.75 ? 'CRITICAL' : density >= 0.5 ? 'HIGH' : density >= 0.25 ? 'MEDIUM' : 'LOW',
        unmappedVehicleCount: 0,
      })
    }

    onState('development-mock')
    emit()
    const timer = window.setInterval(emit, 450)
    return () => window.clearInterval(timer)
  }
}

export function isDevelopmentMockEnabled(): boolean {
  return import.meta.env.VITE_TRAFFIC_MAP_MOCK === 'true'
    || (import.meta.env.DEV && import.meta.env.VITE_TRAFFIC_MAP_MOCK !== 'false')
}

export function getDevelopmentMockCenter(): GeoPoint {
  const raw = (import.meta.env.VITE_MAP_MOCK_CENTER as string | undefined) ?? '77.5946,12.9716'
  const [longitude, latitude] = raw.split(',').map(Number)
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    return { longitude: 77.5946, latitude: 12.9716 }
  }
  return { longitude, latitude }
}

export function createTrafficDataProvider(
  cameraId: number,
  mockCenter: GeoPoint,
  initialAnomalies: Anomaly[],
  mode: TrafficDataMode,
  roadPaths: RoadPath[],
): TrafficDataProvider {
  if (mode === 'DEMO' && isDevelopmentMockEnabled()) return new MockTrafficDataProvider(cameraId, mockCenter, roadPaths)
  return new RealTrafficDataProvider(cameraId, initialAnomalies)
}
