import { useEffect } from 'react'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import type { Feature, FeatureCollection, LineString } from 'geojson'
import type { MapVehicle } from './types'
import { isMapStyleReady } from './roadPaths'

const SOURCE_ID = 'traffic-flow-source'
const LINE_ID = 'traffic-flow-lines'
const ARROW_ID = 'traffic-flow-arrows'
const IMAGE_ID = 'traffic-flow-arrow'
const EMPTY_DATA: FeatureCollection<LineString> = { type: 'FeatureCollection', features: [] }

function createArrowImage(): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 32
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not create the map flow-arrow image.')
  context.fillStyle = '#00e5a0'
  context.strokeStyle = '#00e5a0'
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(6, 16)
  context.lineTo(23, 16)
  context.moveTo(17, 9)
  context.lineTo(24, 16)
  context.lineTo(17, 23)
  context.stroke()
  return context.getImageData(0, 0, 32, 32)
}

function toGeoJSON(vehicles: MapVehicle[]): FeatureCollection<LineString> {
  const features: Feature<LineString>[] = vehicles
    .filter((vehicle) => vehicle.trail.length > 1)
    .map((vehicle) => ({
      type: 'Feature',
      id: vehicle.id,
      properties: { trackId: vehicle.trackId, vehicleType: vehicle.vehicleType },
      geometry: {
        type: 'LineString',
        coordinates: vehicle.trail.map((point) => [point.longitude, point.latitude]),
      },
    }))
  return { type: 'FeatureCollection', features }
}

export interface RoadTrafficLayerProps {
  map: MapLibreMap
  vehicles: MapVehicle[]
  visible: boolean
}

export function RoadTrafficLayer({ map, vehicles, visible }: RoadTrafficLayerProps) {
  useEffect(() => {
    if (!isMapStyleReady(map)) return
    if (!map.hasImage(IMAGE_ID)) map.addImage(IMAGE_ID, createArrowImage(), { pixelRatio: 2 })
    if (!map.getSource(SOURCE_ID)) map.addSource(SOURCE_ID, { type: 'geojson', data: EMPTY_DATA })
    const beforeId = map.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id
    if (!map.getLayer(LINE_ID)) {
      map.addLayer({
        id: LINE_ID,
        type: 'line',
        source: SOURCE_ID,
        paint: {
          'line-color': '#00e5a0',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 17, 3],
          'line-opacity': 0.42,
        },
      }, beforeId)
    }
    if (!map.getLayer(ARROW_ID)) {
      map.addLayer({
        id: ARROW_ID,
        type: 'symbol',
        source: SOURCE_ID,
        minzoom: 13,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 110,
          'icon-image': IMAGE_ID,
          'icon-size': 0.58,
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-opacity': 0.86 },
      }, beforeId)
    }
    ;(map.getSource(SOURCE_ID) as GeoJSONSource).setData(toGeoJSON(vehicles))
    map.setLayoutProperty(LINE_ID, 'visibility', visible ? 'visible' : 'none')
    map.setLayoutProperty(ARROW_ID, 'visibility', visible ? 'visible' : 'none')
  }, [map, vehicles, visible])

  return null
}
