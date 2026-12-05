import * as THREE from 'three'
import type { DemoNetwork, DemoRoadEdge } from '../../demo/demoNetwork'
import type { GeoPoint } from './types'

export type LocalRoadProjector = (point: GeoPoint, elevation?: number) => THREE.Vector3

type LocalPoint = { x: number; z: number }

function appendQuad(target: number[], a: LocalPoint, b: LocalPoint, c: LocalPoint, d: LocalPoint, y: number): void {
  target.push(
    a.x, y, a.z, b.x, y, b.z, c.x, y, c.z,
    a.x, y, a.z, c.x, y, c.z, d.x, y, d.z,
  )
}

function meshFromPositions(positions: number[], material: THREE.Material): THREE.Mesh | null {
  if (!positions.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  return mesh
}

function projectedPath(points: GeoPoint[], project: LocalRoadProjector): LocalPoint[] {
  return points.map((point) => {
    const local = project(point)
    return { x: local.x, z: local.z }
  })
}

function pathLength(points: LocalPoint[]): number {
  return points.slice(1).reduce((total, point, index) => total + Math.hypot(point.x - points[index].x, point.z - points[index].z), 0)
}

function samplePath(points: LocalPoint[], distance: number): LocalPoint {
  let remaining = Math.max(0, Math.min(distance, pathLength(points)))
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]
    const to = points[index]
    const length = Math.hypot(to.x - from.x, to.z - from.z)
    if (remaining <= length || index === points.length - 1) {
      const amount = length > 0 ? remaining / length : 0
      return { x: from.x + (to.x - from.x) * amount, z: from.z + (to.z - from.z) * amount }
    }
    remaining -= length
  }
  return points[points.length - 1] ?? { x: 0, z: 0 }
}

function appendRibbon(positions: number[], points: LocalPoint[], width: number, y: number, lateralOffset = 0): void {
  const half = width / 2
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]
    const to = points[index]
    const dx = to.x - from.x
    const dz = to.z - from.z
    const length = Math.hypot(dx, dz)
    if (length < 0.1) continue
    const normalX = -dz / length
    const normalZ = dx / length
    const shiftX = normalX * lateralOffset
    const shiftZ = normalZ * lateralOffset
    const a = { x: from.x + shiftX + normalX * half, z: from.z + shiftZ + normalZ * half }
    const b = { x: to.x + shiftX + normalX * half, z: to.z + shiftZ + normalZ * half }
    const c = { x: to.x + shiftX - normalX * half, z: to.z + shiftZ - normalZ * half }
    const d = { x: from.x + shiftX - normalX * half, z: from.z + shiftZ - normalZ * half }
    appendQuad(positions, a, b, c, d, y)
  }
}

function appendDashes(positions: number[], points: LocalPoint[], offset: number, width: number, y: number, dashLength = 4.2, gapLength = 3.5): void {
  const length = pathLength(points)
  for (let start = 1.5; start < length - 1.5; start += dashLength + gapLength) {
    const end = Math.min(length - 1.5, start + dashLength)
    const from = samplePath(points, start)
    const to = samplePath(points, end)
    appendRibbon(positions, [from, to], width, y, offset)
  }
}

export function roadSurfaceWidth(road: DemoRoadEdge): number {
  const classWidth = road.roadClass === 'motorway' ? 15 : road.roadClass === 'trunk' ? 13 : road.roadClass === 'primary' ? 11 : 0
  return classWidth || Math.max(7.4, Math.min(13.5, road.lanes * 3.55))
}

function appendIntersectionSquare(positions: number[], point: LocalPoint, halfSize: number, y: number): void {
  appendQuad(positions,
    { x: point.x - halfSize, z: point.z - halfSize },
    { x: point.x - halfSize, z: point.z + halfSize },
    { x: point.x + halfSize, z: point.z + halfSize },
    { x: point.x + halfSize, z: point.z - halfSize }, y,
  )
}

