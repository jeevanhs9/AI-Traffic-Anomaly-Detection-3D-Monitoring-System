import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let TrafficCameraController
let findTrafficHotspot
let getIntersectionCameraMetrics

before(async () => {
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ TrafficCameraController } = await vite.ssrLoadModule('/src/components/map/TrafficCameraController.ts'))
  ;({ findTrafficHotspot, getIntersectionCameraMetrics } = await vite.ssrLoadModule('/src/demo/cameraMetrics.ts'))
})

after(async () => {
  await vite?.close()
})

test('camera zoom is smoothed and clamped to scene bounds', () => {
  const camera = new TrafficCameraController(500)
  for (let index = 0; index < 20; index += 1) camera.zoom(-10_000)
  assert.ok(camera.zoomRatio(500) <= 500 / camera.minDistance + 1e-6)
  let pose
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.distance >= camera.minDistance)
  assert.ok(pose.distance < 120)
  for (let index = 0; index < 20; index += 1) camera.zoom(10_000)
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.distance <= camera.maxDistance)
})

test('camera rotation clamps elevation and shift-drag pan changes the target', () => {
  const camera = new TrafficCameraController(500)
  camera.rotate(400, 10_000)
  camera.pan(80, -35, 600)
  let pose
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.pitch >= 0.58 && pose.pitch <= 1.34)
  assert.notEqual(pose.panX, 0)
  assert.notEqual(pose.panZ, 0)
  camera.rotate(0, -10_000)
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.pitch <= 1.34)
})

test('overview and intersection presets frame signals at closer useful angles', () => {
  const camera = new TrafficCameraController(500)
  camera.applyPreset('OVERVIEW', 500)
  let pose
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.equal(Number(pose.pitch.toFixed(2)), 0.66)
  assert.ok(pose.distance >= 500 && pose.distance < 501)

  camera.applyPreset('INTERSECTION', 500)
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.distance >= 110 && pose.distance <= 120)
  assert.equal(Number(pose.pitch.toFixed(2)), 0.76)
})

test('road-level preset tracks road direction while keeping a safe low camera distance', () => {
  const camera = new TrafficCameraController(500)
  camera.applyPreset('ROAD_LEVEL', 500, 'north')
  let pose
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.distance >= 18 && pose.distance < 35)
  assert.ok(Math.abs(pose.yaw - Math.PI) < 0.001)
  assert.ok(Math.abs(pose.pitch - 0.62) < 0.001)

  for (let index = 0; index < 20; index += 1) camera.zoom(-10_000)
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.distance >= 18)
})

test('hospital preset smoothly frames the destination at a useful approach distance', () => {
  const camera = new TrafficCameraController(500)
  const initialDistance = camera.update().distance
  camera.applyPreset('HOSPITAL', 500)

  const firstTransitionPose = camera.update()
  assert.ok(firstTransitionPose.distance < initialDistance)
  assert.ok(firstTransitionPose.distance > 165, 'camera moves toward the hospital instead of teleporting')

  let pose = firstTransitionPose
  for (let index = 0; index < 100; index += 1) pose = camera.update()
  assert.ok(pose.distance >= 160 && pose.distance <= 170)
  assert.ok(Math.abs(pose.pitch - 0.78) < 0.001)
})

function signal(id, queue) {
  return {
    id, point: { longitude: 77, latitude: 12 }, stage: 'GREEN', activeGroup: 'NS',
    signalMode: 'ADAPTIVE', queue, countdown: 12, priority: false, prepared: false,
    approaches: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' },
  }
}

function approach(queue, approaching, totalWaitingSeconds) {
  return {
    queue, approaching, totalWaitingSeconds,
    averageWaitingSeconds: queue ? totalWaitingSeconds / queue : 0,
    oldestWaitingSeconds: queue ? totalWaitingSeconds / queue : 0,
    demandScore: queue + approaching,
    timeSinceLastServedSeconds: 0,
  }
}

test('intersection metrics and hotspot use current route and controller snapshot values', () => {
  const signals = [signal('INT-01', 1), signal('INT-02', 12)]
  const controllers = {
    'INT-01': { northSouth: approach(1, 1, 5), eastWest: approach(0, 1, 0) },
    'INT-02': { northSouth: approach(8, 10, 80), eastWest: approach(4, 3, 20) },
  }
  const vehicles = [
    { currentWaypoint: 'node-2', routeNodeIds: ['node-1', 'node-2'], currentRouteSegment: 0 },
    { currentWaypoint: 'node-3', routeNodeIds: ['node-2', 'node-3'], currentRouteSegment: 0 },
  ]
  const metrics = getIntersectionCameraMetrics(signals[1], controllers['INT-02'], vehicles, 'node-2')
  assert.equal(metrics.queue, 12)
  assert.equal(metrics.approaching, 13)
  assert.equal(metrics.averageWaitingSeconds, 100 / 12)
  assert.equal(metrics.incoming, 1)
  assert.equal(metrics.outgoing, 1)
  const hotspot = findTrafficHotspot(signals, controllers, vehicles, ['node-1', 'node-2'])
  assert.equal(hotspot?.index, 1)
  assert.equal(hotspot?.metrics.demandLevel, 'CRITICAL')
})
