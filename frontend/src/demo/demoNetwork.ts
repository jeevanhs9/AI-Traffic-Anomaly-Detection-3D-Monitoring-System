import type { GeoPoint } from '../components/map/types'
import type { RoadPath } from '../components/map/roadPaths'
import { pointAlongRoad, roadPathLength } from '../components/map/roadPaths'
import { DEMO_CENTER, DEMO_INTERSECTIONS, DEMO_ROADS, offsetGeoPoint } from './demoConfig'

export type ApproachSide = 'NORTH' | 'SOUTH' | 'EAST' | 'WEST'
export type SignalGroup = 'NS' | 'EW'

export interface DemoNode {
  id: string
  point: GeoPoint
  edgeIds: string[]
}

export interface DemoRoadEdge {
  id: string
  roadId: string
  fromNode: string
  toNode: string
  coordinates: GeoPoint[]
  lengthMeters: number
  lanes: number
  speedLimit: number
  roadClass: string
  direction: 'one-way' | 'two-way'
}

export interface DemoNetwork {
  center: GeoPoint
  nodes: Map<string, DemoNode>
  roads: DemoRoadEdge[]
  intersections: DemoNode[]
  roadPaths: RoadPath[]
  isFallback: boolean
}

const CONNECTION_RADIUS_METERS = 22

