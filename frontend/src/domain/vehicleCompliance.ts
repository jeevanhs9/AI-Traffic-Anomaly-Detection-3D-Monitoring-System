export type ViolationType = 'OVER_SPEEDING' | 'WRONG_WAY' | 'WRONG_LANE' | 'RED_LIGHT'
export type ViolationSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type ComplianceSource = 'SIMULATION' | 'LIVE_VIDEO'

export interface ComplianceVehicle {
  vehicleId: string
  registrationNumber: string
  vehicleType: string
  sourceMode: ComplianceSource
  speedKmh: number | null
  speedLimitKmh: number | null
  laneIndex: number | null
  laneCount: number | null
  expectedLane: number | null
  direction: string | null
  expectedDirection: string | null
  routeSegment: number | null
  routeNodeIds: string[]
  timestamp: string
  elapsedSeconds: number | null
  cameraId: number | null
  location: string | null
  intersection: string | null
  latitude: number | null
  longitude: number | null
  turning: boolean
  allowedVehicleTypes?: string[] | null
}

export interface VehicleComplianceRules {
  speedToleranceKmh: number
  speedClearanceKmh: number
  speedConfirmationSeconds: number
  directionConfirmationFrames: number
}

export interface ComplianceSignal {
  id: string
  approaches: Record<string, string>
}

export interface VehicleViolationEvent {
  event_key: string
  vehicle_id: string
  registration_number: string
  vehicle_type: string
  violation_type: ViolationType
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
  severity: ViolationSeverity
  evidence_reference: string | null
  challan_status: 'DEMO ONLY'
  source_mode: ComplianceSource
}

export interface ComplianceObservation {
  currentByVehicle: Record<string, ViolationType[]>
  events: VehicleViolationEvent[]
}

const DEFAULT_RULES: VehicleComplianceRules = {
  speedToleranceKmh: 5,
  speedClearanceKmh: 3,
  speedConfirmationSeconds: 3,
  directionConfirmationFrames: 5,
}
const DIRECTIONS: Record<string, [number, number]> = {
  north: [0, 1],
  south: [0, -1],
  east: [1, 0],
  west: [-1, 0],
}

/** A DEMO prefix keeps generated plate-like identifiers outside legal registrations. */
export function syntheticRegistrationNumber(vehicleId: string): string {
  let hash = 2_166_136_261
  for (const character of vehicleId) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619) >>> 0
  const sequence = hash % (99 * 26 * 26 * 10_000)
  const district = Math.floor(sequence / (26 * 26 * 10_000)) + 1
  const letters = Math.floor(sequence / 10_000) % (26 * 26)
  const serial = sequence % 10_000
  const firstLetter = String.fromCharCode(65 + Math.floor(letters / 26))
  const secondLetter = String.fromCharCode(65 + letters % 26)
  return `DEMO-KA ${String(district).padStart(2, '0')} ${firstLetter}${secondLetter} ${String(serial).padStart(4, '0')}`
}

function oppositeDirection(actual: string | null, expected: string | null): boolean {
  if (!actual || !expected) return false
  const actualVector = DIRECTIONS[actual.toLowerCase()]
  const expectedVector = DIRECTIONS[expected.toLowerCase()]
  if (!actualVector || !expectedVector) return false
  return actualVector[0] * expectedVector[0] + actualVector[1] * expectedVector[1] <= -0.9
}

function eventKey(vehicle: ComplianceVehicle, type: ViolationType, suffix: string): string {
  return `${vehicle.sourceMode}:${vehicle.vehicleId}:${type}:${suffix}`.slice(0, 255)
}

function severityFor(type: ViolationType, speed: number | null, limit: number | null): ViolationSeverity {
  if (type === 'OVER_SPEEDING' && speed !== null && limit !== null) {
    const excess = speed - limit
    return excess >= 25 ? 'CRITICAL' : excess >= 15 ? 'HIGH' : excess >= 8 ? 'MEDIUM' : 'LOW'
  }
  return type === 'RED_LIGHT' || type === 'WRONG_WAY' ? 'HIGH' : 'MEDIUM'
}

