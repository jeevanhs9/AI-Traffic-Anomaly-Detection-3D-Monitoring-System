import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let createUrbanEnvironment

before(async () => {
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ createUrbanEnvironment } = await vite.ssrLoadModule('/src/components/map/UrbanEnvironment3D.ts'))
})

after(async () => {
  await vite?.close()
})

function sampleNetwork() {
  const center = { longitude: 77, latitude: 12 }
  const roads = [
    { id: 'arterial-north1', roadId: 'north', fromNode: 'junction', toNode: 'north', coordinates: [center, { longitude: 77, latitude: 12.008 }], lengthMeters: 885, lanes: 4, speedLimit: 16, roadClass: 'primary', direction: 'two-way' },
    { id: 'arterial-south', roadId: 'south', fromNode: 'junction', toNode: 'south', coordinates: [center, { longitude: 77, latitude: 11.992 }], lengthMeters: 885, lanes: 4, speedLimit: 16, roadClass: 'primary', direction: 'two-way' },
    { id: 'arterial-east2', roadId: 'east', fromNode: 'junction', toNode: 'east', coordinates: [center, { longitude: 77.008, latitude: 12 }], lengthMeters: 871, lanes: 4, speedLimit: 16, roadClass: 'primary', direction: 'two-way' },
    { id: 'residential-west', roadId: 'west', fromNode: 'junction', toNode: 'west', coordinates: [center, { longitude: 76.992, latitude: 12 }], lengthMeters: 871, lanes: 2, speedLimit: 11, roadClass: 'residential', direction: 'two-way' },
  ]
  return {
    center,
    nodes: new Map([['junction', { id: 'junction', point: center, edgeIds: roads.map((road) => road.id) }]]),
    intersections: [{ id: 'junction', point: center, edgeIds: roads.map((road) => road.id) }],
    roadPaths: [],
    isFallback: false,
    roads,
  }
}

function projector(point, elevation = 0) {
  return {
    x: (point.longitude - 77) * 108_900,
    y: elevation,
    z: -(point.latitude - 12) * 110_540,
  }
}

test('city context is deterministic and adds instanced buildings, greenery, lights and skyline', () => {
  const first = createUrbanEnvironment(sampleNetwork(), projector, true)
  const second = createUrbanEnvironment(sampleNetwork(), projector, true)
  const counts = first.userData.visualCounts
  assert.ok(counts.buildings > 0)
  assert.ok(counts.windows > 0)
  assert.ok(counts.trees > 0)
  assert.ok(counts.shrubs > 0)
  assert.ok(counts.streetlights > 0)
  assert.equal(counts.skyline, 36)
  assert.ok(counts.medianSegments > 0)
  assert.ok(counts.parkingLots > 0)
  assert.ok(counts.parkedVehicles > 0)
  assert.ok(counts.busStops > 0)
  assert.ok(counts.parks > 0)
  assert.ok(counts.pedestrianBollards > 0)
  assert.ok(counts.hydrants > 0)
  assert.ok(counts.wasteBins > 0)
  assert.ok(first.getObjectByName('urban-pedestrian-waiting-pads')?.count > 0)
  assert.ok(first.getObjectByName('urban-decorative-parked-vehicles')?.count > 0)
  assert.deepEqual(second.userData.visualCounts, counts)
  assert.ok(first.children.every((child) => child.isInstancedMesh))

  for (const scene of [first, second]) scene.traverse((child) => {
    if (!child.isMesh) return
    child.geometry.dispose()
    const materials = Array.isArray(child.material) ? child.material : [child.material]
    materials.forEach((material) => material.dispose())
  })
})
