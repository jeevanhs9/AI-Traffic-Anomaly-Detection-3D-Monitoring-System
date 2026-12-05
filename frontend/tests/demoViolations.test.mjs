import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let TrafficSignalSimulationEngine
let buildDemoNetwork
let DEMO_CENTER
let DEMO_VIOLATION_SCENARIO
let DEMO_VIOLATION_REGISTRATIONS

before(async () => {
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ TrafficSignalSimulationEngine } = await vite.ssrLoadModule('/src/demo/simulationEngine.ts'))
  ;({ buildDemoNetwork } = await vite.ssrLoadModule('/src/demo/demoNetwork.ts'))
  ;({ DEMO_CENTER } = await vite.ssrLoadModule('/src/demo/demoConfig.ts'))
  ;({ DEMO_VIOLATION_SCENARIO, DEMO_VIOLATION_REGISTRATIONS } = await vite.ssrLoadModule('/src/demo/violationScenario.ts'))
})

after(async () => {
  await vite?.close()
})

function makeEngine() {
  return new TrafficSignalSimulationEngine(buildDemoNetwork([], DEMO_CENTER), 'ADAPTIVE')
}

function runFor(engine, seconds) {
  for (let index = 0; index < Math.ceil(seconds / 0.2); index += 1) engine.step(0.2)
  return engine.getSnapshot()
}

test('demo violations are opt-in, deterministic, and use active simulation vehicles', () => {
  const engine = makeEngine()
  runFor(engine, 5)
  const initial = engine.getSnapshot()
  assert.equal(initial.demoViolationsEnabled, false)
  assert.ok([5, 7, 8, 12].every((id) => initial.vehicles.some((vehicle) => vehicle.trackId === id)))

  engine.setDemoViolationsEnabled(true)
  const enabled = engine.getSnapshot()
  assert.equal(enabled.demoViolationsEnabled, true)
  assert.equal(enabled.demoViolationVehicleIds.OVER_SPEEDING.length, 2)
  assert.equal(enabled.demoViolationVehicleIds.WRONG_WAY.length, 1)
  assert.equal(enabled.demoViolationVehicleIds.WRONG_LANE.length, 1)
  assert.equal(enabled.demoViolationVehicleIds.RED_LIGHT.length, 1)
  const assigned = Object.entries(enabled.demoViolationVehicleIds).flatMap(([type, ids]) => ids.map((id, index) => ({ type, id, registration: DEMO_VIOLATION_REGISTRATIONS[type][index] })))
  assert.equal(assigned.length, 5)
  assert.equal(new Set(assigned.map(({ id }) => id)).size, 5, 'each demo record keeps a unique existing simulation vehicle ID')
  for (const { id, registration } of assigned) {
    assert.equal(enabled.vehicles.find((vehicle) => vehicle.trackId === id)?.registrationNumber, registration)
  }
  assert.equal(assigned.find(({ type }) => type === 'RED_LIGHT')?.registration, 'KA 03 PQ 2198')
  const redLight = enabled.vehicles.find((vehicle) => vehicle.trackId === enabled.demoViolationVehicleIds.RED_LIGHT[0])
  assert.equal(redLight?.violationType, null, 'red-light demo is a record, not a physical crossing')
  assert.equal(enabled.vehicles.find((vehicle) => vehicle.trackId === enabled.demoViolationVehicleIds.OVER_SPEEDING[0])?.speedLimitKmh, 50)
  assert.equal(enabled.vehicles.find((vehicle) => vehicle.trackId === enabled.demoViolationVehicleIds.OVER_SPEEDING[1])?.speedLimitKmh, 40)

  let actual
  let peakSpeeding = []
  let wrongWayMoved = false
  let wrongWayEvidence = null
  let laneViolation = null
  for (let index = 0; index < 125; index += 1) {
    engine.step(0.2)
    actual = engine.getSnapshot()
    const currentSpeeding = actual.vehicles.filter((vehicle) => vehicle.violationType === 'OVER_SPEEDING')
    if (currentSpeeding.length > peakSpeeding.length) peakSpeeding = currentSpeeding
    const wrongWay = actual.vehicles.find((vehicle) => vehicle.violationType === 'WRONG_WAY')
    if (wrongWay && wrongWay.speed > 0 && wrongWay.direction === 'south' && wrongWay.expectedDirection === 'north') {
      wrongWayMoved = true
      wrongWayEvidence = wrongWay
    }
    laneViolation ??= actual.vehicles.find((vehicle) => vehicle.violationType === 'WRONG_LANE') ?? null
  }
  const active = actual.vehicles.filter((vehicle) => vehicle.violationType)
  assert.ok(peakSpeeding.length >= 2, `expected two physically speeding demo vehicles concurrently; got ${JSON.stringify(peakSpeeding.map((vehicle) => ({ id: vehicle.trackId, speed: vehicle.speed, limit: vehicle.speedLimitKmh })))}`)
  assert.ok(wrongWayMoved, `expected wrong-way vehicle to physically move; got ${JSON.stringify(active)}`)

  assert.ok(wrongWayEvidence)
  assert.equal(wrongWayEvidence.direction, 'south')
  assert.equal(wrongWayEvidence.expectedDirection, 'north')
  const speeding = peakSpeeding
  assert.ok(speeding.every((vehicle) => vehicle.speed > vehicle.speedLimitKmh))
  assert.ok(speeding.some((vehicle) => vehicle.speedLimitKmh === 50 && vehicle.speed >= 50))
  assert.ok(speeding.some((vehicle) => vehicle.speedLimitKmh === 40 && vehicle.speed >= 40))
  const lane = laneViolation ?? active.find((vehicle) => vehicle.violationType === 'WRONG_LANE')
  assert.ok(lane)
  assert.notEqual(lane.lane, lane.expectedLane)
  assert.equal(actual.signalMode, 'ADAPTIVE')
  assert.ok(Object.keys(actual.adaptiveControllers).length > 0)

  engine.setDemoViolationsEnabled(false)
  const normal = engine.getSnapshot()
  assert.equal(normal.demoViolationsEnabled, false)
  assert.deepEqual(normal.demoViolationVehicleIds, { OVER_SPEEDING: [], WRONG_WAY: [], WRONG_LANE: [], RED_LIGHT: [] })
  assert.ok(normal.vehicles.every((vehicle) => vehicle.registrationNumber.startsWith('DEMO-KA ')), 'turning demo mode off removes the synthetic scenario plates')
  assert.ok(normal.vehicles.every((vehicle) => !vehicle.violationType))
})
