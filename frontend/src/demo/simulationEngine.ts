import type { GeoPoint, MapVehicle } from '../components/map/types'
import type { ApproachSide, DemoNetwork, DemoNode, DemoRoadEdge, HospitalDestination, SignalGroup } from './demoNetwork'
import { approachSide, demoPathPoint, groupForSide } from './demoNetwork'
import { DEMO_LANE_WIDTH_METERS, DEMO_TICK_MS, DEMO_VEHICLE_COUNT, DEMO_VEHICLES_PER_ROAD_DENSITY, EMERGENCY_PRIORITY_LOOKAHEAD_METERS, SCENARIO_TRAFFIC, SIGNAL_TIMING } from './demoConfig'
import { syntheticRegistrationNumber } from '../domain/vehicleCompliance'
import { DEMO_VIOLATION_REGISTRATIONS, DEMO_VIOLATION_SCENARIO, type DemoViolationType } from './violationScenario'

export type SimulationScenario = 'NORMAL' | 'UNBALANCED' | 'UNBALANCED_NS' | 'UNBALANCED_EW' | 'PEAK_HOUR' | 'TRAFFIC_SURGE' | 'CONGESTION' | 'AMBULANCE'
export type SignalMode = 'FIXED' | 'ADAPTIVE' | 'MANUAL'
export type SimulationWeather = 'CLEAR' | 'CLOUDY' | 'RAIN'
export type SimulationTimeOfDay = 'DAWN' | 'MORNING' | 'NOON' | 'EVENING' | 'NIGHT'
export type VehicleState = 'MOVING' | 'SLOWING' | 'STOPPED' | 'QUEUED' | 'TURNING' | 'EMERGENCY' | 'ARRIVED'
export type SignalStage = 'GREEN' | 'YELLOW' | 'CLEARANCE'
export type LightColor = 'RED' | 'YELLOW' | 'GREEN' | 'PREPARED'

export interface ApproachDemand {
  vehicles: number
  queue: number
  waitingSeconds: number
  density: number
}

export interface SignalVisual {
  id: string
  point: GeoPoint
  stage: SignalStage
  activeGroup: SignalGroup
  signalMode: SignalMode
  queue: number
  countdown: number
  priority: boolean
  prepared: boolean
  approaches: Record<ApproachSide, LightColor>
}

export interface RoadTrafficMetrics {
  vehicleCount: number
  averageSpeedKmh: number
  density: number
  queue: number
  flowRatePerMinute: number
}

export interface SimulationEvent {
  id: number
  timestamp: string
  message: string
  kind: 'info' | 'warning' | 'priority'
}

export interface ModeResult {
  averageWait: number | null
  queue: number | null
  flowRatePerMinute: number | null
  vehiclesCompleted: number | null
  throughputPerMinute: number | null
  maximumQueue: number | null
}

export interface AdaptiveApproachDebug {
  queue: number
  approaching: number
  averageWaitingSeconds: number
  oldestWaitingSeconds: number
  totalWaitingSeconds: number
  demandScore: number
  timeSinceLastServedSeconds: number
}

export interface AdaptiveControllerDebug {
  intersectionId: string
  currentPhase: SignalGroup
  stage: SignalStage
  greenDurationSeconds: number
  greenElapsedSeconds: number
  minimumGreenSeconds: number
  maximumGreenSeconds: number
  northSouth: AdaptiveApproachDebug
  eastWest: AdaptiveApproachDebug
  lastPhaseChangeSeconds: number
  reason: string
}

interface RecoveryMetrics {
  queue: number
  averageWaitSeconds: number
  averageSpeedKmh: number
  density: number
  flowRatePerMinute: number
  vehiclesCompleted: number
}

export interface SimulationSnapshot {
  vehicles: MapVehicle[]
  states: Record<string, VehicleState>
  signals: SignalVisual[]
  adaptiveControllers: Record<string, AdaptiveControllerDebug>
  roadMetrics: Record<string, RoadTrafficMetrics>
  demands: Record<ApproachSide, ApproachDemand>
  totalVehicles: number
  queuedVehicles: number
  averageSpeedKmh: number
  averageWaitSeconds: number
  flowRatePerMinute: number
  density: number
  densityLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'SEVERE'
  activeScenario: SimulationScenario
  signalMode: SignalMode
  simulationSpeed: number
  trafficVolume: number
  weather: SimulationWeather
  timeOfDay: SimulationTimeOfDay
  pausedVehicleIds: number[]
  decision: string
  decisionReason: string
  extensionSeconds: number
  events: SimulationEvent[]
  hospital: HospitalDestination
  ambulanceId: string | null
  ambulanceDestination: GeoPoint | null
  ambulanceEtaSeconds: number | null
  ambulanceMission: AmbulanceMissionSnapshot | null
  emergencyStatus: 'INACTIVE' | 'ACTIVE' | 'ARRIVED' | 'CLEARING'
  vehiclesSpawned: number
  vehiclesCompleted: number
  movingVehicles: number
  waitingVehicles: number
  recoveryCohortAverageSpeedKmh: number | null
  corridorIntersectionIds: string[]
  corridorRoadIds: string[]
  fixedResult: ModeResult
  adaptiveResult: ModeResult
  simulatedSeconds: number
  demoViolationsEnabled: boolean
  demoViolationVehicleIds: Record<DemoViolationType, number[]>
}

export interface AmbulanceMissionSnapshot {
  status: 'EN_ROUTE' | 'ARRIVED' | 'COMPLETED'
  vehicleId: string
  routeRoadIds: string[]
  routeDistanceMeters: number
  distanceRemainingMeters: number
  elapsedSeconds: number
  durationSeconds: number | null
  etaSeconds: number | null
  currentRoadId: string | null
  nextIntersectionId: string | null
}

interface ActiveAmbulanceMission {
  vehicleId: number
  startedAtSeconds: number
  arrivedAtSeconds: number | null
  routeDistanceMeters: number
  routeRoadIds: string[]
}

interface DirectedRoad {
  id: string
  road: DemoRoadEdge
  fromNode: string
  toNode: string
  coordinates: GeoPoint[]
  lengthMeters: number
  speedLimit: number
  lanes: number
  approachSide: ApproachSide
  signalGroup: SignalGroup
  /** Legal direction used to construct a temporary wrong-way demo segment. */
  reverseOf?: DirectedRoad
}

interface SimVehicle {
  id: number
  type: string
  originNode: string
  destinationNode: string
  route: DirectedRoad[]
  routeIndex: number
  distance: number
  speed: number
  targetSpeed: number
  waiting: number
  lane: number
  state: VehicleState
  turnSeconds: number
  turnCurve: TurnCurve | null
  braking: boolean
  trail: GeoPoint[]
  originGroup: SignalGroup
  reservedIntersectionId: string | null
  reservedRouteIndex: number | null
  manuallyPaused: boolean
  speedControl: number
  isEmergency: boolean
  demoViolation: DemoViolationAssignment | null
}

interface DemoViolationAssignment {
  type: DemoViolationType
  expectedLane: number | null
  expectedDirection: string | null
  expectedDirectionByRoadId: Record<string, string>
  speedLimitKmh: number | null
  targetSpeedKmh: number | null
  originalEdge: DirectedRoad | null
  originalDestinationNode: string
  loopWhileEnabled: boolean
  violationTimestamp: string | null
}

interface JunctionReservation {
  nodeId: string
  reservedBy: number | null
  reservedRouteIndex: number | null
  movement: string | null
}

interface VehicleProfile {
  length: number
  width: number
  maxSpeed: number
  acceleration: number
  braking: number
  minimumGap: number
  reactionSeconds: number
}

interface TurnCurve {
  points: [GeoPoint, GeoPoint, GeoPoint, GeoPoint]
  samples: Array<{ point: GeoPoint; distance: number }>
  lengthMeters: number
}

interface SignalState {
  id: string
  nodeId: string
  point: GeoPoint
  stage: SignalStage
  group: SignalGroup
  secondsRemaining: number
  greenDuration: number
  greenElapsedSeconds: number
  evaluationElapsedSeconds: number
  lastPhaseChangeSeconds: number
  decisionReason: string
  nextGroup: SignalGroup | null
  prioritySide: ApproachSide | null
  priorityActive: boolean
  priorityClearing: boolean
  prepared: boolean
  timeSinceLastServed: Record<SignalGroup, number>
  lastQueueByGroup: Record<SignalGroup, number>
  queueDischargeReportedForGreen: boolean
  extensionSeconds: number
  reportedExtensionSeconds: number
  forcedRedSeconds: number
}

interface ModeMetricAccumulator {
  wait: number
  queue: number
  time: number
  maximumQueue: number
  completedAtStart: number
}

interface SignalGroupDemand {
  queue: number
  approaching: number
  totalWaitingSeconds: number
  averageWaitingSeconds: number
  oldestWaitingSeconds: number
  score: number
}

export interface VehicleAdmissionTrace {
  vehicleId: number
  vehicleType: string
  originRoadId: string
  originNode: string
  destinationNode: string
  arrivalSecond: number
}

interface PlannedVehicleInput {
  arrivalSecond: number
  vehicleType: string
  originRoadId: string
  originNode: string
  destinationNode: string
}

const APPROACHES: ApproachSide[] = ['NORTH', 'SOUTH', 'EAST', 'WEST']
const VEHICLE_PROFILES: Record<string, VehicleProfile> = {
  car: { length: 4.5, width: 1.85, maxSpeed: 13.9, acceleration: 2.2, braking: 4.2, minimumGap: 6, reactionSeconds: 1.0 },
  suv: { length: 4.85, width: 1.95, maxSpeed: 13.9, acceleration: 2.0, braking: 4.0, minimumGap: 6.5, reactionSeconds: 1.0 },
  bus: { length: 12, width: 2.5, maxSpeed: 11.1, acceleration: 1.1, braking: 3.5, minimumGap: 10, reactionSeconds: 1.15 },
  truck: { length: 10, width: 2.5, maxSpeed: 11.1, acceleration: 1.3, braking: 3.6, minimumGap: 12, reactionSeconds: 1.15 },
  motorcycle: { length: 2.2, width: 0.9, maxSpeed: 14, acceleration: 2.8, braking: 5.0, minimumGap: 4, reactionSeconds: 0.8 },
  auto_rickshaw: { length: 2.8, width: 1.42, maxSpeed: 11.1, acceleration: 1.65, braking: 3.6, minimumGap: 5, reactionSeconds: 1.0 },
  ambulance: { length: 5.5, width: 2.0, maxSpeed: 16.7, acceleration: 2.4, braking: 4.5, minimumGap: 8, reactionSeconds: 1.0 },
  police: { length: 4.5, width: 1.85, maxSpeed: 13.9, acceleration: 2.2, braking: 4.2, minimumGap: 6, reactionSeconds: 1.0 },
}
const TYPES = ['car', 'car', 'car', 'suv', 'car', 'motorcycle', 'auto_rickshaw', 'car', 'bus', 'truck', 'auto_rickshaw', 'police']
const MAX_TRAIL_POINTS = 16
const INTERSECTION_ENTRY_DISTANCE_METERS = 30
const INTERSECTION_CLEARANCE_DISTANCE_METERS = 12
const YELLOW_COMMIT_DISTANCE_METERS = 8
const DEFAULT_TRAFFIC_VOLUME = 55
const DEFAULT_SIMULATION_SPEED = 1
const DEFAULT_WEATHER: SimulationWeather = 'CLEAR'
const DEFAULT_TIME_OF_DAY: SimulationTimeOfDay = 'MORNING'

function vehicleProfile(type: string): VehicleProfile {
  return VEHICLE_PROFILES[type] ?? VEHICLE_PROFILES.car
}

function metersBetween(left: GeoPoint, right: GeoPoint): number {
  const radians = Math.PI / 180
  const dLat = (right.latitude - left.latitude) * radians
  const dLon = (right.longitude - left.longitude) * radians
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(left.latitude * radians) * Math.cos(right.latitude * radians) * Math.sin(dLon / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function lanesOnRoad(road: DirectedRoad): number {
  const directionalLanes = road.road.direction === 'two-way' ? Math.floor(road.lanes / 2) : road.lanes
  return Math.max(1, Math.min(3, directionalLanes))
}

function offsetLane(point: GeoPoint, from: GeoPoint, to: GeoPoint, lane: number, laneCount: number, road: DirectedRoad): GeoPoint {
  const latitudeScale = 110_540
  const longitudeScale = latitudeScale * Math.cos(point.latitude * Math.PI / 180)
  const east = (to.longitude - from.longitude) * longitudeScale
  const north = (to.latitude - from.latitude) * latitudeScale
  const length = Math.max(0.001, Math.hypot(east, north))
  // A two-way road is split around its centre line. The left normal is the
  // driver's left, which puts Bengaluru traffic on the left side of each lane.
  const offset = road.road.direction === 'two-way'
    ? Math.max(7.4, Math.min(13.5, road.lanes * 3.55)) / 2 - DEMO_LANE_WIDTH_METERS / 2 - lane * DEMO_LANE_WIDTH_METERS
    : (lane - (laneCount - 1) / 2) * DEMO_LANE_WIDTH_METERS
  return {
    longitude: point.longitude + (-north / length * offset) / longitudeScale,
    latitude: point.latitude + (east / length * offset) / latitudeScale,
  }
}

function moveMeters(point: GeoPoint, east: number, north: number): GeoPoint {
  return {
    longitude: point.longitude + east / Math.max(1, 111_320 * Math.cos(point.latitude * Math.PI / 180)),
    latitude: point.latitude + north / 110_540,
  }
}

function headingMeters(from: GeoPoint, to: GeoPoint): { east: number; north: number } {
  const east = (to.longitude - from.longitude) * 111_320 * Math.cos(from.latitude * Math.PI / 180)
  const north = (to.latitude - from.latitude) * 110_540
  const length = Math.max(0.001, Math.hypot(east, north))
  return { east: east / length, north: north / length }
}

function cardinalDirection(from: GeoPoint, to: GeoPoint): string {
  const heading = headingMeters(from, to)
  return Math.abs(heading.east) > Math.abs(heading.north)
    ? heading.east >= 0 ? 'east' : 'west'
    : heading.north >= 0 ? 'north' : 'south'
}

function oppositeDirection(actual: string, expected: string): boolean {
  const vectors: Record<string, [number, number]> = {
    north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0],
  }
  const actualVector = vectors[actual.toLowerCase()]
  const expectedVector = vectors[expected.toLowerCase()]
  return Boolean(actualVector && expectedVector
    && actualVector[0] * expectedVector[0] + actualVector[1] * expectedVector[1] <= -0.9)
}

function cubicPoint(points: TurnCurve['points'], amount: number): GeoPoint {
  const t = Math.max(0, Math.min(1, amount))
  const inverse = 1 - t
  const a = inverse ** 3
  const b = 3 * inverse ** 2 * t
  const c = 3 * inverse * t ** 2
  const d = t ** 3
  return {
    longitude: points[0].longitude * a + points[1].longitude * b + points[2].longitude * c + points[3].longitude * d,
    latitude: points[0].latitude * a + points[1].latitude * b + points[2].latitude * c + points[3].latitude * d,
  }
}

function createTurnCurve(incoming: DirectedRoad, outgoing: DirectedRoad, incomingLane: number, lane: number): TurnCurve {
  const laneCount = lanesOnRoad(outgoing)
  const lengthMeters = Math.min(12, Math.max(6, outgoing.lengthMeters * 0.32))
  const entryRoad = demoPathPoint(incoming.coordinates, Math.max(0, incoming.lengthMeters - 0.65))
  const entryFrom = demoPathPoint(incoming.coordinates, Math.max(0, incoming.lengthMeters - 2.65))
  const start = offsetLane(entryRoad, entryFrom, incoming.coordinates[incoming.coordinates.length - 1], incomingLane, lanesOnRoad(incoming), incoming)
  const exitCenter = demoPathPoint(outgoing.coordinates, lengthMeters)
  const exitFrom = demoPathPoint(outgoing.coordinates, 0)
  const exitTo = demoPathPoint(outgoing.coordinates, Math.min(outgoing.lengthMeters, 2))
  const end = offsetLane(exitCenter, exitFrom, exitTo, lane, laneCount, outgoing)
  const inDirection = headingMeters(entryFrom, incoming.coordinates[incoming.coordinates.length - 1])
  const outDirection = headingMeters(exitFrom, exitTo)
  const control = Math.min(5.5, lengthMeters * 0.48)
  const points: TurnCurve['points'] = [
    start,
    moveMeters(start, inDirection.east * control, inDirection.north * control),
    moveMeters(end, -outDirection.east * control, -outDirection.north * control),
    end,
  ]
  const samples = Array.from({ length: 33 }, (_, index) => {
    const point = cubicPoint(points, index / 32)
    return { point, distance: 0 }
  })
  for (let index = 1; index < samples.length; index += 1) {
    samples[index].distance = samples[index - 1].distance + metersBetween(samples[index - 1].point, samples[index].point)
  }
  // Route distance follows the outgoing road; map it over the sampled cubic arc.
  return { points, samples, lengthMeters }
}

function pointOnTurnCurve(curve: TurnCurve, travelled: number): GeoPoint {
  const routeDistance = Math.max(0, Math.min(curve.lengthMeters, travelled))
  const arcLength = curve.samples[curve.samples.length - 1].distance
  const distance = curve.lengthMeters > 0 ? routeDistance / curve.lengthMeters * arcLength : 0
  const upperIndex = curve.samples.findIndex((sample) => sample.distance >= distance)
  if (upperIndex <= 0) return curve.samples[0].point
  const before = curve.samples[upperIndex - 1]
  const after = curve.samples[upperIndex]
  const amount = (distance - before.distance) / Math.max(0.001, after.distance - before.distance)
  return {
    longitude: before.point.longitude + (after.point.longitude - before.point.longitude) * amount,
    latitude: before.point.latitude + (after.point.latitude - before.point.latitude) * amount,
  }
}

function reverse<T>(values: T[]): T[] { return [...values].reverse() }

function directedRoads(network: DemoNetwork): DirectedRoad[] {
  const result: DirectedRoad[] = []
  const add = (road: DemoRoadEdge, fromNode: string, toNode: string, coordinates: GeoPoint[]) => {
    const atNode = coordinates[coordinates.length - 1]
    const previous = coordinates[coordinates.length - 2]
    const side = approachSide(atNode, previous)
    result.push({
      id: `${road.id}:${fromNode}>${toNode}`,
      road,
      fromNode,
      toNode,
      coordinates,
      lengthMeters: road.lengthMeters,
      speedLimit: Math.max(4, Math.min(18, road.speedLimit)),
      lanes: Math.max(1, road.lanes),
      approachSide: side,
      signalGroup: groupForSide(side),
    })
  }
  for (const road of network.roads) {
    add(road, road.fromNode, road.toNode, road.coordinates)
    if (road.direction === 'two-way') add(road, road.toNode, road.fromNode, reverse(road.coordinates))
  }
  return result
}

function reversedDemoRoad(road: DirectedRoad, vehicleId: number): DirectedRoad {
  const coordinates = [...road.coordinates].reverse()
  const toPoint = coordinates[coordinates.length - 1]
  const beforePoint = coordinates[Math.max(0, coordinates.length - 2)]
  const side = approachSide(toPoint, beforePoint)
  return {
    ...road,
    id: `demo-wrong-way:${road.id}:${vehicleId}`,
    road: { ...road.road, direction: 'one-way' },
    fromNode: road.toNode,
    toNode: road.fromNode,
    coordinates,
    approachSide: side,
    signalGroup: groupForSide(side),
    reverseOf: road,
  }
}

function shortestRoute(start: string, destination: string, roads: DirectedRoad[], forbiddenNodes: ReadonlySet<string> = new Set()): DirectedRoad[] | null {
  if (start === destination) return []
  const adjacency = new Map<string, DirectedRoad[]>()
  for (const road of roads) {
    const values = adjacency.get(road.fromNode) ?? []
    values.push(road)
    adjacency.set(road.fromNode, values)
  }
  const pending = [start]
  const previous = new Map<string, DirectedRoad | null>([[start, null]])
  while (pending.length) {
    const current = pending.shift()!
    for (const road of adjacency.get(current) ?? []) {
      if (forbiddenNodes.has(road.toNode) && road.toNode !== destination) continue
      if (previous.has(road.toNode)) continue
      previous.set(road.toNode, road)
      if (road.toNode === destination) {
        const route: DirectedRoad[] = []
        let cursor = destination
        while (cursor !== start) {
          const edge = previous.get(cursor)
          if (!edge) return null
          route.push(edge)
          cursor = edge.fromNode
        }
        return route.reverse()
      }
      pending.push(road.toNode)
    }
  }
  return null
}

function shuffled<T>(values: T[], seed: number): T[] {
  const items = [...values]
  let state = seed >>> 0
  const random = () => { state = (state * 1_664_525 + 1_013_904_223) >>> 0; return state / 0x1_0000_0000 }
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    ;[items[index], items[swap]] = [items[swap], items[index]]
  }
  return items
}

