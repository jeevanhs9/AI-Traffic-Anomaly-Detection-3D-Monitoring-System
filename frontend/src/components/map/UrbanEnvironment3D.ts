import * as THREE from 'three'
import type { DemoNetwork, DemoRoadEdge } from '../../demo/demoNetwork'
import type { LocalRoadProjector } from './roadMesh'
import { roadSurfaceWidth } from './roadMesh'

type LocalPoint = { x: number; z: number }
type RoadSample = { point: LocalPoint; tangent: LocalPoint; normal: LocalPoint; distance: number }
type BuildingCategory = 'residential' | 'commercial' | 'office' | 'public' | 'shop' | 'park'
type BuildingLot = {
  x: number
  z: number
  width: number
  depth: number
  height: number
  yaw: number
  shade: number
  seed: number
  category: BuildingCategory
  frontageSide: number
  normal: LocalPoint
  tangent: LocalPoint
  roadHalfWidth: number
  streetSetback: number
  hasParking: boolean
}

type FacadePoint = { x: number; y: number; z: number; yaw: number }

const MAX_BUILDINGS = 260
const MAX_TREES = 1_200
const MAX_LAMPS = 260
const MAX_SHRUBS = 700
const MAX_WINDOWS = 6_000

function hash(value: string): number {
  let result = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) result = Math.imul(result ^ value.charCodeAt(index), 0x01000193)
  return result >>> 0
}

function samplePath(points: LocalPoint[], distance: number): LocalPoint {
  let remaining = Math.max(0, distance)
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]
    const to = points[index]
    const length = Math.hypot(to.x - from.x, to.z - from.z)
    if (remaining <= length || index === points.length - 1) {
      const amount = length > 0 ? Math.min(1, remaining / length) : 0
      return { x: from.x + (to.x - from.x) * amount, z: from.z + (to.z - from.z) * amount }
    }
    remaining -= length
  }
  return points[points.length - 1] ?? { x: 0, z: 0 }
}

function pathLength(points: LocalPoint[]): number {
  let total = 0
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z)
  }
  return total
}

function sampleRoad(points: LocalPoint[], length: number, distance: number): RoadSample | null {
  if (points.length < 2) return null
  const point = samplePath(points, Math.min(distance, length))
  const before = samplePath(points, Math.max(0, distance - 1.5))
  const after = samplePath(points, Math.min(length, distance + 1.5))
  const dx = after.x - before.x
  const dz = after.z - before.z
  const magnitude = Math.hypot(dx, dz)
  if (magnitude < 0.01) return null
  const tangent = { x: dx / magnitude, z: dz / magnitude }
  return { point, tangent, normal: { x: -tangent.z, z: tangent.x }, distance }
}

function roadLocalPoints(road: DemoRoadEdge, project: LocalRoadProjector): LocalPoint[] {
  return road.coordinates.map((point) => {
    const projected = project(point)
    return { x: projected.x, z: projected.z }
  })
}

function orientedPoint(x: number, z: number, yaw: number, localX: number, y: number, localZ: number): FacadePoint {
  const offset = new THREE.Vector3(localX, 0, localZ).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  return { x: x + offset.x, y, z: z + offset.z, yaw }
}

function buildingPoint(building: BuildingLot, localX: number, y: number, localZ: number): FacadePoint {
  return orientedPoint(building.x, building.z, building.yaw, localX, y, localZ)
}

function addInstances<T>(
  group: THREE.Group,
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  values: T[],
  place: (object: THREE.Object3D, value: T, index: number) => void,
  color?: (value: T, index: number) => THREE.Color,
): void {
  if (!values.length) return
  const mesh = new THREE.InstancedMesh(geometry, material, values.length)
  mesh.name = name
  mesh.frustumCulled = false
  const object = new THREE.Object3D()
  values.forEach((value, index) => {
    place(object, value, index)
    object.updateMatrix()
    mesh.setMatrixAt(index, object.matrix)
    if (color) mesh.setColorAt(index, color(value, index))
  })
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  group.add(mesh)
}

function makeBuildings(network: DemoNetwork, project: LocalRoadProjector): BuildingLot[] {
  const lots: BuildingLot[] = []
  const occupied = new Map<string, BuildingLot[]>()
  const cellSize = 34
  const canPlace = (x: number, z: number, radius: number): boolean => {
    const cellX = Math.floor(x / cellSize)
    const cellZ = Math.floor(z / cellSize)
    for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) {
      for (const existing of occupied.get(`${cellX + dx}:${cellZ + dz}`) ?? []) {
        const minGap = radius + Math.max(existing.width, existing.depth) * 0.36
        if (Math.hypot(existing.x - x, existing.z - z) < minGap) return false
      }
    }
    return true
  }

  for (const road of network.roads) {
    const points = roadLocalPoints(road, project)
    if (points.length < 2) continue
    const length = pathLength(points)
    const roadSeed = hash(road.id)
    const offset = 44 + roadSeed % 17
    const arterial = ['motorway', 'trunk', 'primary', 'secondary'].includes(road.roadClass)
    const residential = ['residential', 'living_street', 'service'].includes(road.roadClass)
    const buildingSpacing = arterial ? 53 + roadSeed % 11 : residential ? 88 + roadSeed % 14 : 68 + roadSeed % 13
    for (let distance = offset; distance < length - 34 && lots.length < MAX_BUILDINGS; distance += buildingSpacing) {
      const sample = sampleRoad(points, length, distance)
      if (!sample) continue
      for (const side of [-1, 1]) {
        if (lots.length >= MAX_BUILDINGS) break
        const seed = hash(`${road.id}:${Math.round(distance / 12)}:${side}`)
        const radialDistance = Math.hypot(sample.point.x, sample.point.z)
        const park = (!arterial && seed % 13 === 0) || (radialDistance > 1_100 && seed % 5 === 0)
        const category: BuildingCategory = park ? 'park'
          : seed % 43 === 0 ? 'public'
          : arterial ? seed % 4 === 0 ? 'office' : 'commercial'
          : residential ? seed % 5 === 0 ? 'shop' : 'residential'
          : seed % 4 === 0 ? 'shop' : 'residential'
        const width = category === 'park' ? 30 + seed % 19
          : category === 'office' || category === 'public' ? 23 + seed % 15
          : category === 'shop' ? 12 + seed % 10
          : category === 'commercial' ? 17 + seed % 13
          : 17 + seed % 13
        const depth = category === 'park' ? 30 + ((seed >>> 5) % 18)
          : category === 'office' || category === 'public' ? 19 + ((seed >>> 5) % 13)
          : category === 'shop' ? 11 + ((seed >>> 5) % 9)
          : 14 + ((seed >>> 5) % 14)
        const streetSetback = category === 'park' ? 4.5 : category === 'shop' ? 9 : category === 'office' ? 16 : 12
        const roadHalfWidth = roadSurfaceWidth(road) / 2
        const centerOffset = roadHalfWidth + streetSetback + width / 2
        const x = sample.point.x + sample.normal.x * side * centerOffset
        const z = sample.point.z + sample.normal.z * side * centerOffset
        const radius = Math.max(width, depth) / 2
        if (!canPlace(x, z, radius)) continue

        const centrality = Math.max(0, 1 - radialDistance / 1_350)
        const height = category === 'park' ? 0
          : category === 'shop' ? 7 + (seed >>> 9) % 9
          : category === 'public' ? 12 + (seed >>> 9) % 15
          : category === 'office' ? Math.min(78, 28 + (seed >>> 9) % 24 + centrality * 24)
          : category === 'commercial' ? Math.min(48, 12 + (seed >>> 9) % 20 + centrality * 12)
          : Math.min(48, 17 + (seed >>> 9) % 18 + centrality * 14)
        const lot: BuildingLot = {
          x,
          z,
          width,
          depth,
          height,
          yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
          shade: (seed >>> 16) % 6,
          seed,
          category,
          frontageSide: side,
          normal: sample.normal,
          tangent: sample.tangent,
          roadHalfWidth,
          streetSetback,
          hasParking: category !== 'park' && category !== 'public' && seed % 6 === 0,
        }
        lots.push(lot)
        const key = `${Math.floor(x / cellSize)}:${Math.floor(z / cellSize)}`
        const bucket = occupied.get(key) ?? []
        bucket.push(lot)
        occupied.set(key, bucket)
      }
    }
    if (lots.length >= MAX_BUILDINGS) break
  }
  return lots
}

