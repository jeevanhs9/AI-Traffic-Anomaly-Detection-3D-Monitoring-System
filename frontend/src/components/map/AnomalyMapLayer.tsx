import { useEffect } from 'react'
import type { GeoJSONSource, Map as MapLibreMap, MapLayerMouseEvent } from 'maplibre-gl'
import type { Feature, FeatureCollection, Point } from 'geojson'
import type { Anomaly } from '../../types'
import { isMapStyleReady } from './roadPaths'

const SOURCE_ID = 'traffic-anomaly-source'
const HALO_ID = 'traffic-anomaly-pulse'
const CORE_ID = 'traffic-anomaly-points'
const LABEL_ID = 'traffic-anomaly-labels'
const EMPTY_DATA: FeatureCollection<Point> = { type: 'FeatureCollection', features: [] }

function severityColor(severity: string): string {
  switch (severity.toUpperCase()) {
    case 'CRITICAL': return '#ff4057'
    case 'HIGH': return '#ff923d'
    case 'MEDIUM': return '#ffc247'
    default: return '#00b8ff'
  }
}

function toGeoJSON(anomalies: Anomaly[], selectedId: string | null): FeatureCollection<Point> {
  const features: Feature<Point>[] = anomalies
    .filter((event) => typeof event.latitude === 'number'
      && Number.isFinite(event.latitude)
      && event.latitude >= -85.0511
      && event.latitude <= 85.0511
      && typeof event.longitude === 'number'
      && Number.isFinite(event.longitude)
      && event.longitude >= -180
      && event.longitude <= 180)
    .map((event) => ({
      type: 'Feature',
      id: event.id,
      properties: {
        anomalyId: String(event.id),
        type: event.type.replaceAll('_', ' '),
        severity: event.severity.toUpperCase(),
        color: severityColor(event.severity),
        confidence: event.confidence,
        selected: String(event.id) === selectedId,
      },
      geometry: { type: 'Point', coordinates: [event.longitude as number, event.latitude as number] },
    }))
  return { type: 'FeatureCollection', features }
}

function selectFeature(event: MapLayerMouseEvent, anomalies: Anomaly[], onSelect: (anomaly: Anomaly) => void) {
  const id = event.features?.[0]?.properties?.anomalyId
  const anomaly = anomalies.find((item) => String(item.id) === String(id))
  if (anomaly) onSelect(anomaly)
}

export interface AnomalyMapLayerProps {
  map: MapLibreMap
  anomalies: Anomaly[]
  selectedId: string | null
  visible: boolean
  onSelect: (anomaly: Anomaly) => void
}

export function AnomalyMapLayer({ map, anomalies, selectedId, visible, onSelect }: AnomalyMapLayerProps) {
  useEffect(() => {
    if (!isMapStyleReady(map)) return
    if (!map.getSource(SOURCE_ID)) map.addSource(SOURCE_ID, { type: 'geojson', data: EMPTY_DATA })
    if (!map.getLayer(HALO_ID)) {
      map.addLayer({
        id: HALO_ID,
        type: 'circle',
        source: SOURCE_ID,
        paint: {
          'circle-radius': [
            '*',
            ['match', ['get', 'severity'], 'CRITICAL', 30, 'HIGH', 23, 'MEDIUM', 17, 11],
            0.9,
          ],
          'circle-color': ['get', 'color'],
          'circle-opacity': ['match', ['get', 'severity'], 'CRITICAL', 0.34, 'HIGH', 0.28, 'MEDIUM', 0.2, 0.08],
          'circle-blur': 0.72,
          'circle-pitch-alignment': 'map',
        },
      })
    }
    if (!map.getLayer(CORE_ID)) {
      map.addLayer({
        id: CORE_ID,
        type: 'circle',
        source: SOURCE_ID,
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 9, ['match', ['get', 'severity'], 'CRITICAL', 7, 'HIGH', 6, 5]],
          'circle-color': ['get', 'color'],
          'circle-opacity': 0.98,
          'circle-stroke-color': ['case', ['get', 'selected'], '#ffffff', '#1c1820'],
          'circle-stroke-width': ['case', ['get', 'selected'], 2.5, 1.5],
        },
      })
    }
    if (!map.getLayer(LABEL_ID)) {
      map.addLayer({
        id: LABEL_ID,
        type: 'symbol',
        source: SOURCE_ID,
        minzoom: 14,
        layout: {
          'text-field': ['concat', ['get', 'severity'], ' · ', ['get', 'type']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['case', ['get', 'selected'], 11, 10],
          'text-offset': [0, 1.35],
          'text-anchor': 'top',
          'text-allow-overlap': false,
        },
        paint: { 'text-color': '#fff0ef', 'text-halo-color': '#1b1014', 'text-halo-width': 1.4 },
      })
    }
    const handleClick = (event: MapLayerMouseEvent) => selectFeature(event, anomalies, onSelect)
    const setPointer = () => { map.getCanvas().style.cursor = 'pointer' }
    const clearPointer = () => { map.getCanvas().style.cursor = '' }
    map.on('click', CORE_ID, handleClick)
    map.on('click', LABEL_ID, handleClick)
    map.on('mouseenter', CORE_ID, setPointer)
    map.on('mouseenter', LABEL_ID, setPointer)
    map.on('mouseleave', CORE_ID, clearPointer)
    map.on('mouseleave', LABEL_ID, clearPointer)
    return () => {
      map.off('click', CORE_ID, handleClick)
      map.off('click', LABEL_ID, handleClick)
      map.off('mouseenter', CORE_ID, setPointer)
      map.off('mouseenter', LABEL_ID, setPointer)
      map.off('mouseleave', CORE_ID, clearPointer)
      map.off('mouseleave', LABEL_ID, clearPointer)
    }
  }, [anomalies, map, onSelect])

  useEffect(() => {
    const source = map.getSource(SOURCE_ID) as GeoJSONSource | undefined
    source?.setData(toGeoJSON(anomalies, selectedId))
    for (const id of [HALO_ID, CORE_ID, LABEL_ID]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none')
    }
  }, [anomalies, map, selectedId, visible])

  useEffect(() => {
    if (!visible || !anomalies.some((event) => event.latitude !== null && event.longitude !== null)) return
    const timer = window.setInterval(() => {
      const pulse = 0.78 + 0.26 * ((Math.sin(Date.now() / 360) + 1) / 2)
      const opacityPulse = 0.72 + 0.28 * ((Math.sin(Date.now() / 360) + 1) / 2)
      if (map.getLayer(HALO_ID)) {
        map.setPaintProperty(HALO_ID, 'circle-radius', [
          '*',
          ['match', ['get', 'severity'], 'CRITICAL', 30, 'HIGH', 23, 'MEDIUM', 17, 11],
          pulse,
        ])
        map.setPaintProperty(HALO_ID, 'circle-opacity', [
          '*',
          ['match', ['get', 'severity'], 'CRITICAL', 0.38, 'HIGH', 0.3, 'MEDIUM', 0.2, 0.07],
          opacityPulse,
        ])
      }
    }, 90)
    return () => window.clearInterval(timer)
  }, [anomalies.length, map, visible])

  return null
}