function appendCrossMarker(positions: number[], center: LocalPoint, direction: LocalPoint, roadWidthMeters: number, y: number, thickness: number): void {
  const length = Math.hypot(direction.x, direction.z) || 1
  const normal = { x: -direction.z / length, z: direction.x / length }
  const half = roadWidthMeters / 2
  const along = thickness / 2
  const a = { x: center.x - normal.x * half - direction.x / length * along, z: center.z - normal.z * half - direction.z / length * along }
  const b = { x: center.x + normal.x * half - direction.x / length * along, z: center.z + normal.z * half - direction.z / length * along }
  const c = { x: center.x + normal.x * half + direction.x / length * along, z: center.z + normal.z * half + direction.z / length * along }
  const d = { x: center.x - normal.x * half + direction.x / length * along, z: center.z - normal.z * half + direction.z / length * along }
  appendQuad(positions, a, b, c, d, y)
}

function appendDirectionalArrow(positions: number[], center: LocalPoint, direction: LocalPoint, y: number, lateralOffset: number): void {
  const length = Math.hypot(direction.x, direction.z) || 1
  const forward = { x: direction.x / length, z: direction.z / length }
  const normal = { x: -forward.z, z: forward.x }
  const shifted = (along: number, across: number): LocalPoint => ({
    x: center.x + forward.x * along + normal.x * (across + lateralOffset),
    z: center.z + forward.z * along + normal.z * (across + lateralOffset),
  })
  const tail = shifted(-2.1, 0)
  const shaftEnd = shifted(0.1, 0)
  appendRibbon(positions, [tail, shaftEnd], 0.22, y)
  const left = shifted(0.1, 0.78)
  const tip = shifted(2.0, 0)
  const right = shifted(0.1, -0.78)
  positions.push(left.x, y, left.z, tip.x, y, tip.z, right.x, y, right.z)
}

function createGround(network: DemoNetwork, project: LocalRoadProjector, material: THREE.Material): THREE.Mesh | null {
  const points = network.roads.flatMap((road) => projectedPath(road.coordinates, project))
  if (!points.length) return null
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const point of points) {
    minX = Math.min(minX, point.x)
    maxX = Math.max(maxX, point.x)
    minZ = Math.min(minZ, point.z)
    maxZ = Math.max(maxZ, point.z)
  }
  minX -= 650
  maxX += 650
  minZ -= 650
  maxZ += 650
  const positions: number[] = []
  appendQuad(positions,
    { x: minX, z: minZ }, { x: minX, z: maxZ },
    { x: maxX, z: maxZ }, { x: maxX, z: minZ }, -0.08,
  )
  const mesh = meshFromPositions(positions, material)
  if (mesh) mesh.name = 'simulation-ground'
  return mesh
}