function intersectionWaitingAreas(network: DemoNetwork, project: LocalRoadProjector): { pads: FacadePoint[]; tactileStrips: FacadePoint[] } {
  const arms = new Map<string, Array<{ direction: LocalPoint; halfWidth: number }>>()
  const addArm = (nodeId: string, direction: LocalPoint, halfWidth: number) => {
    const magnitude = Math.hypot(direction.x, direction.z)
    if (magnitude < 0.01) return
    const normalized = { x: direction.x / magnitude, z: direction.z / magnitude }
    const list = arms.get(nodeId) ?? []
    const duplicate = list.find((arm) => Math.abs(arm.direction.x * normalized.x + arm.direction.z * normalized.z) > 0.92)
    if (duplicate) duplicate.halfWidth = Math.max(duplicate.halfWidth, halfWidth)
    else list.push({ direction: normalized, halfWidth })
    arms.set(nodeId, list)
  }
  for (const road of network.roads) {
    const points = roadLocalPoints(road, project)
    if (points.length < 2) continue
    const first = points[0]
    const second = points[1]
    const last = points[points.length - 1]
    const previous = points[points.length - 2]
    const halfWidth = roadSurfaceWidth(road) / 2
    addArm(road.fromNode, { x: second.x - first.x, z: second.z - first.z }, halfWidth)
    addArm(road.toNode, { x: previous.x - last.x, z: previous.z - last.z }, halfWidth)
  }

  const pads: FacadePoint[] = []
  const tactileStrips: FacadePoint[] = []
  for (const intersection of network.intersections) {
    const candidates = arms.get(intersection.id) ?? []
    let pair: [typeof candidates[number], typeof candidates[number]] | null = null
    let strongestCrossing = 0
    for (let first = 0; first < candidates.length; first += 1) for (let second = first + 1; second < candidates.length; second += 1) {
      const crossing = 1 - Math.abs(candidates[first].direction.x * candidates[second].direction.x
        + candidates[first].direction.z * candidates[second].direction.z)
      if (crossing > strongestCrossing) {
        strongestCrossing = crossing
        pair = [candidates[first], candidates[second]]
      }
    }
    if (!pair || strongestCrossing < 0.35) continue
    const center = project(intersection.point)
    const [first, second] = pair
    const firstOffset = first.halfWidth + 3.8
    const secondOffset = second.halfWidth + 3.8
    const yaw = Math.atan2(first.direction.x, first.direction.z)
    for (const signA of [-1, 1]) for (const signB of [-1, 1]) {
      const x = center.x + first.direction.x * signA * firstOffset + second.direction.x * signB * secondOffset
      const z = center.z + first.direction.z * signA * firstOffset + second.direction.z * signB * secondOffset
      pads.push({ x, y: 0.052, z, yaw })
      tactileStrips.push(orientedPoint(x, z, yaw, 0, 0.09, -signA * 1.45))
    }
  }
  return { pads, tactileStrips }
}

function addSkyline(group: THREE.Group, roads: LocalPoint[][], dark: boolean): number {
  if (!roads.length) return 0
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const road of roads) for (const point of road) {
    minX = Math.min(minX, point.x)
    maxX = Math.max(maxX, point.x)
    minZ = Math.min(minZ, point.z)
    maxZ = Math.max(maxZ, point.z)
  }
  const centerX = (minX + maxX) / 2
  const centerZ = (minZ + maxZ) / 2
  const radiusX = (maxX - minX) / 2 + 300
  const radiusZ = (maxZ - minZ) / 2 + 300
  const towers = Array.from({ length: 36 }, (_, index) => {
    const angle = (index / 36) * Math.PI * 2
    const seed = hash(`skyline:${index}`)
    const radiusShift = 40 + seed % 150
    return {
      x: centerX + Math.cos(angle) * (radiusX + radiusShift),
      z: centerZ + Math.sin(angle) * (radiusZ + radiusShift),
      width: 14 + seed % 15,
      depth: 13 + ((seed >>> 4) % 15),
      height: 36 + ((seed >>> 8) % 76),
      yaw: angle * 0.35,
      shade: seed % 4,
    }
  })
  const skylineTones = dark
    ? [0x253238, 0x28363b, 0x222f35, 0x2b383c]
    : [0xb5c1bd, 0xbac5c1, 0xafbbb7, 0xc0cac6]
  addInstances(
    group,
    'urban-distant-skyline',
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0.02 }),
    towers,
    (object, tower) => {
      object.position.set(tower.x, tower.height / 2, tower.z)
      object.rotation.y = tower.yaw
      object.scale.set(tower.width, tower.height, tower.depth)
    },
    (tower) => new THREE.Color(skylineTones[tower.shade]),
  )
  return towers.length
}

