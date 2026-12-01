import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, Camera, Layers3, RadioTower, Signal, Video } from 'lucide-react'
import {
  AttributionControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl'
import type { ErrorEventType, MapMouseEvent } from 'maplibre-gl'
import { useSearchParams } from 'react-router-dom'
import type { Anomaly, Camera as CameraRecord, SourceMode, TrafficMetric } from '../../types'
import { useTraffic } from '../../context/TrafficContext'
import { formatClock } from '../../utils/format'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { AnomalyMapLayer } from './AnomalyMapLayer'
import { CameraController, type AnomalyFocusRequest } from './CameraController'
import { createTrafficDataProvider, getDevelopmentMockCenter, isDevelopmentMockEnabled } from './dataAdapter'
import { densityBand, densityColors, TrafficDensityLayer } from './TrafficDensityLayer'
import { MapControls, type MapDimension } from './MapControls'
import { RoadTrafficLayer } from './RoadTrafficLayer'
import type { MapAdapterState, TrafficDataMode, TrafficMapSnapshot } from './types'
import { AnomalyInspector } from './AnomalyInspector'
import { queryRoadPaths } from './roadPaths'
import { TrafficFlowLayer } from './TrafficFlowLayer'
import { readMapPreferences, saveMapPreferences } from './mapPreferences'
import { createLocalFallbackMap } from './localFallback'
import 'maplibre-gl/dist/maplibre-gl.css'

setWorkerUrl(workerUrl)

const MAP_STYLE_URL = (import.meta.env.VITE_MAP_STYLE_URL as string | undefined)
  || 'https://tiles.openfreemap.org/styles/dark'
const LIGHT_MAP_STYLE_URL = (import.meta.env.VITE_MAP_LIGHT_STYLE_URL as string | undefined)
  || 'https://tiles.openfreemap.org/styles/positron'
const TERRAIN_URL = (import.meta.env.VITE_MAP_TERRAIN_URL as string | undefined)
  ?? ''
const configuredTerrainUrl = TERRAIN_URL.trim()
// Keep development builds independent from external basemap tile availability.
const LOCAL_MAP_DEMO = import.meta.env.VITE_LOCAL_MAP_DEMO === 'true'
  || (import.meta.env.DEV && import.meta.env.VITE_LOCAL_MAP_DEMO !== 'false')
const TERRAIN_SOURCE_ID = 'traffic-map-terrain'
const BUILDINGS_LAYER_ID = 'traffic-3d-buildings'

interface CanvasMetrics {
  containerWidth: number
  containerHeight: number
  clientWidth: number
  clientHeight: number
  bufferWidth: number
  bufferHeight: number
  contextLost: boolean
}

interface TrafficMap3DProps {
  cameras: CameraRecord[]
  selectedCameraId: number | null
  initialAnomalies: Anomaly[]
  anomaliesLoading: boolean
  currentMetric: TrafficMetric | null
  focusedAnomalyId: string | null
  latestLiveAnomaly: { sequence: number; anomaly: Anomaly } | null
  onViewIncident: (anomaly: Anomaly) => void
  sourceMode: SourceMode
  compact?: boolean
  initialVehicleId?: string | null
}

function emptySnapshot(cameraId: number, developmentMock: boolean): TrafficMapSnapshot {
  return {
    source: developmentMock ? 'development-mock' : 'backend',
    cameraId,
    receivedAt: null,
    vehicles: [],
    anomalies: [],
    density: null,
    congestionLevel: null,
    unmappedVehicleCount: 0,
  }
}

function addBuildingExtrusions(map: MapLibreMap, dark: boolean): boolean {
  if (map.getLayer(BUILDINGS_LAYER_ID)) return true
  const style = map.getStyle()
  const vectorSourceId = Object.entries(style.sources).find(([, source]) => source.type === 'vector')?.[0]
  if (!vectorSourceId) return false
  const firstSymbolLayer = style.layers.find((layer) => layer.type === 'symbol')?.id
  map.addLayer({
    id: BUILDINGS_LAYER_ID,
    type: 'fill-extrusion',
    source: vectorSourceId,
    'source-layer': 'building',
    minzoom: 14,
    filter: ['all', ['has', 'render_height'], ['!=', ['get', 'hide_3d'], true]],
    paint: {
      'fill-extrusion-color': [
        'interpolate', ['linear'], ['to-number', ['get', 'render_height'], 0],
        0, dark ? '#31403f' : '#8d9f99',
        35, dark ? '#405451' : '#a2b2ad',
        120, dark ? '#526664' : '#b9c5c0',
      ],
      'fill-extrusion-height': [
        'interpolate', ['linear'], ['zoom'],
        13.5, 0,
        15, ['to-number', ['get', 'render_height'], 8],
      ],
      'fill-extrusion-base': ['to-number', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': dark ? 0.82 : 0.76,
      'fill-extrusion-vertical-gradient': true,
    },
  }, firstSymbolLayer)
  return true
}

function mergeAnomalyRecords(...groups: Anomaly[][]): Anomaly[] {
  const records = new Map<string, Anomaly>()
  for (const group of groups) {
    for (const event of group) records.set(String(event.id), event)
  }
  return [...records.values()]
    .sort((left, right) => Date.parse(right.detected_at) - Date.parse(left.detected_at))
    .slice(0, 500)
}

export function TrafficMap3D({
  cameras,
  selectedCameraId,
  initialAnomalies,
  anomaliesLoading,
  currentMetric,
  focusedAnomalyId,
  latestLiveAnomaly,
  onViewIncident,
  sourceMode,
  compact = false,
  initialVehicleId = null,
}: TrafficMap3DProps) {
  const { theme } = useTraffic()
  const [searchParams, setSearchParams] = useSearchParams()
  const mapContainer = useRef<HTMLDivElement | null>(null)
  const mapSection = useRef<HTMLElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const temporaryPinRef = useRef<Marker | null>(null)
  const initialStyleUrl = useRef(theme === 'dark' ? MAP_STYLE_URL : LIGHT_MAP_STYLE_URL)
  const activeStyleUrl = useRef(initialStyleUrl.current)
  const themeRef = useRef(theme)
  themeRef.current = theme
  const anomalyHistory = useRef(initialAnomalies)
  const terrainFailureHandled = useRef(false)
  const followAnomalyRef = useRef(false)
  const focusSequence = useRef(0)
  const lastExternalFocusId = useRef<string | null>(null)
  const lastExternalVehicleId = useRef<string | null>(null)
  const lastLiveSequence = useRef(0)
  const initialPreferences = useRef(readMapPreferences())
  const [map, setMap] = useState<MapLibreMap | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)
  const [rendererStatus, setRendererStatus] = useState<'ready' | 'recovering' | 'unavailable'>('recovering')
  const [canvasMetrics, setCanvasMetrics] = useState<CanvasMetrics | null>(null)
  const [styleRevision, setStyleRevision] = useState(0)
  const fallbackApplied = useRef(false)
  const [terrainStatus, setTerrainStatus] = useState<'loading' | 'configured' | 'unavailable'>(
    configuredTerrainUrl ? 'loading' : 'unavailable',
  )
  const [dimension, setDimension] = useState<MapDimension>(initialPreferences.current.dimension)
  const [trafficVisible, setTrafficVisible] = useState(initialPreferences.current.traffic)
  const [vehiclesVisible, setVehiclesVisible] = useState(initialPreferences.current.vehicles)
  const [densityVisible, setDensityVisible] = useState(initialPreferences.current.density)
  const [flowVisible, setFlowVisible] = useState(initialPreferences.current.flow)
  const [trailsVisible, setTrailsVisible] = useState(initialPreferences.current.trails)
  const [buildingsVisible, setBuildingsVisible] = useState(initialPreferences.current.buildings)
  const [anomaliesVisible, setAnomaliesVisible] = useState(initialPreferences.current.anomalies)
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<AnomalyFocusRequest | null>(null)
  const [followAnomaly, setFollowAnomaly] = useState(false)
  const [followVehicle, setFollowVehicle] = useState(false)
  const [selectedTrackId, setSelectedTrackId] = useState<number | null>(null)
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const [adapterState, setAdapterState] = useState<MapAdapterState>('connecting')
  const [dataMode, setDataMode] = useState<TrafficDataMode>(() => isDevelopmentMockEnabled() ? 'DEMO' : 'LIVE')
  const [roadPaths, setRoadPaths] = useState<ReturnType<typeof queryRoadPaths>>([])
  const demoMode = sourceMode === 'LIVE_VIDEO' && dataMode === 'DEMO' && isDevelopmentMockEnabled()
  const developmentMockEnabled = demoMode && isDevelopmentMockEnabled()
  const [snapshot, setSnapshot] = useState<TrafficMapSnapshot>(() => emptySnapshot(selectedCameraId ?? 0, developmentMockEnabled))
  const markerPlacementRequested = searchParams.get('placeMarker') === '1'

  useEffect(() => {
    if (!map) return
    const canvas = map.getCanvas()
    canvas.style.cursor = markerPlacementRequested ? 'crosshair' : ''
    const placeTemporaryPin = (event: MapMouseEvent) => {
      if (!markerPlacementRequested) return
      const element = document.createElement('div')
      element.className = 'traffic-user-pin'
      element.setAttribute('role', 'img')
      element.setAttribute('aria-label', 'Temporary user placed map pin; not a traffic record')
      temporaryPinRef.current?.remove()
      temporaryPinRef.current = new Marker({ element, anchor: 'bottom' }).setLngLat(event.lngLat).addTo(map)
      const next = new URLSearchParams(searchParams)
      next.delete('placeMarker')
      setSearchParams(next, { replace: true })
    }
    map.on('click', placeTemporaryPin)
    return () => {
      canvas.style.cursor = ''
      map.off('click', placeTemporaryPin)
    }
  }, [map, markerPlacementRequested, searchParams, setSearchParams])

  useEffect(() => () => {
    temporaryPinRef.current?.remove()
    temporaryPinRef.current = null
  }, [])

  useEffect(() => {
    saveMapPreferences({ dimension, traffic: trafficVisible, vehicles: vehiclesVisible, density: densityVisible, flow: flowVisible, trails: trailsVisible, buildings: buildingsVisible, anomalies: anomaliesVisible })
  }, [anomaliesVisible, buildingsVisible, densityVisible, dimension, flowVisible, trafficVisible, trailsVisible, vehiclesVisible])

  const camera = useMemo(
    () => cameras.find((item) => item.id === selectedCameraId) ?? null,
    [cameras, selectedCameraId],
  )
  const mockCenter = useMemo(() => {
    if (camera?.latitude !== null && camera?.longitude !== null && camera) {
      return { latitude: camera.latitude, longitude: camera.longitude }
    }
    return getDevelopmentMockCenter()
  }, [camera])
  const anomalyHistoryForSelectedCamera = useMemo(
    () => initialAnomalies.filter((event) => event.camera_id === selectedCameraId),
    [initialAnomalies, selectedCameraId],
  )
  const anomalies = useMemo(
    () => snapshot.source === 'development-mock'
      ? []
      : mergeAnomalyRecords(anomalyHistoryForSelectedCamera, snapshot.anomalies),
    [anomalyHistoryForSelectedCamera, snapshot.anomalies, snapshot.source],
  )
  const geolocatedAnomalyCount = anomalies.filter((event) =>
    typeof event.latitude === 'number'
    && Number.isFinite(event.latitude)
    && event.latitude >= -85.0511
    && event.latitude <= 85.0511
    && typeof event.longitude === 'number'
    && Number.isFinite(event.longitude)
    && event.longitude >= -180
    && event.longitude <= 180).length
  const density = snapshot.source === 'development-mock'
    ? snapshot.density
    : snapshot.density ?? currentMetric?.density ?? null
  const densityLabel = densityBand(density)
  const developmentMock = snapshot.source === 'development-mock'
  const hasStreamTarget = selectedCameraId !== null || developmentMock
  followAnomalyRef.current = followAnomaly
  const selectedAnomaly = anomalies.find((event) => String(event.id) === selectedAnomalyId) ?? null
  const selectedVehicle = useMemo(
    () => snapshot.vehicles.find((vehicle) => vehicle.trackId === selectedTrackId) ?? null,
    [selectedTrackId, snapshot.vehicles],
  )
  const focusAnomaly = useCallback((anomaly: Anomaly) => {
    setSelectedAnomalyId(String(anomaly.id))
    setDimension('3d')
    setFocusRequest({ token: ++focusSequence.current, anomaly })
  }, [])

  const onMapAnomalySelect = useCallback((anomaly: Anomaly) => {
    focusAnomaly(anomaly)
  }, [focusAnomaly])

  const changeFollowMode = useCallback((follow: boolean) => {
    setFollowAnomaly(follow)
    if (follow && selectedAnomaly) {
      setDimension('3d')
      setFocusRequest({ token: ++focusSequence.current, anomaly: selectedAnomaly })
    }
  }, [selectedAnomaly])

  const changeFollowVehicle = useCallback((follow: boolean) => setFollowVehicle(follow), [])
  const resetOverview = useCallback(() => {
    setFollowVehicle(false)
    const center: [number, number] = camera?.latitude !== null && camera?.longitude !== null && camera
      ? [camera.longitude, camera.latitude]
      : [mockCenter.longitude, mockCenter.latitude]
    map?.stop()
      map?.easeTo({ center, zoom: 15.1, pitch: 64, bearing: -18, duration: 1_250, essential: true })
  }, [camera, map, mockCenter])
  const toggleFullscreen = useCallback(() => {
    const element = mapSection.current
    if (!element) return
    if (document.fullscreenElement === element) void document.exitFullscreen().catch(() => setMapError('Could not exit map fullscreen.'))
    else void element.requestFullscreen().catch(() => setMapError('Fullscreen is unavailable in this browser context.'))
  }, [])

  useEffect(() => {
    setDataMode(sourceMode === 'SIMULATION' ? 'LIVE' : isDevelopmentMockEnabled() ? 'DEMO' : 'LIVE')
  }, [sourceMode])

  useEffect(() => { anomalyHistory.current = anomalyHistoryForSelectedCamera }, [anomalyHistoryForSelectedCamera])

  useEffect(() => {
    setSelectedAnomalyId(null)
    setFocusRequest(null)
  }, [selectedCameraId])

  useEffect(() => {
    if (selectedAnomalyId || !anomalies.length) return
    setSelectedAnomalyId(String(anomalies[0].id))
  }, [anomalies, selectedAnomalyId])

  useEffect(() => {
    if (!focusedAnomalyId || focusedAnomalyId === lastExternalFocusId.current) return
    const target = anomalies.find((event) => String(event.id) === focusedAnomalyId)
    if (!target) return
    lastExternalFocusId.current = focusedAnomalyId
    focusAnomaly(target)
  }, [anomalies, focusAnomaly, focusedAnomalyId])

  useEffect(() => {
    if (!initialVehicleId || initialVehicleId === lastExternalVehicleId.current) return
    const target = snapshot.vehicles.find((vehicle) => String(vehicle.trackId) === initialVehicleId || vehicle.id === initialVehicleId)
    if (!target) return
    lastExternalVehicleId.current = initialVehicleId
    setSelectedTrackId(target.trackId)
    setFollowVehicle(true)
  }, [initialVehicleId, snapshot.vehicles])

  useEffect(() => {
    const liveEvent = latestLiveAnomaly
    const anomaly = liveEvent?.anomaly
    if (!liveEvent || !anomaly || liveEvent.sequence === lastLiveSequence.current) return
    lastLiveSequence.current = liveEvent.sequence
    if (developmentMock) return
    if (anomaly.camera_id !== selectedCameraId) return
    setSelectedAnomalyId(String(anomaly.id))
    const severity = anomaly.severity.toUpperCase()
    if (followAnomalyRef.current || severity === 'HIGH' || severity === 'CRITICAL') {
      setDimension('3d')
      setFocusRequest({ token: ++focusSequence.current, anomaly })
    }
  }, [developmentMock, latestLiveAnomaly, selectedCameraId])

  useEffect(() => {
    if (!map) return
    const refreshRoadPaths = () => {
      if (fallbackApplied.current) return
      const next = queryRoadPaths(map)
      setRoadPaths((current) => current.map((path) => path.id).join('|') === next.map((path) => path.id).join('|') ? current : next)
    }
    refreshRoadPaths()
    map.on('idle', refreshRoadPaths)
    return () => { map.off('idle', refreshRoadPaths) }
  }, [map])

  useEffect(() => {
    const development = developmentMockEnabled
    const cameraId = selectedCameraId ?? 0
    setSnapshot(emptySnapshot(cameraId, development))
    if (selectedCameraId === null && !development && sourceMode !== 'SIMULATION') {
      setAdapterState('disconnected')
      return
    }
    const adapter = createTrafficDataProvider(cameraId, mockCenter, anomalyHistory.current, development ? 'DEMO' : 'LIVE', roadPaths)
    const disconnect = adapter.connect(setSnapshot, setAdapterState)
    return disconnect
  }, [connectionAttempt, developmentMockEnabled, mockCenter, roadPaths, selectedCameraId, sourceMode])

  useEffect(() => {
    const container = mapContainer.current
    if (!container) return
    let mapInstance: MapLibreMap
    const initialLocalMap = LOCAL_MAP_DEMO
      ? createLocalFallbackMap(mockCenter, themeRef.current === 'dark')
      : null
    if (initialLocalMap) {
      fallbackApplied.current = true
      setRoadPaths(initialLocalMap.roads)
      setMapError('Offline demo map active · procedural streets and buildings are centered on Bengaluru.')
      setTerrainStatus('unavailable')
    }
    try {
      const center: [number, number] = camera?.latitude !== null && camera?.longitude !== null && camera
        ? [camera.longitude, camera.latitude]
        : developmentMockEnabled
          ? [mockCenter.longitude, mockCenter.latitude]
          : [0, 0]
      mapInstance = new MapLibreMap({
        container,
        style: initialLocalMap?.style ?? initialStyleUrl.current,
        center,
        zoom: camera || developmentMockEnabled ? 16.25 : 2.2,
        pitch: 58,
        bearing: -18,
        maxPitch: 82,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        minZoom: 1,
        maxZoom: 19,
        renderWorldCopies: false,
        canvasContextAttributes: { antialias: true },
        attributionControl: false,
      })
    } catch (error) {
      setMapError(error instanceof Error ? error.message : 'Could not initialize the MapLibre canvas.')
      setRendererStatus('unavailable')
      return
    }
    mapRef.current = mapInstance
    const canvas = mapInstance.getCanvas()
    mapInstance.addControl(new NavigationControl({ visualizePitch: true, showZoom: true, showCompass: true }), 'bottom-left')
    mapInstance.addControl(new AttributionControl({ compact: true }), 'top-right')

    let tileErrorCount = 0
    let recoveryTimer: number | undefined
    let restorationFrame: number | undefined
    const applyLocalFallback = (reason: string) => {
      if (fallbackApplied.current) return
      fallbackApplied.current = true
      const fallback = createLocalFallbackMap(mockCenter, themeRef.current === 'dark')
      setRoadPaths(fallback.roads)
      setMapError(`${reason} Showing a local procedural street grid; traffic markers still come from the selected data source.`)
      setTerrainStatus('unavailable')
      try {
        mapInstance.setStyle(fallback.style)
        mapInstance.easeTo({ center: [mockCenter.longitude, mockCenter.latitude], zoom: 16.25, pitch: 58, bearing: -18, duration: 650 })
      } catch (error) {
        setMapError(error instanceof Error ? `Local map style failed: ${error.message}` : 'Local map style failed to load.')
        setRendererStatus('unavailable')
      }
    }
    const handleLoad = () => {
      const context = canvas.getContext('webgl2')
      setRendererStatus(context && !context.isContextLost() ? 'ready' : 'recovering')
      setStyleRevision((revision) => revision + 1)
      if (fallbackApplied.current) {
        setMap(mapInstance)
        return
      }
      try {
        if (!addBuildingExtrusions(mapInstance, themeRef.current === 'dark')) {
          setMapError('The selected basemap has no vector building source; road and traffic layers remain available.')
        }
      } catch {
        setMapError('3D building data is unavailable from the selected basemap; roads and traffic layers remain available.')
      }
      if (configuredTerrainUrl && !fallbackApplied.current) {
        try {
          if (!mapInstance.getSource(TERRAIN_SOURCE_ID)) mapInstance.addSource(TERRAIN_SOURCE_ID, {
              type: 'raster-dem',
              url: configuredTerrainUrl,
              tileSize: 256,
            })
          mapInstance.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1 })
          setTerrainStatus('configured')
        } catch {
          setTerrainStatus('unavailable')
        }
      } else {
        // Terrain is optional. Do not call MapLibre's retired demo tiles by default.
        setTerrainStatus('unavailable')
      }
      setMap(mapInstance)
    }
    const handleError = (event: ErrorEventType['error']) => {
      const message = event.error.message ?? ''
      if (configuredTerrainUrl && (message.includes(configuredTerrainUrl) || message.toLowerCase().includes('terrain')) && !terrainFailureHandled.current) {
        terrainFailureHandled.current = true
        try { mapInstance.setTerrain(null) } catch { /* MapLibre may already be tearing down terrain. */ }
        setTerrainStatus('unavailable')
      }
      if (mapInstance.getStyle() && !mapInstance.isStyleLoaded() && message) setMapError(message)
      const sourceFailure = Boolean((event as unknown as { sourceId?: string }).sourceId)
      if (!fallbackApplied.current && (sourceFailure || /tile|404|failed to fetch|network/i.test(message))) {
        tileErrorCount += 1
        if (tileErrorCount >= 5 && queryRoadPaths(mapInstance).length === 0) {
          applyLocalFallback('The remote basemap did not provide usable road tiles.')
        }
      }
    }
    const onContextLost = (event: Event) => {
      event.preventDefault()
      const context = canvas.getContext('webgl2')
      console.error('[TrafficMap3D] WebGL context lost; waiting for browser restoration.', {
        canvasClientSize: `${canvas.clientWidth}x${canvas.clientHeight}`,
        drawingBufferSize: context ? `${context.drawingBufferWidth}x${context.drawingBufferHeight}` : 'unavailable',
      })
      setRendererStatus('recovering')
      if (recoveryTimer !== undefined) window.clearTimeout(recoveryTimer)
      recoveryTimer = window.setTimeout(() => setRendererStatus('unavailable'), 8_000)
    }
    const onContextRestored = () => {
      if (recoveryTimer !== undefined) window.clearTimeout(recoveryTimer)
      recoveryTimer = undefined
      console.info('[TrafficMap3D] MapLibre WebGL context restored.')
      restorationFrame = window.requestAnimationFrame(() => {
        restorationFrame = undefined
        const context = canvas.getContext('webgl2')
        if (!context || context.isContextLost()) return
        try {
          mapInstance.resize()
          setRendererStatus('ready')
          mapInstance.triggerRepaint()
        } catch { /* MapLibre will reinitialize its style if needed. */ }
      })
    }
    canvas.addEventListener('webglcontextlost', onContextLost, false)
    canvas.addEventListener('webglcontextrestored', onContextRestored, false)
    mapInstance.on('style.load', handleLoad)
    mapInstance.on('error', handleError)
    const fallbackTimer = window.setTimeout(() => {
      if (!fallbackApplied.current && queryRoadPaths(mapInstance).length === 0) {
        applyLocalFallback('Basemap road tiles are unavailable or timed out.')
      }
    }, 7_000)

    return () => {
      window.clearTimeout(fallbackTimer)
      if (recoveryTimer !== undefined) window.clearTimeout(recoveryTimer)
      if (restorationFrame !== undefined) window.cancelAnimationFrame(restorationFrame)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      mapInstance.off('style.load', handleLoad)
      mapInstance.off('error', handleError)
      if (mapRef.current === mapInstance) mapRef.current = null
      mapInstance.remove()
    }
    // The first camera sets the initial viewport. Later camera changes use easeTo below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // MapLibre normally follows window resizes, but a route/layout panel can
  // resize its container without resizing the window. Keep its canvas aligned
  // with the visible map viewport.
  useEffect(() => {
    if (!map) return
    let frame: number | undefined
    const captureMetrics = () => {
      const canvas = map.getCanvas()
      const context = canvas.getContext('webgl2')
      const container = map.getContainer().getBoundingClientRect()
      const next: CanvasMetrics = {
        containerWidth: Math.round(container.width),
        containerHeight: Math.round(container.height),
        clientWidth: canvas.clientWidth,
        clientHeight: canvas.clientHeight,
        bufferWidth: context?.drawingBufferWidth ?? canvas.width,
        bufferHeight: context?.drawingBufferHeight ?? canvas.height,
        contextLost: context?.isContextLost() ?? true,
      }
      setCanvasMetrics((current) => current && Object.keys(next).every((key) => current[key as keyof CanvasMetrics] === next[key as keyof CanvasMetrics]) ? current : next)
    }
    const resizeAndCapture = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        frame = undefined
        const bounds = map.getContainer().getBoundingClientRect()
        if (bounds.width > 0 && bounds.height > 0) map.resize()
        captureMetrics()
      })
    }
    const observer = new ResizeObserver(resizeAndCapture)
    observer.observe(map.getContainer())
    map.on('resize', captureMetrics)
    captureMetrics()
    resizeAndCapture()
    return () => {
      observer.disconnect()
      map.off('resize', captureMetrics)
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [map])

  useEffect(() => {
    if (!map) return
    if (fallbackApplied.current) {
      const fallback = createLocalFallbackMap(mockCenter, theme === 'dark')
      setRoadPaths(fallback.roads)
      map.setStyle(fallback.style)
      setStyleRevision((revision) => revision + 1)
      return
    }
    const styleUrl = theme === 'dark' ? MAP_STYLE_URL : LIGHT_MAP_STYLE_URL
    if (styleUrl === activeStyleUrl.current) return
    activeStyleUrl.current = styleUrl
    terrainFailureHandled.current = false
    map.setStyle(styleUrl)
  }, [map, mockCenter, theme])

  useEffect(() => {
    if (!map || !camera || camera.latitude === null || camera.longitude === null) return
    map.easeTo({ center: [camera.longitude, camera.latitude], zoom: Math.max(map.getZoom(), 14.7), duration: 1_050 })
  }, [camera, map])

  useEffect(() => {
    if (!map || camera || !developmentMockEnabled) return
    map.easeTo({ center: [mockCenter.longitude, mockCenter.latitude], zoom: 16.25, pitch: 64, bearing: -18, duration: 950, essential: true })
  }, [camera, developmentMockEnabled, map, mockCenter])

  useEffect(() => {
    if (!map) return
    const hasBuildings = Boolean(map.getLayer(BUILDINGS_LAYER_ID))
    if (dimension === '3d') {
      if (hasBuildings) map.setLayoutProperty(BUILDINGS_LAYER_ID, 'visibility', buildingsVisible ? 'visible' : 'none')
      if (terrainStatus === 'configured' && map.isStyleLoaded()) {
        try { map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1 }) }
        catch { setTerrainStatus('unavailable') }
      }
      map.easeTo({ pitch: 58, duration: 850, essential: true })
    } else {
      if (hasBuildings) map.setLayoutProperty(BUILDINGS_LAYER_ID, 'visibility', 'none')
      try { map.setTerrain(null) } catch { /* Terrain may not have finished loading yet. */ }
      map.easeTo({ pitch: 0, bearing: 0, duration: 750, essential: true })
    }
  }, [buildingsVisible, dimension, map, terrainStatus])

  useEffect(() => {
    const mapInstance = mapRef.current
    if (!mapInstance || !camera) return
    if (camera.latitude === null || camera.longitude === null) return
    const element = document.createElement('div')
    element.className = 'traffic-camera-marker'
    element.setAttribute('aria-label', `${camera.name} camera location`)
    const core = document.createElement('span')
    core.className = 'traffic-camera-marker__core'
    element.append(core)
    const marker = new Marker({ element, anchor: 'center' })
      .setLngLat([camera.longitude, camera.latitude])
      .addTo(mapInstance)
    return () => { marker.remove() }
  }, [camera])

  const hasCoordinates = Boolean(camera && camera.latitude !== null && camera.longitude !== null)
  const hasMappedVehicles = snapshot.vehicles.length > 0
  const waitingForGeographicTracks = !developmentMock && !hasMappedVehicles
  const mapGl = map?.getCanvas().getContext('webgl2')
  const webglReady = Boolean(mapGl && !mapGl.isContextLost() && rendererStatus === 'ready')
  return (
    <section ref={mapSection} className={`traffic-map-shell relative ${compact ? 'h-[320px] min-h-[320px] rounded-b-xl' : 'h-[calc(100vh-148px)] min-h-[500px] rounded-xl border border-line shadow-panel'} overflow-hidden bg-[#10171e]`}>
      <div ref={mapContainer} className="absolute inset-0" aria-label="Interactive 3D traffic map" />
      {rendererStatus !== 'ready' && <div className="absolute inset-0 z-[7] overflow-hidden bg-[#11191b]">
        <LocalRendererFallback vehicles={snapshot.vehicles} center={mockCenter} />
        <div role="status" className="absolute left-1/2 top-5 -translate-x-1/2 rounded-lg border border-amber-300/30 bg-[#11191b]/90 px-3 py-2 text-center text-[9px] font-bold tracking-[.12em] text-amber-100 shadow-lg">
          {rendererStatus === 'recovering' ? 'MAP RENDERER RECOVERING · LOCAL MAP FALLBACK' : 'MAP RENDERER UNAVAILABLE · LOCAL MAP FALLBACK'}
        </div>
      </div>}
      {map && (
        <>
          <RoadTrafficLayer key={`roads-${styleRevision}`} map={map} vehicles={snapshot.vehicles} visible={trafficVisible && trailsVisible} />
          <TrafficFlowLayer key={`flow-${styleRevision}`} map={map} roadPaths={roadPaths} density={density} vehicles={snapshot.vehicles} visible={trafficVisible && flowVisible} />
          <TrafficDensityLayer key={`density-${styleRevision}`} map={map} camera={camera} density={density} vehicles={snapshot.vehicles} visible={trafficVisible && densityVisible} />
          {/* This layer manages style.load itself; keep it mounted so normal
              data and style updates do not dispose/recreate its WebGLRenderer. */}
          <AnomalyMapLayer key={`anomalies-${styleRevision}`} map={map} anomalies={anomalies} selectedId={selectedAnomalyId} visible={anomaliesVisible} onSelect={onMapAnomalySelect} />
          <CameraController map={map} camera={camera} focusRequest={focusRequest} followAnomaly={followAnomaly} onFollowChange={changeFollowMode} selectedVehicle={selectedVehicle} followVehicle={followVehicle} onFollowVehicleChange={changeFollowVehicle} onOverview={resetOverview} visible={!compact} />
        </>
      )}

      {!compact && (anomalies.length > 0 || selectedAnomaly) && <AnomalyInspector
        anomalies={anomalies}
        loading={anomaliesLoading}
        selected={selectedAnomaly}
        camera={camera}
        onSelect={onMapAnomalySelect}
        onClose={() => setSelectedAnomalyId(null)}
        onViewIncident={onViewIncident}
      />}

      {!compact && <MapControls
        dimension={dimension}
        trafficVisible={trafficVisible}
        vehiclesVisible={vehiclesVisible}
        densityVisible={densityVisible}
        flowVisible={flowVisible}
        trailsVisible={trailsVisible}
        buildingsVisible={buildingsVisible}
        anomaliesVisible={anomaliesVisible}
        dataMode={developmentMock ? 'DEMO' : 'LIVE'}
        sourceMode={sourceMode}
        canUseDemo={isDevelopmentMockEnabled()}
        onDimensionChange={setDimension}
        onTrafficChange={setTrafficVisible}
        onVehiclesChange={setVehiclesVisible}
        onDensityChange={setDensityVisible}
        onFlowChange={setFlowVisible}
        onTrailsChange={setTrailsVisible}
        onBuildingsChange={setBuildingsVisible}
        onAnomaliesChange={setAnomaliesVisible}
        onDataModeChange={setDataMode}
        onFullscreen={toggleFullscreen}
      />}

      <div className="pointer-events-none absolute left-3 top-[118px] z-[8] max-w-[min(320px,calc(100%-24px))] rounded-lg border border-white/10 bg-[#0b1118]/88 px-3 py-2.5 shadow-lg backdrop-blur-md sm:left-4 sm:top-[64px]">
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent/10 text-accent"><Layers3 size={14} /></div>
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold text-slate-100">{camera?.name ?? (developmentMock ? 'Development traffic area' : 'Traffic map')}</p>
            <p className="mt-0.5 truncate text-[9px] uppercase tracking-[0.11em] text-slate-500">{dimension === '3d' ? '3D Bengaluru view' : 'Plan view'} · MapLibre + Three.js · {roadPaths.length} road paths</p>
          </div>
        </div>
        {sourceMode === 'SIMULATION' && <div className="mt-2 rounded border border-amber-300/25 bg-amber-300/10 px-2 py-1 text-[9px] font-bold tracking-wide text-amber-200">SUMO SIMULATED DATA · SYNTHETIC NETWORK ANCHOR</div>}
        {developmentMock && <div className="mt-2 rounded border border-amber-300/25 bg-amber-300/10 px-2 py-1 text-[9px] font-bold tracking-wide text-amber-200">DEVELOPMENT DEMO · NOT BACKEND AI DATA</div>}
        {fallbackApplied.current && <div className="mt-2 rounded border border-orange-300/25 bg-orange-300/10 px-2 py-1 text-[9px] font-bold tracking-wide text-orange-100">LOCAL PROCEDURAL MAP · {LOCAL_MAP_DEMO ? 'DEMO MODE' : 'TILE SERVICE OFFLINE'}</div>}
        {import.meta.env.DEV && <details className="pointer-events-auto mt-2 rounded border border-white/10 bg-black/30 px-2 py-1 text-[8px] text-white/80">
          <summary className="cursor-pointer font-bold tracking-wide">RENDERER DEBUG</summary>
          <div className="mt-1 space-y-0.5 leading-4">
            <p>Map renderer: {webglReady ? 'READY' : rendererStatus.toUpperCase()}</p>
            <p>WebGL: {webglReady ? 'READY' : 'UNAVAILABLE / RECOVERING'}</p>
            <p>Canvas: {canvasMetrics ? `${canvasMetrics.containerWidth}×${canvasMetrics.containerHeight} CSS · ${canvasMetrics.clientWidth}×${canvasMetrics.clientHeight} canvas · ${canvasMetrics.bufferWidth}×${canvasMetrics.bufferHeight} buffer` : 'MEASURING'}</p>
            <p>Context: {canvasMetrics ? canvasMetrics.contextLost ? 'LOST' : 'ACTIVE' : 'WAITING'}</p>
            <p>Map scene: {map ? 'READY' : 'INITIALIZING'} · {roadPaths.length} roads · {snapshot.vehicles.length} vehicles</p>
            <p>Camera: {map ? 'READY' : 'WAITING FOR MAP'} · Anomalies: {anomalies.length}</p>
            <p>Map mode: {fallbackApplied.current ? 'LOCAL FALLBACK' : 'MAPLIBRE'}</p>
            <p>Backend: {adapterState === 'connected' ? 'ONLINE' : adapterState === 'development-mock' ? 'OFFLINE · LOCAL DEMO' : 'OFFLINE / CONNECTING'}</p>
          </div>
        </details>}
      </div>

      {mapError && (
        <div role="status" className="absolute right-3 top-[118px] z-[8] flex max-w-[360px] gap-2 rounded-lg border border-amber-300/25 bg-[#15140f]/95 px-3 py-2.5 text-[10px] leading-4 text-amber-100 shadow-lg sm:right-4 sm:top-[64px]">
          <AlertCircle size={13} className="mt-0.5 shrink-0 text-amber-300" />{mapError}
        </div>
      )}

      {hasStreamTarget && (adapterState === 'connecting' || adapterState === 'disconnected' || (adapterState === 'connected' && !snapshot.receivedAt && !anomalies.length)) && (
        <div role={adapterState === 'disconnected' ? 'alert' : 'status'} className="absolute left-3 top-[166px] z-[8] flex max-w-[min(360px,calc(100%-24px))] items-center gap-2 rounded-lg border border-white/10 bg-[#0b1118]/92 px-3 py-2 text-[9px] text-slate-300 shadow-lg backdrop-blur-md sm:left-1/2 sm:top-[116px] sm:max-w-[min(460px,calc(100%-24px))] sm:-translate-x-1/2">
          <RadioTower size={12} className={adapterState === 'disconnected' ? 'shrink-0 text-amber-300' : 'shrink-0 text-accent'} />
          <span>{adapterState === 'connecting' ? 'Connecting to live traffic and anomaly streams…' : adapterState === 'disconnected' ? 'WebSocket disconnected. Automatic reconnection is in progress.' : 'Connected · waiting for backend traffic and anomaly events.'}</span>
          {adapterState === 'disconnected' && <button type="button" onClick={() => setConnectionAttempt((attempt) => attempt + 1)} className="shrink-0 rounded border border-white/10 px-2 py-1 font-semibold text-white hover:bg-white/10">RETRY NOW</button>}
        </div>
      )}

      <div className="absolute bottom-3 left-[76px] z-[8] flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/10 bg-[#0b1118]/90 px-3 py-2 text-[9px] text-slate-300 shadow-lg backdrop-blur-md sm:bottom-4 sm:left-[76px]">
        <span className="inline-flex items-center gap-1.5"><RadioTower size={11} className={adapterState === 'connected' || adapterState === 'development-mock' ? 'text-accent' : 'text-amber-300'} />
          {adapterState === 'development-mock' ? 'DEMO · BENGALURU ROADS' : `WEBSOCKET ${adapterState.toUpperCase()}`}</span>
        <span className="inline-flex items-center gap-1.5"><Video size={11} className="text-slate-500" />{snapshot.vehicles.length} {developmentMock ? 'moving' : 'geolocated'}</span>
        {selectedVehicle && <span className="tabular-nums text-blue-200">SELECTED VEHICLE #{selectedVehicle.trackId}</span>}
        <span className="tabular-nums">{snapshot.receivedAt ? `UPDATE ${formatClock(snapshot.receivedAt)}` : 'AWAITING TRAFFIC UPDATE'}</span>
        {terrainStatus === 'configured' && dimension === '3d' && <span className="hidden items-center gap-1 text-sky-200 sm:inline-flex"><Signal size={10} />TERRAIN</span>}
      </div>

      {trafficVisible && densityVisible && densityLabel && (
        <div className="absolute bottom-3 right-3 z-[8] rounded-lg border border-white/10 bg-[#0b1118]/92 p-3 shadow-lg backdrop-blur-md sm:bottom-4 sm:right-4">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[9px] font-semibold uppercase tracking-[0.13em] text-slate-400">Traffic density</p>
            <p className="text-[10px] font-semibold text-white">{Math.round((density ?? 0) * 100)}% · {densityLabel}</p>
          </div>
          <div className="mt-2 flex gap-2.5">
            {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((level) => (
              <span key={level} className="inline-flex items-center gap-1 text-[8px] font-semibold text-slate-400">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: densityColors[level] }} />{level}
              </span>
            ))}
          </div>
          <p className="mt-1.5 text-[8px] text-slate-500">
            {hasCoordinates || hasMappedVehicles
              ? 'Camera ROI / observed vehicle heat'
              : 'Metric available; geographic overlay needs coordinates'}
          </p>
        </div>
      )}

      {waitingForGeographicTracks && (
        <div className="absolute bottom-[76px] left-3 z-[8] max-w-[min(390px,calc(100%-24px))] rounded-lg border border-white/10 bg-[#0b1118]/88 px-3 py-2.5 shadow-lg backdrop-blur-md sm:bottom-20 sm:left-4">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md bg-slate-700/70 text-slate-300"><Camera size={12} /></div>
            <div>
              <p className="text-[10px] font-semibold text-slate-200">{hasCoordinates ? 'Camera location available' : 'Waiting for mapped vehicle coordinates'}</p>
              <p className="mt-0.5 text-[9px] leading-4 text-slate-500">
                {snapshot.unmappedVehicleCount > 0
                  ? `${snapshot.unmappedVehicleCount} active track(s) have no geographic coordinates. Configure camera calibration before plotting image-space points.`
                  : 'Vehicle markers appear only when the backend supplies real latitude and longitude. Image pixels are not converted to map coordinates.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {developmentMock && roadPaths.length === 0 && (
        <div role="status" className="absolute inset-x-4 top-1/2 z-[8] mx-auto max-w-sm -translate-y-1/2 rounded-lg border border-amber-300/25 bg-[#0b1118]/94 px-4 py-3 text-center shadow-lg">
          <p className="text-xs font-semibold text-amber-100">Loading real Bengaluru road geometry</p>
          <p className="mt-1 text-[10px] leading-4 text-slate-400">The demo uses roads from the visible basemap tiles. Vehicles appear after those road tiles load.</p>
        </div>
      )}

      {anomaliesVisible && anomalies.length > 0 && (
        <div className="absolute right-3 top-[166px] z-[8] inline-flex items-center gap-1.5 rounded-md border border-orange-300/20 bg-[#0b1118]/90 px-2 py-1.5 text-[9px] text-orange-100 shadow-md sm:right-4 sm:top-[116px]">
          <AlertTriangle size={11} className="text-orange-300" />{geolocatedAnomalyCount} geolocated / {anomalies.length} events
        </div>
      )}

      {!hasCoordinates && !developmentMock && !snapshot.vehicles.length && selectedCameraId === null && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-[7] mx-auto max-w-xs -translate-y-1/2 px-4 text-center">
          <p className="text-sm font-medium text-slate-300">No camera selected</p>
          <p className="mt-1 text-xs text-slate-500">Register a camera and provide calibrated coordinates to place live traffic on the map.</p>
        </div>
      )}
    </section>
  )
}

