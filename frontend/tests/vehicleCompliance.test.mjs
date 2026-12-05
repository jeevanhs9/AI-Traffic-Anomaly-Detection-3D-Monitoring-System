import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let VehicleComplianceTracker
let syntheticRegistrationNumber

before(async () => {
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ VehicleComplianceTracker, syntheticRegistrationNumber } = await vite.ssrLoadModule('/src/domain/vehicleCompliance.ts'))
})

after(async () => {
  await vite?.close()
})

function observation(overrides = {}) {
  return {
    vehicleId: 'SIM-42', registrationNumber: syntheticRegistrationNumber('SIM-42'), vehicleType: 'CAR',
    sourceMode: 'SIMULATION', speedKmh: 54, speedLimitKmh: 45, laneIndex: 0, laneCount: 2, expectedLane: 0,
    direction: 'north', expectedDirection: 'north', routeSegment: 0,
    routeNodeIds: ['approach', 'junction-1', 'outbound'], timestamp: '2026-12-03T10:00:00.000Z',
    elapsedSeconds: 0, cameraId: null, location: 'demo-road-9', intersection: 'INTERSECTION 01', latitude: 12.9, longitude: 77.6, turning: false,
    ...overrides,
  }
}

test('demo registration numbers are stable, visibly synthetic, and distinct for distinct IDs', () => {
  const first = syntheticRegistrationNumber('SIM-42')
  assert.match(first, /^DEMO-KA \d{2} [A-Z]{2} \d{4}$/)
  assert.equal(syntheticRegistrationNumber('SIM-42'), first)
  assert.notEqual(syntheticRegistrationNumber('SIM-43'), first)
})

test('over-speeding requires a sustained excess above the road limit and emits one event per episode', () => {
  const tracker = new VehicleComplianceTracker()
  const signals = []
  assert.equal(tracker.observe([observation()], signals).events.length, 0)
  assert.equal(tracker.observe([observation({ elapsedSeconds: 2.9, timestamp: '2026-12-03T10:00:02.900Z' })], signals).events.length, 0)
  const confirmed = tracker.observe([observation({ elapsedSeconds: 3.1, timestamp: '2026-12-03T10:00:03.100Z' })], signals)
  assert.deepEqual(confirmed.currentByVehicle['SIM-42'], ['OVER_SPEEDING'])
  assert.equal(confirmed.events.length, 1)
  assert.equal(confirmed.events[0].violation_type, 'OVER_SPEEDING')
  assert.equal(confirmed.events[0].speed - confirmed.events[0].speed_limit, 9)
  assert.equal(tracker.observe([observation({ elapsedSeconds: 4, timestamp: '2026-12-03T10:00:04.000Z' })], signals).events.length, 0)
})

test('wrong-way and out-of-range lane checks require actual direction and lane metadata', () => {
  const tracker = new VehicleComplianceTracker()
  const result = tracker.observe([
    observation({ vehicleId: 'SIM-43', speedKmh: 20, speedLimitKmh: 45, direction: 'south', expectedDirection: 'north', laneIndex: 2, laneCount: 2, expectedLane: 0 }),
    observation({ vehicleId: 'LIVE-8', sourceMode: 'LIVE_VIDEO', speedKmh: 60, speedLimitKmh: null, laneIndex: null, laneCount: null, direction: 'west', expectedDirection: null }),
  ])
  assert.deepEqual(new Set(result.currentByVehicle['SIM-43']), new Set(['WRONG_WAY', 'WRONG_LANE']))
  assert.deepEqual(result.currentByVehicle['LIVE-8'], [])
  assert.deepEqual(new Set(result.events.map((event) => event.violation_type)), new Set(['WRONG_WAY', 'WRONG_LANE']))
})

test('wrong-lane checks compare a reported lane with the route-expected lane', () => {
  const tracker = new VehicleComplianceTracker()
  const result = tracker.observe([observation({
    speedKmh: 20, speedLimitKmh: 50, laneIndex: 1, laneCount: 2, expectedLane: 0,
  })])
  assert.deepEqual(result.currentByVehicle['SIM-42'], ['WRONG_LANE'])
  assert.equal(result.events[0].lane, 'L2')
  assert.equal(result.events[0].expected_lane, 'L1')
})