function eventFor(vehicle: ComplianceVehicle, type: ViolationType, keySuffix: string): VehicleViolationEvent {
  return {
    event_key: eventKey(vehicle, type, keySuffix),
    vehicle_id: vehicle.vehicleId,
    registration_number: vehicle.registrationNumber,
    vehicle_type: vehicle.vehicleType,
    violation_type: type,
    speed: vehicle.speedKmh,
    speed_limit: vehicle.speedLimitKmh,
    lane: vehicle.laneIndex === null ? null : `L${vehicle.laneIndex + 1}`,
    expected_lane: vehicle.expectedLane === null ? null : `L${vehicle.expectedLane + 1}`,
    direction: vehicle.direction,
    expected_direction: vehicle.expectedDirection,
    camera_id: vehicle.cameraId,
    location: vehicle.location,
    intersection: vehicle.intersection,
    latitude: vehicle.latitude,
    longitude: vehicle.longitude,
    timestamp: vehicle.timestamp,
    severity: severityFor(type, vehicle.speedKmh, vehicle.speedLimitKmh),
    evidence_reference: null,
    challan_status: 'DEMO ONLY',
    source_mode: vehicle.sourceMode,
  }
}

/**
 * Stateful, source-aware compliance checks. Unknown road, lane, or signal data
 * does not become a violation; the caller leaves those checks unavailable.
 */
export class VehicleComplianceTracker {
  private previousVehicles = new Map<string, ComplianceVehicle>()
  private previousSignals = new Map<string, ComplianceSignal>()
  private speedingSince = new Map<string, number>()
  private activeEpisodes = new Map<string, Set<ViolationType>>()
  private directionStates = new Map<string, { candidate: string | null; frames: number; stable: string | null }>()

  constructor(private readonly rules: VehicleComplianceRules = DEFAULT_RULES) {}

