import { MercatorCoordinate } from 'maplibre-gl'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { GeoPoint } from './types'

export type RoadDirection = 'one-way' | 'two-way'

export interface RoadPath {
  id: string
  coordinates: GeoPoint[]
  lanes: number
  speedLimit: number
  direction: RoadDirection
  roadClass: string
}

const ROAD_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service'])
const ROAD_CLASS_SPEED: Record<string, number> = {
  motorway: 24,
  trunk: 18,
  primary: 15,
  secondary: 12,
  tertiary: 10,
  residential: 8,
  unclassified: 8,
  service: 5,
}

function haversineMeters(left: GeoPoint, right: GeoPoint): number {
  const radians = Math.PI / 180
  const latitudeDelta = (right.latitude - left.latitude) * radians
  const longitudeDelta = (right.longitude - left.longitude) * radians
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(left.latitude * radians) * Math.cos(right.latitude * radians) * Math.sin(longitudeDelta / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Avoid MapLibre's warning when an effect fires before the current style exists. */
export function isMapStyleReady(map: MapLibreMap): boolean {
  try {
    return Boolean(map.getStyle()) && map.isStyleLoaded() === true
  } catch {
    return false
  }
}

export function roadPathLength(path: RoadPath): number {
  return path.coordinates.slice(1).reduce((length, point, index) => length + haversineMeters(path.coordinates[index], point), 0)
}

export function pointAlongRoad(path: RoadPath, distanceMeters: number): GeoPoint {
  if (path.coordinates.length < 2) return path.coordinates[0] ?? { longitude: 0, latitude: 0 }
  let remaining = Math.max(0, Math.min(distanceMeters, roadPathLength(path)))
  for (let index = 1; index < path.coordinates.length; index += 1) {
    const from = path.coordinates[index - 1]
    const to = path.coordinates[index]
    const segmentLength = haversineMeters(from, to)
    if (remaining <= segmentLength || index === path.coordinates.length - 1) {
      const amount = segmentLength > 0 ? Math.min(1, remaining / segmentLength) : 0
      return {
        longitude: from.longitude + (to.longitude - from.longitude) * amount,
        latitude: from.latitude + (to.latitude - from.latitude) * amount,
      }
    }
    remaining -= segmentLength
  }
  return path.coordinates[path.coordinates.length - 1]
}

export function headingAlongRoad(path: RoadPath, distanceMeters: number, direction: 1 | -1): number {
  const sampleDistance = Math.max(0, Math.min(roadPathLength(path), distanceMeters + direction * 2))
  const current = pointAlongRoad(path, distanceMeters)
  const next = pointAlongRoad(path, sampleDistance)
  const from = MercatorCoordinate.fromLngLat([current.longitude, current.latitude])
  const to = MercatorCoordinate.fromLngLat([next.longitude, next.latitude])
  const dx = to.x - from.x
  const north = from.y - to.y
  return Math.atan2(dx, north)
}

function stablePathId(featureId: unknown, roadClass: string, coordinates: GeoPoint[]): string {
  const first = coordinates[0]
  const last = coordinates[coordinates.length - 1]
  const a = `${first.longitude.toFixed(5)},${first.latitude.toFixed(5)}`
  const b = `${last.longitude.toFixed(5)},${last.latitude.toFixed(5)}`
  const endpoints = a < b ? `${a}:${b}` : `${b}:${a}`
  // Keep clipped vector-tile segments distinct even when they share a source feature id.
  return `${roadClass}:${featureId == null ? '' : `${String(featureId)}:`}${endpoints}`
}

function parseSpeedLimit(value: unknown, roadClass: string): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value / 3.6
  if (typeof value === 'string') {
    const match = value.match(/[0-9]+(?:\.[0-9]+)?/)
    if (match) {
      const speed = Number(match[0])
      return value.toLowerCase().includes('mph') ? speed * 0.44704 : speed / 3.6
    }
  }
  return ROAD_CLASS_SPEED[roadClass] ?? 8
}

/** Read real road line geometry from the loaded vector tiles in the Bengaluru basemap. */
export function queryRoadPaths(map: MapLibreMap): RoadPath[] {
  if (!isMapStyleReady(map)) return []
  const style = map.getStyle()
  const transportationLayer = style.layers.find((layer) =>
    'source-layer' in layer && layer['source-layer'] === 'transportation' && Boolean(layer.source),
  )
  if (!transportationLayer || !('source-layer' in transportationLayer)) return []

  let features
  try {
    features = map.querySourceFeatures(transportationLayer.source, { sourceLayer: transportationLayer['source-layer'] })
  } catch {
    return []
  }

  const unique = new Map<string, RoadPath>()
  for (const feature of features) {
    const properties = feature.properties as Record<string, unknown> | null
    const roadClass = String(properties?.class ?? properties?.subclass ?? '').toLowerCase()
    if (!ROAD_CLASSES.has(roadClass)) continue
    const geometry = feature.geometry as unknown as
      | { type: 'LineString'; coordinates: number[][] }
      | { type: 'MultiLineString'; coordinates: number[][][] }
    const lines = geometry.type === 'LineString' ? [geometry.coordinates]
      : geometry.type === 'MultiLineString' ? geometry.coordinates : []
    for (const line of lines) {
      const coordinates = line
        .filter((pair) => pair.length >= 2 && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
        .map(([longitude, latitude]) => ({ longitude, latitude }))
      if (coordinates.length < 2) continue
      const path: RoadPath = {
        id: stablePathId(feature.id, roadClass, coordinates),
        coordinates,
        lanes: Math.max(1, Math.min(6, Number(properties?.lanes) || (roadClass === 'motorway' || roadClass === 'trunk' ? 2 : 1))),
        speedLimit: parseSpeedLimit(properties?.maxspeed, roadClass),
        direction: properties?.oneway === true || properties?.oneway === 1 || properties?.oneway === 'yes' ? 'one-way' : 'two-way',
        roadClass,
      }
      const length = roadPathLength(path)
      if (length < 45 || length > 1_800) continue
      if (!unique.has(path.id)) unique.set(path.id, path)
    }
  }

  return [...unique.values()].slice(0, 250)
}
