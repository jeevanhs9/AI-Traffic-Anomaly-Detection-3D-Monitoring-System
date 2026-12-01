import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { createServer } from 'vite'

let vite
let TrafficProvider
let useTraffic
let buildTrafficRuntimeState
const pageContexts = []
let storedSource = 'SIMULATION'

before(async () => {
  globalThis.window = {
    localStorage: {
      getItem(key) { return key === 'traffic-ops-source' ? storedSource : null },
      setItem(key, value) { if (key === 'traffic-ops-source') storedSource = value },
    },
  }
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ TrafficProvider, useTraffic, buildTrafficRuntimeState } = await vite.ssrLoadModule('/src/context/TrafficContext.tsx'))
})

after(async () => {
  await vite?.close()
  delete globalThis.window
})

function PageProbe({ page }) {
  const context = useTraffic()
  pageContexts.push({ page, context })
  return React.createElement('output', { 'data-page': page }, [
    context.sourceMode,
    context.simulation.snapshot.totalVehicles,
    context.simulation.snapshot.signals.length,
    context.simulation.history.length,
  ].join(':'))
}

test('page consumers share the selected simulation source and one engine instance', () => {
  pageContexts.length = 0
  storedSource = 'SIMULATION'
  const app = React.createElement(TrafficProvider, null, React.createElement(React.Fragment, null,
    ...['vehicles', 'signals', 'analytics', 'anomalies', 'emergency', 'command'].map((page) => React.createElement(PageProbe, { key: page, page })),
  ))
  const html = renderToString(app)
  assert.equal(pageContexts.length, 6)
  assert.ok(html.includes('SIMULATION:'))
  const first = pageContexts[0].context.simulation
  const firstRuntime = pageContexts[0].context.runtime
  assert.ok(first.snapshot.totalVehicles > 0)
  assert.ok(first.snapshot.signals.length > 0)
  assert.ok(first.snapshot.vehicles.every((vehicle) => Number.isFinite(vehicle.distanceTravelledMeters)))
  for (const { context } of pageContexts) {
    assert.equal(context.sourceMode, 'SIMULATION')
    assert.equal(context.simulation.engine, first.engine)
    assert.equal(context.simulation.network, first.network)
    assert.equal(context.simulation.snapshot.totalVehicles, first.snapshot.totalVehicles)
    assert.equal(context.runtime, firstRuntime)
    assert.equal(context.runtime.source, 'simulation')
    assert.equal(context.runtime.vehicles, first.snapshot.vehicles)
    assert.equal(context.runtime.signals, first.snapshot.signals)
    assert.equal(context.runtime.anomalies.length, 0)
    assert.equal(context.runtime.simulationEvents, first.snapshot.events)
    assert.equal(context.runtime.emergency.status, first.snapshot.emergencyStatus)
    assert.equal(context.runtime.controllerState, first.snapshot.adaptiveControllers)
  }
})