function metersBetween(left: GeoPoint, right: GeoPoint): number {
  const radians = Math.PI / 180
  const dLat = (right.latitude - left.latitude) * radians
  const dLon = (right.longitude - left.longitude) * radians
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(left.latitude * radians) * Math.cos(right.latitude * radians) * Math.sin(dLon / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function createGraph(paths: RoadPath[], center: GeoPoint): DemoNetwork | null {
  const orderedPaths = paths
    .map((path) => ({ path, centerDistance: metersBetween(center, pointAlongRoad(path, roadPathLength(path) / 2)) }))
    .filter(({ centerDistance }) => centerDistance < 2_100)
    .sort((left, right) => left.centerDistance - right.centerDistance)
    .slice(0, DEMO_ROADS)

  const nodes: DemoNode[] = []
  const findNode = (point: GeoPoint): DemoNode => {
    let nearest: DemoNode | null = null
    let nearestDistance = CONNECTION_RADIUS_METERS
    for (const node of nodes) {
      const distance = metersBetween(node.point, point)
      if (distance < nearestDistance) { nearest = node; nearestDistance = distance }
    }
    if (nearest) return nearest
    const created = { id: `junction-${nodes.length + 1}`, point, edgeIds: [] }
    nodes.push(created)
    return created
  }

  const roads: DemoRoadEdge[] = []
  const roadPaths: RoadPath[] = []
  for (const { path } of orderedPaths) {
    const from = findNode(path.coordinates[0])
    const to = findNode(path.coordinates[path.coordinates.length - 1])
    if (from.id === to.id) continue
    const lengthMeters = roadPathLength(path)
    const road: DemoRoadEdge = {
      id: `road-${roads.length + 1}`,
      roadId: path.id,
      fromNode: from.id,
      toNode: to.id,
      coordinates: path.coordinates,
      lengthMeters,
      lanes: path.lanes,
      speedLimit: path.speedLimit,
      roadClass: path.roadClass,
      direction: path.direction,
    }
    roads.push(road)
    roadPaths.push(path)
    from.edgeIds.push(road.id)
    to.edgeIds.push(road.id)
  }

  const signalNodes = nodes.filter((node) => node.edgeIds.length >= 3)
  const components = connectedComponents(nodes, roads)
  const componentForSignal = components
    .map((component) => ({
      component,
      signals: component.map((id) => nodes.find((node) => node.id === id)!).filter((node) => node.edgeIds.length >= 3),
    }))
    .filter((component) => component.signals.length >= DEMO_INTERSECTIONS)
    .sort((left, right) => right.signals.length - left.signals.length)[0]
  if (!signalNodes.length || !componentForSignal) return null

  const inComponent = new Set(componentForSignal.component)
  const localNodes = nodes.filter((node) => inComponent.has(node.id)
    && metersBetween(node.point, center) < 2_300)
  const localRoads = roads.filter((road) => inComponent.has(road.fromNode)
    && inComponent.has(road.toNode)
    && metersBetween(center, pointAlongRoad({ ...pathFromRoad(road), coordinates: road.coordinates }, road.lengthMeters / 2)) < 2_300)
  const intersections = componentForSignal.signals
    .filter((node) => localNodes.some((local) => local.id === node.id))
    .sort((left, right) => metersBetween(left.point, center) - metersBetween(right.point, center))
    .slice(0, Math.max(DEMO_INTERSECTIONS, 5))
  if (intersections.length < DEMO_INTERSECTIONS || localRoads.length < DEMO_INTERSECTIONS * 2) return null

  const selectedNodeIds = new Set(localNodes.map((node) => node.id))
  const selectedRoads = localRoads.filter((road) => selectedNodeIds.has(road.fromNode) && selectedNodeIds.has(road.toNode))
  const selectedEdges = new Set(selectedRoads.map((road) => road.roadId))
  return {
    center,
    nodes: new Map(localNodes.map((node) => [node.id, { ...node, edgeIds: node.edgeIds.filter((id) => selectedRoads.some((road) => road.id === id)) }])),
    roads: selectedRoads,
    intersections,
    roadPaths: roadPaths.filter((path) => selectedEdges.has(path.id)),
    isFallback: false,
  }
}

// Keep a small conversion helper so the same length routine can find a road midpoint.
function pathFromRoad(road: DemoRoadEdge): RoadPath {
  return { id: road.roadId, coordinates: road.coordinates, lanes: road.lanes, speedLimit: road.speedLimit, direction: road.direction, roadClass: road.roadClass }
}

function connectedComponents(nodes: DemoNode[], roads: DemoRoadEdge[]): string[][] {
  const adjacent = new Map<string, string[]>()
  for (const node of nodes) adjacent.set(node.id, [])
  for (const road of roads) {
    adjacent.get(road.fromNode)?.push(road.toNode)
    adjacent.get(road.toNode)?.push(road.fromNode)
  }
  const seen = new Set<string>()
  const result: string[][] = []
  for (const id of adjacent.keys()) {
    if (seen.has(id)) continue
    const pending = [id]
    const component: string[] = []
    seen.add(id)
    while (pending.length) {
      const current = pending.shift()!
      component.push(current)
      for (const next of adjacent.get(current) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        pending.push(next)
      }
    }
    result.push(component)
  }
  return result
}

function fallbackNetwork(center: GeoPoint): DemoNetwork {
  const grid = new Map<string, DemoNode>()
  for (let row = -1; row <= 1; row += 1) {
    for (let column = -1; column <= 1; column += 1) {
      const node = {
        id: `demo-junction-${row + 1}-${column + 1}`,
        point: offsetGeoPoint(center, column * 210, row * 190),
        edgeIds: [],
      }
      grid.set(`${row},${column}`, node)
    }
  }

  const roads: DemoRoadEdge[] = []
  const roadPaths: RoadPath[] = []
  const addRoad = (from: DemoNode, to: DemoNode) => {
    const id = `demo-road-${roads.length + 1}`
    const coordinates = [from.point, to.point]
    // Four total lanes give the local demo two lanes in each direction, so
    // lane-change controls have a real adjacent lane even without map data.
    const path: RoadPath = { id, coordinates, lanes: 4, speedLimit: 11, direction: 'two-way', roadClass: 'demo-road-network' }
    const road: DemoRoadEdge = {
      id,
      roadId: id,
      fromNode: from.id,
      toNode: to.id,
      coordinates,
      lengthMeters: roadPathLength(path),
      lanes: 4,
      speedLimit: 11,
      roadClass: path.roadClass,
      direction: 'two-way',
    }
    roads.push(road)
    roadPaths.push(path)
    from.edgeIds.push(id)
    to.edgeIds.push(id)
  }

  for (let row = -1; row <= 1; row += 1) {
    for (let column = -1; column <= 1; column += 1) {
      const node = grid.get(`${row},${column}`)!
      if (column < 1) addRoad(node, grid.get(`${row},${column + 1}`)!)
      if (row < 1) addRoad(node, grid.get(`${row + 1},${column}`)!)
    }
  }
  const nodes = [...grid.values()]
  const intersections = [grid.get('0,0')!, grid.get('0,1')!, grid.get('1,0')!]
  return { center, nodes: new Map(nodes.map((node) => [node.id, node])), roads, intersections, roadPaths, isFallback: true }
}

export function buildDemoNetwork(paths: RoadPath[], cameraCenter?: GeoPoint | null): DemoNetwork {
  const center = cameraCenter ?? DEMO_CENTER
  return createGraph(paths, center) ?? fallbackNetwork(center)
}

export function groupForSide(side: ApproachSide): SignalGroup {
  return side === 'NORTH' || side === 'SOUTH' ? 'NS' : 'EW'
}

export function approachSide(from: GeoPoint, to: GeoPoint): ApproachSide {
  const latitude = (from.latitude + to.latitude) / 2
  const dx = (to.longitude - from.longitude) * Math.cos(latitude * Math.PI / 180)
  const dy = to.latitude - from.latitude
  const angle = Math.atan2(dx, dy)
  if (angle >= -Math.PI / 4 && angle < Math.PI / 4) return 'NORTH'
  if (angle >= Math.PI / 4 && angle < 3 * Math.PI / 4) return 'EAST'
  if (angle <= -Math.PI / 4 && angle > -3 * Math.PI / 4) return 'WEST'
  return 'SOUTH'
}

export function demoPathPoint(coordinates: GeoPoint[], distance: number): GeoPoint {
  return pointAlongRoad({ id: 'demo', coordinates, lanes: 1, speedLimit: 1, direction: 'two-way', roadClass: 'demo' }, distance)
}