/** Adds deterministic, instanced city context around the existing road geometry. */
export function createUrbanEnvironment(network: DemoNetwork, project: LocalRoadProjector, dark = true): THREE.Group {
  const group = new THREE.Group()
  group.name = 'urban-environment-3d'
  const roadLines = network.roads.map((road) => roadLocalPoints(road, project)).filter((points) => points.length > 1)
  const lots = makeBuildings(network, project)
  const buildings = lots.filter((lot): lot is BuildingLot & { category: Exclude<BuildingCategory, 'park'> } => lot.category !== 'park')
  const parks = lots.filter((lot): lot is BuildingLot & { category: 'park' } => lot.category === 'park')
  const intersectionAreas = intersectionWaitingAreas(network, project)
  const buildingPalette: Record<Exclude<BuildingCategory, 'park'>, number[]> = dark ? {
    residential: [0x687a75, 0x746e60, 0x526c70, 0x7b7464, 0x586b64, 0x827665],
    commercial: [0x8b745c, 0x75685a, 0x77614c, 0x9a795c, 0x74684e, 0x8c6e54],
    office: [0x55727c, 0x607985, 0x4f6874, 0x6c8790, 0x49646e, 0x789096],
    public: [0x8b8876, 0x9a907c, 0x777d76, 0xa49b87, 0x898b7f, 0xb0a38c],
    shop: [0x89755c, 0xa18463, 0x78694f, 0x9d8061, 0x89704f, 0x736858],
  } : {
    residential: [0xc4b7a0, 0xa7b8b3, 0xd1c9b8, 0x9fafad, 0xb7a18b, 0x9baeb0],
    commercial: [0xc5aa87, 0xc4b7a0, 0xd3c2a4, 0xb69a7b, 0xcbbb9f, 0xa89578],
    office: [0x8eaab0, 0x9eb6bc, 0x7d9da7, 0xa4b9bd, 0x7895a0, 0xb3c1c2],
    public: [0xc9c3b4, 0xd4c8b2, 0xb8c0b8, 0xddd4c1, 0xaeb8b2, 0xc2b59d],
    shop: [0xc9aa85, 0xd0b591, 0xb99b7c, 0xd9c39f, 0xc1a17d, 0xb8a283],
  }
  const buildingGeometry = new THREE.BoxGeometry(1, 1, 1)
  const buildingMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.035 })
  addInstances(group, 'urban-building-facades', buildingGeometry, buildingMaterial, buildings, (object, building) => {
    object.position.set(building.x, 0.04 + building.height / 2, building.z)
    object.rotation.y = building.yaw
    object.scale.set(building.width, building.height, building.depth)
  }, (building) => new THREE.Color(buildingPalette[building.category][building.shade]))

  addInstances(group, 'urban-building-sites', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x3c4847 : 0xc5c9c4, roughness: 0.93 }), buildings,
    (object, building) => {
      object.position.set(building.x, -0.025, building.z)
      object.rotation.y = building.yaw
      object.scale.set(building.width + 1.8, 0.08, building.depth + 1.8)
    }, (building) => new THREE.Color(building.category === 'office' ? (dark ? 0x414f52 : 0xb5c0bd)
      : building.category === 'shop' || building.category === 'commercial' ? (dark ? 0x51483d : 0xc9bfad)
        : dark ? 0x414b47 : 0xc4c7bf))

  addInstances(group, 'urban-pedestrian-waiting-pads', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x535d5f : 0xc1c7c5, roughness: 0.88 }), intersectionAreas.pads,
    (object, pad) => {
      object.position.set(pad.x, pad.y, pad.z)
      object.rotation.y = pad.yaw
      object.scale.set(4.2, 0.08, 4.2)
    })
  addInstances(group, 'urban-pedestrian-tactile-strips', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0xb09b69 : 0xd1b86e, roughness: 0.82 }), intersectionAreas.tactileStrips,
    (object, strip) => {
      object.position.set(strip.x, strip.y, strip.z)
      object.rotation.y = strip.yaw
      object.scale.set(3.5, 0.035, 0.28)
    })

  addInstances(group, 'urban-building-roof-rims', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x85908b : 0xe0e2dc, roughness: 0.74 }), buildings,
    (object, building) => {
      object.position.set(building.x, building.height + 0.15, building.z)
      object.rotation.y = building.yaw
      object.scale.set(building.width * 1.035, 0.3, building.depth * 1.035)
    })

  const pitchedRoofBuildings = buildings.filter((building) => building.category === 'shop'
    || (building.category === 'residential' && building.seed % 7 === 0))
  addInstances(group, 'urban-pitched-roof-forms', new THREE.ConeGeometry(0.72, 1, 4).rotateY(Math.PI / 4),
    new THREE.MeshStandardMaterial({ color: dark ? 0x4d5050 : 0x766d61, roughness: 0.89 }), pitchedRoofBuildings,
    (object, building) => {
      object.position.set(building.x, building.height + 1.9, building.z)
      object.rotation.y = building.yaw
      object.scale.set(building.width * 0.82, 3.8, building.depth * 0.82)
    }, (building) => new THREE.Color(building.category === 'shop' ? (dark ? 0x725a47 : 0x97795c) : (dark ? 0x525b57 : 0x92958c)))

  addInstances(group, 'urban-public-entry-pillars', new THREE.CylinderGeometry(0.22, 0.27, 4.6, 6),
    new THREE.MeshStandardMaterial({ color: dark ? 0xb5ad96 : 0xe7dfca, roughness: 0.75 }),
    buildings.filter((building) => building.category === 'public').flatMap((building) => [-1, 0, 1].map((slot) => ({ building, slot }))),
    (object, item) => {
      const { building, slot } = item
      const localX = building.frontageSide * (building.width / 2 + 0.45)
      const localZ = slot * Math.min(5.2, building.depth / 4)
      const local = new THREE.Vector3(localX, 0, localZ).applyAxisAngle(new THREE.Vector3(0, 1, 0), building.yaw)
      object.position.set(building.x + local.x, 2.35, building.z + local.z)
      object.rotation.y = building.yaw
    })

  const windows: Array<{ x: number; y: number; z: number; yaw: number; shade: number }> = []
  for (const building of buildings) {
    const floors = Math.min(12, Math.max(2, Math.floor(building.height / 4.2)))
    const depthColumns = Math.max(2, Math.min(5, Math.floor(building.depth / 4)))
    const widthColumns = Math.max(2, Math.min(5, Math.floor(building.width / 4)))
    for (const side of [-1, 1]) for (let floor = 0; floor < floors; floor += 1) {
      for (let column = 0; column < depthColumns; column += 1) {
        if (windows.length >= MAX_WINDOWS) break
        const localZ = -building.depth / 2 + (column + 0.5) * building.depth / depthColumns
        const localX = side * (building.width / 2 + 0.06)
        const point = buildingPoint(building, localX, 3.0 + floor * 4.1, localZ)
        const instanceSeed = hash(`${building.seed}:window:${side}:${floor}:${column}`)
        windows.push({
          x: point.x,
          y: point.y,
          z: point.z,
          yaw: building.yaw,
          shade: instanceSeed % 5,
        })
      }
      for (let column = 0; column < widthColumns; column += 1) {
        if (windows.length >= MAX_WINDOWS) break
        const localX = -building.width / 2 + (column + 0.5) * building.width / widthColumns
        const localZ = side * (building.depth / 2 + 0.06)
        const point = buildingPoint(building, localX, 3.0 + floor * 4.1, localZ)
        const instanceSeed = hash(`${building.seed}:end-window:${side}:${floor}:${column}`)
        windows.push({
          x: point.x,
          y: point.y,
          z: point.z,
          yaw: building.yaw + Math.PI / 2,
          shade: instanceSeed % 5,
        })
      }
    }
    if (windows.length >= MAX_WINDOWS) break
  }
  const windowTones = dark ? [0xffd08a, 0xffe0a5, 0xdce7e7, 0x95b6c1, 0xf1b969] : [0x6f8f99, 0x89a2a6, 0xc4c9c5, 0x8b9ca0, 0xb3b9b2]
  addInstances(group, 'urban-window-light-instances', new THREE.BoxGeometry(0.09, 1.12, 1.65),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: dark ? 0xa4692d : 0x000000,
      emissiveIntensity: dark ? 0.28 : 0,
      roughness: 0.42,
      metalness: 0.04,
    }), windows, (object, window) => {
      object.position.set(window.x, window.y, window.z)
      object.rotation.y = window.yaw
    }, (window) => new THREE.Color(windowTones[window.shade]))

  const storefronts = buildings.filter((building) => building.category === 'shop' || building.category === 'commercial')
  const doors = storefronts.map((building) => ({ building, point: buildingPoint(building, building.frontageSide * (building.width / 2 + 0.08), 1.35, 0) }))
  addInstances(group, 'urban-storefront-doors', new THREE.BoxGeometry(0.13, 2.55, 1.3),
    new THREE.MeshStandardMaterial({ color: dark ? 0x17262b : 0x425158, roughness: 0.5, metalness: 0.12 }), doors,
    (object, item) => {
      object.position.set(item.point.x, item.point.y, item.point.z)
      object.rotation.y = item.point.yaw
    })

  addInstances(group, 'urban-shop-awnings', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 }), storefronts,
    (object, building) => {
      const point = buildingPoint(building, building.frontageSide * (building.width / 2 + 0.62), 3.5, 0)
      object.position.set(point.x, point.y, point.z)
      object.rotation.y = point.yaw
      object.scale.set(1.25, 0.2, Math.min(8.5, building.depth * 0.72))
    }, (building) => new THREE.Color(building.category === 'shop'
      ? [0x9d6048, 0xc89a56, 0x597f82, 0x926d8b][building.seed % 4]
      : [0x776852, 0x55737a, 0x9a6e50, 0x62775f][building.seed % 4]))

  const shopSigns = storefronts.map((building) => ({
    building,
    point: buildingPoint(building, building.frontageSide * (building.width / 2 + 0.12), 5.0, 0),
  }))
  addInstances(group, 'urban-shop-signboards', new THREE.BoxGeometry(0.16, 0.78, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x20323a : 0x465a60, emissive: dark ? 0x182830 : 0x000000, emissiveIntensity: dark ? 0.16 : 0, roughness: 0.55 }), shopSigns,
    (object, item) => {
      object.position.set(item.point.x, item.point.y, item.point.z)
      object.rotation.y = item.point.yaw
      object.scale.z = Math.min(4.2, item.building.depth * 0.55)
    }, (item) => new THREE.Color(item.building.category === 'shop' ? 0xd4ad68 : 0x94aeb0))

  const balconies = buildings.filter((building) => building.category === 'residential').flatMap((building) => {
    const floors = Math.min(5, Math.floor((building.height - 5) / 7.5))
    const columns = Math.max(2, Math.min(3, Math.floor(building.depth / 6)))
    return Array.from({ length: Math.max(0, floors) }, (_, floor) => Array.from({ length: columns }, (_, column) => {
      const localZ = -building.depth / 2 + (column + 0.5) * building.depth / columns
      const y = 3.3 + floor * 7.5
      return {
        building,
        slab: buildingPoint(building, building.frontageSide * (building.width / 2 + 0.42), y, localZ),
        rail: buildingPoint(building, building.frontageSide * (building.width / 2 + 0.95), y + 0.42, localZ),
      }
    })).flat()
  })
  addInstances(group, 'urban-residential-balcony-slabs', new THREE.BoxGeometry(0.9, 0.12, 2.25),
    new THREE.MeshStandardMaterial({ color: dark ? 0x7a8581 : 0xcbd0cb, roughness: 0.72 }), balconies,
    (object, item) => {
      object.position.set(item.slab.x, item.slab.y, item.slab.z)
      object.rotation.y = item.slab.yaw
    })
  addInstances(group, 'urban-residential-balcony-rails', new THREE.BoxGeometry(0.08, 0.56, 2.25),
    new THREE.MeshStandardMaterial({ color: dark ? 0xa2aaa3 : 0xe1e4df, roughness: 0.5, metalness: 0.16 }), balconies,
    (object, item) => {
      object.position.set(item.rail.x, item.rail.y, item.rail.z)
      object.rotation.y = item.rail.yaw
    })

  const officeFins = buildings.filter((building) => building.category === 'office').flatMap((building) => {
    const columns = Math.min(4, Math.max(2, Math.floor(building.depth / 6)))
    return Array.from({ length: columns }, (_, index) => ({
      building,
      point: buildingPoint(building, building.frontageSide * (building.width / 2 + 0.1), building.height / 2, -building.depth / 2 + (index + 0.5) * building.depth / columns),
    }))
  })
  addInstances(group, 'urban-office-facade-fins', new THREE.BoxGeometry(0.14, 1, 0.3),
    new THREE.MeshStandardMaterial({ color: dark ? 0x9ab5bb : 0xd8e0df, roughness: 0.45, metalness: 0.24 }), officeFins,
    (object, item) => {
      object.position.set(item.point.x, item.point.y, item.point.z)
      object.rotation.y = item.point.yaw
      object.scale.y = Math.max(7, item.building.height - 0.6)
    })

  const roofUnits = buildings.filter((building) => building.seed % 3 === 0).slice(0, 110)
  addInstances(group, 'urban-rooftop-equipment', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x879394 : 0x9da9a7, roughness: 0.72, metalness: 0.22 }), roofUnits,
    (object, building) => {
      const x = (building.seed % 2 ? 1 : -1) * building.width * 0.22
      const z = (building.seed % 5 ? 1 : -1) * building.depth * 0.18
      const local = new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), building.yaw)
      object.position.set(building.x + local.x, building.height + 0.85, building.z + local.z)
      object.rotation.y = building.yaw
      object.scale.set(3.2, 1.3, 2.6)
    })

  addInstances(group, 'urban-neighborhood-parks', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x36533f : 0x78956b, roughness: 1 }), parks,
    (object, park) => {
      object.position.set(park.x, -0.026, park.z)
      object.rotation.y = park.yaw
      object.scale.set(park.width, 0.08, park.depth)
    }, (park) => new THREE.Color(park.shade % 2 ? (dark ? 0x3a5b42 : 0x809a72) : (dark ? 0x425f43 : 0x8aa276)))

  addInstances(group, 'urban-park-walking-paths', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x77817b : 0xc5c8bf, roughness: 0.92 }), parks,
    (object, park) => {
      object.position.set(park.x, 0.025, park.z)
      object.rotation.y = park.yaw
      object.scale.set(2.5, 0.045, park.depth * 0.82)
    })

  const parkingLots = buildings.filter((building) => building.hasParking).slice(0, 42).map((building) => {
    const accessSide = building.seed % 2 ? 1 : -1
    const localZ = accessSide * (building.depth / 2 + 11)
    return { building, accessSide, localZ, point: buildingPoint(building, 0, 0, localZ) }
  })
  addInstances(group, 'urban-private-parking-areas', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x252e32 : 0x666d70, roughness: 0.95 }), parkingLots,
    (object, lot) => {
      object.position.set(lot.point.x, -0.005, lot.point.z)
      object.rotation.y = lot.building.yaw
      object.scale.set(9.2, 0.065, 21)
    })
  const parkingDriveways = parkingLots.map((lot) => {
    const gap = Math.max(5.5, lot.building.streetSetback + lot.building.width / 2 - 3.1)
    const point = buildingPoint(lot.building, lot.building.frontageSide * gap / 2, -0.005, lot.localZ)
    return { ...lot, gap, point }
  })
  addInstances(group, 'urban-parking-access-lanes', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x323b3e : 0x777d7d, roughness: 0.92 }), parkingDriveways,
    (object, lot) => {
      object.position.set(lot.point.x, lot.point.y, lot.point.z)
      object.rotation.y = lot.building.yaw
      object.scale.set(lot.gap, 0.07, 4.6)
    })
  const parkingMarkings = parkingLots.flatMap((lot) => [-2, -1, 0, 1, 2].map((slot) => ({
    building: lot.building,
    point: buildingPoint(lot.building, 0, 0.035, lot.localZ + slot * 4.1),
  })))
  addInstances(group, 'urban-parking-space-markings', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: dark ? 0xb7c0b9 : 0xf4f1e5 }), parkingMarkings,
    (object, line) => {
      object.position.set(line.point.x, line.point.y, line.point.z)
      object.rotation.y = line.point.yaw
      object.scale.set(8.4, 0.035, 0.12)
    })

  const parkedVehicles: Array<{ point: FacadePoint; shade: number }> = []
  for (const lot of parkingLots) for (let slot = 0; slot < 4; slot += 1) {
    const seed = hash(`${lot.building.seed}:parked:${slot}`)
    if (seed % 4 === 0 || parkedVehicles.length >= 96) continue
    const localZ = lot.localZ + (slot - 1.5) * 4.1
    parkedVehicles.push({
      point: buildingPoint(lot.building, 0, 0, localZ),
      shade: seed % 6,
    })
  }
  const parkedPalette = dark ? [0x819196, 0x516f7a, 0x8a6d56, 0xa6aaa2, 0x59675f, 0x9c574d]
    : [0xd5d9d4, 0x577d91, 0x967458, 0xaaaead, 0x63766b, 0x9d5149]
  addInstances(group, 'urban-decorative-parked-vehicles', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.16 }), parkedVehicles,
    (object, vehicle) => {
      object.position.set(vehicle.point.x, 0.52, vehicle.point.z)
      object.rotation.y = vehicle.point.yaw
      object.scale.set(1.82, 0.9, 4.25)
    }, (vehicle) => new THREE.Color(parkedPalette[vehicle.shade]))
  addInstances(group, 'urban-decorative-parked-vehicle-cabins', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x49616b : 0x82969a, roughness: 0.36, metalness: 0.12 }), parkedVehicles,
    (object, vehicle) => {
      object.position.set(vehicle.point.x, 1.24, vehicle.point.z)
      object.rotation.y = vehicle.point.yaw
      object.scale.set(1.42, 0.58, 2.2)
    })

  const trees: Array<{ x: number; z: number; scale: number; shade: number; yaw: number }> = []
  const shrubs: Array<{ x: number; z: number; scale: number; shade: number }> = []
  const lamps: Array<{ x: number; z: number; yaw: number; side: number }> = []
  const lawns: Array<{ x: number; z: number; yaw: number; scale: number }> = []
  const roadSigns: Array<{ x: number; z: number; yaw: number; shade: number }> = []
  const utilityBoxes: Array<{ x: number; z: number; yaw: number; shade: number }> = []
  const hydrants: FacadePoint[] = []
  const busShelters: Array<{ x: number; z: number; yaw: number; side: number }> = []
  const medianSegments: Array<{ x: number; z: number; yaw: number }> = []
  const parkBenches: FacadePoint[] = []
  for (const park of parks) {
    for (const localX of [-park.width * 0.24, park.width * 0.24]) for (const localZ of [-park.depth * 0.24, park.depth * 0.24]) {
      const point = buildingPoint(park, localX, 0, localZ)
      trees.push({ x: point.x, z: point.z, scale: 0.78 + (park.seed % 5) * 0.08, shade: park.shade, yaw: park.yaw })
    }
    for (const localZ of [-park.depth * 0.32, park.depth * 0.32]) parkBenches.push(buildingPoint(park, park.width * 0.25, 0, localZ))
  }
  const treeBuckets = new Set<string>()
  for (const road of network.roads) {
    const points = roadLocalPoints(road, project)
    if (points.length < 2) continue
    const length = pathLength(points)
    const seed = hash(road.id)
    const width = roadSurfaceWidth(road)
    const start = 27 + seed % 18
    for (let distance = start; distance < length - 25 && trees.length < MAX_TREES; distance += 47 + seed % 12) {
      const sample = sampleRoad(points, length, distance)
      if (!sample) continue
      const yaw = Math.atan2(sample.tangent.x, sample.tangent.z)
      for (const side of [-1, 1]) {
        if (trees.length >= MAX_TREES) break
        const offset = width / 2 + 6.8
        const x = sample.point.x + sample.normal.x * side * offset
        const z = sample.point.z + sample.normal.z * side * offset
        const bucket = `${Math.round(x / 8)}:${Math.round(z / 8)}`
        if (treeBuckets.has(bucket)) continue
        treeBuckets.add(bucket)
        const treeSeed = hash(`${road.id}:tree:${Math.round(distance / 8)}:${side}`)
        const scale = 0.78 + (treeSeed % 53) / 100
        trees.push({ x, z, scale, shade: treeSeed % 5, yaw })
        lawns.push({ x: sample.point.x + sample.normal.x * side * (width / 2 + 5.6), z: sample.point.z + sample.normal.z * side * (width / 2 + 5.6), yaw, scale: 1 })
        if (treeSeed % 3 === 0) for (const along of [-2.8, 2.8]) {
          const shrubX = x + sample.tangent.x * along + sample.normal.x * side * 2.6
          const shrubZ = z + sample.tangent.z * along + sample.normal.z * side * 2.6
          shrubs.push({ x: shrubX, z: shrubZ, scale: 0.72 + (treeSeed % 4) * 0.12, shade: treeSeed % 4 })
          if (shrubs.length >= MAX_SHRUBS) break
        }
      }
    }
    for (let distance = 55 + seed % 29; distance < length - 32 && lamps.length < MAX_LAMPS; distance += 104 + seed % 15) {
      const sample = sampleRoad(points, length, distance)
      if (!sample) continue
      const side = Math.floor(distance / 104) % 2 ? 1 : -1
      lamps.push({
        x: sample.point.x + sample.normal.x * side * (width / 2 + 4.2),
        z: sample.point.z + sample.normal.z * side * (width / 2 + 4.2),
        yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
        side,
      })
    }
    for (let distance = 52 + seed % 39; distance < length - 28 && roadSigns.length < 90; distance += 238 + seed % 47) {
      const sample = sampleRoad(points, length, distance)
      if (!sample) continue
      const side = Math.floor(distance / 238) % 2 ? 1 : -1
      roadSigns.push({
        x: sample.point.x + sample.normal.x * side * (width / 2 + 4.1),
        z: sample.point.z + sample.normal.z * side * (width / 2 + 4.1),
        yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
        shade: hash(`${road.id}:sign:${Math.round(distance / 10)}`) % 3,
      })
    }
    for (let distance = 118 + seed % 51; distance < length - 25 && utilityBoxes.length < 72; distance += 224 + seed % 35) {
      const sample = sampleRoad(points, length, distance)
      if (!sample) continue
      const side = Math.floor(distance / 224) % 2 ? -1 : 1
      utilityBoxes.push({
        x: sample.point.x + sample.normal.x * side * (width / 2 + 3.5),
        z: sample.point.z + sample.normal.z * side * (width / 2 + 3.5),
        yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
        shade: seed % 4,
      })
    }
    if (['primary', 'secondary', 'residential', 'service'].includes(road.roadClass)) {
      for (let distance = 164 + seed % 37; distance < length - 32 && hydrants.length < 80; distance += 318 + seed % 31) {
        const sample = sampleRoad(points, length, distance)
        if (!sample) continue
        const side = hash(`${road.id}:hydrant:${Math.round(distance)}`) % 2 ? -1 : 1
        hydrants.push({
          x: sample.point.x + sample.normal.x * side * (width / 2 + 3.8),
          y: 0.42,
          z: sample.point.z + sample.normal.z * side * (width / 2 + 3.8),
          yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
        })
      }
    }
    if (['motorway', 'trunk', 'primary', 'secondary'].includes(road.roadClass)
      && length > 320 && seed % 2 === 0 && busShelters.length < 14) {
      const stopDistance = length * (0.42 + (seed % 17) / 100)
      const sample = sampleRoad(points, length, stopDistance)
      if (sample) {
        const side = seed % 4 < 2 ? -1 : 1
        busShelters.push({
          x: sample.point.x + sample.normal.x * side * (width / 2 + 8.8),
          z: sample.point.z + sample.normal.z * side * (width / 2 + 8.8),
          yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
          side,
        })
      }
    }
    // Median planters only occupy the center refuge on four-lane divided-flow
    // roads; they stop well before junction approaches and remain outside lanes.
    if (road.direction === 'two-way' && road.lanes === 4) {
      for (let distance = 43; distance < length - 38 && medianSegments.length < 180; distance += 34) {
        const sample = sampleRoad(points, length, distance)
        if (sample) medianSegments.push({ x: sample.point.x, z: sample.point.z, yaw: Math.atan2(sample.tangent.x, sample.tangent.z) })
      }
    }
    if (trees.length >= MAX_TREES && lamps.length >= MAX_LAMPS) break
  }

  addInstances(group, 'urban-planted-verges', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x294437 : 0x708e68, roughness: 1 }), lawns,
    (object, lawn) => {
      object.position.set(lawn.x, -0.015, lawn.z)
      object.rotation.y = lawn.yaw
      object.scale.set(4.8 * lawn.scale, 0.07, 10.5 * lawn.scale)
    }, (_lawn, index) => new THREE.Color(index % 3 ? (dark ? 0x34553d : 0x78966a) : (dark ? 0x435d42 : 0x86a373)))

  addInstances(group, 'urban-tree-trunks', new THREE.CylinderGeometry(0.18, 0.27, 3.2, 6),
    new THREE.MeshStandardMaterial({ color: dark ? 0x725a42 : 0x78604a, roughness: 0.97 }), trees,
    (object, tree) => {
      object.position.set(tree.x, 1.6 * tree.scale, tree.z)
      object.rotation.y = tree.yaw
      object.scale.setScalar(tree.scale)
    })
  const foliage = dark ? [0x477454, 0x3f684d, 0x567c58, 0x426d5d, 0x617c55] : [0x598655, 0x6a965d, 0x4c7f55, 0x689568, 0x799d61]
  addInstances(group, 'urban-tree-canopies', new THREE.ConeGeometry(1.9, 3.7, 7),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 }), trees,
    (object, tree) => {
      object.position.set(tree.x, 4.0 * tree.scale, tree.z)
      object.rotation.y = tree.yaw
      object.scale.set(tree.scale, tree.scale, tree.scale)
    }, (tree) => new THREE.Color(foliage[tree.shade]))
  addInstances(group, 'urban-tree-crowns', new THREE.IcosahedronGeometry(1.35, 0),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98 }), trees,
    (object, tree) => {
      object.position.set(tree.x, 4.2 * tree.scale, tree.z)
      object.scale.set(1.1 * tree.scale, 1.2 * tree.scale, 1.1 * tree.scale)
    }, (tree) => new THREE.Color(foliage[(tree.shade + 2) % foliage.length]))
  addInstances(group, 'urban-shrubs', new THREE.IcosahedronGeometry(0.78, 0),
    new THREE.MeshStandardMaterial({ color: dark ? 0x456b4b : 0x719267, roughness: 1 }), shrubs,
    (object, shrub) => {
      object.position.set(shrub.x, 0.62 * shrub.scale, shrub.z)
      object.scale.set(1.25 * shrub.scale, 0.82 * shrub.scale, shrub.scale)
    }, (shrub) => new THREE.Color(shrub.shade % 2 ? 0x537957 : 0x698a58))

  addInstances(group, 'urban-park-benches', new THREE.BoxGeometry(0.48, 0.14, 1.7),
    new THREE.MeshStandardMaterial({ color: dark ? 0x95775a : 0x80694f, roughness: 0.82 }), parkBenches,
    (object, bench) => {
      object.position.set(bench.x, 0.62, bench.z)
      object.rotation.y = bench.yaw
    })
  addInstances(group, 'urban-park-bench-backs', new THREE.BoxGeometry(0.12, 0.68, 1.7),
    new THREE.MeshStandardMaterial({ color: dark ? 0x667579 : 0x737e7d, roughness: 0.58, metalness: 0.22 }), parkBenches,
    (object, bench) => {
      const back = orientedPoint(bench.x, bench.z, bench.yaw, 0.34, 0, 0)
      object.position.set(back.x, 0.96, back.z)
      object.rotation.y = bench.yaw
    })

  addInstances(group, 'urban-landscaped-medians', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x53605a : 0x89948b, roughness: 0.82 }), medianSegments,
    (object, median) => {
      object.position.set(median.x, 0.29, median.z)
      object.rotation.y = median.yaw
      object.scale.set(1.2, 0.4, 32)
    })
  const medianPlants = medianSegments.flatMap((median) => [-8, 0, 8].map((distance) => {
    const offset = new THREE.Vector3(0, 0, distance).applyAxisAngle(new THREE.Vector3(0, 1, 0), median.yaw)
    return { x: median.x + offset.x, z: median.z + offset.z, yaw: median.yaw, shade: Math.abs(Math.round(median.x + median.z)) % 4 }
  }))
  addInstances(group, 'urban-median-shrubs', new THREE.IcosahedronGeometry(0.46, 0),
    new THREE.MeshStandardMaterial({ color: dark ? 0x52764f : 0x719063, roughness: 0.96 }), medianPlants,
    (object, plant) => {
      object.position.set(plant.x, 0.64, plant.z)
      object.rotation.y = plant.yaw
      object.scale.set(1.35, 0.95, 1.4)
    }, (plant) => new THREE.Color(plant.shade % 2 ? 0x4d7048 : 0x668753))

  const lampPoleMaterial = new THREE.MeshStandardMaterial({ color: 0x65747a, roughness: 0.56, metalness: 0.42 })
  const lampArmMaterial = new THREE.MeshStandardMaterial({ color: 0x748187, roughness: 0.5, metalness: 0.38 })
  const lampHeadMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0xffd49b : 0xcbd5d4, emissive: dark ? 0xa96d31 : 0x000000, emissiveIntensity: dark ? 0.48 : 0, roughness: 0.42, metalness: 0.16 })
  addInstances(group, 'urban-streetlight-poles', new THREE.CylinderGeometry(0.075, 0.13, 6.1, 7), lampPoleMaterial, lamps,
    (object, lamp) => {
      object.position.set(lamp.x, 3.05, lamp.z)
      object.rotation.y = lamp.yaw
    })
  addInstances(group, 'urban-streetlight-arms', new THREE.BoxGeometry(1.75, 0.12, 0.13), lampArmMaterial, lamps,
    (object, lamp) => {
      object.position.set(lamp.x + Math.cos(lamp.yaw) * lamp.side * 0.82, 5.95, lamp.z - Math.sin(lamp.yaw) * lamp.side * 0.82)
      object.rotation.y = lamp.yaw
    })
  addInstances(group, 'urban-streetlight-fixtures', new THREE.BoxGeometry(0.42, 0.18, 0.82), lampHeadMaterial, lamps,
    (object, lamp) => {
      object.position.set(lamp.x + Math.cos(lamp.yaw) * lamp.side * 1.55, 5.83, lamp.z - Math.sin(lamp.yaw) * lamp.side * 1.55)
      object.rotation.y = lamp.yaw
    })

  addInstances(group, 'urban-road-sign-posts', new THREE.CylinderGeometry(0.055, 0.085, 3.5, 6),
    new THREE.MeshStandardMaterial({ color: 0x7f8b8c, roughness: 0.55, metalness: 0.42 }), roadSigns,
    (object, sign) => {
      object.position.set(sign.x, 1.75, sign.z)
      object.rotation.y = sign.yaw
    })
  const signTones = [0xe5d5a5, 0x4e8ca5, 0xd6ded9]
  addInstances(group, 'urban-road-sign-boards', new THREE.BoxGeometry(1.08, 0.86, 0.12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.08 }), roadSigns,
    (object, sign) => {
      object.position.set(sign.x, 3.25, sign.z)
      object.rotation.y = sign.yaw
    }, (sign) => new THREE.Color(signTones[sign.shade]))
  const signFaces = roadSigns.map((sign) => ({ ...sign, point: orientedPoint(sign.x, sign.z, sign.yaw, 0, 3.25, 0.08) }))
  addInstances(group, 'urban-road-sign-faces', new THREE.BoxGeometry(0.9, 0.68, 0.035),
    new THREE.MeshStandardMaterial({ color: dark ? 0x243b43 : 0xf0eee4, roughness: 0.55, emissive: dark ? 0x111b20 : 0x000000, emissiveIntensity: dark ? 0.08 : 0 }), signFaces,
    (object, sign) => {
      object.position.set(sign.point.x, sign.point.y, sign.point.z)
      object.rotation.y = sign.point.yaw
    })

  addInstances(group, 'urban-utility-cabinets', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x596563 : 0x9ea9a5, roughness: 0.78, metalness: 0.12 }), utilityBoxes,
    (object, cabinet) => {
      object.position.set(cabinet.x, 0.82, cabinet.z)
      object.rotation.y = cabinet.yaw
      object.scale.set(1.05, 1.64, 0.82)
    }, (cabinet) => new THREE.Color(cabinet.shade % 2 ? 0x677775 : 0x7c8274))

  addInstances(group, 'urban-fire-hydrants', new THREE.CylinderGeometry(0.2, 0.25, 0.72, 8),
    new THREE.MeshStandardMaterial({ color: dark ? 0xb64d3e : 0xc74f42, roughness: 0.65, metalness: 0.08 }), hydrants,
    (object, hydrant) => {
      object.position.set(hydrant.x, hydrant.y, hydrant.z)
      object.rotation.y = hydrant.yaw
    })

  // Repeated short bollards protect pedestrian waiting pads without occupying vehicle lanes.
  const pedestrianBollards = intersectionAreas.pads.flatMap((pad) => [-1, 1].map((side) =>
    orientedPoint(pad.x, pad.z, pad.yaw, side * 2.45, 0.42, -1.65)))
  addInstances(group, 'urban-pedestrian-bollards', new THREE.CylinderGeometry(0.09, 0.13, 0.72, 7),
    new THREE.MeshStandardMaterial({ color: dark ? 0x899396 : 0x778386, roughness: 0.5, metalness: 0.34 }), pedestrianBollards,
    (object, bollard) => {
      object.position.set(bollard.x, bollard.y, bollard.z)
      object.rotation.y = bollard.yaw
    })

  const busShelterPosts = busShelters.flatMap((shelter) => [-1, 1].flatMap((side) => [-1, 1].map((end) => ({
    ...shelter,
    point: orientedPoint(shelter.x, shelter.z, shelter.yaw, side * 1.45, 1.38, end * 2.55),
  }))))
  addInstances(group, 'urban-bus-stop-waiting-areas', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x59615d : 0xbfc4be, roughness: 0.9 }), busShelters,
    (object, shelter) => {
      object.position.set(shelter.x, -0.005, shelter.z)
      object.rotation.y = shelter.yaw
      object.scale.set(3.8, 0.09, 7.8)
    })
  addInstances(group, 'urban-bus-shelter-roofs', new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: dark ? 0x778486 : 0x9faeae, roughness: 0.58, metalness: 0.24 }), busShelters,
    (object, shelter) => {
      object.position.set(shelter.x, 2.95, shelter.z)
      object.rotation.y = shelter.yaw
      object.scale.set(3.25, 0.24, 6.3)
    })
  addInstances(group, 'urban-bus-shelter-supports', new THREE.BoxGeometry(0.13, 2.75, 0.13),
    new THREE.MeshStandardMaterial({ color: dark ? 0x819092 : 0x7e8c8c, roughness: 0.56, metalness: 0.32 }), busShelterPosts,
    (object, post) => {
      object.position.set(post.point.x, post.point.y, post.point.z)
      object.rotation.y = post.yaw
    })
  const shelterBacks = busShelters.map((shelter) => ({
    ...shelter,
    point: orientedPoint(shelter.x, shelter.z, shelter.yaw, -shelter.side * 1.43, 1.52, 0),
  }))
  addInstances(group, 'urban-bus-shelter-back-panels', new THREE.BoxGeometry(0.1, 2.5, 5.75),
    new THREE.MeshStandardMaterial({ color: dark ? 0x425257 : 0x9daeb0, transparent: true, opacity: 0.72, roughness: 0.35, metalness: 0.1 }), shelterBacks,
    (object, shelter) => {
      object.position.set(shelter.point.x, shelter.point.y, shelter.point.z)
      object.rotation.y = shelter.point.yaw
    })
  const shelterBenches = busShelters.map((shelter) => ({
    ...shelter,
    seat: orientedPoint(shelter.x, shelter.z, shelter.yaw, -shelter.side * 0.64, 0.57, 0),
    back: orientedPoint(shelter.x, shelter.z, shelter.yaw, -shelter.side * 1.02, 0.94, 0),
  }))
  addInstances(group, 'urban-bus-stop-benches', new THREE.BoxGeometry(0.48, 0.14, 1.9),
    new THREE.MeshStandardMaterial({ color: dark ? 0x927655 : 0x80684e, roughness: 0.82 }), shelterBenches,
    (object, bench) => {
      object.position.set(bench.seat.x, bench.seat.y, bench.seat.z)
      object.rotation.y = bench.yaw
    })
  const publicWasteBins = [
    ...parkBenches.map((bench) => orientedPoint(bench.x, bench.z, bench.yaw, 2.15, 0.43, 0)),
    ...busShelters.map((shelter) => orientedPoint(shelter.x, shelter.z, shelter.yaw, -shelter.side * 2.55, 0.43, 2.1)),
  ]
  addInstances(group, 'urban-public-waste-bins', new THREE.CylinderGeometry(0.25, 0.3, 0.78, 8),
    new THREE.MeshStandardMaterial({ color: dark ? 0x687674 : 0x71807c, roughness: 0.76, metalness: 0.08 }), publicWasteBins,
    (object, bin) => {
      object.position.set(bin.x, bin.y, bin.z)
      object.rotation.y = bin.yaw
    })
  addInstances(group, 'urban-bus-stop-signposts', new THREE.CylinderGeometry(0.045, 0.065, 2.6, 6),
    new THREE.MeshStandardMaterial({ color: 0x718084, roughness: 0.5, metalness: 0.4 }), busShelters,
    (object, shelter) => {
      const point = orientedPoint(shelter.x, shelter.z, shelter.yaw, shelter.side * 2.2, 1.3, -2.4)
      object.position.set(point.x, point.y, point.z)
      object.rotation.y = shelter.yaw
    })
  addInstances(group, 'urban-bus-stop-signs', new THREE.BoxGeometry(0.76, 0.88, 0.1),
    new THREE.MeshStandardMaterial({ color: 0x4c8796, emissive: dark ? 0x102e37 : 0x000000, emissiveIntensity: dark ? 0.18 : 0, roughness: 0.52 }), busShelters,
    (object, shelter) => {
      const point = orientedPoint(shelter.x, shelter.z, shelter.yaw, shelter.side * 2.2, 2.48, -2.4)
      object.position.set(point.x, point.y, point.z)
      object.rotation.y = shelter.yaw
    })

  const skylineCount = addSkyline(group, roadLines, dark)
  group.userData.visualCounts = {
    buildings: buildings.length,
    trees: trees.length,
    shrubs: shrubs.length,
    streetlights: lamps.length,
    windows: windows.length,
    skyline: skylineCount,
    parks: parks.length,
    parkingLots: parkingLots.length,
    parkedVehicles: parkedVehicles.length,
    busStops: busShelters.length,
    roadSigns: roadSigns.length,
    medianSegments: medianSegments.length,
    pedestrianBollards: pedestrianBollards.length,
    hydrants: hydrants.length,
    wasteBins: publicWasteBins.length,
  }
  return group
}
