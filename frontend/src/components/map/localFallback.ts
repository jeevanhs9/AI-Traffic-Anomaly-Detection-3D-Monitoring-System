import type { StyleSpecification } from 'maplibre-gl'
import type { GeoPoint } from './types'
import type { RoadPath } from './roadPaths'
import { offsetGeoPoint } from '../../demo/demoConfig'

type Feature = {
  type: 'Feature'
  id: string
  geometry: { type: 'LineString' | 'Polygon' | 'Point'; coordinates: number[] | number[][] | number[][][] }
  properties: Record<string, string | number | boolean>
}

function collection(features: Feature[]) {
  return { type: 'FeatureCollection' as const, features }
}

/**
 * An offline procedural street grid. It deliberately makes no claim to
 * reproduce surveyed streets or live city conditions.
 */
export function createLocalFallbackMap(center: GeoPoint, dark: boolean): { style: StyleSpecification; roads: RoadPath[] } {
  const roads: RoadPath[] = []
  const roadFeatures: Feature[] = []
  const offsets = Array.from({ length: 9 }, (_, index) => (index - 4) * 190)
  const pointAt = (east: number, north: number) => offsetGeoPoint(center, east, north)

  offsets.forEach((east, index) => {
    const points = [pointAt(east, -850), pointAt(east, 850)]
    const road: RoadPath = {
      id: `local-north-south-${index}`,
      coordinates: points,
      lanes: 2,
      speedLimit: 8.3,
      direction: 'two-way',
      roadClass: index % 3 === 0 ? 'primary' : 'residential',
    }
    roads.push(road)
    roadFeatures.push({
      type: 'Feature', id: road.id,
      geometry: { type: 'LineString', coordinates: points.map((point) => [point.longitude, point.latitude]) },
      properties: { class: road.roadClass, lanes: road.lanes, maxspeed: '30 km/h', oneway: false },
    })
  })
  offsets.forEach((north, index) => {
    const points = [pointAt(-850, north), pointAt(850, north)]
    const road: RoadPath = {
      id: `local-east-west-${index}`,
      coordinates: points,
      lanes: 2,
      speedLimit: 8.3,
      direction: 'two-way',
      roadClass: index % 3 === 0 ? 'primary' : 'residential',
    }
    roads.push(road)
    roadFeatures.push({
      type: 'Feature', id: road.id,
      geometry: { type: 'LineString', coordinates: points.map((point) => [point.longitude, point.latitude]) },
      properties: { class: road.roadClass, lanes: road.lanes, maxspeed: '30 km/h', oneway: false },
    })
  })

  const buildingFeatures: Feature[] = []
  let buildingId = 0
  for (let east = -760; east < 760; east += 190) {
    for (let north = -760; north < 760; north += 190) {
      const seed = (buildingId * 37 + 19) % 101
      const width = 60 + seed % 34
      const depth = 56 + (seed * 3) % 40
      const halfWidth = width / 2
      const halfDepth = depth / 2
      const corners = [
        pointAt(east - halfWidth, north - halfDepth),
        pointAt(east + halfWidth, north - halfDepth),
        pointAt(east + halfWidth, north + halfDepth),
        pointAt(east - halfWidth, north + halfDepth),
        pointAt(east - halfWidth, north - halfDepth),
      ]
      buildingFeatures.push({
        type: 'Feature', id: `local-building-${buildingId}`,
        geometry: { type: 'Polygon', coordinates: [corners.map((point) => [point.longitude, point.latitude])] },
        properties: { height: 10 + (seed % 8) * 3.5, min_height: 0 },
      })
      buildingId += 1
    }
  }

  const signalFeatures: Feature[] = []
  for (let row = -4; row <= 4; row += 2) for (let column = -4; column <= 4; column += 2) {
    const point = pointAt(column * 190, row * 190)
    signalFeatures.push({
      type: 'Feature', id: `local-signal-${row}-${column}`,
      geometry: { type: 'Point', coordinates: [point.longitude, point.latitude] },
      properties: { state: 'unknown' },
    })
  }

  const style: StyleSpecification = {
    version: 8,
    name: 'Traffic Ops local procedural street grid',
    sources: {
      'local-fallback-roads': { type: 'geojson', data: collection(roadFeatures) as never },
      'local-fallback-buildings': { type: 'geojson', data: collection(buildingFeatures) as never },
      'local-fallback-signals': { type: 'geojson', data: collection(signalFeatures) as never },
    },
    layers: [
      { id: 'local-fallback-background', type: 'background', paint: { 'background-color': dark ? '#11191b' : '#dce5e0' } },
      { id: 'local-fallback-buildings-3d', type: 'fill-extrusion', source: 'local-fallback-buildings', paint: {
        'fill-extrusion-color': dark ? '#465d58' : '#8fa39a',
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': ['get', 'min_height'],
        'fill-extrusion-opacity': 0.88,
      } },
      { id: 'local-fallback-road-casing', type: 'line', source: 'local-fallback-roads', paint: {
        'line-color': dark ? '#283234' : '#aab4af', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 7, 17, 19],
      } },
      { id: 'local-fallback-road-surface', type: 'line', source: 'local-fallback-roads', paint: {
        'line-color': dark ? '#59615e' : '#f2f0e7', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 5, 17, 15],
      } },
      { id: 'local-fallback-signals', type: 'circle', source: 'local-fallback-signals', paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2, 17, 5],
        'circle-color': ['match', ['get', 'state'], 'green', '#31dc91', 'red', '#ed535e', '#a9b3ad'],
        'circle-stroke-color': dark ? '#0b1113' : '#f7faf8', 'circle-stroke-width': 1.5,
      } },
    ],
  }
  return { style, roads }
}
