import type { Anomaly } from '../../types'
import type { RoadPath } from './roadPaths'

export interface GeoPoint {
  longitude: number
  latitude: number
}

export interface MapVehicle {
  id: string
  cameraId: number
  trackId: number
  vehicleType: string
  longitude: number
  latitude: number
  timestamp: string
  speed: number | null
  speedUnit: string
  direction: string | null
  /** Optional simulation metadata; live backend records may omit it. */
  state?: string
  lane?: number
  roadId?: string
  braking?: boolean
  /** True only for an emergency vehicle created by the simulation engine. */
  isEmergency?: boolean
  originNode?: string
  destinationNode?: string
  routeNodeIds?: string[]
  currentRouteSegment?: number
  currentWaypoint?: string
  /** Route distance already covered, derived from the simulation vehicle's current route state. */
  distanceTravelledMeters?: number
  routeRoadIds?: string[]
  targetSpeed?: number
  manuallyPaused?: boolean
  waitingSeconds?: number
  trail: GeoPoint[]
}

export interface TrafficMapSnapshot {
  source: 'backend' | 'development-mock'
  cameraId: number
  receivedAt: string | null
  vehicles: MapVehicle[]
  anomalies: Anomaly[]
  density: number | null
  congestionLevel: string | null
  unmappedVehicleCount: number
}

export type MapAdapterState = 'connecting' | 'connected' | 'disconnected' | 'development-mock'

export type TrafficDataMode = 'LIVE' | 'DEMO'

export interface TrafficDataProvider {
  connect(
    onSnapshot: (snapshot: TrafficMapSnapshot) => void,
    onState: (state: MapAdapterState) => void,
  ): () => void
}

export type { RoadPath }
