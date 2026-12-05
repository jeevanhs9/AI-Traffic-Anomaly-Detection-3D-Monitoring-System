import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let createRoadScene

before(async () => {
  vite = await createServer({ root: process.cwd(), server: { middlewareMode: true }, appType: 'custom' })
  ;({ createRoadScene } = await vite.ssrLoadModule('/src/components/map/roadMesh.ts'))
})

after(async () => {
  await vite?.close()
})

function sampleNetwork() {
  const roads = [{
    id: 'two-way-arterial',
    roadId: 'arterial',
    fromNode: 'south',
    toNode: 'north',
    coordinates: [
      { longitude: 77, latitude: 11.998 },
      { longitude: 77, latitude: 12.002 },
    ],
    lengthMeters: 442,
    lanes: 4,
    speedLimit: 16,
    roadClass: 'primary',
    direction: 'two-way',
  }]
  return {
    center: { longitude: 77, latitude: 12 },
    nodes: new Map(),
    intersections: [],
    roads,
    roadPaths: [],
    isFallback: true,
  }
}

function project(point, elevation = 0) {
  return {
    x: (point.longitude - 77) * 108_900,
    y: elevation,
    z: -(point.latitude - 12) * 110_540,
  }
}

function dispose(group) {
  group.traverse((child) => {
    if (!child.isMesh) return
    child.geometry.dispose()
    const materials = Array.isArray(child.material) ? child.material : [child.material]
    materials.forEach((material) => material.dispose())
  })
}

test('two-way roads separate yellow center dividers from white lane separators', () => {
  const network = sampleNetwork()
  const before = structuredClone(network.roads)
  const scene = createRoadScene(network, project, true)
  const center = scene.getObjectByName('simulation-center-lines')
  const lanes = scene.getObjectByName('simulation-lane-markings')

  try {
    assert.ok(center?.geometry.getAttribute('position').count > 0)
    assert.ok(lanes?.geometry.getAttribute('position').count > 0)
    assert.equal(center.material.color.getHex(), 0xe4bc5a)
    assert.equal(lanes.material.color.getHex(), 0xe5ebe8)
    const laneVertices = lanes.geometry.getAttribute('position')
    assert.ok(Array.from(laneVertices.array).filter((_value, index) => index % 3 === 0).every((x) => Math.abs(x) > 0.1),
      'white lane separators stay out of the yellow centerline')
    assert.deepEqual(network.roads, before, 'rendering does not alter vehicle road geometry')
  } finally {
    dispose(scene)
  }
})

test('light road palette keeps a separate centerline and separator contrast', () => {
  const scene = createRoadScene(sampleNetwork(), project, false)
  const center = scene.getObjectByName('simulation-center-lines')
  const lanes = scene.getObjectByName('simulation-lane-markings')

  try {
    assert.equal(center.material.color.getHex(), 0xd9aa45)
    assert.equal(lanes.material.color.getHex(), 0xf4f5f0)
  } finally {
    dispose(scene)
  }
})
