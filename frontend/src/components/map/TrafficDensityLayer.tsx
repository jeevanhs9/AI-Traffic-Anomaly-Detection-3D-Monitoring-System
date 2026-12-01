import { useEffect } from 'react'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import type { Feature, FeatureCollection, Point } from 'geojson'
import type { Camera } from '../../types'
import type { MapVehicle } from './types'
import { isMapStyleReady } from './roadPaths'

const SOURCE_ID = 'traffic-density-source'
const HEAT_ID = 'traffic-density-heat'
const CAMERA_ID = 'traffic-density-camera'
const EMPTY_DATA: FeatureCollection<Point> = { type: 'FeatureCollection', features: [] }
const DENSITY_COLORS = {
  LOW: '#00c98f',
  MEDIUM: '#ffc247',
  HIGH: '#ff923d',
  CRITICAL: '#ff4057',
}

function configuredThresholds(): [number, number, number] {
  const raw = (import.meta.env.VITE_MAP_DENSITY_THRESHOLDS as string | undefined) ?? '0.25,0.5,0.75'
  const values = raw.split(',').map(Number)
  if (values.length !== 3 || values.some((value) => !Number.isFinite(value) || value <= 0 || value >= 1)) {
    return [0.25, 0.5, 0.75]
  }
  values.sort((left, right) => left - right)
  return values as [number, number, number]
}

const THRESHOLDS = configuredThresholds()

export function densityBand(value: number | null): keyof typeof DENSITY_COLORS | null {
  if (value === null || !Number.isFinite(value)) return null
  if (value >= THRESHOLDS[2]) return 'CRITICAL'
  if (value >= THRESHOLDS[1]) return 'HIGH'
  if (value >= THRESHOLDS[0]) return 'MEDIUM'
  return 'LOW'
}

function toGeoJSON(
  vehicles: MapVehicle[],
  camera: Camera | null,
  density: number | null,
): FeatureCollection<Point> {
  const features: Feature<Point>[] = vehicles.map((vehicle) => ({
    type: 'Feature',
    id: vehicle.id,
    properties: { weight: 1, kind: 'vehicle' },
    geometry: { type: 'Point', coordinates: [vehicle.longitude, vehicle.latitude] },
  }))
  if (camera && camera.latitude !== null && camera.longitude !== null && density !== null) {
    features.push({
      type: 'Feature',
      id: `camera-density-${camera.id}`,
      properties: {
        weight: Math.max(0.05, Math.min(1, density)),
        kind: 'camera',
        level: densityBand(density) ?? 'LOW',
      },
      geometry: { type: 'Point', coordinates: [camera.longitude, camera.latitude] },
    })
  }
  return { type: 'FeatureCollection', features }
}

export interface TrafficDensityLayerProps {
  map: MapLibreMap
  camera: Camera | null
  density: number | null
  vehicles: MapVehicle[]
  visible: boolean
}

export function TrafficDensityLayer({ map, camera, density, vehicles, visible }: TrafficDensityLayerProps) {
  useEffect(() => {
    if (!isMapStyleReady(map)) return
    if (!map.getSource(SOURCE_ID)) map.addSource(SOURCE_ID, { type: 'geojson', data: EMPTY_DATA })
    const beforeId = map.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id
    if (!map.getLayer(HEAT_ID)) {
      map.addLayer({
        id: HEAT_ID,
        type: 'heatmap',
        source: SOURCE_ID,
        maxzoom: 18,
        paint: {
          'heatmap-weight': ['get', 'weight'],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.45, 16, 1.05],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 10, 12, 16, 28],
          'heatmap-opacity': 0.3,
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(0, 143, 114, 0)',
            0.22, 'rgba(0, 229, 160, 0.28)',
            0.48, 'rgba(255, 194, 71, 0.4)',
            0.72, 'rgba(255, 146, 61, 0.5)',
            1, 'rgba(255, 64, 87, 0.6)',
          ],
        },
      }, beforeId)
    }
    if (!map.getLayer(CAMERA_ID)) {
      map.addLayer({
        id: CAMERA_ID,
        type: 'circle',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'camera'],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 8, 16, 16],
          'circle-color': [
            'match', ['get', 'level'],
            'LOW', DENSITY_COLORS.LOW,
            'MEDIUM', DENSITY_COLORS.MEDIUM,
            'HIGH', DENSITY_COLORS.HIGH,
            DENSITY_COLORS.CRITICAL,
          ],
          'circle-opacity': 0.72,
          'circle-stroke-color': '#f5f9fa',
          'circle-stroke-width': 1.5,
          'circle-stroke-opacity': 0.8,
        },
      }, beforeId)
    }
    ;(map.getSource(SOURCE_ID) as GeoJSONSource).setData(toGeoJSON(vehicles, camera, density))
    map.setLayoutProperty(HEAT_ID, 'visibility', visible ? 'visible' : 'none')
    map.setLayoutProperty(CAMERA_ID, 'visibility', visible ? 'visible' : 'none')
  }, [map, camera, density, vehicles, visible])

  return null
}

export const densityColors = DENSITY_COLORS