test('a stopped vehicle at red is not a red-light violation; crossing on red is recorded', () => {
  const tracker = new VehicleComplianceTracker()
  const red = [{ id: 'junction-1', approaches: { NORTH: 'RED', SOUTH: 'RED', EAST: 'GREEN', WEST: 'GREEN' } }]
  const stopped = observation({ speedKmh: 0 })
  assert.equal(tracker.observe([stopped], red).events.length, 0)
  assert.equal(tracker.observe([observation({ speedKmh: 0, elapsedSeconds: 1, timestamp: '2026-12-03T10:00:01.000Z' })], red).events.length, 0)

  const crossing = tracker.observe([observation({ routeSegment: 1, speedKmh: 18, elapsedSeconds: 2, timestamp: '2026-12-03T10:00:02.000Z' })], red)
  assert.ok(crossing.events.some((event) => event.violation_type === 'RED_LIGHT'))
  assert.equal(crossing.events.find((event) => event.violation_type === 'RED_LIGHT').location, 'demo-road-9')
  assert.equal(crossing.events.find((event) => event.violation_type === 'RED_LIGHT').intersection, 'INTERSECTION 01')
})

test('a crossing on green is not a red-light violation', () => {
  const tracker = new VehicleComplianceTracker()
  const green = [{ id: 'junction-1', approaches: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' } }]
  tracker.observe([observation()], green)
  const crossing = tracker.observe([observation({ routeSegment: 1, elapsedSeconds: 1, timestamp: '2026-12-03T10:00:01.000Z' })], green)
  assert.equal(crossing.events.some((event) => event.violation_type === 'RED_LIGHT'), false)
})

test('live wrong-way events require the configured number of stable direction frames', () => {
  const tracker = new VehicleComplianceTracker({
    speedToleranceKmh: 5, speedClearanceKmh: 3, speedConfirmationSeconds: 3, directionConfirmationFrames: 3,
  })
  const live = observation({
    vehicleId: 'LIVE-1-session-17', registrationNumber: 'NOT READ', vehicleType: 'car', sourceMode: 'LIVE_VIDEO',
    speedKmh: null, speedLimitKmh: 50, laneIndex: 0, laneCount: 1, expectedLane: null,
    direction: 'west', expectedDirection: 'east', routeSegment: null, routeNodeIds: [], elapsedSeconds: 1,
    cameraId: 1, location: 'camera-road-1', intersection: null, latitude: null, longitude: null,
  })
  assert.equal(tracker.observe([live]).events.length, 0)
  assert.deepEqual(tracker.observe([live]).currentByVehicle[live.vehicleId], [])
  const confirmed = tracker.observe([live])
  assert.deepEqual(confirmed.currentByVehicle[live.vehicleId], ['WRONG_WAY'])
  assert.equal(confirmed.events[0].source_mode, 'LIVE_VIDEO')
  assert.equal(confirmed.events[0].registration_number, 'NOT READ')
})

test('ordinary live lane changes are not violations without an explicit lane restriction', () => {
  const tracker = new VehicleComplianceTracker({
    speedToleranceKmh: 5, speedClearanceKmh: 3, speedConfirmationSeconds: 3, directionConfirmationFrames: 1,
  })
  const live = observation({
    vehicleId: 'LIVE-1-session-18', registrationNumber: 'NOT READ', vehicleType: 'car', sourceMode: 'LIVE_VIDEO',
    speedKmh: null, speedLimitKmh: null, laneIndex: 0, laneCount: 2, expectedLane: null,
    direction: 'east', expectedDirection: 'east', routeSegment: null, routeNodeIds: [], cameraId: 1,
    latitude: null, longitude: null,
  })
  tracker.observe([live])
  const changedLane = tracker.observe([{ ...live, laneIndex: 1 }])
  assert.deepEqual(changedLane.currentByVehicle[live.vehicleId], [])
  assert.equal(changedLane.events.length, 0)
})

test('configured lane vehicle restrictions produce a live rule event from tracked class data', () => {
  const tracker = new VehicleComplianceTracker({
    speedToleranceKmh: 5, speedClearanceKmh: 3, speedConfirmationSeconds: 3, directionConfirmationFrames: 1,
  })
  const live = observation({
    vehicleId: 'LIVE-1-session-19', registrationNumber: 'NOT READ', vehicleType: 'car', sourceMode: 'LIVE_VIDEO',
    speedKmh: null, speedLimitKmh: null, laneIndex: 0, laneCount: 1, expectedLane: null,
    direction: 'east', expectedDirection: 'east', routeSegment: null, routeNodeIds: [], cameraId: 1,
    latitude: null, longitude: null, allowedVehicleTypes: ['bus'],
  })
  const result = tracker.observe([live])
  assert.deepEqual(result.currentByVehicle[live.vehicleId], ['WRONG_LANE'])
  assert.equal(result.events[0].source_mode, 'LIVE_VIDEO')
  assert.equal(result.events[0].vehicle_type, 'car')
})