function colorFor(stage: SignalStage, group: SignalGroup, activeGroup: SignalGroup, prioritySide: ApproachSide | null, priorityActive: boolean, side: ApproachSide, prepared: boolean): LightColor {
  if (priorityActive) return side === prioritySide ? 'GREEN' : 'RED'
  if (prioritySide) {
    if (stage === 'YELLOW' && group === activeGroup && groupForSide(side) === activeGroup) return 'YELLOW'
    return 'RED'
  }
  if (prepared && group === activeGroup && stage === 'CLEARANCE') return 'PREPARED'
  if (group !== activeGroup || stage === 'CLEARANCE') return 'RED'
  return stage === 'YELLOW' ? 'YELLOW' : 'GREEN'
}

export class TrafficSignalSimulationEngine {
  readonly network: DemoNetwork
  private readonly roads: DirectedRoad[]
  private readonly roadsByFrom = new Map<string, DirectedRoad[]>()
  private readonly intersections: SignalState[]
  private readonly junctions = new Map<string, JunctionReservation>()
  private readonly vehicles: SimVehicle[] = []
  private readonly vehicleAdmissionTrace: VehicleAdmissionTrace[] = []
  private matchedDemandPlan: PlannedVehicleInput[] | null = null
  private matchedDemandIndex = 0
  private readonly pendingMatchedDemand: PlannedVehicleInput[] = []
  private readonly events: SimulationEvent[] = []
  private readonly emitted = new Set<string>()
  private roadCrossings: Array<{ roadId: string; simulatedSeconds: number }> = []
  private readonly demand: Record<ApproachSide, ApproachDemand> = {
    NORTH: { vehicles: 0, queue: 0, waitingSeconds: 0, density: 0 },
    SOUTH: { vehicles: 0, queue: 0, waitingSeconds: 0, density: 0 },
    EAST: { vehicles: 0, queue: 0, waitingSeconds: 0, density: 0 },
    WEST: { vehicles: 0, queue: 0, waitingSeconds: 0, density: 0 },
  }
  private nextId = 1
  private nextEventId = 1
  private simulatedSeconds = 0
  private spawnAccumulator = 0
  private tickTimeout: number | null = null
  private animationFrame: number | null = null
  private lastTick = 0
  private signalMode: SignalMode = 'ADAPTIVE'
  private activeScenario: SimulationScenario = 'NORMAL'
  private simulationSpeed = DEFAULT_SIMULATION_SPEED
  private trafficVolume = DEFAULT_TRAFFIC_VOLUME
  private weather: SimulationWeather = DEFAULT_WEATHER
  private timeOfDay: SimulationTimeOfDay = DEFAULT_TIME_OF_DAY
  private surgeSecondsRemaining = 0
  private surgeReturnScenario: SimulationScenario = 'NORMAL'
  private congestionSecondsRemaining = 0
  private congestionReturnScenario: SimulationScenario = 'NORMAL'
  private congestionReturnVolume = DEFAULT_TRAFFIC_VOLUME
  private congestionBaseline: RecoveryMetrics | null = null
  private congestionPeak: RecoveryMetrics | null = null
  private recoveryBaseline: RecoveryMetrics | null = null
  private recoveryPeak: RecoveryMetrics | null = null
  private recoveryActive = false
  private recoveryDischargeReported = false
  private recoveryImprovementReported = false
  private recoveryPending = false
  private recoveryCompletedAtStart = 0
  private recoveryCohortVehicleIds = new Set<number>()
  private vehiclesSpawned = 0
  private vehiclesCompleted = 0
  private onFrame: (() => void) | null = null
  private decision = 'BALANCED FLOW'
  private decisionReason = 'DEMAND IS EVEN ACROSS APPROACHES'
  private extensionSeconds = 0
  private ambulanceId: number | null = null
  private ambulanceDestinationNode: string | null = null
  private ambulanceArrivedAt: number | null = null
  private ambulanceMission: ActiveAmbulanceMission | null = null
  private emergencyStatus: 'INACTIVE' | 'ACTIVE' | 'ARRIVED' | 'CLEARING' = 'INACTIVE'
  private corridorIntersectionIds: string[] = []
  private corridorRoadIds: string[] = []
  private demoViolationsEnabled = false
  private demoViolationVehicleIds: Record<DemoViolationType, number[]> = {
    OVER_SPEEDING: [], WRONG_WAY: [], WRONG_LANE: [], RED_LIGHT: [],
  }
  private paused = false
  private readonly seed: number
  private metricsAccumulator: Record<Exclude<SignalMode, 'MANUAL'>, ModeMetricAccumulator> = {
    FIXED: { wait: 0, queue: 0, time: 0, maximumQueue: 0, completedAtStart: 0 },
    ADAPTIVE: { wait: 0, queue: 0, time: 0, maximumQueue: 0, completedAtStart: 0 },
  }
  private resultCache: Record<Exclude<SignalMode, 'MANUAL'>, ModeResult> = {
    FIXED: { averageWait: null, queue: null, flowRatePerMinute: null, vehiclesCompleted: null, throughputPerMinute: null, maximumQueue: null },
    ADAPTIVE: { averageWait: null, queue: null, flowRatePerMinute: null, vehiclesCompleted: null, throughputPerMinute: null, maximumQueue: null },
  }

  constructor(network: DemoNetwork, signalMode: SignalMode = 'ADAPTIVE', seed = 731) {
    this.network = network
    this.signalMode = signalMode
    this.seed = seed
    this.roads = directedRoads(network)
    for (const road of this.roads) {
      const values = this.roadsByFrom.get(road.fromNode) ?? []
      values.push(road)
      this.roadsByFrom.set(road.fromNode, values)
    }
    for (const node of network.nodes.values()) {
      if (node.edgeIds.length >= 3 || this.hasTurningMovement(node)) {
        this.junctions.set(node.id, { nodeId: node.id, reservedBy: null, reservedRouteIndex: null, movement: null })
      }
    }
    this.intersections = network.intersections.slice(0, 5).map((node, index) => ({
      id: `INTERSECTION ${String(index + 1).padStart(2, '0')}`,
      nodeId: node.id,
      point: node.point,
      stage: 'GREEN',
      group: index % 2 === 0 ? 'NS' : 'EW',
      secondsRemaining: SIGNAL_TIMING.fixedGreenSeconds,
      greenDuration: SIGNAL_TIMING.fixedGreenSeconds,
      greenElapsedSeconds: 0,
      evaluationElapsedSeconds: 0,
      lastPhaseChangeSeconds: 0,
      decisionReason: 'INITIAL PHASE · MATCHED BASELINE',
      nextGroup: null,
      prioritySide: null,
      priorityActive: false,
      priorityClearing: false,
      prepared: false,
      timeSinceLastServed: { NS: 0, EW: 0 },
      lastQueueByGroup: { NS: 0, EW: 0 },
      queueDischargeReportedForGreen: false,
      extensionSeconds: 0,
      reportedExtensionSeconds: 0,
      forcedRedSeconds: 0,
    }))
    this.seedTraffic()
    this.updateDemand()
    this.initializeSignalPhases()
    this.event('Normal traffic simulation started', 'info', 'normal')
  }

  start(onFrame: () => void): void {
    this.stop()
    this.onFrame = onFrame
    this.paused = false
    this.lastTick = performance.now()
    const loop = (now: number) => {
      const elapsed = Math.min(0.2, Math.max(0, (now - this.lastTick) / 1000))
      this.lastTick = now
      this.step(elapsed)
      this.onFrame?.()
      this.tickTimeout = window.setTimeout(() => {
        this.animationFrame = window.requestAnimationFrame(loop)
      }, DEMO_TICK_MS)
    }
    this.tickTimeout = window.setTimeout(() => {
      this.animationFrame = window.requestAnimationFrame(loop)
    }, DEMO_TICK_MS)
  }

  stop(): void {
    if (this.tickTimeout !== null) window.clearTimeout(this.tickTimeout)
    if (this.animationFrame !== null) window.cancelAnimationFrame(this.animationFrame)
    this.tickTimeout = null
    this.animationFrame = null
    this.onFrame = null
  }

  pause(): void { this.paused = true }
  resume(): void { this.paused = false; this.lastTick = performance.now() }