function LocalRendererFallback({ vehicles, center }: { vehicles: TrafficMapSnapshot['vehicles']; center: { longitude: number; latitude: number } }) {
  const buildings = Array.from({ length: 42 }, (_, index) => ({
    x: 48 + (index % 7) * 128,
    y: 48 + Math.floor(index / 7) * 126,
    width: 38 + (index * 13) % 39,
    height: 35 + (index * 17) % 42,
  }))
  return <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 800" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Local two-dimensional street and building fallback">
    <rect width="1000" height="800" fill="#141e20" />
    {buildings.map((building, index) => <rect key={`building-${index}`} x={building.x} y={building.y} width={building.width} height={building.height} rx="4" fill="#435550" stroke="#6c827a" strokeWidth="1" />)}
    {[118, 246, 374, 502, 630, 758, 886].map((position) => <g key={`road-${position}`}>
      <path d={`M${position} 0 V800`} stroke="#334043" strokeWidth="34" />
      <path d={`M${position} 0 V800`} stroke="#69736e" strokeWidth="27" />
      <path d={`M${position} 0 V800`} stroke="#d0caa7" strokeWidth="1.5" strokeDasharray="11 12" opacity=".55" />
      <path d={`M0 ${position} H1000`} stroke="#334043" strokeWidth="34" />
      <path d={`M0 ${position} H1000`} stroke="#69736e" strokeWidth="27" />
      <path d={`M0 ${position} H1000`} stroke="#d0caa7" strokeWidth="1.5" strokeDasharray="11 12" opacity=".55" />
    </g>)}
    {[118, 374, 630, 886].flatMap((x) => [118, 374, 630, 886].map((y) => <g key={`signal-${x}-${y}`}>
      <circle cx={x + 12} cy={y - 12} r="5" fill="#ed535e" stroke="#141e20" strokeWidth="2" />
      <circle cx={x - 12} cy={y + 12} r="5" fill="#31dc91" stroke="#141e20" strokeWidth="2" />
    </g>))}
    {vehicles.map((vehicle) => {
      const eastMeters = (vehicle.longitude - center.longitude) * 111_320 * Math.cos(center.latitude * Math.PI / 180)
      const northMeters = (vehicle.latitude - center.latitude) * 110_540
      const x = 500 + eastMeters / 1_800 * 880
      const y = 400 - northMeters / 1_800 * 700
      if (x < 0 || x > 1000 || y < 0 || y > 800) return null
      return <g key={vehicle.id} transform={`translate(${x} ${y})`}>
        <rect x="-7" y="-4" width="14" height="8" rx="3" fill={vehicle.vehicleType === 'ambulance' ? '#f05261' : '#54e6bc'} stroke="#08110f" strokeWidth="2" />
        <circle r="2" fill="#ffffff" />
      </g>
    })}
    <circle cx="500" cy="400" r="10" fill="none" stroke="#4dc9f0" strokeWidth="2" opacity=".8" />
  </svg>
}