/** Builds a shared, geographic road surface with curbs, markings and junction paint. */
export function createRoadScene(network: DemoNetwork, project: LocalRoadProjector, dark = true): THREE.Group {
  const group = new THREE.Group()
  const ground = createGround(network, project, new THREE.MeshBasicMaterial({ color: dark ? 0x10191e : 0xc2ccc7, side: THREE.DoubleSide }))
  if (ground) group.add(ground)

  const sidewalkPositions: number[] = []
  const asphaltPositions: number[] = []
  const curbPositions: number[] = []
  const roadEdgePositions: number[] = []
  const centerlinePositions: number[] = []
  const lanePositions: number[] = []
  const arrowPositions: number[] = []
  const stopPositions: number[] = []
  const crossingPositions: number[] = []
  const junctionPositions: number[] = []
  const projected = new Map<string, LocalPoint[]>()

  for (const road of network.roads) {
    const points = projectedPath(road.coordinates, project)
    if (points.length < 2) continue
    projected.set(road.id, points)
    const width = roadSurfaceWidth(road)
    // The wider concrete ribbon reads as a sidewalk and curb edge around asphalt.
    appendRibbon(sidewalkPositions, points, width + 4.4, 0.02)
    appendRibbon(asphaltPositions, points, width, 0.09)
    appendRibbon(curbPositions, points, 0.24, 0.16, width / 2 + 1.9)
    appendRibbon(curbPositions, points, 0.24, 0.16, -(width / 2 + 1.9))
    appendDashes(roadEdgePositions, points, width / 2 - 0.55, 0.11, 0.132, 5.8, 2.4)
    appendDashes(roadEdgePositions, points, -(width / 2 - 0.55), 0.11, 0.132, 5.8, 2.4)

    const lanes = Math.max(1, Math.min(4, road.lanes))
    if (road.direction === 'two-way') appendDashes(centerlinePositions, points, 0, 0.2, 0.13, 4.2, 3.3)
    for (let lane = 1; lane < lanes; lane += 1) {
      // The yellow two-way center divider must not overlap white separators.
      if (road.direction === 'two-way' && lane * 2 === lanes) continue
      const offset = -width / 2 + width * lane / lanes
      appendDashes(lanePositions, points, offset, 0.14, 0.13, 3.4, 4.2)
    }
  }

  const intersections = [...network.nodes.values()].filter((node) => node.edgeIds.length >= 2)
  for (const node of intersections) {
    const center = project(node.point)
    appendIntersectionSquare(junctionPositions, { x: center.x, z: center.z }, 12.5, 0.115)
  }

  // Paint a stop bar and compact zebra crossing on each approach to a signalized junction.
  const signalIds = new Set(network.intersections.map((node) => node.id))
  for (const road of network.roads) {
    const points = projected.get(road.id)
    if (!points || points.length < 2) continue
    const length = pathLength(points)
    const width = roadSurfaceWidth(road) * 0.94
    const endpoints = [
      { nodeId: road.toNode, inboundFromStart: true },
      { nodeId: road.fromNode, inboundFromStart: false },
    ].filter((endpoint) => signalIds.has(endpoint.nodeId))
    for (const endpoint of endpoints) {
      const inbound = endpoint.inboundFromStart
      const direction = inbound
        ? { x: points[points.length - 1].x - points[points.length - 2].x, z: points[points.length - 1].z - points[points.length - 2].z }
        : { x: points[0].x - points[1].x, z: points[0].z - points[1].z }
      const stopDistance = inbound ? length - 10 : 10
      const stopAt = samplePath(points, stopDistance)
      appendCrossMarker(stopPositions, stopAt, direction, width, 0.145, 0.46)
      const arrowDistance = inbound ? length - 29 : 29
      const arrowAt = samplePath(points, arrowDistance)
      const laneOffset = road.direction === 'two-way' ? Math.max(1.5, width / 2 - 1.75) : 0
      appendDirectionalArrow(arrowPositions, arrowAt, direction, 0.142, -laneOffset)
      for (let stripe = 0; stripe < 5; stripe += 1) {
        const distance = inbound ? length - 17 - stripe * 1.35 : 17 + stripe * 1.35
        const at = samplePath(points, distance)
        appendCrossMarker(crossingPositions, at, direction, width, 0.145, 0.58)
      }
    }
  }

  const add = (name: string, positions: number[], color: number, roughness = 0.9) => {
    const mesh = meshFromPositions(positions, new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02, side: THREE.DoubleSide }))
    if (mesh) {
      mesh.name = name
      group.add(mesh)
    }
  }
  add('simulation-sidewalks', sidewalkPositions, dark ? 0x424c50 : 0xaebbb7)
  add('simulation-asphalt', asphaltPositions, dark ? 0x20282d : 0x40484c)
  add('simulation-road-edges', roadEdgePositions, dark ? 0xa5b1ae : 0xf7f6ef, 0.7)
  add('simulation-junctions', junctionPositions, dark ? 0x252e33 : 0x465054)
  add('simulation-curbs', curbPositions, dark ? 0x879295 : 0xe3e7e5, 0.72)
  add('simulation-lane-markings', lanePositions, dark ? 0xe5ebe8 : 0xf4f5f0, 0.62)
  add('simulation-center-lines', centerlinePositions, dark ? 0xe4bc5a : 0xd9aa45, 0.62)
  add('simulation-turn-arrows', arrowPositions, dark ? 0xdfe6e1 : 0xffffff, 0.66)
  add('simulation-crosswalks', crossingPositions, dark ? 0xe6e8e2 : 0xf8faf5, 0.65)
  add('simulation-stop-lines', stopPositions, 0xffffff, 0.65)
  return group
}