  /** Advances the deterministic simulation clock when it is running. */
  step(elapsedSeconds: number): void {
    if (this.paused || !Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return
    this.advance(Math.min(0.2, elapsedSeconds))
  }

  /** Protect unsignalized bends where two roads meet at a conflict angle. */
  private hasTurningMovement(node: DemoNode): boolean {
    if (node.edgeIds.length < 2) return false
    const incident = this.network.roads.filter((road) => road.fromNode === node.id || road.toNode === node.id)
    const headings = incident.map((road) => {
      const neighbor = road.fromNode === node.id
        ? road.coordinates[1]
        : road.coordinates[road.coordinates.length - 2]
      return neighbor ? headingMeters(node.point, neighbor) : null
    }).filter((heading): heading is { east: number; north: number } => heading !== null)
    return headings.some((left, index) => headings.slice(index + 1).some((right) => {
      const dot = left.east * right.east + left.north * right.north
      return Math.abs(dot) < 0.82
    }))
  }

  /** Begin each controller in a phase that matches the selected signal mode. */
  private initializeSignalPhases(): void {
    for (const signal of this.intersections) {
      signal.stage = 'GREEN'
      if (this.signalMode === 'MANUAL') {
        signal.secondsRemaining = Number.POSITIVE_INFINITY
        continue
      }
      // Both control strategies start from the same phase and duration so
      // matched experiments differ only in their later control decisions.
      signal.greenElapsedSeconds = 0
      signal.evaluationElapsedSeconds = 0
      signal.lastPhaseChangeSeconds = this.simulatedSeconds
      signal.secondsRemaining = this.setGreenDuration(signal)
    }
  }

  addEvent(message: string, kind: SimulationEvent['kind'] = 'info', key?: string): void {
    this.event(message, kind, key)
  }

  setSignalMode(mode: SignalMode): void {
    if (this.signalMode === mode) return
    const leavingManual = this.signalMode === 'MANUAL' && mode !== 'MANUAL'
    this.signalMode = mode
    for (const signal of this.intersections) {
      if (mode === 'MANUAL') {
        signal.stage = 'GREEN'
        signal.secondsRemaining = Number.POSITIVE_INFINITY
        signal.nextGroup = null
        signal.greenElapsedSeconds = 0
        signal.evaluationElapsedSeconds = 0
      } else if (leavingManual) {
        // Resume timed control from a known safe green phase after manual holds.
        signal.stage = 'GREEN'
        signal.nextGroup = null
        signal.group = mode === 'FIXED' ? (signal.group === 'NS' ? 'EW' : 'NS') : this.chooseNextGroup(signal)
        signal.greenElapsedSeconds = 0
        signal.evaluationElapsedSeconds = 0
        signal.lastPhaseChangeSeconds = this.simulatedSeconds
        signal.secondsRemaining = this.setGreenDuration(signal)
      } else if (signal.stage === 'GREEN') {
        signal.greenElapsedSeconds = 0
        signal.evaluationElapsedSeconds = 0
        signal.lastPhaseChangeSeconds = this.simulatedSeconds
        signal.secondsRemaining = this.setGreenDuration(signal)
      }
    }
    if (mode !== 'MANUAL') {
      this.metricsAccumulator[mode] = { wait: 0, queue: 0, time: 0, maximumQueue: 0, completedAtStart: this.vehiclesCompleted }
      this.resultCache[mode] = { averageWait: null, queue: null, flowRatePerMinute: null, vehiclesCompleted: null, throughputPerMinute: null, maximumQueue: null }
    }
    this.event(`${mode === 'ADAPTIVE' ? 'Adaptive' : mode === 'FIXED' ? 'Fixed' : 'Manual'} signal control activated`, 'info')
    if (mode === 'ADAPTIVE' && this.recoveryPending && this.activeScenario !== 'CONGESTION') this.beginAdaptiveRecovery()
  }

  setManualSignal(signalId: string, group: SignalGroup, stage: 'GREEN' | 'YELLOW' | 'RED'): void {
    const signal = this.intersections.find((item) => item.id === signalId)
    if (!signal) return
    if (this.signalMode !== 'MANUAL') this.setSignalMode('MANUAL')
    signal.group = group
    signal.nextGroup = null
    signal.prioritySide = null
    signal.priorityActive = false
    signal.priorityClearing = false
    signal.forcedRedSeconds = 0
    signal.stage = stage === 'RED' ? 'CLEARANCE' : stage
    signal.secondsRemaining = Number.POSITIVE_INFINITY
    signal.greenDuration = 0
    signal.greenElapsedSeconds = 0
    signal.evaluationElapsedSeconds = 0
    signal.lastPhaseChangeSeconds = this.simulatedSeconds
    this.event(`${signal.id} manually set ${group} ${stage}`, stage === 'RED' ? 'warning' : 'info')
  }

  extendSignal(signalId: string, seconds = 10): void {
    const signal = this.intersections.find((item) => item.id === signalId)
    if (!signal || this.signalMode === 'MANUAL' || signal.stage !== 'GREEN') return
    signal.secondsRemaining += Math.max(1, seconds)
    signal.greenDuration = Math.max(signal.greenDuration, Math.ceil(signal.secondsRemaining))
    this.event(`${signal.id} green extended by ${Math.max(1, seconds)} simulated seconds`, 'info')
  }

  setSimulationSpeed(speed: number): void {
    if (!Number.isFinite(speed)) return
    this.simulationSpeed = Math.max(0.25, Math.min(10, speed))
    this.event(`Simulation speed set to ${this.simulationSpeed}x`, 'info')
  }

  setTrafficVolume(volume: number): void {
    if (!Number.isFinite(volume)) return
    this.trafficVolume = Math.max(0, Math.min(100, Math.round(volume)))
  }

  setWeather(weather: SimulationWeather): void {
    this.weather = weather
    this.event(`Weather changed to ${weather.toLowerCase()}`, 'info')
  }

  setTimeOfDay(timeOfDay: SimulationTimeOfDay): void {
    this.timeOfDay = timeOfDay
    this.event(`Time of day changed to ${timeOfDay.toLowerCase()}`, 'info')
  }

  triggerTrafficSurge(durationSeconds = 30): void {
    if (this.activeScenario === 'CONGESTION') this.cancelCongestion()
    if (this.activeScenario !== 'TRAFFIC_SURGE') this.surgeReturnScenario = this.activeScenario
    this.activeScenario = 'TRAFFIC_SURGE'
    this.surgeSecondsRemaining = Math.max(5, durationSeconds)
    this.event(`Traffic surge started for ${Math.round(this.surgeSecondsRemaining)} simulated seconds`, 'warning', `surge-${this.simulatedSeconds.toFixed(1)}`)
  }

  createCongestion(signalId: string): void {
    const signal = this.intersections.find((item) => item.id === signalId) ?? this.intersections[0]
    if (!signal) return
    if (this.activeScenario === 'CONGESTION') {
      if (signal.forcedRedSeconds <= 0) {
        signal.forcedRedSeconds = 22
        signal.stage = 'CLEARANCE'
        signal.secondsRemaining = 22
        signal.nextGroup = signal.group
        this.event(`Additional congestion hold started at ${signal.id}`, 'warning', `congestion-${signal.id}-${this.simulatedSeconds.toFixed(1)}`)
      }
      return
    }
    this.congestionReturnScenario = this.activeScenario === 'TRAFFIC_SURGE' ? this.surgeReturnScenario : this.activeScenario
    this.congestionReturnVolume = this.trafficVolume
    this.congestionBaseline = this.measureRecoveryMetrics()
    this.congestionPeak = { ...this.congestionBaseline }
    this.recoveryActive = false
    this.recoveryPending = false
    this.recoveryCompletedAtStart = 0
    this.recoveryCohortVehicleIds.clear()
    this.surgeSecondsRemaining = 0
    this.congestionSecondsRemaining = 38
    this.trafficVolume = Math.max(85, this.trafficVolume)
    this.activeScenario = 'CONGESTION'
    if (this.signalMode === 'MANUAL') this.setSignalMode('ADAPTIVE')
    signal.forcedRedSeconds = 22
    signal.stage = 'CLEARANCE'
    signal.secondsRemaining = 22
    signal.nextGroup = signal.group
    this.event(`Congestion demand started at ${signal.id} · high arrivals and temporary all-red hold`, 'warning', `congestion-${signal.id}-${this.simulatedSeconds.toFixed(1)}`)
  }

  private cancelCongestion(): void {
    if (this.activeScenario === 'CONGESTION') {
      this.activeScenario = this.congestionReturnScenario
      this.trafficVolume = this.congestionReturnVolume
    }
    this.congestionSecondsRemaining = 0
    for (const signal of this.intersections) {
      if (signal.forcedRedSeconds <= 0) continue
      signal.forcedRedSeconds = 0
      signal.stage = 'GREEN'
      if (this.signalMode === 'ADAPTIVE') signal.group = this.chooseNextGroup(signal)
      signal.greenElapsedSeconds = 0
      signal.evaluationElapsedSeconds = 0
      signal.lastPhaseChangeSeconds = this.simulatedSeconds
      signal.timeSinceLastServed[signal.group] = 0
      signal.secondsRemaining = this.setGreenDuration(signal)
    }
  }

  pauseVehicle(vehicleId: number): void {
    const vehicle = this.vehicles.find((item) => item.id === vehicleId && item.state !== 'ARRIVED')
    if (!vehicle) return
    vehicle.manuallyPaused = true
    vehicle.speed = 0
    vehicle.targetSpeed = 0
    vehicle.state = 'STOPPED'
    this.event(`Vehicle ${vehicle.type.toUpperCase()} #${vehicle.id} paused for demonstration`, 'info')
  }

  resumeVehicle(vehicleId: number): void {
    const vehicle = this.vehicles.find((item) => item.id === vehicleId && item.manuallyPaused)
    if (!vehicle) return
    vehicle.manuallyPaused = false
    this.event(`Vehicle ${vehicle.type.toUpperCase()} #${vehicle.id} resumed`, 'info')
  }

  adjustVehicleSpeed(vehicleId: number, delta: number): void {
    const vehicle = this.vehicles.find((item) => item.id === vehicleId && item.state !== 'ARRIVED')
    if (!vehicle) return
    vehicle.speedControl = Math.max(0.35, Math.min(1.35, vehicle.speedControl + delta))
    this.event(`Vehicle #${vehicle.id} target speed adjusted`, 'info')
  }

  changeVehicleLane(vehicleId: number): boolean {
    const vehicle = this.vehicles.find((item) => item.id === vehicleId && item.state !== 'ARRIVED')
    const road = vehicle?.route[vehicle.routeIndex]
    if (!vehicle || !road) return false
    const laneCount = lanesOnRoad(road)
    if (laneCount < 2) {
      this.event(`Vehicle #${vehicle.id} cannot change lane · this road has no adjacent lane`, 'info')
      return false
    }
    const nextLane = (vehicle.lane + 1) % laneCount
    const profile = vehicleProfile(vehicle.type)
    const safe = this.vehicles.every((other) => {
      if (other === vehicle || other.state === 'ARRIVED' || other.route[other.routeIndex]?.id !== road.id || other.lane !== nextLane) return true
      const gap = Math.abs(other.distance - vehicle.distance)
      return gap >= profile.length + vehicleProfile(other.type).length + Math.max(profile.minimumGap, vehicleProfile(other.type).minimumGap)
    })
    if (!safe) {
      this.event(`Vehicle #${vehicle.id} lane change deferred · adjacent lane occupied`, 'warning')
      return false
    }
    vehicle.lane = nextLane
    this.event(`Vehicle #${vehicle.id} moved to lane ${nextLane + 1}`, 'info')
    return true
  }

  rerouteVehicle(vehicleId: number): boolean {
    const vehicle = this.vehicles.find((item) => item.id === vehicleId && item.state !== 'ARRIVED')
    const currentRoad = vehicle?.route[vehicle.routeIndex]
    if (!vehicle || !currentRoad) return false
    const destination = this.chooseDestination(currentRoad.toNode, vehicle.id + Math.floor(this.simulatedSeconds) + 1)
    const route = destination ? shortestRoute(currentRoad.toNode, destination, this.roads) : null
    if (!destination || !route?.length) return false
    vehicle.route = [...vehicle.route.slice(0, vehicle.routeIndex + 1), ...route]
    vehicle.destinationNode = destination
    this.event(`Vehicle #${vehicle.id} assigned a new route`, 'info')
    return true
  }

  setScenario(scenario: SimulationScenario): void {
    if (scenario === 'TRAFFIC_SURGE') {
      this.triggerTrafficSurge()
      return
    }
    if (scenario === 'CONGESTION') {
      this.createCongestion(this.intersections[0]?.id ?? '')
      return
    }
    if (scenario === this.activeScenario && scenario !== 'AMBULANCE') return
    const releasingCongestion = this.activeScenario === 'CONGESTION' && scenario === 'NORMAL'
    if (this.activeScenario === 'CONGESTION') this.cancelCongestion()
    this.surgeSecondsRemaining = 0
    this.activeScenario = scenario
    if (scenario === 'NORMAL') this.event('Balanced traffic restored', 'info')
    if (scenario === 'UNBALANCED' || scenario === 'UNBALANCED_EW') this.event('East approach demand rising', 'warning')
    if (scenario === 'UNBALANCED_NS') this.event('North approach demand rising', 'warning')
    if (scenario === 'PEAK_HOUR') this.event('Peak-hour traffic scenario activated', 'warning')
    if (scenario === 'AMBULANCE') this.activateAmbulance()
    if (releasingCongestion) {
      this.recoveryPending = true
      if (this.signalMode === 'ADAPTIVE') this.beginAdaptiveRecovery()
      else this.event('Congestion demand returned to normal · adaptive control can begin recovery', 'info')
    }
  }

  /** Enable a repeatable, simulation-only traffic violation demonstration. */
  setDemoViolationsEnabled(enabled: boolean): void {
    if (this.demoViolationsEnabled === enabled) return

    if (!enabled) {
      for (const vehicle of this.vehicles) {
        const assignment = vehicle.demoViolation
        if (!assignment) continue
        if (assignment.type === 'WRONG_WAY' && assignment.originalEdge) {
          const currentEdge = vehicle.route[vehicle.routeIndex]
          if (currentEdge?.reverseOf || currentEdge?.id.startsWith('demo-wrong-way-forward:')) {
            const originalEdge = assignment.originalEdge
            const continuation = shortestRoute(originalEdge.toNode, assignment.originalDestinationNode, this.roads) ?? []
            this.releaseReservationFor(vehicle)
            vehicle.route = [originalEdge, ...continuation]
            vehicle.routeIndex = 0
            const restoredDistance = currentEdge.reverseOf ? originalEdge.lengthMeters - vehicle.distance : vehicle.distance
            vehicle.distance = Math.max(0, Math.min(originalEdge.lengthMeters - 1, restoredDistance))
            vehicle.destinationNode = assignment.originalDestinationNode
            vehicle.turnCurve = null
            vehicle.speed = Math.min(vehicle.speed, 3)
          }
        } else if (assignment.type === 'OVER_SPEEDING') {
          const currentEdge = vehicle.route[vehicle.routeIndex]
          if (currentEdge) {
            const continuation = shortestRoute(currentEdge.toNode, assignment.originalDestinationNode, this.roads) ?? []
            vehicle.route = [currentEdge, ...continuation]
            vehicle.routeIndex = 0
            vehicle.destinationNode = assignment.originalDestinationNode
            vehicle.turnCurve = null
          }
        }
        const road = vehicle.route[vehicle.routeIndex]
        if (road) vehicle.lane = Math.max(0, Math.min(lanesOnRoad(road) - 1, vehicle.lane))
        vehicle.speedControl = 1
        vehicle.demoViolation = null
      }
      this.demoViolationsEnabled = false
      this.demoViolationVehicleIds = { OVER_SPEEDING: [], WRONG_WAY: [], WRONG_LANE: [], RED_LIGHT: [] }
      this.event('DEMO traffic violations disabled · normal vehicle rules restored', 'info')
      return
    }

    const active = this.vehicles.filter((vehicle) => vehicle.state !== 'ARRIVED' && !vehicle.isEmergency)
    const assigned = new Set<number>()
    const choose = (preferredId: number): SimVehicle | null => {
      const preferred = active.find((vehicle) => vehicle.id === preferredId && !assigned.has(vehicle.id))
      const vehicle = preferred ?? active.find((candidate) => !assigned.has(candidate.id)) ?? null
      if (vehicle) assigned.add(vehicle.id)
      return vehicle
    }
    const signalNodeIds = new Set(this.intersections.map((signal) => signal.nodeId))
    const roadOccupancy = new Map<string, number>()
    for (const vehicle of active) {
      const roadId = vehicle.route[vehicle.routeIndex]?.road.roadId
      if (roadId) roadOccupancy.set(roadId, (roadOccupancy.get(roadId) ?? 0) + 1)
    }
    const speedCandidates = active.flatMap((vehicle) => {
      const edge = vehicle.route[vehicle.routeIndex]
      if (!edge) return []
      const returnRoute = shortestRoute(edge.toNode, edge.fromNode, this.roads)
      if (!returnRoute?.length) return []
      const routeNodes = [edge.fromNode, edge.toNode, ...returnRoute.map((road) => road.toNode)]
      const circuit = [edge, ...returnRoute]
      const circuitRoadIds = [...new Set(circuit.map((road) => road.road.roadId))]
      const occupancy = circuitRoadIds.reduce((sum, roadId) => sum + Math.max(0, (roadOccupancy.get(roadId) ?? 0) - 1), 0)
      return [{ vehicle, edge, returnRoute, circuitRoadIds, occupancy, signalFree: routeNodes.every((nodeId) => !signalNodeIds.has(nodeId)) }]
    })
    const speedingRoads = new Set<string>()
    const chooseSpeedingVehicle = (preferredId: number) => {
      const candidates = speedCandidates.filter(({ vehicle, circuitRoadIds }) => !assigned.has(vehicle.id)
        && circuitRoadIds.every((roadId) => !speedingRoads.has(roadId)))
        .sort((left, right) => left.occupancy - right.occupancy || left.vehicle.id - right.vehicle.id)
      const separateRoad = candidates.filter(({ edge }) => !speedingRoads.has(edge.road.roadId))
      const selected = separateRoad.find(({ vehicle, signalFree }) => vehicle.id === preferredId && signalFree)
        ?? separateRoad.find(({ signalFree }) => signalFree)
        ?? candidates.find(({ vehicle, signalFree }) => vehicle.id === preferredId && signalFree)
        ?? candidates.find(({ signalFree }) => signalFree)
        ?? candidates.find(({ vehicle }) => vehicle.id === preferredId)
        ?? candidates[0]
      if (selected) {
        assigned.add(selected.vehicle.id)
        selected.circuitRoadIds.forEach((roadId) => speedingRoads.add(roadId))
      }
      return selected ?? null
    }
    const ids: Record<DemoViolationType, number[]> = { OVER_SPEEDING: [], WRONG_WAY: [], WRONG_LANE: [], RED_LIGHT: [] }

    for (const item of DEMO_VIOLATION_SCENARIO.speeding) {
      const selected = chooseSpeedingVehicle(item.preferredId)
      if (!selected) continue
      const { vehicle, edge: currentEdge, returnRoute } = selected
      const originalDestinationNode = vehicle.destinationNode
      const currentDistance = vehicle.distance
      vehicle.route = [currentEdge, ...returnRoute]
      vehicle.routeIndex = 0
      vehicle.distance = currentDistance
      vehicle.destinationNode = currentEdge.fromNode
      vehicle.turnCurve = null
      vehicle.speedControl = 1.35
      vehicle.demoViolation = {
        type: 'OVER_SPEEDING',
        expectedLane: vehicle.lane,
        expectedDirection: null,
        expectedDirectionByRoadId: {},
        speedLimitKmh: item.speedLimitKmh,
        targetSpeedKmh: item.targetSpeedKmh,
        originalEdge: null,
        originalDestinationNode,
        loopWhileEnabled: true,
        violationTimestamp: null,
      }
      ids.OVER_SPEEDING.push(vehicle.id)
    }

    const wrongWayCandidates = active.filter((vehicle) => !assigned.has(vehicle.id)
      && Boolean(vehicle.route[vehicle.routeIndex])
      && !signalNodeIds.has(vehicle.route[vehicle.routeIndex].fromNode)
      && !signalNodeIds.has(vehicle.route[vehicle.routeIndex].toNode)
      && !speedingRoads.has(vehicle.route[vehicle.routeIndex].road.roadId))
      .sort((left, right) => (roadOccupancy.get(left.route[left.routeIndex].road.roadId) ?? 0)
        - (roadOccupancy.get(right.route[right.routeIndex].road.roadId) ?? 0)
        || Number(right.speed > 0.5) - Number(left.speed > 0.5) || left.id - right.id)
    const canStartWrongWay = (vehicle: SimVehicle): boolean => {
      const edge = vehicle.route[vehicle.routeIndex]
      if (!edge) return false
      const reversed = reversedDemoRoad(edge, vehicle.id)
      const originalRoute = vehicle.route
      const originalRouteIndex = vehicle.routeIndex
      const originalDistance = vehicle.distance
      const originalLane = vehicle.lane
      const originalCurve = vehicle.turnCurve
      vehicle.route = [reversed]
      vehicle.routeIndex = 0
      vehicle.distance = Math.max(0, Math.min(reversed.lengthMeters - 1, reversed.lengthMeters - originalDistance))
      vehicle.lane = Math.max(0, Math.min(lanesOnRoad(reversed) - 1, originalLane))
      vehicle.turnCurve = null
      const blocked = this.wouldOverlap(vehicle, vehicle.distance)
      vehicle.route = originalRoute
      vehicle.routeIndex = originalRouteIndex
      vehicle.distance = originalDistance
      vehicle.lane = originalLane
      vehicle.turnCurve = originalCurve
      return !blocked
    }
    // The scenario promises an actual southbound vehicle against a northbound
    // expectation. Only reverse a northbound edge; if none is safely available,
    // leave the role unassigned rather than mislabeling a different direction.
    const northboundWrongWayCandidates = wrongWayCandidates.filter((vehicle) => {
      const edge = vehicle.route[vehicle.routeIndex]
      return edge && cardinalDirection(edge.coordinates[0], edge.coordinates[edge.coordinates.length - 1])
        === DEMO_VIOLATION_SCENARIO.wrongWay.expectedDirection
    })
    const preferredWrongWay = northboundWrongWayCandidates.find((vehicle) => vehicle.id === DEMO_VIOLATION_SCENARIO.wrongWay.preferredId)
    const wrongWayVehicle = (preferredWrongWay && canStartWrongWay(preferredWrongWay) ? preferredWrongWay : null)
      ?? northboundWrongWayCandidates.find(canStartWrongWay)
    if (wrongWayVehicle) {
      assigned.add(wrongWayVehicle.id)
      const originalEdge = wrongWayVehicle.route[wrongWayVehicle.routeIndex]
      if (originalEdge) {
        const originalDestinationNode = wrongWayVehicle.destinationNode
        const reverseEdge = reversedDemoRoad(originalEdge, wrongWayVehicle.id)
        const forwardEdge: DirectedRoad = {
          ...originalEdge,
          id: `demo-wrong-way-forward:${originalEdge.id}:${wrongWayVehicle.id}`,
          road: { ...originalEdge.road, direction: 'one-way' },
        }
        const previousDistance = wrongWayVehicle.distance
        this.releaseReservationFor(wrongWayVehicle)
        wrongWayVehicle.route = [reverseEdge, forwardEdge]
        wrongWayVehicle.routeIndex = 0
        wrongWayVehicle.distance = Math.max(0, Math.min(reverseEdge.lengthMeters - 1, reverseEdge.lengthMeters - previousDistance))
        wrongWayVehicle.lane = Math.max(0, Math.min(lanesOnRoad(reverseEdge) - 1, wrongWayVehicle.lane))
        wrongWayVehicle.turnCurve = null
        wrongWayVehicle.destinationNode = originalEdge.toNode
        wrongWayVehicle.demoViolation = {
          type: 'WRONG_WAY',
          expectedLane: null,
          expectedDirection: DEMO_VIOLATION_SCENARIO.wrongWay.expectedDirection,
          expectedDirectionByRoadId: Object.fromEntries([reverseEdge, forwardEdge].flatMap((road) => road.reverseOf
            ? [[road.id, cardinalDirection(road.reverseOf.coordinates[0], road.reverseOf.coordinates[road.reverseOf.coordinates.length - 1])]]
            : [[road.id, cardinalDirection(originalEdge.coordinates[0], originalEdge.coordinates[originalEdge.coordinates.length - 1])]])),
          speedLimitKmh: null,
          targetSpeedKmh: null,
          originalEdge,
          originalDestinationNode,
          loopWhileEnabled: true,
          violationTimestamp: null,
        }
        ids.WRONG_WAY.push(wrongWayVehicle.id)
      } else {
        assigned.delete(wrongWayVehicle.id)
      }
    }

    const wrongLaneCandidates = active.filter((vehicle) => !assigned.has(vehicle.id)
      && vehicle.lane === DEMO_VIOLATION_SCENARIO.wrongLane.expectedLane
      && Boolean(vehicle.route[vehicle.routeIndex])
      && lanesOnRoad(vehicle.route[vehicle.routeIndex]) > DEMO_VIOLATION_SCENARIO.wrongLane.actualLane)
    const preferredWrongLane = wrongLaneCandidates.find((vehicle) => vehicle.id === DEMO_VIOLATION_SCENARIO.wrongLane.preferredId)
    const wrongLaneOrder = [...(preferredWrongLane ? [preferredWrongLane] : []), ...wrongLaneCandidates.filter((vehicle) => vehicle !== preferredWrongLane)]
    wrongLaneOrder.find((vehicle) => {
      const expectedLane = DEMO_VIOLATION_SCENARIO.wrongLane.expectedLane
      if (!this.changeVehicleLane(vehicle.id)) return false
      if (vehicle.lane !== DEMO_VIOLATION_SCENARIO.wrongLane.actualLane) {
        vehicle.lane = expectedLane
        return false
      }
      assigned.add(vehicle.id)
      vehicle.demoViolation = {
        type: 'WRONG_LANE',
        expectedLane,
        expectedDirection: null,
        expectedDirectionByRoadId: {},
        speedLimitKmh: null,
        targetSpeedKmh: null,
        originalEdge: null,
        originalDestinationNode: vehicle.destinationNode,
        loopWhileEnabled: false,
        violationTimestamp: null,
      }
      ids.WRONG_LANE.push(vehicle.id)
      return true
    }) ?? null

    // This red-light demonstration is a clearly labeled record only. It does not
    // make a vehicle cross a red signal or override the traffic controller.
    const redLightVehicle = choose(DEMO_VIOLATION_SCENARIO.redLight.preferredId)
    if (redLightVehicle) ids.RED_LIGHT.push(redLightVehicle.id)

    this.demoViolationVehicleIds = ids
    this.demoViolationsEnabled = true
    const assignedIds = Object.values(ids).flat().map((id) => `#${id}`)
    this.event(assignedIds.length
      ? `DEMO traffic violations enabled · assigned vehicles ${assignedIds.join(', ')}`
      : 'DEMO traffic violations enabled · no active simulation vehicles are available',
    assignedIds.length ? 'warning' : 'info')
  }

  reset(signalMode: SignalMode = this.signalMode): void {
    this.vehicles.length = 0
    this.vehicleAdmissionTrace.length = 0
    this.matchedDemandPlan = null
    this.matchedDemandIndex = 0
    this.pendingMatchedDemand.length = 0
    this.events.length = 0
    this.emitted.clear()
    this.roadCrossings = []
    this.nextId = 1
    this.nextEventId = 1
    this.simulatedSeconds = 0
    this.spawnAccumulator = 0
    this.simulationSpeed = DEFAULT_SIMULATION_SPEED
    this.trafficVolume = DEFAULT_TRAFFIC_VOLUME
    this.weather = DEFAULT_WEATHER
    this.timeOfDay = DEFAULT_TIME_OF_DAY
    this.surgeSecondsRemaining = 0
    this.surgeReturnScenario = 'NORMAL'
    this.congestionSecondsRemaining = 0
    this.congestionReturnScenario = 'NORMAL'
    this.congestionReturnVolume = DEFAULT_TRAFFIC_VOLUME
    this.congestionBaseline = null
    this.congestionPeak = null
    this.recoveryBaseline = null
    this.recoveryPeak = null
    this.recoveryActive = false
    this.recoveryDischargeReported = false
    this.recoveryImprovementReported = false
    this.recoveryPending = false
    this.recoveryCompletedAtStart = 0
    this.recoveryCohortVehicleIds.clear()
    this.vehiclesSpawned = 0
    this.vehiclesCompleted = 0
    this.signalMode = signalMode
    this.activeScenario = 'NORMAL'
    this.ambulanceId = null
    this.ambulanceDestinationNode = null
    this.ambulanceArrivedAt = null
    this.ambulanceMission = null
    this.emergencyStatus = 'INACTIVE'
    this.corridorIntersectionIds = []
    this.corridorRoadIds = []
    this.demoViolationsEnabled = false
    this.demoViolationVehicleIds = { OVER_SPEEDING: [], WRONG_WAY: [], WRONG_LANE: [], RED_LIGHT: [] }
    for (const junction of this.junctions.values()) {
      junction.reservedBy = null
      junction.reservedRouteIndex = null
      junction.movement = null
    }
    this.paused = false
    this.metricsAccumulator = {
      FIXED: { wait: 0, queue: 0, time: 0, maximumQueue: 0, completedAtStart: 0 },
      ADAPTIVE: { wait: 0, queue: 0, time: 0, maximumQueue: 0, completedAtStart: 0 },
    }
    this.resultCache = {
      FIXED: { averageWait: null, queue: null, flowRatePerMinute: null, vehiclesCompleted: null, throughputPerMinute: null, maximumQueue: null },
      ADAPTIVE: { averageWait: null, queue: null, flowRatePerMinute: null, vehiclesCompleted: null, throughputPerMinute: null, maximumQueue: null },
    }
    this.intersections.forEach((signal, index) => {
      signal.stage = 'GREEN'
      signal.group = index % 2 === 0 ? 'NS' : 'EW'
      signal.secondsRemaining = SIGNAL_TIMING.fixedGreenSeconds
      signal.greenDuration = SIGNAL_TIMING.fixedGreenSeconds
      signal.greenElapsedSeconds = 0
      signal.evaluationElapsedSeconds = 0
      signal.lastPhaseChangeSeconds = 0
      signal.decisionReason = 'INITIAL PHASE · MATCHED BASELINE'
      signal.nextGroup = null
      signal.prioritySide = null
      signal.priorityActive = false
      signal.priorityClearing = false
      signal.prepared = false
      signal.timeSinceLastServed = { NS: 0, EW: 0 }
      signal.lastQueueByGroup = { NS: 0, EW: 0 }
      signal.queueDischargeReportedForGreen = false
      signal.extensionSeconds = 0
      signal.reportedExtensionSeconds = 0
      signal.forcedRedSeconds = 0
    })
    this.seedTraffic()
    this.updateDemand()
    this.initializeSignalPhases()
    this.event('Simulation restarted', 'info', 'reset')
  }

  private advance(elapsed: number): void {
    elapsed *= this.simulationSpeed
    this.simulatedSeconds += elapsed
    if (this.surgeSecondsRemaining > 0) {
      this.surgeSecondsRemaining = Math.max(0, this.surgeSecondsRemaining - elapsed)
      if (this.surgeSecondsRemaining < 0.05) this.surgeSecondsRemaining = 0
      if (this.surgeSecondsRemaining === 0 && this.activeScenario === 'TRAFFIC_SURGE') {
        this.activeScenario = this.surgeReturnScenario
        this.event('Traffic surge ended · prior traffic scenario restored', 'info')
      }
    }
    if (this.congestionSecondsRemaining > 0) {
      this.congestionSecondsRemaining = Math.max(0, this.congestionSecondsRemaining - elapsed)
      if (this.congestionSecondsRemaining < 0.05) this.congestionSecondsRemaining = 0
      if (this.congestionSecondsRemaining === 0 && this.activeScenario === 'CONGESTION') {
        this.activeScenario = this.congestionReturnScenario
        this.trafficVolume = this.congestionReturnVolume
        this.recoveryPending = true
        if (this.signalMode === 'ADAPTIVE') this.beginAdaptiveRecovery()
        else this.event('Congestion demand returned to baseline · adaptive control is needed for recovery', 'info')
      }
    }
    this.updateDemand()
    this.spawnTraffic(elapsed)
    this.updateEmergencyCorridor()
    this.updateSignals(elapsed)
    this.moveVehicles(elapsed)
    this.updateDemand()
    this.updateAdaptiveRecovery()
    this.recordModeMetrics(elapsed)
    this.detectQueueEvents()
    if (this.roadCrossings.length > 0) {
      this.roadCrossings = this.roadCrossings.filter((crossing) => crossing.simulatedSeconds >= this.simulatedSeconds - 60)
    }
  }

  private seedTraffic(): void {
    const starts = this.roads.filter((road) => road.lengthMeters > 50)
    if (!starts.length) return
    // Seed a visible but still manageable traffic stream immediately. Later
    // scenario arrivals have capacity left below the configured demo ceiling.
    const count = Math.min(52, Math.max(40, Math.floor(DEMO_VEHICLE_COUNT * 0.86)))
    const ordered = shuffled(starts, this.seed)
    for (let index = 0; index < count; index += 1) {
      const road = ordered[index % ordered.length]
      const type = TYPES[index % TYPES.length]
      const laneCount = lanesOnRoad(road)
      const rankOnRoad = Math.floor(index / ordered.length)
      const lane = rankOnRoad % laneCount
      const distance = 22 + Math.floor(rankOnRoad / laneCount) * 28
      const spawn = this.findSafeSpawnPosition(road, type, distance, lane)
      if (!spawn) continue
      const destination = this.chooseDestination(road.toNode, index)
      const continuation = destination ? shortestRoute(road.toNode, destination, this.roads) : null
      if (!continuation?.length) continue
      this.addVehicle(road, continuation, spawn.distance, type, spawn.lane)
    }
  }

  private chooseDestination(start: string, seed: number): string | null {
    const allNodes = [...this.network.nodes.keys()].filter((id) => id !== start)
    const terminalNodes = allNodes.filter((id) => !this.junctions.has(id))
    const reachableTerminals = terminalNodes.filter((id) => Boolean(shortestRoute(start, id, this.roads)?.length))
    const candidates = reachableTerminals.length
      ? reachableTerminals
      : allNodes.filter((id) => Boolean(shortestRoute(start, id, this.roads)?.length))
    if (!candidates.length) return null
    return candidates[seed % candidates.length]
  }

  private findSafeSpawnPosition(road: DirectedRoad, type: string, preferredDistance: number, preferredLane?: number): { distance: number; lane: number } | null {
    const laneCount = lanesOnRoad(road)
    const minimumDistance = INTERSECTION_CLEARANCE_DISTANCE_METERS + 6
    const maximumDistance = road.lengthMeters - SIGNAL_TIMING.stopLineMeters - INTERSECTION_ENTRY_DISTANCE_METERS
    if (maximumDistance < minimumDistance) return null
    const desiredDistance = Math.max(minimumDistance, Math.min(maximumDistance, preferredDistance))
    const lanes = Array.from({ length: laneCount }, (_, lane) => lane)
      .sort((left, right) => Number(left !== preferredLane) - Number(right !== preferredLane))
    for (const lane of lanes) {
      for (let distance = desiredDistance; distance >= minimumDistance; distance -= 4) {
        const safe = this.vehicles.every((vehicle) => {
          const currentRoad = vehicle.route[vehicle.routeIndex]
          if (!currentRoad || currentRoad.id !== road.id || vehicle.lane !== lane) return true
          const spacing = (vehicleProfile(type).length + vehicleProfile(vehicle.type).length) / 2
            + Math.max(vehicleProfile(type).minimumGap, vehicleProfile(vehicle.type).minimumGap)
            + Math.max(vehicle.speed, 2) * 0.8
          return Math.abs(vehicle.distance - distance) >= spacing
        })
        if (safe) return { distance, lane }
      }
    }
    return null
  }

  private addVehicle(road: DirectedRoad, continuation: DirectedRoad[], distance: number, type = TYPES[this.nextId % TYPES.length], lane = 0): SimVehicle {
    const id = this.nextId++
    const route = [road, ...continuation]
    const laneCount = lanesOnRoad(road)
    const vehicle: SimVehicle = {
      id,
      type,
      originNode: road.fromNode,
      destinationNode: route[route.length - 1].toNode,
      route,
      routeIndex: 0,
      distance: Math.min(road.lengthMeters - 2, Math.max(0, distance)),
      speed: 0,
      targetSpeed: 0,
      waiting: 0,
      lane: Math.max(0, Math.min(laneCount - 1, lane)),
      state: 'STOPPED',
      turnSeconds: 0,
      turnCurve: null,
      braking: false,
      trail: [],
      originGroup: road.signalGroup,
      reservedIntersectionId: null,
      reservedRouteIndex: null,
      manuallyPaused: false,
      speedControl: 1,
      isEmergency: type === 'ambulance',
      demoViolation: null,
    }
    this.vehicles.push(vehicle)
    this.vehicleAdmissionTrace.push({
      vehicleId: id,
      vehicleType: type,
      originRoadId: road.road.id,
      originNode: road.fromNode,
      destinationNode: vehicle.destinationNode,
      arrivalSecond: Number(this.simulatedSeconds.toFixed(6)),
    })
    this.vehiclesSpawned += 1
    return vehicle
  }

  getVehicleAdmissionTrace(): VehicleAdmissionTrace[] {
    return this.vehicleAdmissionTrace.map((entry) => ({ ...entry }))
  }

  createMatchedDemandPlan(durationSeconds: number): PlannedVehicleInput[] {
    const profile = SCENARIO_TRAFFIC[this.activeScenario]
    const arrivalsPerSecond = profile.arrivalsPerSecond * (0.15 + this.trafficVolume / 100)
    if (arrivalsPerSecond <= 0) return []
    const roads = this.roads.filter((road) => road.lengthMeters > 55)
    const plan: PlannedVehicleInput[] = []
    const unbalanced = ['UNBALANCED', 'UNBALANCED_NS', 'UNBALANCED_EW'].includes(this.activeScenario)
    let vehicleIndex = this.nextId
    let arrivalSecond = 1 / arrivalsPerSecond
    while (arrivalSecond <= durationSeconds) {
      const offset = roads.length ? (vehicleIndex * 17) % roads.length : 0
      const ordered = [...roads.slice(offset), ...roads.slice(0, offset)]
      const preferredRoad = unbalanced
        ? this.directionalDemandRoad(this.activeScenario === 'UNBALANCED_NS' ? 'NS' : 'EW')
        : null
      const candidates = preferredRoad ? [preferredRoad, ...ordered.filter((road) => road.id !== preferredRoad.id)] : ordered
      const vehicleType = TYPES[vehicleIndex % TYPES.length]
      const selected = candidates.map((road) => {
        const destinationNode = this.chooseDestination(road.toNode, vehicleIndex)
        const route = destinationNode ? shortestRoute(road.toNode, destinationNode, this.roads) : null
        return route?.length && destinationNode ? { road, destinationNode } : null
      }).find((candidate) => candidate !== null)
      if (selected) {
        plan.push({
          arrivalSecond: Number(arrivalSecond.toFixed(6)),
          vehicleType,
          originRoadId: selected.road.road.id,
          originNode: selected.road.fromNode,
          destinationNode: selected.destinationNode,
        })
      }
      vehicleIndex += 1
      arrivalSecond = vehicleIndex - this.nextId + 1
      arrivalSecond /= arrivalsPerSecond
    }
    return plan
  }

  setMatchedDemandPlan(plan: PlannedVehicleInput[]): void {
    this.matchedDemandPlan = plan.map((entry) => ({ ...entry }))
    this.matchedDemandIndex = 0
    this.pendingMatchedDemand.length = 0
    this.spawnAccumulator = 0
  }

  private spawnTraffic(elapsed: number): void {
    const volumeScale = 0.15 + this.trafficVolume / 100
    const trafficProfile = SCENARIO_TRAFFIC[this.activeScenario]
    const activeLimit = trafficProfile.activeLimit
    let activeCount = this.vehicles.reduce((count, vehicle) => count + Number(vehicle.state !== 'ARRIVED'), 0)
    if (this.matchedDemandPlan) {
      while (this.matchedDemandIndex < this.matchedDemandPlan.length
        && this.matchedDemandPlan[this.matchedDemandIndex].arrivalSecond <= this.simulatedSeconds + 1e-6) {
        this.pendingMatchedDemand.push(this.matchedDemandPlan[this.matchedDemandIndex])
        this.matchedDemandIndex += 1
      }
      while (this.pendingMatchedDemand.length && activeCount < activeLimit) {
        const planned = this.pendingMatchedDemand[0]
        const road = this.roads.find((candidate) => candidate.road.id === planned.originRoadId)
        const continuation = road ? shortestRoute(road.toNode, planned.destinationNode, this.roads) : null
        if (!road || !continuation?.length) {
          this.pendingMatchedDemand.shift()
          continue
        }
        const spawn = this.findSafeSpawnPosition(road, planned.vehicleType, road.lengthMeters - 35, this.nextId % lanesOnRoad(road))
        if (!spawn) break
        this.addVehicle(road, continuation, spawn.distance, planned.vehicleType, spawn.lane)
        this.pendingMatchedDemand.shift()
        activeCount += 1
      }
      return
    }
    this.spawnAccumulator = Math.min(4, this.spawnAccumulator + elapsed * trafficProfile.arrivalsPerSecond * volumeScale)
    const roads = this.roads.filter((road) => road.lengthMeters > 55)
    while (this.spawnAccumulator >= 1 && activeCount < activeLimit) {
      const type = TYPES[this.nextId % TYPES.length]
      const unbalanced = ['UNBALANCED', 'UNBALANCED_NS', 'UNBALANCED_EW'].includes(this.activeScenario)
      const queuePosition = unbalanced ? (this.nextId % 7) * (SIGNAL_TIMING.vehicleGapMeters + 2) : 0
      const offset = roads.length ? (this.nextId * 17) % roads.length : 0
      const ordered = [...roads.slice(offset), ...roads.slice(0, offset)]
      const preferredRoad = unbalanced
        ? this.directionalDemandRoad(this.activeScenario === 'UNBALANCED_NS' ? 'NS' : 'EW')
        : null
      const candidates = preferredRoad ? [preferredRoad, ...ordered.filter((road) => road.id !== preferredRoad.id)] : ordered
      let spawned = false
      for (const road of candidates) {
        const destination = this.chooseDestination(road.toNode, this.nextId)
        const continuation = destination ? shortestRoute(road.toNode, destination, this.roads) : null
        if (!continuation?.length) continue
        const spawn = this.findSafeSpawnPosition(road, type, road.lengthMeters - 35 - queuePosition, this.nextId % lanesOnRoad(road))
        if (!spawn) continue
        this.addVehicle(road, continuation, spawn.distance, type, spawn.lane)
        activeCount += 1
        spawned = true
        break
      }
      if (!spawned) break
      this.spawnAccumulator -= 1
    }
  }

  private randomRoad(): DirectedRoad | null {
    const candidates = this.roads.filter((road) => road.lengthMeters > 55)
    return candidates.length ? candidates[(this.nextId * 17) % candidates.length] : null
  }

  private eastboundDemandRoad(): DirectedRoad | null {
    const target = this.intersections[0]
    const incoming = this.roads.filter((road) => road.toNode === target.nodeId)
    return incoming.find((road) => road.approachSide === 'EAST')
      ?? incoming.find((road) => road.signalGroup === 'EW')
      ?? incoming[this.nextId % Math.max(incoming.length, 1)]
      ?? this.randomRoad()
  }

  private directionalDemandRoad(group: SignalGroup): DirectedRoad | null {
    const target = this.intersections[0]
    if (!target) return null
    const incoming = this.roads.filter((road) => road.toNode === target.nodeId)
    const preferredSide: ApproachSide = this.activeScenario === 'UNBALANCED_NS' ? 'NORTH' : 'EAST'
    return incoming.find((road) => road.approachSide === preferredSide)
      ?? incoming.find((road) => road.signalGroup === group)
      ?? this.eastboundDemandRoad()
  }

  private updateDemand(): void {
    for (const side of APPROACHES) this.demand[side] = { vehicles: 0, queue: 0, waitingSeconds: 0, density: 0 }
    const vehiclesByApproach = new Map<ApproachSide, SimVehicle[]>(APPROACHES.map((side) => [side, []]))
    for (const vehicle of this.vehicles) {
      if (vehicle.state === 'ARRIVED') continue
      const edge = vehicle.route[vehicle.routeIndex]
      if (!edge || !this.isSignalNode(edge.toNode)) continue
      const remaining = edge.lengthMeters - vehicle.distance
      if (remaining > SIGNAL_TIMING.adaptiveApproachLookaheadMeters) continue
      const demand = this.demand[edge.approachSide]
      demand.vehicles += 1
      demand.waitingSeconds += vehicle.waiting
      if (vehicle.speed < 1.2 && remaining < 80) demand.queue += 1
      vehiclesByApproach.get(edge.approachSide)?.push(vehicle)
    }
    const averageSpeedLimitKmh = this.roads.length
      ? this.roads.reduce((total, road) => total + road.speedLimit * 3.6, 0) / this.roads.length
      : 40
    for (const side of APPROACHES) {
      const demand = this.demand[side]
      if (!demand.vehicles) continue
      const approachVehicles = vehiclesByApproach.get(side) ?? []
      const averageWait = demand.waitingSeconds / demand.vehicles
      const averageSpeed = approachVehicles.reduce((total, vehicle) => total + vehicle.speed * 3.6, 0) / demand.vehicles
      const capacity = Math.max(8, this.intersections.length * DEMO_VEHICLES_PER_ROAD_DENSITY)
      const occupancy = Math.min(1, demand.vehicles / capacity)
      const queueShare = demand.queue / demand.vehicles
      const speedPressure = Math.max(0, 1 - averageSpeed / Math.max(1, averageSpeedLimitKmh))
      const waitPressure = Math.min(1, averageWait / SIGNAL_TIMING.maxWaitSeconds)
      demand.waitingSeconds = averageWait
      demand.density = Math.min(1, occupancy * 0.58 + queueShare * 0.2 + speedPressure * 0.12 + waitPressure * 0.1)
    }
  }

  private updateSignals(elapsed: number): void {
    for (const signal of this.intersections) {
      for (const group of ['NS', 'EW'] as const) {
        const demand = this.signalGroupDemand(signal, group)
        const priorityServesGroup = Boolean(signal.priorityActive && signal.prioritySide && groupForSide(signal.prioritySide) === group)
        const beingServed = signal.stage === 'GREEN' && signal.group === group && (!signal.priorityActive || priorityServesGroup)
        signal.timeSinceLastServed[group] = demand.approaching === 0 || beingServed
          ? 0
          : signal.timeSinceLastServed[group] + elapsed
        if (this.signalMode === 'ADAPTIVE' && beingServed && !signal.queueDischargeReportedForGreen
          && demand.queue < signal.lastQueueByGroup[group]) {
          signal.queueDischargeReportedForGreen = true
          this.event(`ADAPTIVE: QUEUE DISCHARGE · ${signal.id} ${group} ${signal.lastQueueByGroup[group]} → ${demand.queue}`, 'info', `adaptive-discharge-${signal.id}-${group}`)
        }
        signal.lastQueueByGroup[group] = demand.queue
      }
      if (signal.prioritySide && !signal.priorityActive) {
        const priorityGroup = groupForSide(signal.prioritySide)
        if (signal.stage === 'GREEN' && signal.group === priorityGroup) {
          signal.priorityActive = true
          signal.priorityClearing = false
          signal.secondsRemaining = Math.max(signal.secondsRemaining, 16)
          signal.greenElapsedSeconds = 0
          this.event(`${signal.id} granted emergency priority`, 'priority', `priority-${signal.id}`)
        } else if (signal.stage === 'GREEN') {
          signal.stage = 'YELLOW'
          signal.secondsRemaining = SIGNAL_TIMING.yellowSeconds
          signal.nextGroup = priorityGroup
          signal.decisionReason = 'EMERGENCY PRIORITY OVERRIDE'
          signal.lastPhaseChangeSeconds = this.simulatedSeconds
        } else {
          // Preserve safe yellow/all-red clearance but route the next green to
          // the ambulance's approach, even if a normal phase was already ending.
          signal.nextGroup = priorityGroup
        }
      }
      if (signal.priorityActive && !signal.prioritySide) {
        // The ambulance cleared this junction. End its exclusive green through
        // the same yellow and all-red sequence used for ordinary phase changes.
        signal.priorityActive = false
        signal.priorityClearing = true
        signal.stage = 'YELLOW'
        signal.nextGroup = this.chooseNextGroup(signal)
        signal.secondsRemaining = SIGNAL_TIMING.yellowSeconds
        signal.decisionReason = 'EMERGENCY CORRIDOR CLEARED'
        signal.lastPhaseChangeSeconds = this.simulatedSeconds
      }
      if (!signal.priorityActive && signal.forcedRedSeconds > 0) {
        signal.forcedRedSeconds = Math.max(0, signal.forcedRedSeconds - elapsed)
        signal.stage = 'CLEARANCE'
        signal.secondsRemaining = signal.forcedRedSeconds
        if (signal.forcedRedSeconds === 0) {
          if (this.signalMode === 'ADAPTIVE') signal.group = this.chooseNextGroup(signal)
          signal.nextGroup = null
          signal.stage = 'GREEN'
          signal.greenElapsedSeconds = 0
          signal.evaluationElapsedSeconds = 0
          signal.lastPhaseChangeSeconds = this.simulatedSeconds
          signal.queueDischargeReportedForGreen = false
          signal.timeSinceLastServed[signal.group] = 0
          signal.secondsRemaining = this.setGreenDuration(signal)
          this.event(`${signal.id} congestion hold released · signal control resumed`, 'info')
          if (this.signalMode === 'ADAPTIVE') this.recordDecision(signal)
        }
        continue
      }
      // Manual phases persist until the operator chooses another state.
      if (this.signalMode === 'MANUAL' && !signal.priorityActive) continue
      if (signal.stage === 'GREEN' && this.signalMode === 'ADAPTIVE' && !signal.priorityActive) {
        signal.greenElapsedSeconds += elapsed
        signal.evaluationElapsedSeconds += elapsed
        if (signal.evaluationElapsedSeconds >= SIGNAL_TIMING.adaptiveEvaluationIntervalSeconds) {
          signal.evaluationElapsedSeconds -= SIGNAL_TIMING.adaptiveEvaluationIntervalSeconds
          const transitionRequested = this.evaluateAdaptiveSignal(signal)
          this.recordDecision(signal)
          if (transitionRequested) continue
        }
      }
      signal.secondsRemaining -= elapsed
      if (signal.priorityActive && signal.prioritySide && signal.secondsRemaining <= 0) signal.secondsRemaining = 8
      if (signal.secondsRemaining > 0) continue
      if (signal.stage === 'GREEN') {
        const nextGroup = this.signalMode === 'ADAPTIVE' && !signal.priorityActive
          ? this.chooseNextGroup(signal)
          : signal.group === 'NS' ? 'EW' : 'NS'
        if (this.signalMode === 'ADAPTIVE' && nextGroup === signal.group
          && signal.greenElapsedSeconds < SIGNAL_TIMING.maxGreenSeconds) {
          this.extendAdaptiveGreen(signal, Math.min(SIGNAL_TIMING.adaptiveExtensionSeconds, SIGNAL_TIMING.maxGreenSeconds - signal.greenElapsedSeconds), 'CURRENT APPROACH STILL HAS GREATER DEMAND')
          continue
        }
        signal.nextGroup = nextGroup
        if (this.signalMode === 'ADAPTIVE' && signal.nextGroup !== signal.group) {
          signal.decisionReason = 'SCHEDULED PHASE COMPLETE · SERVE THE OTHER APPROACH'
        }
        signal.stage = 'YELLOW'
        signal.secondsRemaining = SIGNAL_TIMING.yellowSeconds
        signal.lastPhaseChangeSeconds = this.simulatedSeconds
        continue
      }
      if (signal.stage === 'YELLOW') {
        signal.stage = 'CLEARANCE'
        signal.secondsRemaining = SIGNAL_TIMING.redClearanceSeconds
        continue
      }
      signal.group = signal.nextGroup ?? this.chooseNextGroup(signal)
      signal.nextGroup = null
      signal.stage = 'GREEN'
      signal.greenElapsedSeconds = 0
      signal.evaluationElapsedSeconds = 0
      signal.lastPhaseChangeSeconds = this.simulatedSeconds
      signal.queueDischargeReportedForGreen = false
      signal.timeSinceLastServed[signal.group] = 0
      signal.priorityActive = Boolean(signal.prioritySide && groupForSide(signal.prioritySide) === signal.group)
      if (signal.priorityClearing) signal.priorityClearing = false
      signal.secondsRemaining = signal.priorityActive
        ? 16
        : this.setGreenDuration(signal)
      if (!signal.priorityActive && this.signalMode === 'ADAPTIVE') {
        this.recordDecision(signal)
        this.event(`ADAPTIVE: PHASE SWITCH · ${signal.id} → ${signal.group}`, 'info', `adaptive-switch-${signal.id}-${signal.group}-${Math.floor(this.simulatedSeconds)}`)
      }
    }
  }

  /** Evaluate demand at a stable cadence, never once per rendered frame. */
  private evaluateAdaptiveSignal(signal: SignalState): boolean {
    const currentGroup = signal.group
    const otherGroup: SignalGroup = currentGroup === 'NS' ? 'EW' : 'NS'
    const current = this.signalGroupDemand(signal, currentGroup)
    const other = this.signalGroupDemand(signal, otherGroup)
    const otherWaiting = signal.timeSinceLastServed[otherGroup]
    const greenElapsed = signal.greenElapsedSeconds

    if (greenElapsed < SIGNAL_TIMING.minGreenSeconds) return false

    if (other.approaching > 0 && otherWaiting >= SIGNAL_TIMING.adaptiveStarvationSeconds) {
      this.requestAdaptivePhase(signal, otherGroup, 'STARVATION PREVENTION · OPPOSING APPROACH HAS WAITED TOO LONG', true)
      return true
    }
    if (greenElapsed >= SIGNAL_TIMING.maxGreenSeconds) {
      this.requestAdaptivePhase(signal, otherGroup, 'MAXIMUM GREEN REACHED', false)
      return true
    }

    const materiallyHigherDemand = other.score >= current.score + SIGNAL_TIMING.adaptiveSwitchScoreMargin
      && other.score >= Math.max(SIGNAL_TIMING.adaptiveMinimumDemandScore, current.score * SIGNAL_TIMING.adaptiveSwitchDemandRatio)
    const clearCurrentPhase = current.queue <= 1 || other.queue >= current.queue + 3
    if (other.approaching > 0 && materiallyHigherDemand && clearCurrentPhase) {
      this.requestAdaptivePhase(signal, otherGroup, 'CLEARLY HIGHER COMPETING QUEUE / APPROACH DEMAND', true)
      return true
    }

    const currentStillDominant = current.approaching > 0
      && current.score >= other.score + SIGNAL_TIMING.adaptiveExtensionScoreMargin
      && current.score >= Math.max(SIGNAL_TIMING.adaptiveMinimumDemandScore, other.score * SIGNAL_TIMING.adaptiveExtensionDemandRatio)
    if (currentStillDominant && otherWaiting < SIGNAL_TIMING.adaptiveStarvationSeconds) {
      const available = SIGNAL_TIMING.maxGreenSeconds - greenElapsed
      if (available > 0) {
        this.extendAdaptiveGreen(signal, Math.min(SIGNAL_TIMING.adaptiveExtensionSeconds, available), 'CURRENT APPROACH STILL HAS GREATER MEASURED DEMAND')
        return false
      }
    }

    signal.decisionReason = materiallyHigherDemand
      ? 'HYSTERESIS · KEEP GREEN UNTIL MINIMUM / PLANNED GREEN COMPLETES'
      : current.approaching > 0
        ? 'KEEP GREEN · DEMAND DIFFERENCE IS BELOW THE SWITCH THRESHOLD'
        : 'NO APPROACH CALL · ROTATE FAIRLY'
    return false
  }

  private requestAdaptivePhase(signal: SignalState, group: SignalGroup, reason: string, priorityRequest: boolean): void {
    signal.nextGroup = group
    signal.decisionReason = reason
    signal.stage = 'YELLOW'
    signal.secondsRemaining = SIGNAL_TIMING.yellowSeconds
    signal.lastPhaseChangeSeconds = this.simulatedSeconds
    const displayGroup = group === 'NS' ? 'N/S' : 'E/W'
    if (priorityRequest) this.event(`ADAPTIVE: ${displayGroup} PRIORITY REQUESTED · ${reason}`, 'warning', `adaptive-priority-${signal.id}-${group}-${Math.floor(this.simulatedSeconds)}`)
    else this.event(`ADAPTIVE: MAXIMUM GREEN · serving ${displayGroup}`, 'info', `adaptive-max-green-${signal.id}-${Math.floor(this.simulatedSeconds)}`)
  }

  private extendAdaptiveGreen(signal: SignalState, seconds: number, reason: string): void {
    const extension = Math.max(0, seconds)
    if (!extension) return
    signal.secondsRemaining += extension
    signal.greenDuration += extension
    signal.extensionSeconds += extension
    signal.reportedExtensionSeconds = signal.extensionSeconds
    signal.decisionReason = reason
    this.extensionSeconds = signal.extensionSeconds
    const group = signal.group === 'NS' ? 'N/S' : 'E/W'
    this.decision = `${group} GREEN EXTENDED`
    this.event(`ADAPTIVE: ${group} GREEN EXTENDED +${Number(extension.toFixed(1))}s · ${reason}`, 'info', `adaptive-extension-${signal.id}-${Math.floor(this.simulatedSeconds)}`)
  }

  private setGreenDuration(signal: SignalState): number {
    if (this.signalMode === 'FIXED') {
      signal.extensionSeconds = 0
      signal.reportedExtensionSeconds = 0
      signal.greenDuration = SIGNAL_TIMING.fixedGreenSeconds
      return signal.greenDuration
    }
    signal.extensionSeconds = 0
    signal.reportedExtensionSeconds = 0
    signal.greenDuration = SIGNAL_TIMING.adaptiveBaseGreenSeconds
    return signal.greenDuration
  }

  private chooseNextGroup(signal: SignalState): SignalGroup {
    if (this.signalMode === 'FIXED') return signal.group === 'NS' ? 'EW' : 'NS'
    const ns = this.signalGroupDemand(signal, 'NS')
    const ew = this.signalGroupDemand(signal, 'EW')
    const nsStarved = ns.approaching > 0 && signal.timeSinceLastServed.NS >= SIGNAL_TIMING.adaptiveStarvationSeconds
    const ewStarved = ew.approaching > 0 && signal.timeSinceLastServed.EW >= SIGNAL_TIMING.adaptiveStarvationSeconds
    if (nsStarved !== ewStarved) return nsStarved ? 'NS' : 'EW'
    if (ns.score >= ew.score + SIGNAL_TIMING.adaptiveSwitchScoreMargin) return 'NS'
    if (ew.score >= ns.score + SIGNAL_TIMING.adaptiveSwitchScoreMargin) return 'EW'
    return signal.group === 'NS' ? 'EW' : 'NS'
  }

  private signalGroupDemand(signal: SignalState, group: SignalGroup): SignalGroupDemand {
    const approaching = this.vehicles.filter((vehicle) => {
      const road = vehicle.route[vehicle.routeIndex]
      return vehicle.state !== 'ARRIVED'
        && road?.toNode === signal.nodeId
        && road.signalGroup === group
        && road.lengthMeters - vehicle.distance <= SIGNAL_TIMING.adaptiveApproachLookaheadMeters
    })
    const queue = approaching.filter((vehicle) => vehicle.speed < 1.2
      && (vehicle.route[vehicle.routeIndex]?.lengthMeters ?? 0) - vehicle.distance < 80).length
    const totalWaitingSeconds = approaching.reduce((total, vehicle) => total + vehicle.waiting, 0)
    const averageWaitingSeconds = approaching.length ? totalWaitingSeconds / approaching.length : 0
    const oldestWaitingSeconds = approaching.reduce((oldest, vehicle) => Math.max(oldest, vehicle.waiting), 0)
    const timeSinceLastServedSeconds = signal.timeSinceLastServed[group]
    const score = queue * SIGNAL_TIMING.adaptiveQueueWeight
      + approaching.length * SIGNAL_TIMING.adaptiveApproachingWeight
      + averageWaitingSeconds * SIGNAL_TIMING.adaptiveAverageWaitWeight
      + oldestWaitingSeconds * SIGNAL_TIMING.adaptiveOldestWaitWeight
      + totalWaitingSeconds * SIGNAL_TIMING.adaptiveTotalWaitWeight
      + Math.min(SIGNAL_TIMING.adaptiveStarvationSeconds, timeSinceLastServedSeconds) * 0.1
    return { queue, approaching: approaching.length, totalWaitingSeconds, averageWaitingSeconds, oldestWaitingSeconds, score }
  }

  private recordDecision(signal: SignalState): void {
    const current = this.signalGroupDemand(signal, signal.group)
    const groupName = signal.group === 'NS' ? 'N/S' : 'E/W'
    this.decision = `${groupName} GREEN ${signal.extensionSeconds > 0 ? 'EXTENDED' : 'PRIORITIZED'}`
    this.decisionReason = signal.decisionReason || (current.queue > 0 ? 'MEASURED QUEUE AND WAITING DEMAND' : 'MEASURED APPROACH DEMAND')
    this.extensionSeconds = signal.extensionSeconds
  }

  private signalAllowsEntry(signal: SignalState | undefined, road: DirectedRoad, remaining: number): boolean {
    if (!signal) return true
    // Keep the priority approach green for vehicles already queued ahead of
    // the ambulance; otherwise it would reserve the junction while blocked.
    if (signal.priorityActive) return signal.prioritySide === road.approachSide
    if (signal.stage === 'GREEN' && signal.group === road.signalGroup) return true
    const distanceToStopLine = remaining - SIGNAL_TIMING.stopLineMeters
    return signal.stage === 'YELLOW'
      && signal.group === road.signalGroup
      && distanceToStopLine <= YELLOW_COMMIT_DISTANCE_METERS
  }

  private nextLaneFor(vehicle: SimVehicle, nextRoad: DirectedRoad): number {
    return Math.min(vehicle.lane, lanesOnRoad(nextRoad) - 1)
  }

  private canMergeOntoNextRoad(vehicle: SimVehicle): boolean {
    const nextRoad = vehicle.route[vehicle.routeIndex + 1]
    if (!nextRoad) return true
    const nextLane = this.nextLaneFor(vehicle, nextRoad)
    const profile = vehicleProfile(vehicle.type)
    return this.vehicles.every((other) => {
      if (other === vehicle || other.lane !== nextLane) return true
      const otherRoad = other.route[other.routeIndex]
      if (otherRoad?.id !== nextRoad.id) return true
      const otherProfile = vehicleProfile(other.type)
      const required = (profile.length + otherProfile.length) / 2
        + Math.max(profile.minimumGap, otherProfile.minimumGap)
        + Math.max(other.speed, 1) * profile.reactionSeconds
      return other.distance >= required
    })
  }

  private movementFor(vehicle: SimVehicle, road: DirectedRoad): string {
    const nextRoad = vehicle.route[vehicle.routeIndex + 1]
    if (!nextRoad) return `${road.approachSide}→DESTINATION`
    return `${road.approachSide}→${approachSide(nextRoad.coordinates[0], nextRoad.coordinates[1])}`
  }

  private releaseClearedJunctions(): void {
    for (const junction of this.junctions.values()) {
      if (junction.reservedBy === null) continue
      const vehicle = this.vehicles.find((item) => item.id === junction.reservedBy)
      const hasCleared = !vehicle
        || vehicle.state === 'ARRIVED'
        || (junction.reservedRouteIndex !== null
          && vehicle.routeIndex > junction.reservedRouteIndex
          && vehicle.turnCurve === null
          && vehicle.distance >= INTERSECTION_CLEARANCE_DISTANCE_METERS)
      if (!hasCleared) continue
      if (vehicle?.reservedIntersectionId === junction.nodeId) {
        vehicle.reservedIntersectionId = null
        vehicle.reservedRouteIndex = null
      }
      junction.reservedBy = null
      junction.reservedRouteIndex = null
      junction.movement = null
    }
  }

  /** A downstream-blocked lane leader prevents a following vehicle entering. */
  private hasBlockingSameLaneLeader(vehicle: SimVehicle, road: DirectedRoad): boolean {
    const leader = this.vehicles
      .filter((other) => other !== vehicle
        && other.state !== 'ARRIVED'
        && other.lane === vehicle.lane
        && other.route[other.routeIndex]?.id === road.id
        && other.distance > vehicle.distance + 0.01)
      .sort((left, right) => left.distance - right.distance)[0]
    if (!leader) return false
    // A queued/manual hold at the front of the lane must not be bypassed by
    // reserving the junction from behind. If the leader can merge, the normal
    // closest-first reservation ordering serves it before this vehicle.
    return leader.manuallyPaused || !this.canMergeOntoNextRoad(leader)
  }

  private reserveApproachingVehicles(): void {
    for (const junction of this.junctions.values()) {
      if (junction.reservedBy !== null) continue
      const candidates = this.vehicles.flatMap((vehicle) => {
        const road = vehicle.route[vehicle.routeIndex]
        if (!road || road.toNode !== junction.nodeId) return []
        const remaining = road.lengthMeters - vehicle.distance
        if (remaining > INTERSECTION_ENTRY_DISTANCE_METERS) return []
        // A following vehicle must not reserve while its lane leader cannot
        // merge into downstream space, or the leader can be trapped at red.
        if (this.hasBlockingSameLaneLeader(vehicle, road)) return []
        if (!this.signalAllowsEntry(this.signalForNode(junction.nodeId), road, remaining)) return []
        if (!this.canMergeOntoNextRoad(vehicle)) return []
        return [{ vehicle, road, remaining }]
      })
      candidates.sort((left, right) => {
        const leftEmergency = left.vehicle.isEmergency && this.signalForNode(junction.nodeId)?.prioritySide === left.road.approachSide ? 1 : 0
        const rightEmergency = right.vehicle.isEmergency && this.signalForNode(junction.nodeId)?.prioritySide === right.road.approachSide ? 1 : 0
        // The closest vehicle reaches the stop line first. Do not let the
        // ambulance reserve a junction behind a queued vehicle in its lane.
        return left.remaining - right.remaining
          || rightEmergency - leftEmergency
          || right.vehicle.waiting - left.vehicle.waiting
          || left.vehicle.id - right.vehicle.id
      })
      const selected = candidates[0]
      if (!selected) continue
      junction.reservedBy = selected.vehicle.id
      junction.reservedRouteIndex = selected.vehicle.routeIndex
      junction.movement = this.movementFor(selected.vehicle, selected.road)
      selected.vehicle.reservedIntersectionId = junction.nodeId
      selected.vehicle.reservedRouteIndex = selected.vehicle.routeIndex
    }
  }

  private vehiclePose(vehicle: SimVehicle, distance = vehicle.distance): { point: GeoPoint; forward: { east: number; north: number } } | null {
    const road = vehicle.route[vehicle.routeIndex]
    if (!road) return null
    const boundedDistance = Math.max(0, Math.min(road.lengthMeters, distance))
    const pointOnRoad = demoPathPoint(road.coordinates, boundedDistance)
    const from = demoPathPoint(road.coordinates, Math.max(0, boundedDistance - 1))
    const target = demoPathPoint(road.coordinates, Math.min(road.lengthMeters, boundedDistance + 1))
    const onTurn = vehicle.turnCurve !== null && boundedDistance < vehicle.turnCurve.lengthMeters
    const point = onTurn
      ? pointOnTurnCurve(vehicle.turnCurve!, boundedDistance)
      : offsetLane(pointOnRoad, from, target, vehicle.lane, lanesOnRoad(road), road)
    const directionTarget = onTurn
      ? pointOnTurnCurve(vehicle.turnCurve!, Math.min(vehicle.turnCurve!.lengthMeters, boundedDistance + 1))
      : offsetLane(target, from, target, vehicle.lane, lanesOnRoad(road), road)
    const forward = metersBetween(point, directionTarget) > 0.05
      ? headingMeters(point, directionTarget)
      : headingMeters(from, point)
    return { point, forward }
  }

  private wouldOverlap(vehicle: SimVehicle, nextDistance: number): boolean {
    const pose = this.vehiclePose(vehicle, nextDistance)
    if (!pose) return false
    const profile = vehicleProfile(vehicle.type)
    const halfLength = profile.length / 2
    const halfWidth = profile.width / 2
    for (const other of this.vehicles) {
      if (other === vehicle) continue
      const otherPose = this.vehiclePose(other)
      if (!otherPose) continue
      const otherProfile = vehicleProfile(other.type)
      const deltaEast = (otherPose.point.longitude - pose.point.longitude) * 111_320 * Math.cos(pose.point.latitude * Math.PI / 180)
      const deltaNorth = (otherPose.point.latitude - pose.point.latitude) * 110_540
      const right = { east: pose.forward.north, north: -pose.forward.east }
      const otherRight = { east: otherPose.forward.north, north: -otherPose.forward.east }
      const axes = [pose.forward, right, otherPose.forward, otherRight]
      let separated = false
      for (const axis of axes) {
        const distance = Math.abs(deltaEast * axis.east + deltaNorth * axis.north)
        const leftRadius = halfLength * Math.abs(pose.forward.east * axis.east + pose.forward.north * axis.north)
          + halfWidth * Math.abs(right.east * axis.east + right.north * axis.north)
        const rightRadius = (otherProfile.length / 2) * Math.abs(otherPose.forward.east * axis.east + otherPose.forward.north * axis.north)
          + (otherProfile.width / 2) * Math.abs(otherRight.east * axis.east + otherRight.north * axis.north)
        if (distance >= leftRadius + rightRadius + 0.08) { separated = true; break }
      }
      if (!separated) return true
    }
    return false
  }

  private moveVehicles(elapsed: number): void {
    this.releaseClearedJunctions()
    this.reserveApproachingVehicles()
    const orderedVehicles = [...this.vehicles].sort((left, right) => {
      const leftRoad = left.route[left.routeIndex]?.id ?? ''
      const rightRoad = right.route[right.routeIndex]?.id ?? ''
      return leftRoad.localeCompare(rightRoad) || left.lane - right.lane || right.distance - left.distance
    })
    for (const vehicle of orderedVehicles) {
      if (!this.vehicles.includes(vehicle)) continue
      // Completed vehicles stay parked at their destination and must not be
      // advanced or completed a second time on later simulation ticks.
      if (vehicle.state === 'ARRIVED') continue
      if (vehicle.manuallyPaused) continue
      const road = vehicle.route[vehicle.routeIndex]
      if (!road) continue
      const remaining = road.lengthMeters - vehicle.distance
      const signal = this.signalForNode(road.toNode)
      const junction = this.junctions.get(road.toNode)
      const hasReservation = junction?.reservedBy === vehicle.id
      const isEmergency = vehicle.isEmergency
      // Finish a reserved junction crossing even if the phase ends during it.
      const signalPermits = hasReservation || this.signalAllowsEntry(signal, road, remaining)
      let stopDistance = Number.POSITIVE_INFINITY
      const junctionPermits = !junction || hasReservation
      if (!signalPermits || !junctionPermits) stopDistance = Math.max(0, remaining - SIGNAL_TIMING.stopLineMeters)
      let maximumDistance = !signalPermits || !junctionPermits
        ? Math.max(vehicle.distance, road.lengthMeters - SIGNAL_TIMING.stopLineMeters)
        : road.lengthMeters - 0.5

      const sameLane = this.vehicles
        .filter((candidate) => candidate !== vehicle
          && candidate.lane === vehicle.lane
          && candidate.route[candidate.routeIndex]?.id === road.id
          && candidate.distance > vehicle.distance)
        .sort((left, right) => left.distance - right.distance)
      const ahead = sameLane[0]
      if (ahead) {
        const profile = vehicleProfile(vehicle.type)
        const leaderProfile = vehicleProfile(ahead.type)
        const desiredGap = Math.max(profile.minimumGap, leaderProfile.minimumGap) + vehicle.speed * profile.reactionSeconds
        const bodyClearance = (profile.length + leaderProfile.length) / 2
        const gapToLeader = Math.max(0, ahead.distance - vehicle.distance - bodyClearance - desiredGap)
        stopDistance = Math.min(stopDistance, gapToLeader)
        // A negative safe gap means hold position, never move the follower back
        // along the road to satisfy a cap behind its current position.
        maximumDistance = Math.min(maximumDistance, Math.max(vehicle.distance, vehicle.distance + gapToLeader))
      }

      const profile = vehicleProfile(vehicle.type)
      const scenarioFactor = SCENARIO_TRAFFIC[this.activeScenario].speedFactor
      const weatherSpeedFactor = this.weather === 'RAIN' ? 0.68 : this.weather === 'CLOUDY' ? 0.9 : 1
      const weatherBrakingFactor = this.weather === 'RAIN' ? 0.62 : this.weather === 'CLOUDY' ? 0.86 : 1
      const demoSpeedTarget = vehicle.demoViolation?.type === 'OVER_SPEEDING'
        ? (vehicle.demoViolation.targetSpeedKmh ?? 0) / 3.6
        : null
      // The two declared demo vehicles receive a real, bounded speed target;
      // safe-distance braking and intersection handling below still apply.
      const roadSpeed = demoSpeedTarget ?? Math.min(road.speedLimit, profile.maxSpeed) * scenarioFactor * weatherSpeedFactor * vehicle.speedControl
      const safeSpeed = Number.isFinite(stopDistance) ? Math.sqrt(Math.max(0, 2 * profile.braking * weatherBrakingFactor * stopDistance)) : roadSpeed
      const targetSpeed = Math.min(roadSpeed, safeSpeed)
      const oldSpeed = vehicle.speed
      const acceleration = targetSpeed < oldSpeed
        ? profile.braking * weatherBrakingFactor
        : vehicle.demoViolation?.type === 'OVER_SPEEDING'
          ? Math.max(profile.acceleration, 4.5)
          : profile.acceleration
      vehicle.targetSpeed = targetSpeed
      vehicle.braking = targetSpeed < oldSpeed - 0.12
      vehicle.speed += Math.max(-acceleration * elapsed, Math.min(acceleration * elapsed, targetSpeed - vehicle.speed))
      let nextDistance = Math.max(vehicle.distance, Math.min(maximumDistance, vehicle.distance + vehicle.speed * elapsed))
      const clearingReservedTurn = vehicle.reservedIntersectionId !== null
        && vehicle.reservedRouteIndex !== null
        && vehicle.routeIndex > vehicle.reservedRouteIndex
        && vehicle.turnCurve !== null
        && this.junctions.get(vehicle.reservedIntersectionId)?.reservedBy === vehicle.id
      // The junction reservation already excludes conflicting movements while
      // the vehicle clears its turn. The generic oriented-box check also sees
      // vehicles waiting behind the stop line and can freeze a legitimate turn
      // at its first pixel, holding the reservation forever and gridlocking the
      // rest of the intersection. Merge spacing is still checked before entry.
      if (!clearingReservedTurn && this.wouldOverlap(vehicle, nextDistance)) {
        vehicle.speed = 0
        vehicle.targetSpeed = 0
        vehicle.braking = true
        nextDistance = vehicle.distance
      }
      // A 50 ms tick adds less than 0.12 m/s during normal acceleration. Only
      // clamp a vehicle to a true stop when its target speed is also near zero;
      // otherwise this threshold would erase every launch step indefinitely.
      if (vehicle.speed < 0.12 && targetSpeed < 0.12) {
        vehicle.speed = 0
        vehicle.waiting += elapsed
        vehicle.state = ahead ? 'QUEUED' : 'STOPPED'
      } else {
        // This is the current stop/wait duration, not lifetime delay. Clear it
        // once the vehicle has actually left its queue so recovery metrics can
        // reflect served traffic instead of stale waiting history.
        if (vehicle.speed >= 1.2) vehicle.waiting = 0
        vehicle.state = vehicle.turnSeconds > 0 || vehicle.turnCurve !== null ? 'TURNING'
          : vehicle.braking ? 'SLOWING' : isEmergency ? 'EMERGENCY' : 'MOVING'
      }
      vehicle.distance = nextDistance
      vehicle.turnSeconds = Math.max(0, vehicle.turnSeconds - elapsed)
      if (vehicle.turnCurve && vehicle.distance >= vehicle.turnCurve.lengthMeters) vehicle.turnCurve = null

      if (vehicle.distance >= road.lengthMeters - 1) {
        const next = vehicle.route[vehicle.routeIndex + 1]
        if (!next) {
          if (vehicle.demoViolation?.loopWhileEnabled) {
            // The loop route returns to this exact node, so resetting its
            // segment index does not teleport the vehicle or change its ID.
            vehicle.routeIndex = 0
            vehicle.distance = 0
            vehicle.turnCurve = null
            vehicle.waiting = 0
            continue
          }
          this.completeVehicle(vehicle)
          continue
        }
        this.roadCrossings.push({ roadId: next.road.roadId, simulatedSeconds: this.simulatedSeconds })
        const previousHeading = road.coordinates.slice(-2)
        const following = next
        const nextHeading = following?.coordinates.slice(0, 2) ?? []
        let turned = false
        if (nextHeading.length === 2 && previousHeading.length === 2) {
          const before = approachSide(previousHeading[0], previousHeading[1])
          const after = approachSide(nextHeading[0], nextHeading[1])
          turned = before !== after
          if (turned) vehicle.turnSeconds = 0.9
        }
        const nextLane = this.nextLaneFor(vehicle, following)
        vehicle.turnCurve = turned ? createTurnCurve(road, following, vehicle.lane, nextLane) : null
        vehicle.routeIndex += 1
        vehicle.distance = Math.max(0, vehicle.distance - road.lengthMeters)
        vehicle.lane = nextLane
      }
    }
  }

  private releaseReservationFor(vehicle: SimVehicle): void {
    if (!vehicle.reservedIntersectionId) return
    const junction = this.junctions.get(vehicle.reservedIntersectionId)
    if (junction?.reservedBy === vehicle.id) {
      junction.reservedBy = null
      junction.reservedRouteIndex = null
      junction.movement = null
    }
    vehicle.reservedIntersectionId = null
    vehicle.reservedRouteIndex = null
  }

  private completeVehicle(vehicle: SimVehicle): void {
    if (vehicle.state === 'ARRIVED') return
    const isAmbulance = vehicle.id === this.ambulanceId
    if (isAmbulance) {
      const finalRoad = vehicle.route[vehicle.route.length - 1]
      const finalPosition = finalRoad
        ? demoPathPoint(finalRoad.coordinates, finalRoad.lengthMeters)
        : null
      if (vehicle.destinationNode !== this.network.hospital.nodeId
        || !finalPosition
        || metersBetween(finalPosition, this.network.hospital.position) > 8) {
        vehicle.state = 'EMERGENCY'
        vehicle.speed = 0
        vehicle.targetSpeed = 0
        this.event('Ambulance reached the end of its route before the hospital entrance', 'warning', 'hospital-arrival-mismatch-' + vehicle.id)
        return
      }
    }
    vehicle.state = 'ARRIVED'
    this.vehiclesCompleted += 1
    vehicle.speed = 0
    vehicle.targetSpeed = 0
    vehicle.braking = false
    this.releaseReservationFor(vehicle)
    // Keep the arrived emergency vehicle parked at its destination so the
    // rendered scene shows a stopped ambulance instead of removing it.
    if (!isAmbulance) {
      const index = this.vehicles.findIndex((item) => item.id === vehicle.id)
      if (index >= 0) this.vehicles.splice(index, 1)
    }
    if (isAmbulance) {
      this.ambulanceId = null
      this.emergencyStatus = 'ARRIVED'
      this.ambulanceArrivedAt = this.simulatedSeconds
      if (this.ambulanceMission?.vehicleId === vehicle.id) this.ambulanceMission.arrivedAtSeconds = this.simulatedSeconds
      this.activeScenario = 'NORMAL'
      for (const signal of this.intersections) {
        signal.prioritySide = null
        signal.prepared = false
      }
      this.event('AMBULANCE ARRIVED · SIMULATED HOSPITAL · CORRIDOR CLEARING', 'priority', `ambulance-arrived-${vehicle.id}`)
    }
  }

  private updateEmergencyCorridor(): void {
    const ambulance = this.vehicles.find((vehicle) => vehicle.id === this.ambulanceId)
    if (!ambulance) {
      if (this.emergencyStatus === 'ARRIVED'
        && this.ambulanceArrivedAt !== null
        && this.simulatedSeconds - this.ambulanceArrivedAt >= 3) {
        this.emergencyStatus = 'CLEARING'
        this.event('Hospital arrival confirmed · releasing emergency signal priority', 'priority', `ambulance-clear-${this.nextId - 1}`)
      }
      if (this.emergencyStatus === 'CLEARING'
        && this.intersections.every((signal) => !signal.prioritySide && !signal.priorityActive && !signal.priorityClearing)) {
        this.emergencyStatus = 'INACTIVE'
        this.corridorIntersectionIds = []
        this.corridorRoadIds = []
        this.ambulanceDestinationNode = null
        this.ambulanceArrivedAt = null
        for (const signal of this.intersections) signal.prepared = false
        this.event('Emergency corridor cleared · adaptive control resumed', 'info', 'corridor-cleared')
        this.event('EMERGENCY COMPLETE · ' + this.network.hospital.name.toUpperCase(), 'priority', 'emergency-complete')
      }
      return
    }
    this.emergencyStatus = 'ACTIVE'
    const upcoming: Array<{ signal: SignalState; road: DirectedRoad; distance: number }> = []
    let cumulative = ambulance.route[ambulance.routeIndex]?.lengthMeters - ambulance.distance || 0
    for (let index = ambulance.routeIndex; index < ambulance.route.length && upcoming.length < 3; index += 1) {
      const road = ambulance.route[index]
      const signal = this.signalForNode(road.toNode)
      if (signal && !upcoming.some((item) => item.signal.id === signal.id)) upcoming.push({ signal, road, distance: cumulative })
      cumulative += road.lengthMeters
    }
    this.corridorIntersectionIds = upcoming.map((item) => item.signal.id)
    this.corridorRoadIds = [...new Set(ambulance.route.map((road) => road.road.roadId))]
    for (const signal of this.intersections) { signal.prepared = false; signal.prioritySide = null }
    upcoming.forEach(({ signal, road, distance }, index) => {
      signal.prepared = distance < 150
      // Preempt the next signal early enough for queued traffic ahead of the
      // ambulance to receive green and clear its route segment safely.
      if (index === 0 && distance < EMERGENCY_PRIORITY_LOOKAHEAD_METERS) {
        signal.prioritySide = road.approachSide
        this.event(`Ambulance approaching ${signal.id} · safe signal transition started`, 'priority', `approach-${this.ambulanceId}-${signal.id}`)
      }
    })
  }

  private activateAmbulance(): void {
    if (this.ambulanceId || this.emergencyStatus !== 'INACTIVE') {
      this.event('Ambulance mission or corridor clearance is already active', 'priority', `ambulance-active-${this.simulatedSeconds.toFixed(0)}`)
      return
    }
    // A new manually triggered mission replaces the previous parked demo ambulance.
    for (let index = this.vehicles.length - 1; index >= 0; index -= 1) {
      if (this.vehicles[index].type === 'ambulance' && this.vehicles[index].state === 'ARRIVED') this.vehicles.splice(index, 1)
    }
    this.setSignalMode('ADAPTIVE')
    const routePlan = this.findEmergencyRoute()
    if (!routePlan) {
      this.event('No safe route through three signals to a hospital destination is available', 'warning')
      return
    }
    const [first, ...rest] = routePlan.roads
    const ambulance = this.addVehicle(first, rest, routePlan.spawn.distance, 'ambulance', routePlan.spawn.lane)
    ambulance.speed = Math.min(4, first.speedLimit)
    this.ambulanceId = ambulance.id
    this.ambulanceDestinationNode = routePlan.destinationNode
    this.ambulanceArrivedAt = null
    this.ambulanceMission = {
      vehicleId: ambulance.id,
      startedAtSeconds: this.simulatedSeconds,
      arrivedAtSeconds: null,
      routeDistanceMeters: routePlan.roads.reduce((total, road) => total + road.lengthMeters, 0),
      routeRoadIds: routePlan.roads.map((road) => road.road.roadId),
    }
    this.emergencyStatus = 'ACTIVE'
    this.corridorRoadIds = [...new Set(routePlan.roads.map((road) => road.road.roadId))]
    this.event('AMBULANCE DETECTED · finite hospital route assigned', 'priority', `ambulance-spawned-${ambulance.id}`)
  }

  private findEmergencyRoute(): { roads: DirectedRoad[]; destinationNode: string; spawn: { distance: number; lane: number } } | null {
    const signalIds = this.intersections.map((signal) => signal.nodeId)
    if (signalIds.length < 3) return null
    const signalSet = new Set(signalIds)
    const terminals = [...this.network.nodes.values()]
      .filter((node) => node.id === this.network.hospital.nodeId && !signalSet.has(node.id) && node.edgeIds.length <= 2)
      .map((node) => node.id)
    const entriesBySignal = new Map(signalIds.map((id) => [id, this.roads.filter((road) => road.toNode === id
      && !signalSet.has(road.fromNode) && road.lengthMeters >= 60)]))
    let best: { roads: DirectedRoad[]; destinationNode: string; spawn: { distance: number; lane: number }; length: number } | null = null

    for (const first of signalIds) for (const second of signalIds) {
      if (second === first) continue
      const forbiddenA = new Set(signalIds.filter((id) => id !== second))
      const pathA = shortestRoute(first, second, this.roads, forbiddenA)
      if (!pathA?.length) continue
      for (const third of signalIds) {
        if (third === first || third === second) continue
        const usedAfterA = new Set<string>([first, ...pathA.map((road) => road.toNode)])
        const forbiddenB = new Set([...signalIds.filter((id) => id !== third), ...usedAfterA])
        const pathB = shortestRoute(second, third, this.roads, forbiddenB)
        if (!pathB?.length) continue
        const usedAfterB = new Set<string>([...usedAfterA, ...pathB.map((road) => road.toNode)])
        const forbiddenC = new Set([...signalIds, ...usedAfterB])
        for (const destinationNode of terminals) {
          const hospitalApproaches = this.roads.filter((road) => road.toNode === destinationNode
            && road.road.roadId === this.network.hospital.roadId)
          for (const hospitalApproach of hospitalApproaches) {
            if (hospitalApproach.fromNode !== third && forbiddenC.has(hospitalApproach.fromNode)) continue
            const pathToEntrance = shortestRoute(third, hospitalApproach.fromNode, this.roads, forbiddenC)
            if (!pathToEntrance) continue
            const pathC = [...pathToEntrance, hospitalApproach]
            for (const entry of entriesBySignal.get(first) ?? []) {
              const roads = [entry, ...pathA, ...pathB, ...pathC]
              const spawn = this.findSafeSpawnPosition(entry, 'ambulance', Math.max(0, entry.lengthMeters - 55))
              if (!spawn) continue
              const length = roads.reduce((total, road) => total + road.lengthMeters, 0)
              if (!best || length < best.length) best = { roads, destinationNode, spawn, length }
            }
          }
        }
      }
    }
    return best ? { roads: best.roads, destinationNode: best.destinationNode, spawn: best.spawn } : null
  }

  private signalForNode(nodeId: string): SignalState | undefined {
    return this.intersections.find((signal) => signal.nodeId === nodeId)
  }

  private isSignalNode(nodeId: string): boolean { return Boolean(this.signalForNode(nodeId)) }

  private recordModeMetrics(elapsed: number): void {
    if (this.signalMode === 'MANUAL') return
    const active = this.vehicles.filter((vehicle) => vehicle.state !== 'ARRIVED')
    const queued = this.intersectionQueueCount()
    const averageWait = active.length ? active.reduce((sum, vehicle) => sum + vehicle.waiting, 0) / active.length : 0
    const bucket = this.metricsAccumulator[this.signalMode]
    bucket.wait += averageWait * elapsed
    bucket.queue += queued * elapsed
    bucket.time += elapsed
    bucket.maximumQueue = Math.max(bucket.maximumQueue, queued)
    const vehiclesCompleted = this.vehiclesCompleted - bucket.completedAtStart
    this.resultCache[this.signalMode] = {
      averageWait: bucket.time > 0 ? bucket.wait / bucket.time : null,
      queue: bucket.time > 0 ? bucket.queue / bucket.time : null,
      flowRatePerMinute: this.roadCrossings.filter((crossing) => crossing.simulatedSeconds >= this.simulatedSeconds - 60).length,
      vehiclesCompleted,
      throughputPerMinute: bucket.time > 0 ? vehiclesCompleted * 60 / bucket.time : 0,
      maximumQueue: bucket.maximumQueue,
    }
  }

  private detectQueueEvents(): void {
    const totalQueue = this.intersectionQueueCount()
    if (totalQueue >= 8) this.event('High intersection queue detected', 'warning', 'high-queue')
    if (totalQueue > 1 && ['UNBALANCED', 'UNBALANCED_NS', 'UNBALANCED_EW'].includes(this.activeScenario)) {
      const side = this.activeScenario === 'UNBALANCED_NS' ? 'North' : 'East'
      this.event(`${side} queue growing · adaptive demand analysis active`, 'warning', `${side.toLowerCase()}-queue`)
    }
  }

  private measureRecoveryMetrics(): RecoveryMetrics {
    const active = this.vehicles.filter((vehicle) => vehicle.state !== 'ARRIVED')
    const queue = this.intersectionQueueCount()
    const waiting = active.filter((vehicle) => vehicle.state === 'QUEUED' || vehicle.state === 'STOPPED').length
    const averageWaitSeconds = active.length ? active.reduce((sum, vehicle) => sum + vehicle.waiting, 0) / active.length : 0
    const averageSpeedKmh = active.length ? active.reduce((sum, vehicle) => sum + vehicle.speed * 3.6, 0) / active.length : 0
    const capacity = Math.max(1, this.network.roads.length * DEMO_VEHICLES_PER_ROAD_DENSITY)
    const occupancy = Math.min(1, active.length / capacity)
    const queuedShare = active.length ? waiting / active.length : 0
    const speedLimitKmh = this.roads.length
      ? this.roads.reduce((total, road) => total + road.speedLimit * 3.6, 0) / this.roads.length
      : 40
    const speedPressure = Math.max(0, 1 - averageSpeedKmh / Math.max(1, speedLimitKmh))
    const waitPressure = Math.min(1, averageWaitSeconds / SIGNAL_TIMING.maxWaitSeconds)
    return {
      queue,
      averageWaitSeconds,
      averageSpeedKmh,
      density: Math.min(1, occupancy * 0.68 + queuedShare * 0.18 + speedPressure * 0.08 + waitPressure * 0.06),
      flowRatePerMinute: this.roadCrossings.filter((crossing) => crossing.simulatedSeconds >= this.simulatedSeconds - 60).length,
      vehiclesCompleted: this.vehiclesCompleted,
    }
  }

  /** Number of stopped/queued vehicles approaching the configured signals. */
  private intersectionQueueCount(): number {
    return this.intersections.reduce((total, signal) => {
      const demand = this.demandAtSignal(signal)
      return total + APPROACHES.reduce((sum, side) => sum + demand[side].queue, 0)
    }, 0)
  }

  private beginAdaptiveRecovery(): void {
    if (this.recoveryActive || this.signalMode !== 'ADAPTIVE') return
    const current = this.measureRecoveryMetrics()
    this.recoveryBaseline = this.congestionBaseline ?? current
    this.recoveryPeak = this.congestionPeak ?? current
    this.recoveryActive = true
    this.recoveryPending = false
    this.recoveryDischargeReported = false
    this.recoveryImprovementReported = false
    this.recoveryCompletedAtStart = this.vehiclesCompleted
    this.recoveryCohortVehicleIds = new Set(this.vehicles
      .filter((vehicle) => vehicle.state !== 'ARRIVED')
      .map((vehicle) => vehicle.id))
    this.event(`ADAPTIVE RECOVERY STARTED · observed queue ${this.recoveryPeak.queue}`, 'info', `recovery-start-${this.simulatedSeconds.toFixed(1)}`)
  }

  private updateAdaptiveRecovery(): void {
    const current = this.measureRecoveryMetrics()
    if (this.activeScenario === 'CONGESTION') {
      const peak = this.congestionPeak
      if (!peak || current.queue > peak.queue
        || (current.queue === peak.queue && current.averageWaitSeconds > peak.averageWaitSeconds)) {
        this.congestionPeak = current
      }
      return
    }
    if (!this.recoveryActive || this.signalMode !== 'ADAPTIVE' || !this.recoveryPeak || !this.recoveryBaseline) return

    // Demand can still be moving from upstream approaches into the queue after
    // arrivals return to normal. Track that measured transient high-water mark
    // so discharge is compared with the actual peak, not an earlier snapshot.
    if (current.queue > this.recoveryPeak.queue
      || (current.queue === this.recoveryPeak.queue && current.averageWaitSeconds > this.recoveryPeak.averageWaitSeconds)) {
      this.recoveryPeak = current
      this.recoveryDischargeReported = false
      this.recoveryImprovementReported = false
    }

    if (!this.recoveryDischargeReported && current.queue < this.recoveryPeak.queue) {
      this.recoveryDischargeReported = true
      this.event(`QUEUE DISCHARGE DETECTED · ${this.recoveryPeak.queue} → ${current.queue} queued vehicles`, 'info', `queue-discharge-${this.simulatedSeconds.toFixed(1)}`)
    }
    if (!this.recoveryImprovementReported
      && current.queue < this.recoveryPeak.queue
      && this.vehiclesCompleted > this.recoveryCompletedAtStart) {
      this.recoveryImprovementReported = true
      this.event(`CONGESTION RECOVERY · signal queue fell and ${this.vehiclesCompleted - this.recoveryCompletedAtStart} vehicles completed routes`, 'info', `congestion-recovery-${this.simulatedSeconds.toFixed(1)}`)
    }
    if (current.queue <= this.recoveryBaseline.queue
      && current.averageSpeedKmh >= this.recoveryBaseline.averageSpeedKmh
      && current.density <= this.recoveryBaseline.density) {
      this.recoveryActive = false
      this.recoveryPending = false
      this.event('TRAFFIC FLOW RESTORED · traffic returned to its measured pre-congestion baseline', 'info', `traffic-restored-${this.simulatedSeconds.toFixed(1)}`)
    }
  }

  private event(message: string, kind: SimulationEvent['kind'], key = `${message}-${this.events.length}`): void {
    if (this.emitted.has(key)) return
    this.emitted.add(key)
    this.events.unshift({ id: this.nextEventId++, timestamp: new Date().toISOString(), message, kind })
    if (this.events.length > 24) this.events.length = 24
  }

  getSnapshot(): SimulationSnapshot {
    const demoRegistrationByVehicleId = new Map<number, string>()
    if (this.demoViolationsEnabled) {
      for (const [type, ids] of Object.entries(this.demoViolationVehicleIds) as Array<[DemoViolationType, number[]]>) {
        ids.forEach((id, index) => {
          const registration = DEMO_VIOLATION_REGISTRATIONS[type][index]
          if (registration) demoRegistrationByVehicleId.set(id, registration)
        })
      }
    }
    const vehicles: MapVehicle[] = this.vehicles.map((vehicle) => {
      const edge = vehicle.route[vehicle.routeIndex]
      if (!edge) return null
      const pointOnRoad = demoPathPoint(edge.coordinates, vehicle.distance)
      const headingTargetDistance = Math.min(edge.lengthMeters, vehicle.distance + Math.max(1, vehicle.speed * 0.15))
      const from = demoPathPoint(edge.coordinates, Math.max(0, vehicle.distance - 1))
      const target = demoPathPoint(edge.coordinates, headingTargetDistance)
      const onTurn = vehicle.turnCurve !== null && vehicle.distance < vehicle.turnCurve.lengthMeters
      const point = onTurn
        ? pointOnTurnCurve(vehicle.turnCurve!, vehicle.distance)
        : offsetLane(pointOnRoad, from, target, vehicle.lane, lanesOnRoad(edge), edge)
      const directionTarget = onTurn
        ? pointOnTurnCurve(vehicle.turnCurve!, Math.min(vehicle.turnCurve!.lengthMeters, vehicle.distance + 1.1))
        : offsetLane(target, from, target, vehicle.lane, lanesOnRoad(edge), edge)
      const dLon = (directionTarget.longitude - point.longitude) * Math.cos(point.latitude * Math.PI / 180)
      const dLat = directionTarget.latitude - point.latitude
      const direction = Math.abs(dLon) > Math.abs(dLat) ? dLon >= 0 ? 'east' : 'west' : dLat >= 0 ? 'north' : 'south'
      const speedKmh = vehicle.speed * 3.6
      const assignment = vehicle.demoViolation
      const expectedDirection = assignment?.expectedDirectionByRoadId[edge.id]
        ?? assignment?.expectedDirection
        ?? direction
      const activeViolation: DemoViolationType | null = assignment?.type === 'OVER_SPEEDING'
        && assignment.speedLimitKmh !== null && speedKmh > assignment.speedLimitKmh
        ? 'OVER_SPEEDING'
        : assignment?.type === 'WRONG_WAY' && expectedDirection
          && oppositeDirection(direction, expectedDirection)
          ? 'WRONG_WAY'
          : assignment?.type === 'WRONG_LANE' && assignment.expectedLane !== null
            && vehicle.lane !== assignment.expectedLane
            ? 'WRONG_LANE'
            : null
      if (assignment) assignment.violationTimestamp = activeViolation
        ? assignment.violationTimestamp ?? new Date().toISOString()
        : null
      const speedLimitKmh = assignment?.speedLimitKmh ?? edge.speedLimit * 3.6
      const violationSeverity: MapVehicle['violationSeverity'] = activeViolation === 'OVER_SPEEDING'
        ? speedKmh - speedLimitKmh >= 25 ? 'CRITICAL' : speedKmh - speedLimitKmh >= 15 ? 'HIGH' : speedKmh - speedLimitKmh >= 8 ? 'MEDIUM' : 'LOW'
        : activeViolation === 'WRONG_WAY' ? 'HIGH' : activeViolation === 'WRONG_LANE' ? 'MEDIUM' : null
      if (!vehicle.trail.length || metersBetween(vehicle.trail[vehicle.trail.length - 1], point) > 3) {
        vehicle.trail.push(point)
        if (vehicle.trail.length > MAX_TRAIL_POINTS) vehicle.trail.shift()
      }
      return {
        id: `sim-${vehicle.id}`,
        cameraId: 0,
        trackId: vehicle.id,
        vehicleType: vehicle.type,
        registrationNumber: demoRegistrationByVehicleId.get(vehicle.id) ?? syntheticRegistrationNumber(`SIM-${vehicle.id}`),
        isEmergency: vehicle.isEmergency,
        longitude: point.longitude,
        latitude: point.latitude,
        timestamp: new Date().toISOString(),
        speed: speedKmh,
        speedLimitKmh,
        expectedLane: assignment?.expectedLane ?? vehicle.lane,
        expectedDirection,
        violationType: activeViolation,
        violationSeverity,
        violationTimestamp: assignment?.violationTimestamp ?? null,
        speedUnit: 'simulated km/h',
        direction,
        state: vehicle.state,
        lane: vehicle.lane,
        roadId: edge.road.roadId,
        braking: vehicle.braking,
        originNode: vehicle.originNode,
        destinationNode: vehicle.destinationNode,
        routeNodeIds: vehicle.route.length ? [vehicle.route[0].fromNode, ...vehicle.route.map((road) => road.toNode)] : [],
        currentRouteSegment: vehicle.routeIndex,
        currentWaypoint: vehicle.route[vehicle.routeIndex + 1]?.toNode ?? vehicle.destinationNode,
        distanceTravelledMeters: vehicle.route.slice(0, vehicle.routeIndex).reduce((total, road) => total + road.lengthMeters, 0)
          + Math.max(0, Math.min(vehicle.distance, vehicle.route[vehicle.routeIndex]?.lengthMeters ?? vehicle.distance)),
        routeRoadIds: vehicle.route.map((road) => road.road.roadId),
        targetSpeed: vehicle.targetSpeed * 3.6,
        manuallyPaused: vehicle.manuallyPaused,
        waitingSeconds: vehicle.waiting,
        trail: [...vehicle.trail],
      }
    }).filter((item): item is NonNullable<typeof item> => item !== null)
    const ambulance = this.vehicles.find((vehicle) => vehicle.id === this.ambulanceId)
    const ambulanceRemainingMeters = ambulance
      ? ambulance.route.slice(ambulance.routeIndex).reduce((total, road, index) => total
        + road.lengthMeters - (index === 0 ? ambulance.distance : 0), 0)
      : null
    const ambulanceEtaSeconds = ambulanceRemainingMeters === null
      ? null
      : Math.ceil(ambulanceRemainingMeters / 12 + this.corridorIntersectionIds.length * 4)
    const missionVehicle = this.ambulanceMission
      ? this.vehicles.find((vehicle) => vehicle.id === this.ambulanceMission!.vehicleId)
      : undefined
    const missionRemainingMeters = missionVehicle && missionVehicle.state !== 'ARRIVED'
      ? missionVehicle.route.slice(missionVehicle.routeIndex).reduce((total, road, index) => total
        + road.lengthMeters - (index === 0 ? missionVehicle.distance : 0), 0)
      : 0
    const missionDurationSeconds = this.ambulanceMission?.arrivedAtSeconds === null || !this.ambulanceMission
      ? null
      : Math.max(0, this.ambulanceMission.arrivedAtSeconds - this.ambulanceMission.startedAtSeconds)
    const ambulanceMission: AmbulanceMissionSnapshot | null = this.ambulanceMission && missionVehicle
      ? {
        status: this.ambulanceMission.arrivedAtSeconds === null
          ? 'EN_ROUTE'
          : this.emergencyStatus === 'INACTIVE' ? 'COMPLETED' : 'ARRIVED',
        vehicleId: 'sim-' + this.ambulanceMission.vehicleId,
        routeRoadIds: [...this.ambulanceMission.routeRoadIds],
        routeDistanceMeters: this.ambulanceMission.routeDistanceMeters,
        distanceRemainingMeters: missionRemainingMeters,
        elapsedSeconds: this.ambulanceMission.arrivedAtSeconds === null
          ? Math.max(0, this.simulatedSeconds - this.ambulanceMission.startedAtSeconds)
          : missionDurationSeconds ?? 0,
        durationSeconds: missionDurationSeconds,
        etaSeconds: missionVehicle.state === 'ARRIVED'
          ? 0
          : Math.ceil(missionRemainingMeters / 12 + this.corridorIntersectionIds.length * 4),
        currentRoadId: missionVehicle.state === 'ARRIVED'
          ? this.network.hospital.roadId
          : missionVehicle.route[missionVehicle.routeIndex]?.road.roadId ?? null,
        nextIntersectionId: this.corridorIntersectionIds[0] ?? null,
      }
      : null
    const activeVehicles = this.vehicles.filter((vehicle) => vehicle.state !== 'ARRIVED')
    const waitingVehicles = activeVehicles.filter((vehicle) => vehicle.state === 'QUEUED' || vehicle.state === 'STOPPED').length
    const queuedVehicles = this.intersectionQueueCount()
    const movingVehicles = activeVehicles.filter((vehicle) => vehicle.speed > 0.3).length
    const recoveryCohort = activeVehicles.filter((vehicle) => this.recoveryCohortVehicleIds.has(vehicle.id))
    const recoveryCohortAverageSpeedKmh = recoveryCohort.length
      ? recoveryCohort.reduce((sum, vehicle) => sum + vehicle.speed * 3.6, 0) / recoveryCohort.length
      : null
    const averageSpeedKmh = activeVehicles.length
      ? activeVehicles.reduce((sum, vehicle) => sum + vehicle.speed * 3.6, 0) / activeVehicles.length
      : 0
    const averageWaitSeconds = activeVehicles.length
      ? activeVehicles.reduce((sum, vehicle) => sum + vehicle.waiting, 0) / activeVehicles.length
      : 0
    const flowRatePerMinute = this.roadCrossings.filter((crossing) => crossing.simulatedSeconds >= this.simulatedSeconds - 60).length
    const vehicleCapacity = Math.max(1, this.network.roads.length * DEMO_VEHICLES_PER_ROAD_DENSITY)
    const occupancy = Math.min(1, activeVehicles.length / vehicleCapacity)
    const queuedShare = activeVehicles.length ? waitingVehicles / activeVehicles.length : 0
    const speedLimitKmh = this.roads.length
      ? this.roads.reduce((total, road) => total + road.speedLimit * 3.6, 0) / this.roads.length
      : 40
    const speedPressure = Math.max(0, 1 - averageSpeedKmh / Math.max(1, speedLimitKmh))
    const waitPressure = Math.min(1, averageWaitSeconds / SIGNAL_TIMING.maxWaitSeconds)
    const density = Math.min(1, occupancy * 0.68 + queuedShare * 0.18 + speedPressure * 0.08 + waitPressure * 0.06)
    const densityLevel = density < 0.2 ? 'LOW' : density < 0.45 ? 'MEDIUM' : density < 0.7 ? 'HIGH' : 'SEVERE'
    const primarySignal = this.intersections[0]
    const displayedDemand = primarySignal ? this.demandAtSignal(primarySignal) : this.demand
    const signals: SignalVisual[] = this.intersections.map((signal) => {
      const signalDemand = this.demandAtSignal(signal)
      return {
        id: signal.id,
        point: signal.point,
        stage: signal.stage,
        activeGroup: signal.group,
        signalMode: this.signalMode,
        queue: APPROACHES.reduce((sum, side) => sum + signalDemand[side].queue, 0),
        countdown: Number.isFinite(signal.secondsRemaining) ? Math.max(0, Math.ceil(signal.secondsRemaining)) : 0,
        priority: signal.priorityActive || Boolean(signal.prioritySide),
        prepared: signal.prepared,
        approaches: Object.fromEntries(APPROACHES.map((side) => [side, colorFor(signal.stage, groupForSide(side), signal.group, signal.prioritySide, signal.priorityActive, side, signal.prepared)])) as Record<ApproachSide, LightColor>,
      }
    })
    const adaptiveControllers = Object.fromEntries(this.intersections.map((signal) => {
      const debugApproach = (group: SignalGroup): AdaptiveApproachDebug => {
        const demand = this.signalGroupDemand(signal, group)
        return {
          queue: demand.queue,
          approaching: demand.approaching,
          averageWaitingSeconds: demand.averageWaitingSeconds,
          oldestWaitingSeconds: demand.oldestWaitingSeconds,
          totalWaitingSeconds: demand.totalWaitingSeconds,
          demandScore: demand.score,
          timeSinceLastServedSeconds: signal.timeSinceLastServed[group],
        }
      }
      return [signal.id, {
        intersectionId: signal.id,
        currentPhase: signal.group,
        stage: signal.stage,
        greenDurationSeconds: signal.greenDuration,
        greenElapsedSeconds: signal.greenElapsedSeconds,
        minimumGreenSeconds: SIGNAL_TIMING.minGreenSeconds,
        maximumGreenSeconds: SIGNAL_TIMING.maxGreenSeconds,
        northSouth: debugApproach('NS'),
        eastWest: debugApproach('EW'),
        lastPhaseChangeSeconds: signal.lastPhaseChangeSeconds,
        reason: signal.decisionReason,
      } satisfies AdaptiveControllerDebug]
    })) as Record<string, AdaptiveControllerDebug>
    const roadIds = new Set(this.roads.map((road) => road.road.roadId))
    const roadMetrics: Record<string, RoadTrafficMetrics> = {}
    for (const roadId of roadIds) {
      const roadVehicles = activeVehicles.filter((vehicle) => vehicle.route[vehicle.routeIndex]?.road.roadId === roadId)
      const capacity = this.roads
        .filter((road) => road.road.roadId === roadId)
        .reduce((total, road) => total + road.lengthMeters * lanesOnRoad(road) / 12, 0)
      roadMetrics[roadId] = {
        vehicleCount: roadVehicles.length,
        averageSpeedKmh: roadVehicles.length ? roadVehicles.reduce((sum, vehicle) => sum + vehicle.speed * 3.6, 0) / roadVehicles.length : 0,
        density: Math.min(1, roadVehicles.length / Math.max(1, capacity)),
        queue: roadVehicles.filter((vehicle) => vehicle.state === 'QUEUED' || vehicle.state === 'STOPPED').length,
        flowRatePerMinute: this.roadCrossings.filter((crossing) => crossing.roadId === roadId && crossing.simulatedSeconds >= this.simulatedSeconds - 60).length,
      }
    }
    return {
      vehicles,
      states: Object.fromEntries(this.vehicles.map((vehicle) => [`sim-${vehicle.id}`, vehicle.state])),
      signals,
      adaptiveControllers,
      roadMetrics,
      demands: { ...displayedDemand },
      totalVehicles: activeVehicles.length,
      queuedVehicles,
      movingVehicles,
      waitingVehicles,
      recoveryCohortAverageSpeedKmh,
      averageSpeedKmh,
      averageWaitSeconds,
      flowRatePerMinute,
      density,
      densityLevel,
      activeScenario: this.activeScenario,
      signalMode: this.signalMode,
      simulationSpeed: this.simulationSpeed,
      trafficVolume: this.trafficVolume,
      weather: this.weather,
      timeOfDay: this.timeOfDay,
      pausedVehicleIds: this.vehicles.filter((vehicle) => vehicle.manuallyPaused).map((vehicle) => vehicle.id),
      decision: this.decision,
      decisionReason: this.decisionReason,
      extensionSeconds: this.extensionSeconds,
      events: [...this.events],
      hospital: this.network.hospital,
      ambulanceId: this.ambulanceId ? `sim-${this.ambulanceId}` : null,
      ambulanceDestination: this.ambulanceDestinationNode
        ? this.network.nodes.get(this.ambulanceDestinationNode)?.point ?? null
        : null,
      ambulanceEtaSeconds,
      ambulanceMission,
      emergencyStatus: this.emergencyStatus,
      vehiclesSpawned: this.vehiclesSpawned,
      vehiclesCompleted: this.vehiclesCompleted,
      corridorIntersectionIds: [...this.corridorIntersectionIds],
      corridorRoadIds: [...this.corridorRoadIds],
      fixedResult: this.resultCache.FIXED,
      adaptiveResult: this.resultCache.ADAPTIVE,
      simulatedSeconds: this.simulatedSeconds,
      demoViolationsEnabled: this.demoViolationsEnabled,
      demoViolationVehicleIds: {
        OVER_SPEEDING: [...this.demoViolationVehicleIds.OVER_SPEEDING],
        WRONG_WAY: [...this.demoViolationVehicleIds.WRONG_WAY],
        WRONG_LANE: [...this.demoViolationVehicleIds.WRONG_LANE],
        RED_LIGHT: [...this.demoViolationVehicleIds.RED_LIGHT],
      },
    }
  }

  private demandAtSignal(signal: SignalState): Record<ApproachSide, ApproachDemand> {
    const demand = Object.fromEntries(APPROACHES.map((side) => [side, { vehicles: 0, queue: 0, waitingSeconds: 0, density: 0 }])) as Record<ApproachSide, ApproachDemand>
    for (const vehicle of this.vehicles) {
      if (vehicle.state === 'ARRIVED') continue
      const road = vehicle.route[vehicle.routeIndex]
      if (!road || road.toNode !== signal.nodeId || road.lengthMeters - vehicle.distance > SIGNAL_TIMING.adaptiveApproachLookaheadMeters) continue
      const side = demand[road.approachSide]
      side.vehicles += 1
      side.waitingSeconds += vehicle.waiting
      if (vehicle.speed < 1.2 && road.lengthMeters - vehicle.distance < 80) side.queue += 1
    }
    for (const side of APPROACHES) demand[side].density = Math.min(1, demand[side].vehicles / 12)
    return demand
  }
}

export interface SignalControlComparison {
  fixed: ModeResult
  adaptive: ModeResult
  simulatedSeconds: number
  initialVehicleCount: number
  seed: number
  initialConditionsMatched: boolean
  demandSchedulesMatched: boolean
  plannedDemandCount: number
  vehicleAdmissionsMatched: boolean
  admittedVehicleCounts: { fixed: number; adaptive: number }
  firstAdmissionMismatch: { index: number; fixed: VehicleAdmissionTrace | null; adaptive: VehicleAdmissionTrace | null } | null
}

/** Runs a paired, deterministic fixed-versus-adaptive comparison off-screen. */
export async function compareSignalControl(
  network: DemoNetwork,
  durationSeconds = 120,
  onProgress?: (simulatedSeconds: number, durationSeconds: number) => void,
  scenario: SimulationScenario = 'NORMAL',
  seed = 731,
): Promise<SignalControlComparison> {
  const duration = Math.max(30, Math.min(300, durationSeconds))
  const fixed = new TrafficSignalSimulationEngine(network, 'FIXED', seed)
  const adaptive = new TrafficSignalSimulationEngine(network, 'ADAPTIVE', seed)
  fixed.setScenario(scenario)
  adaptive.setScenario(scenario)
  const fixedDemandPlan = fixed.createMatchedDemandPlan(duration)
  const adaptiveDemandPlan = adaptive.createMatchedDemandPlan(duration)
  const demandSchedulesMatched = JSON.stringify(fixedDemandPlan) === JSON.stringify(adaptiveDemandPlan)
  fixed.setMatchedDemandPlan(fixedDemandPlan)
  adaptive.setMatchedDemandPlan(adaptiveDemandPlan)
  const fixedInitial = fixed.getSnapshot()
  const adaptiveInitial = adaptive.getSnapshot()
  const inputSignature = (snapshot: SimulationSnapshot) => snapshot.vehicles.map((vehicle) => [
    vehicle.trackId,
    vehicle.vehicleType,
    vehicle.longitude,
    vehicle.latitude,
    vehicle.destinationNode,
    ...(vehicle.routeNodeIds ?? []),
  ])
  const signalSignature = (snapshot: SimulationSnapshot) => snapshot.signals.map((signal) => [signal.id, signal.stage, signal.activeGroup, signal.countdown])
  const initialConditionsMatched = JSON.stringify(inputSignature(fixedInitial)) === JSON.stringify(inputSignature(adaptiveInitial))
    && JSON.stringify(signalSignature(fixedInitial)) === JSON.stringify(signalSignature(adaptiveInitial))
  const initialVehicleCount = fixedInitial.totalVehicles
  const steps = Math.ceil(duration / 0.2)
  for (let index = 0; index < steps; index += 1) {
    fixed.step(0.2)
    adaptive.step(0.2)
    if (index % 40 === 0 || index === steps - 1) {
      onProgress?.(Math.min(duration, (index + 1) * 0.2), duration)
      // Let the UI paint the progress bar between simulation batches.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  const fixedAdmissions = fixed.getVehicleAdmissionTrace()
  const adaptiveAdmissions = adaptive.getVehicleAdmissionTrace()
  const mismatchIndex = Array.from({ length: Math.max(fixedAdmissions.length, adaptiveAdmissions.length) }, (_, index) => index)
    .find((index) => JSON.stringify(fixedAdmissions[index] ?? null) !== JSON.stringify(adaptiveAdmissions[index] ?? null))
  return {
    fixed: fixed.getSnapshot().fixedResult,
    adaptive: adaptive.getSnapshot().adaptiveResult,
    simulatedSeconds: duration,
    initialVehicleCount,
    seed,
    initialConditionsMatched,
    demandSchedulesMatched,
    plannedDemandCount: fixedDemandPlan.length,
    vehicleAdmissionsMatched: mismatchIndex === undefined,
    admittedVehicleCounts: { fixed: fixedAdmissions.length, adaptive: adaptiveAdmissions.length },
    firstAdmissionMismatch: mismatchIndex === undefined ? null : {
      index: mismatchIndex,
      fixed: fixedAdmissions[mismatchIndex] ?? null,
      adaptive: adaptiveAdmissions[mismatchIndex] ?? null,
    },
  }
}