  observe(vehicles: ComplianceVehicle[], signals: ComplianceSignal[] = []): ComplianceObservation {
    const currentByVehicle: Record<string, ViolationType[]> = {}
    const events: VehicleViolationEvent[] = []
    const signalMap = new Map(signals.map((signal) => [signal.id, signal]))
    const observedVehicles = vehicles.map((vehicle) => this.stabilizeLiveDirection(vehicle))
    const nextVehicleMap = new Map(observedVehicles.map((vehicle) => [vehicle.vehicleId, vehicle]))

    for (const vehicle of observedVehicles) {
      const active = new Set<ViolationType>()
      const previous = this.previousVehicles.get(vehicle.vehicleId)
      const timeSeconds = vehicle.elapsedSeconds ?? Date.parse(vehicle.timestamp) / 1000
      const speedingThreshold = vehicle.speedLimitKmh === null ? null : vehicle.speedLimitKmh + this.rules.speedToleranceKmh
      if (vehicle.speedKmh !== null && speedingThreshold !== null && vehicle.speedKmh > speedingThreshold) {
        if (!this.speedingSince.has(vehicle.vehicleId)) this.speedingSince.set(vehicle.vehicleId, timeSeconds)
        const started = this.speedingSince.get(vehicle.vehicleId) ?? timeSeconds
        if (timeSeconds - started >= this.rules.speedConfirmationSeconds) active.add('OVER_SPEEDING')
      } else if (vehicle.speedKmh === null || vehicle.speedLimitKmh === null
        || vehicle.speedKmh <= vehicle.speedLimitKmh + this.rules.speedClearanceKmh) {
        this.speedingSince.delete(vehicle.vehicleId)
      }

      if (oppositeDirection(vehicle.direction, vehicle.expectedDirection) && !vehicle.turning) active.add('WRONG_WAY')
      if (vehicle.laneIndex !== null && vehicle.laneCount !== null
        && (vehicle.laneIndex < 0 || vehicle.laneIndex >= vehicle.laneCount
          || (vehicle.expectedLane !== null && vehicle.laneIndex !== vehicle.expectedLane))) active.add('WRONG_LANE')
      if (vehicle.allowedVehicleTypes?.length
        && !vehicle.allowedVehicleTypes.map((item) => item.toLowerCase()).includes(vehicle.vehicleType.toLowerCase())) {
        active.add('WRONG_LANE')
      }

      const previousSegment = previous?.routeSegment
      const crossedSegment = vehicle.sourceMode === 'SIMULATION'
        && previousSegment !== null && previousSegment !== undefined
        && vehicle.routeSegment !== null && vehicle.routeSegment > previousSegment
        && previous?.routeNodeIds[previousSegment + 1]
      if (crossedSegment && previous?.direction) {
        const previousSignal = this.previousSignals.get(crossedSegment)
        const approachColor = previousSignal?.approaches[previous.direction.toUpperCase()]
        if (approachColor === 'RED') {
          active.add('RED_LIGHT')
          events.push(eventFor({ ...vehicle, location: vehicle.location ?? crossedSegment }, 'RED_LIGHT', `junction-${crossedSegment}-segment-${vehicle.routeSegment}`))
        }
      }

      const priorActive = this.activeEpisodes.get(vehicle.vehicleId) ?? new Set<ViolationType>()
      for (const type of active) {
        if (type === 'RED_LIGHT') continue
        if (priorActive.has(type)) continue
        const bucket = type === 'OVER_SPEEDING'
          ? Math.floor(Date.parse(vehicle.timestamp) / 60_000)
          : `segment-${vehicle.routeSegment ?? 'unknown'}`
        events.push(eventFor(vehicle, type, String(bucket)))
      }
      currentByVehicle[vehicle.vehicleId] = [...active]
      this.activeEpisodes.set(vehicle.vehicleId, active)
    }

    for (const vehicleId of this.activeEpisodes.keys()) {
      if (!nextVehicleMap.has(vehicleId)) {
        this.activeEpisodes.delete(vehicleId)
        this.speedingSince.delete(vehicleId)
        this.directionStates.delete(vehicleId)
      }
    }
    this.previousVehicles = nextVehicleMap
    this.previousSignals = signalMap
    return { currentByVehicle, events }
  }

  private stabilizeLiveDirection(vehicle: ComplianceVehicle): ComplianceVehicle {
    if (vehicle.sourceMode !== 'LIVE_VIDEO') return vehicle
    const observed = vehicle.direction?.toLowerCase() ?? null
    if (!observed || !DIRECTIONS[observed]) {
      const current = this.directionStates.get(vehicle.vehicleId)?.stable ?? null
      return { ...vehicle, direction: current }
    }
    const state = this.directionStates.get(vehicle.vehicleId) ?? { candidate: null, frames: 0, stable: null }
    if (state.candidate === observed) state.frames += 1
    else { state.candidate = observed; state.frames = 1 }
    if (state.frames >= this.rules.directionConfirmationFrames) state.stable = observed
    this.directionStates.set(vehicle.vehicleId, state)
    return { ...vehicle, direction: state.stable }
  }
}

export function expectedDirectionForSegment(
  routeNodeIds: string[],
  segment: number | undefined,
  nodes: Map<string, { point: { latitude: number; longitude: number } }>,
): string | null {
  if (segment === undefined || segment < 0) return null
  const from = nodes.get(routeNodeIds[segment])?.point
  const to = nodes.get(routeNodeIds[segment + 1])?.point
  if (!from || !to) return null
  const east = (to.longitude - from.longitude) * Math.cos(from.latitude * Math.PI / 180)
  const north = to.latitude - from.latitude
  if (Math.abs(east) > Math.abs(north)) return east >= 0 ? 'east' : 'west'
  return north >= 0 ? 'north' : 'south'
}
