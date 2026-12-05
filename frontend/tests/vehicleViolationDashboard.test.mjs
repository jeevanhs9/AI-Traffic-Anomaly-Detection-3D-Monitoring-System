import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let countActiveViolations
let filterViolationEvents
let DEMO_VIOLATION_REGISTRATIONS

before(async () => {
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ countActiveViolations, filterViolationEvents } = await vite.ssrLoadModule('/src/domain/vehicleViolationDashboard.ts'))
  ;({ DEMO_VIOLATION_REGISTRATIONS } = await vite.ssrLoadModule('/src/demo/violationScenario.ts'))
})

after(async () => {
  await vite?.close()
})

test('summary cards count the current five demo violation records', () => {
  const counts = countActiveViolations([
    { violationTypes: ['OVER_SPEEDING'] },
    { violationTypes: ['OVER_SPEEDING'] },
    { violationTypes: ['WRONG_WAY'] },
    { violationTypes: ['WRONG_LANE'] },
    { violationTypes: ['RED_LIGHT'] },
  ])
  assert.deepEqual(counts, { OVER_SPEEDING: 2, WRONG_WAY: 1, WRONG_LANE: 1, RED_LIGHT: 1 })
  assert.equal(Object.values(counts).reduce((sum, count) => sum + count, 0), 5)
})

test('demo toggle filters synthetic demo registrations without mixing live observations', () => {
  const demoRegistrations = new Set(Object.values(DEMO_VIOLATION_REGISTRATIONS).flat())
  const events = [
    { source_mode: 'SIMULATION', registration_number: 'KA 05 EV 6412', event_key: 'demo' },
    { source_mode: 'SIMULATION', registration_number: 'DEMO-KA 12 AA 0001', event_key: 'simulation' },
    { source_mode: 'LIVE_VIDEO', registration_number: 'NOT READ', event_key: 'live' },
  ]

  assert.deepEqual(filterViolationEvents(events, 'SIMULATION', true, demoRegistrations).map(({ event_key }) => event_key), ['demo', 'simulation'])
  assert.deepEqual(filterViolationEvents(events, 'SIMULATION', false, demoRegistrations).map(({ event_key }) => event_key), ['simulation'])
  assert.deepEqual(filterViolationEvents(events, 'LIVE_VIDEO', false, demoRegistrations).map(({ event_key }) => event_key), ['live'])
})