test('source adapter switches the shared runtime between simulation state and backend observations', () => {
  const snapshot = pageContexts[0].context.simulation.snapshot
  const liveVehicles = [{ track_id: 41, vehicle_type: 'car', latitude: 12.9, longitude: 77.5, timestamp: '2026-11-30T12:00:00Z', speed: 21, speed_unit: 'km/h', direction: 'east', lane: 'A' }]
  const liveMetric = { camera_id: 3, timestamp: '2026-11-30T12:00:00Z', vehicle_count: 1, average_speed: 21, speed_unit: 'km/h', density: 0.2, flow_rate: 4, congestion_level: 'LOW' }
  const liveAnomaly = { id: 'backend-7', camera_id: 3, type: 'SUDDEN_STOP', severity: 'MEDIUM', confidence: 0.7, latitude: 12.9, longitude: 77.5, detected_at: liveMetric.timestamp, description: 'Backend-reported event' }
  const liveHistory = [liveMetric]
  const live = { currentMetric: liveMetric, history: liveHistory, anomalies: [liveAnomaly], trackedVehicles: liveVehicles }

  const simulationRuntime = buildTrafficRuntimeState({ sourceMode: 'SIMULATION', snapshot, simulationHistory: [], runtimeRunning: true, live })
  assert.equal(simulationRuntime.source, 'simulation')
  assert.equal(simulationRuntime.simulationStatus, 'running')
  assert.equal(simulationRuntime.metrics.vehicle_count, snapshot.totalVehicles)
  assert.equal(simulationRuntime.anomalies.length, 0)

  const liveRuntime = buildTrafficRuntimeState({ sourceMode: 'LIVE_VIDEO', snapshot, simulationHistory: [], runtimeRunning: false, live })
  assert.equal(liveRuntime.source, 'live')
  assert.equal(liveRuntime.simulationStatus, 'stopped')
  assert.equal(liveRuntime.vehicles, liveVehicles)
  assert.equal(liveRuntime.metrics, liveMetric)
  assert.equal(liveRuntime.history, liveHistory)
  assert.equal(liveRuntime.anomalies[0], liveAnomaly)
  assert.deepEqual(liveRuntime.signals, [])
  assert.deepEqual(liveRuntime.simulationEvents, [])
  assert.equal(liveRuntime.emergency, null)
  assert.equal(liveRuntime.controllerState, null)
})

test('application keeps the provider above routed pages and maps simulation vehicle IDs into the shared 3D page', async () => {
  const appSource = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const mapPage = await readFile(new URL('../src/demo/DemoSimulationPage.tsx', import.meta.url), 'utf8')
  const vehiclesPage = await readFile(new URL('../src/pages/Vehicles.tsx', import.meta.url), 'utf8')
  const signalsPage = await readFile(new URL('../src/pages/Signals.tsx', import.meta.url), 'utf8')
  const analyticsPage = await readFile(new URL('../src/pages/Analytics.tsx', import.meta.url), 'utf8')
  const anomaliesPage = await readFile(new URL('../src/pages/Anomalies.tsx', import.meta.url), 'utf8')
  const emergencyPage = await readFile(new URL('../src/pages/Emergency.tsx', import.meta.url), 'utf8')
  const dashboardPage = await readFile(new URL('../src/pages/Dashboard.tsx', import.meta.url), 'utf8')
  const trafficContext = await readFile(new URL('../src/context/TrafficContext.tsx', import.meta.url), 'utf8')
  assert.match(appSource, /<TrafficProvider>[\s\S]*?<Routes>/)
  assert.match(appSource, /function MapRoute\(\)[\s\S]*sourceMode === 'SIMULATION' \? <DemoSimulationPage \/>/)
  assert.match(vehiclesPage, /simulation\.snapshot\.vehicles/)
  assert.match(vehiclesPage, /distanceTravelledMeters/)
  assert.match(vehiclesPage, /\/map\?vehicle=\$\{selected\.track_id\}/)
  assert.match(signalsPage, /snapshot\.signals/)
  assert.match(signalsPage, /snapshot\.adaptiveControllers/)
  assert.match(analyticsPage, /simulation\.history/)
  assert.match(anomaliesPage, /SimulationEventsPage/)
  assert.match(emergencyPage, /snapshot\.emergencyStatus/)
  assert.match(dashboardPage, /simulation\.startDemo/)
  assert.match(mapPage, /searchParams\.get\('vehicle'\)/)
  assert.doesNotMatch(mapPage, /new TrafficSignalSimulationEngine/)
  assert.match(trafficContext, /AUTO_DEMO_SEQUENCE/)
  assert.match(trafficContext, /autoDemoTimer/)
  assert.match(trafficContext, /engine\.reset\(signalMode\)[\s\S]*setSimulationHistory\(\[\]\)/)
  assert.match(trafficContext, /sourceMode !== 'SIMULATION' && autoDemoRunning/)
  assert.doesNotMatch(mapPage, /autoTimer|autoToken|AUTO_DEMO_ROUTE_TIMEOUT_MS/)
})
