import { useEffect, useMemo, useState } from 'react'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import type { Feature, FeatureCollection, LineString, Point } from 'geojson'
import type { RoadPath } from './roadPaths'
import type { MapVehicle } from './types'
import { isMapStyleReady } from './roadPaths'

const ROAD_SOURCE_ID = 'traffic-flow-road-source'
const ROAD_LAYER_ID = 'traffic-flow-road-lines'
const PARTICLE_SOURCE_ID = 'traffic-flow-particle-source'
const PARTICLE_LAYER_ID = 'traffic-flow-particles'

type DensityBand = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
const COLOR: Record<DensityBand, string> = {
  LOW: '#00e5a0',
  MEDIUM: '#ffc247',
  HIGH: '#ff923d',
  CRITICAL: '#ff4057',
}

function toBand(density: number | null): DensityBand {
  if (density === null || density < 0.25) return 'LOW'
  if (density < 0.5) return 'MEDIUM'
  if (density < 0.75) return 'HIGH'
  return 'CRITICAL'
}

function roadFeatures(paths: RoadPath[], band: DensityBand, highlightedRoadIds: ReadonlySet<string>): FeatureCollection<LineString> {
  const features: Feature<LineString>[] = paths
    .filter((path) => path.coordinates.length >= 2 && path.coordinates.every((point) => Number.isFinite(point.longitude) && Number.isFinite(point.latitude)))
    .map((path) => ({
    type: 'Feature',
    id: path.id,
    properties: { roadId: path.id, lanes: Number.isFinite(path.lanes) ? Math.max(1, Math.min(6, path.lanes)) : 1, roadClass: path.roadClass, level: band, priority: highlightedRoadIds.has(path.id) },
    geometry: {
      type: 'LineString',
      coordinates: path.coordinates.map((point) => [point.longitude, point.latitude]),
    },
  }))
  return { type: 'FeatureCollection', features }
}

function particleFeatures(vehicles: MapVehicle[], band: DensityBand): FeatureCollection<Point> {
  // The flow markers use live simulation/backend positions, not a second motion loop.
  return {
    type: 'FeatureCollection',
    features: vehicles.slice(0, 120).map((vehicle) => ({
      type: 'Feature',
      id: vehicle.id,
      properties: {
        level: band,
        priority: false,
        vehicleType: vehicle.vehicleType,
        speed: vehicle.speed ?? 0,
        direction: vehicle.direction ?? 'unknown',
        stopped: (vehicle.speed ?? 0) < 0.5,
      },
      geometry: { type: 'Point', coordinates: [vehicle.longitude, vehicle.latitude] },
    })),
  }
}

export interface TrafficFlowLayerProps {
  map: MapLibreMap
  roadPaths: RoadPath[]
  density: number | null
  visible: boolean
  highlightedRoadIds?: string[]
  vehicles?: MapVehicle[]
}

/** Uses the basemap's real road geometry and a small WebGL point layer for moving flow markers. */
export function TrafficFlowLayer({ map, roadPaths, density, visible, highlightedRoadIds = [], vehicles = [] }: TrafficFlowLayerProps) {
  const band = toBand(density)
  const highlightedKey = highlightedRoadIds.join('|')
  const highlighted = useMemo(() => new Set(highlightedRoadIds), [highlightedKey])
  const [layerRevision, setLayerRevision] = useState(0)

  useEffect(() => {
    let installed = false
    const install = () => {
      // The first style.load event can precede MapLibre's fully-loaded state.
      // Retrying on idle prevents the traffic-road layers from being skipped.
      if (installed || !isMapStyleReady(map)) return
      const beforeId = map.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id
      if (!map.getSource(ROAD_SOURCE_ID)) {
        map.addSource(ROAD_SOURCE_ID, { type: 'geojson', data: roadFeatures([], 'LOW', new Set()), lineMetrics: true })
      }
      if (!map.getLayer(ROAD_LAYER_ID)) {
        map.addLayer({
          id: ROAD_LAYER_ID,
          type: 'line',
          source: ROAD_SOURCE_ID,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['case', ['get', 'priority'], '#00b8ff', ['match', ['get', 'level'], 'LOW', COLOR.LOW, 'MEDIUM', COLOR.MEDIUM, 'HIGH', COLOR.HIGH, COLOR.CRITICAL]],
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, ['case', ['get', 'priority'], 6, ['+', 2.2, ['*', ['to-number', ['get', 'lanes'], 1], 1.2]]], 18, ['case', ['get', 'priority'], 9, ['+', 4, ['*', ['to-number', ['get', 'lanes'], 1], 1.7]]]],
            'line-opacity': ['case', ['get', 'priority'], 0.96, 0.64],
            'line-blur': 0.45,
          },
        }, beforeId)
      }
      if (!map.getSource(PARTICLE_SOURCE_ID)) map.addSource(PARTICLE_SOURCE_ID, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      if (!map.getLayer(PARTICLE_LAYER_ID)) {
        map.addLayer({
          id: PARTICLE_LAYER_ID,
          type: 'circle',
          source: PARTICLE_SOURCE_ID,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, ['case', ['get', 'stopped'], 4.2, 3], 18, ['case', ['get', 'stopped'], 5.4, 4]],
            'circle-color': ['case', ['get', 'priority'], '#00b8ff', ['match', ['get', 'level'], 'LOW', COLOR.LOW, 'MEDIUM', COLOR.MEDIUM, 'HIGH', COLOR.HIGH, COLOR.CRITICAL]],
            'circle-opacity': ['case', ['get', 'stopped'], 0.74, 0.56],
            'circle-blur': 0.12,
            'circle-stroke-color': '#f5f9fa',
            'circle-stroke-width': 0.7,
          },
        }, beforeId)
      }
      installed = true
      setLayerRevision((revision) => revision + 1)
    }
    map.on('style.load', install)
    map.on('idle', install)
    install()
    return () => {
      map.off('style.load', install)
      map.off('idle', install)
      if (!installed) return
      if (map.getLayer(PARTICLE_LAYER_ID)) map.removeLayer(PARTICLE_LAYER_ID)
      if (map.getLayer(ROAD_LAYER_ID)) map.removeLayer(ROAD_LAYER_ID)
      if (map.getSource(PARTICLE_SOURCE_ID)) map.removeSource(PARTICLE_SOURCE_ID)
      if (map.getSource(ROAD_SOURCE_ID)) map.removeSource(ROAD_SOURCE_ID)
    }
  }, [map])

  useEffect(() => {
    if (layerRevision === 0 || !map.getSource(ROAD_SOURCE_ID) || !map.getLayer(ROAD_LAYER_ID) || !map.getLayer(PARTICLE_LAYER_ID)) return
    const roads = map.getSource(ROAD_SOURCE_ID) as GeoJSONSource
    roads.setData(roadFeatures(roadPaths, band, highlighted))
    const particles = map.getSource(PARTICLE_SOURCE_ID) as GeoJSONSource
    particles.setData(particleFeatures(vehicles, band))
    map.setLayoutProperty(ROAD_LAYER_ID, 'visibility', visible ? 'visible' : 'none')
    map.setLayoutProperty(PARTICLE_LAYER_ID, 'visibility', visible ? 'visible' : 'none')
  }, [band, highlighted, highlightedKey, layerRevision, map, roadPaths, vehicles, visible])

  return null
}
