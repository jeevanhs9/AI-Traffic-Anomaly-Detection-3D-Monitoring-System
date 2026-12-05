import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, CarFront, Clock3, Expand, Gauge, MapPin,
  Moon, Pause, Play, Radio, RotateCcw, Signal, Sun, Zap,
} from 'lucide-react'
import {
  AttributionControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl'
import type { ErrorEventType } from 'maplibre-gl'
import type { Feature, FeatureCollection, Polygon } from 'geojson'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTraffic } from '../context/TrafficContext'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { formatClock } from '../utils/format'
import { MapDimension } from '../components/map/MapControls'
import { densityColors, TrafficDensityLayer } from '../components/map/TrafficDensityLayer'
import { RoadTrafficLayer } from '../components/map/RoadTrafficLayer'
import { TrafficFlowLayer } from '../components/map/TrafficFlowLayer'
import { VehicleLayer3D } from '../components/map/VehicleLayer3D'
import { SimulationMiniMap } from '../components/map/SimulationMiniMap'
import { queryRoadPaths } from '../components/map/roadPaths'
import { createLocalFallbackMap } from '../components/map/localFallback'
import type { GeoPoint } from '../components/map/types'
import { AUTO_DEMO_SEQUENCE, DEMO_CENTER, SCENARIO_TRAFFIC } from './demoConfig'
import type { DemoNetwork } from './demoNetwork'
import { compareSignalControl } from './simulationEngine'
import type { SignalControlComparison, SimulationScenario, SimulationSnapshot } from './simulationEngine'
import type { SimulationTimeOfDay, SimulationWeather } from './simulationEngine'
import { findTrafficHotspot, getIntersectionCameraMetrics } from './cameraMetrics'
import { api } from '../services/api'
import 'maplibre-gl/dist/maplibre-gl.css'

setWorkerUrl(workerUrl)

type Theme = 'dark' | 'light'
type CameraMode = 'OVERVIEW' | 'AMBULANCE' | 'HOSPITAL' | 'VEHICLE' | 'INTERSECTION' | 'HOTSPOT' | 'LOCATION' | 'CORRIDOR' | 'ROAD_LEVEL' | 'CINEMATIC' | 'TOP_DOWN'

const DARK_STYLE = (import.meta.env.VITE_MAP_STYLE_URL as string | undefined) || 'https://tiles.openfreemap.org/styles/dark'
const LIGHT_STYLE = (import.meta.env.VITE_MAP_LIGHT_STYLE_URL as string | undefined) || 'https://tiles.openfreemap.org/styles/positron'
const TERRAIN_URL = ((import.meta.env.VITE_MAP_TERRAIN_URL as string | undefined) ?? '').trim()
// Use the bundled network by default during development. External tiles remain
// an opt-in enhancement, never a requirement for starting the local simulation.
const LOCAL_MAP_DEMO = import.meta.env.VITE_LOCAL_MAP_DEMO === 'true'
  || (import.meta.env.DEV && import.meta.env.VITE_LOCAL_MAP_DEMO !== 'false')
const TERRAIN_SOURCE_ID = 'signal-demo-terrain'
const PROCEDURAL_BUILDING_SOURCE = 'signal-demo-procedural-buildings'
const PROCEDURAL_BUILDING_LAYER = 'signal-demo-procedural-building-extrusions'
const PROCEDURAL_WINDOW_LAYER = 'signal-demo-procedural-building-windows'
function configuredCenter(): GeoPoint {
  const params = new URLSearchParams(window.location.search)
  const longitude = Number(params.get('lon'))
  const latitude = Number(params.get('lat'))
  if (Number.isFinite(longitude) && Number.isFinite(latitude) && Math.abs(longitude) <= 180 && Math.abs(latitude) <= 85) {
    return { longitude, latitude }
  }
  return DEMO_CENTER
}

function makeBuildingData(center: GeoPoint, theme: Theme): FeatureCollection<Polygon> {
  const features: Feature<Polygon>[] = []
  const metersPerLatitude = 110_540
  const metersPerLongitude = metersPerLatitude * Math.cos(center.latitude * Math.PI / 180)
  const palette = theme === 'dark'
    ? ['#46534d', '#5d5b50', '#344b4d', '#705a47', '#3c5a56']
    : ['#b6a58a', '#c6baa5', '#95a8a2', '#bf9271', '#869e9d']
  let index = 0
  // Keep the lightweight block fallback inside parcels between the demo-grid
  // roads so building extrusions do not occlude vehicles or signal heads.
  const eastings = [-145, -80, 80, 145]
  const northings = [-130, -65, 65, 130]
  for (const north of northings) {
    for (const east of eastings) {
      index += 1
      const halfWidth = 9 + (index % 4) * 1.9
      const halfDepth = 8 + (index % 3) * 1.8
      const chamfer = 1.5 + (index % 3) * 0.7
      // Keep the fallback urban context varied, but below the signal/road skyline
      // so it frames the junction instead of hiding the traffic from street level.
      const height = [14, 18, 22, 28, 34, 40, 46, 52][index % 8]
      const coordinate = (x: number, y: number): [number, number] => [
        center.longitude + x / metersPerLongitude,
        center.latitude + y / metersPerLatitude,
      ]
      features.push({
        type: 'Feature',
        id: `procedural-building-${index}`,
        properties: { featureKind: 'building', height, minHeight: 0, wallColor: palette[index % palette.length] },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            coordinate(east - halfWidth + chamfer, north - halfDepth),
            coordinate(east + halfWidth - chamfer, north - halfDepth),
            coordinate(east + halfWidth, north - halfDepth + chamfer),
            coordinate(east + halfWidth, north + halfDepth - chamfer),
            coordinate(east + halfWidth - chamfer, north + halfDepth),
            coordinate(east - halfWidth + chamfer, north + halfDepth),
            coordinate(east - halfWidth, north + halfDepth - chamfer),
            coordinate(east - halfWidth, north - halfDepth + chamfer),
            coordinate(east - halfWidth + chamfer, north - halfDepth),
          ]],
        },
      })

      // Small, deterministic facade windows add scale and depth without adding
      // per-frame objects; they are static GeoJSON extrusions shared by MapLibre.
      const floorCount = Math.min(10, Math.max(2, Math.floor((height - 2) / 3.6)))
      const windowHeight = 1.5
      const windowWidth = 1.55
      const facadeColumns = (halfSpan: number) => Math.max(1, Math.min(3, Math.floor((halfSpan * 2 - 6) / 5) + 1))
      const addWindow = (side: 'east' | 'west' | 'north' | 'south', floor: number, column: number, columns: number) => {
        const floorBase = 0.75 + floor * 3.45
        const along = -((columns - 1) * 2.35) / 2 + column * 2.35
        const thickness = 0.12
        let corners: Array<[number, number]>
        if (side === 'east' || side === 'west') {
          const wallX = east + (side === 'east' ? halfWidth + 0.06 : -halfWidth - 0.06)
          const centerNorth = north + along
          corners = [[wallX - thickness / 2, centerNorth - windowWidth / 2], [wallX + thickness / 2, centerNorth - windowWidth / 2], [wallX + thickness / 2, centerNorth + windowWidth / 2], [wallX - thickness / 2, centerNorth + windowWidth / 2]]
        } else {
          const wallNorth = north + (side === 'north' ? halfDepth + 0.06 : -halfDepth - 0.06)
          const centerEast = east + along
          corners = [[centerEast - windowWidth / 2, wallNorth - thickness / 2], [centerEast + windowWidth / 2, wallNorth - thickness / 2], [centerEast + windowWidth / 2, wallNorth + thickness / 2], [centerEast - windowWidth / 2, wallNorth + thickness / 2]]
        }
        corners.push(corners[0])
        const lit = (index + floor + column) % 6 === 0
        features.push({
          type: 'Feature',
          id: `procedural-window-${index}-${side}-${floor}-${column}`,
          properties: {
            featureKind: 'window',
            minHeight: floorBase,
            height: floorBase + windowHeight,
            windowColor: lit ? (theme === 'dark' ? '#e4b96f' : '#c28d42') : (theme === 'dark' ? '#17282d' : '#789096'),
          },
          geometry: { type: 'Polygon', coordinates: [[...corners.map(([x, y]) => coordinate(x, y))]] },
        })
      }
      for (let floor = 0; floor < floorCount; floor += 1) {
        for (const side of ['east', 'west'] as const) {
          const columns = facadeColumns(halfDepth)
          for (let column = 0; column < columns; column += 1) addWindow(side, floor, column, columns)
        }
        for (const side of ['north', 'south'] as const) {
          const columns = facadeColumns(halfWidth)
          for (let column = 0; column < columns; column += 1) addWindow(side, floor, column, columns)
        }
      }
      if (index % 3 === 0) {
        const roofWidth = halfWidth * 0.42
        const roofDepth = halfDepth * 0.4
        features.push({
          type: 'Feature',
          id: `procedural-rooftop-${index}`,
          properties: { featureKind: 'roof', height: height + 2.4, minHeight: height, wallColor: theme === 'dark' ? '#75654f' : '#c4b69e' },
          geometry: {
            type: 'Polygon',
            coordinates: [[
              coordinate(east - roofWidth, north - roofDepth), coordinate(east + roofWidth, north - roofDepth),
              coordinate(east + roofWidth, north + roofDepth), coordinate(east - roofWidth, north + roofDepth),
              coordinate(east - roofWidth, north - roofDepth),
            ]],
          },
        })
      }
    }
  }
  return { type: 'FeatureCollection', features }
}

function addBuildingExtrusions(map: MapLibreMap, theme: Theme, center: GeoPoint): 'basemap' | 'procedural' {
  const style = map.getStyle()
  const buildingLayer = style.layers.find((layer) => 'source-layer' in layer && layer['source-layer'] === 'building' && Boolean(layer.source))
  const beforeId = style.layers.find((layer) => layer.type === 'symbol')?.id
  if (buildingLayer && 'source-layer' in buildingLayer) {
    try {
      map.addLayer({
        id: 'signal-demo-buildings',
        type: 'fill-extrusion',
        source: buildingLayer.source,
        'source-layer': buildingLayer['source-layer'],
        minzoom: 14,
        paint: {
          'fill-extrusion-color': theme === 'dark' ? '#40534d' : '#a4b5b0',
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, ['*', ['to-number', ['get', 'render_height'], 12], 0.62]],
          'fill-extrusion-base': ['*', ['to-number', ['get', 'render_min_height'], 0], 0.62],
          'fill-extrusion-opacity': theme === 'dark' ? 0.66 : 0.72,
          'fill-extrusion-vertical-gradient': true,
        },
      }, beforeId)
      return 'basemap'
    } catch { /* Use the small procedural block set if this style's building layer cannot extrude. */ }
  }

  addProceduralBuildings(map, theme, center, beforeId)
  return 'procedural'
}

function addProceduralBuildings(map: MapLibreMap, theme: Theme, center: GeoPoint, beforeId?: string): void {
  if (map.getLayer(PROCEDURAL_BUILDING_LAYER)) map.removeLayer(PROCEDURAL_BUILDING_LAYER)
  if (map.getLayer(PROCEDURAL_WINDOW_LAYER)) map.removeLayer(PROCEDURAL_WINDOW_LAYER)
  if (map.getSource(PROCEDURAL_BUILDING_SOURCE)) map.removeSource(PROCEDURAL_BUILDING_SOURCE)
  map.addSource(PROCEDURAL_BUILDING_SOURCE, { type: 'geojson', data: makeBuildingData(center, theme) })
  map.addLayer({
    id: PROCEDURAL_BUILDING_LAYER,
    type: 'fill-extrusion',
    source: PROCEDURAL_BUILDING_SOURCE,
    minzoom: 14,
    filter: ['!=', ['get', 'featureKind'], 'window'],
    paint: {
      'fill-extrusion-color': ['get', 'wallColor'],
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'minHeight'],
      'fill-extrusion-opacity': theme === 'dark' ? 0.76 : 0.84,
      'fill-extrusion-vertical-gradient': true,
    },
  }, beforeId)
  map.addLayer({
    id: PROCEDURAL_WINDOW_LAYER,
    type: 'fill-extrusion',
    source: PROCEDURAL_BUILDING_SOURCE,
    minzoom: 14,
    filter: ['==', ['get', 'featureKind'], 'window'],
    paint: {
      'fill-extrusion-color': ['get', 'windowColor'],
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'minHeight'],
      'fill-extrusion-opacity': 0.96,
      'fill-extrusion-vertical-gradient': false,
    },
  }, beforeId)
}

function addTerrain(map: MapLibreMap): void {
  // Public MapLibre demo DEM tiles do not cover every city. Leave terrain off
  // by default to avoid thousands of expected 404s; allow a covered provider.
  if (!TERRAIN_URL) return
  if (map.getSource(TERRAIN_SOURCE_ID)) return
  map.addSource(TERRAIN_SOURCE_ID, { type: 'raster-dem', url: TERRAIN_URL, tileSize: 256 })
  map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1 })
}

function Metric({ icon: Icon, label, value, unit }: { icon: typeof Activity; label: string; value: string; unit?: string }) {
  return <div className="min-w-[80px] flex-1 rounded-lg border border-[var(--sim-border)] bg-black/[.08] px-3 py-2.5">
    <div className="flex items-center gap-1.5 text-[var(--sim-muted)]"><Icon size={12} /><span className="sim-demo-label !text-[8px] !tracking-[.1em]">{label}</span></div>
    <div className="mt-1.5 flex items-baseline gap-1"><span className="text-lg font-semibold tabular-nums">{value}</span>{unit && <span className="text-[9px] text-[var(--sim-muted)]">{unit}</span>}</div>
  </div>
}

function formatModeResult(value: number | null, suffix = ''): string {
  return value === null || !Number.isFinite(value) ? '—' : `${value.toFixed(value >= 10 ? 0 : 1)}${suffix}`
}

function formatSimulationClock(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(totalSeconds / 60)
  const remainder = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

export function DemoSimulationPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { theme, setTheme, sourceMode, setSourceMode, simulation } = useTraffic()
  const center = useMemo(configuredCenter, [])
  const { engine, network, snapshot, running } = simulation
  const signalMode = snapshot.signalMode
  const sectionRef = useRef<HTMLElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const hospitalMarkerRef = useRef<Marker | null>(null)
  const styleUrlRef = useRef(theme === 'dark' ? DARK_STYLE : LIGHT_STYLE)
  const themeRef = useRef<Theme>(theme)
  const snapshotRef = useRef<SimulationSnapshot | null>(null)
  const previousScenarioRef = useRef<SimulationScenario>(snapshot?.activeScenario ?? 'NORMAL')
  const roadSignature = useRef('')
  const initializedDemoSource = useRef(false)
  const buildingFallbackRef = useRef(false)
  const localFallbackRef = useRef(false)
  const lastFollowCameraAt = useRef(0)
  const lastCameraPresetKey = useRef('')
  const [map, setMap] = useState<MapLibreMap | null>(null)
  const [styleRevision, setStyleRevision] = useState(0)
  const [mapError, setMapError] = useState<string | null>(null)
  const [mapLoading, setMapLoading] = useState(false)
  const [backendStatus, setBackendStatus] = useState<'CHECKING' | 'ONLINE' | 'OFFLINE'>('CHECKING')
  const [dimension, setDimension] = useState<MapDimension>('3d')
  const [renderFps, setRenderFps] = useState<number | null>(null)
  const [demoMode, setDemoMode] = useState(true)
  // Start with the full local road grid in view so the scene is useful before
  // the user selects a specific intersection or vehicle to follow.
  const [cameraMode, setCameraMode] = useState<CameraMode>('OVERVIEW')
  const [selectedTrackId, setSelectedTrackId] = useState<number | null>(() => Number(searchParams.get('vehicle')) || null)
  const [selectedRoadId, setSelectedRoadId] = useState<string | null>(null)
  const [signalComparison, setSignalComparison] = useState<SignalControlComparison | null>(null)
  const [comparisonProgress, setComparisonProgress] = useState<number | null>(null)
  const comparisonRunningRef = useRef(false)
  const [fullscreenError, setFullscreenError] = useState<string | null>(null)
  const [selectedIntersection, setSelectedIntersection] = useState(() => Math.max(0, Number(searchParams.get('intersection')) || 0))
  const [overviewRequest, setOverviewRequest] = useState(0)
  const [cameraZoomRatio, setCameraZoomRatio] = useState(1)
  const [cameraHelpOpen, setCameraHelpOpen] = useState(false)
  const [minimapOpen, setMinimapOpen] = useState(false)
  const [locationFocus, setLocationFocus] = useState<GeoPoint | null>(null)
  const [autoCameraEnabled, setAutoCameraEnabled] = useState(false)
  const [autoCameraStep, setAutoCameraStep] = useState(0)
  const [demoCameraPhase, setDemoCameraPhase] = useState<number | null>(null)
  const [trailsVisible, setTrailsVisible] = useState(true)
  const [densityVisible, setDensityVisible] = useState(true)
  const [flowVisible, setFlowVisible] = useState(true)
  const mapTheme: Theme = snapshot?.timeOfDay === 'NIGHT' ? 'dark' : theme
  const cameraVehicle = snapshot?.vehicles.find((vehicle) => vehicle.trackId === selectedTrackId)
    ?? snapshot?.vehicles.find((vehicle) => vehicle.id === snapshot.ambulanceId)
    ?? snapshot?.vehicles.find((vehicle) => vehicle.id === snapshot.ambulanceMission?.vehicleId)
  const cameraDirection = cameraMode === 'ROAD_LEVEL' ? cameraVehicle?.direction ?? '' : ''
  const cameraPresetKey = `${cameraMode}:${selectedTrackId ?? 'none'}:${selectedIntersection}:${overviewRequest}:${cameraDirection}`
  themeRef.current = mapTheme
  useEffect(() => {
    if (!initializedDemoSource.current) {
      initializedDemoSource.current = true
      if (sourceMode !== 'SIMULATION') setSourceMode('SIMULATION')
      return
    }
    // This route is explicitly the local simulation presentation. If the user
    // chooses live mode in the global source switch, leave for the live map.
    if (sourceMode === 'LIVE_VIDEO') navigate('/map', { replace: true })
  }, [navigate, setSourceMode, sourceMode])

  // Scenario control is owned by the app provider; only the camera response is
  // local to this page. Returning to the map restores the current demo stage.
  useEffect(() => {
    const phase = simulation.autoDemoPhase
    if (phase < 0) return
    if (phase === 0 || phase === 7) setCameraMode('OVERVIEW')
    else if (phase === 5 || phase === 6) setCameraMode('CORRIDOR')
    else setCameraMode('INTERSECTION')
    setOverviewRequest((request) => request + 1)
  }, [simulation.autoDemoPhase])

  useEffect(() => {
    if (selectedTrackId !== null) setCameraMode('VEHICLE')
  }, [])

  useEffect(() => {
    const destination = network?.hospital.position
    if (!map || !destination) {
      hospitalMarkerRef.current?.remove()
      hospitalMarkerRef.current = null
      return
    }
    if (!hospitalMarkerRef.current) {
      const element = document.createElement('div')
      element.setAttribute('role', 'img')
      element.setAttribute('aria-label', network.hospital.name + ' · simulated emergency department')
      element.style.cssText = 'display:flex;align-items:center;gap:6px;padding:5px 8px;border:1px solid rgba(255,116,125,.62);border-radius:7px;background:#182126;color:#f4f7f5;font:700 9px ui-sans-serif,system-ui;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.22)'
      const icon = document.createElement('span')
      icon.textContent = '✚'
      icon.style.fontSize = '15px'
      const label = document.createElement('span')
      label.textContent = network.hospital.name.toUpperCase()
      element.append(icon, label)
      hospitalMarkerRef.current = new Marker({ element, anchor: 'bottom' }).setLngLat([destination.longitude, destination.latitude]).addTo(map)
    } else {
      hospitalMarkerRef.current.setLngLat([destination.longitude, destination.latitude])
    }
  }, [map, network?.hospital.id, network?.hospital.name, network?.hospital.position.longitude, network?.hospital.position.latitude])

  useEffect(() => () => {
    hospitalMarkerRef.current?.remove()
    hospitalMarkerRef.current = null
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const checkBackend = async () => {
      try {
        await api.health(controller.signal)
        if (active) setBackendStatus('ONLINE')
      } catch {
        if (active) setBackendStatus('OFFLINE')
      }
    }
    void checkBackend()
    const timer = window.setInterval(() => void checkBackend(), 10_000)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(timer)
    }
  }, [])

  const stopCameraAutomation = useCallback(() => {
    setAutoCameraEnabled(false)
    setDemoCameraPhase(null)
  }, [])
  const requestCameraPreset = useCallback((mode: CameraMode) => {
    lastCameraPresetKey.current = ''
    setCameraMode(mode)
    setOverviewRequest((request) => request + 1)
  }, [])

  const onSelectVehicle = useCallback((trackId: number) => {
    stopCameraAutomation()
    setSelectedRoadId(null)
    setSelectedTrackId(trackId)
    const vehicle = snapshotRef.current?.vehicles.find((item) => item.trackId === trackId)
    requestCameraPreset(vehicle?.isEmergency ? 'AMBULANCE' : 'VEHICLE')
  }, [requestCameraPreset, stopCameraAutomation])
  const onSelectRoad = useCallback((roadId: string) => {
    stopCameraAutomation()
    setSelectedRoadId(roadId)
    setSelectedTrackId(null)
    requestCameraPreset('OVERVIEW')
  }, [requestCameraPreset, stopCameraAutomation])
  const onSelectSignal = useCallback((signalId: string) => {
    stopCameraAutomation()
    setSelectedRoadId(null)
    setSelectedTrackId(null)
    const index = snapshotRef.current?.signals.findIndex((signal) => signal.id === signalId) ?? -1
    if (index >= 0) {
      setSelectedIntersection(index)
      requestCameraPreset('INTERSECTION')
    }
  }, [requestCameraPreset, stopCameraAutomation])

  const focusHotspot = useCallback((data = snapshotRef.current, automated = false) => {
    if (!data) return
    const hotspot = findTrafficHotspot(data.signals, data.adaptiveControllers, data.vehicles, network?.intersections.map((item) => item.id))
    if (!hotspot) return
    if (!automated) stopCameraAutomation()
    setSelectedRoadId(null)
    setSelectedTrackId(null)
    setSelectedIntersection(hotspot.index)
    requestCameraPreset('HOTSPOT')
  }, [network, requestCameraPreset, stopCameraAutomation])

  const followAmbulance = useCallback((data = snapshotRef.current, automated = false) => {
    if (!data) return
    const ambulanceId = data?.ambulanceId ?? data?.ambulanceMission?.vehicleId
    if (!ambulanceId) return
    const vehicle = data.vehicles.find((item) => item.id === ambulanceId)
    if (!vehicle) return
    if (!automated) stopCameraAutomation()
    setSelectedRoadId(null)
    setSelectedTrackId(vehicle.trackId)
    requestCameraPreset('AMBULANCE')
  }, [requestCameraPreset, stopCameraAutomation])

  useEffect(() => {
    let instance: MapLibreMap
    const initialLocalMap = LOCAL_MAP_DEMO ? createLocalFallbackMap(center, themeRef.current === 'dark') : null
    if (initialLocalMap) {
      localFallbackRef.current = true
      buildingFallbackRef.current = true
      setMapLoading(false)
      setMapError(null)
    }
    try {
      instance = new MapLibreMap({
        container: document.getElementById('signal-demo-map') as HTMLElement,
        style: initialLocalMap?.style ?? styleUrlRef.current,
        center: [center.longitude, center.latitude],
        zoom: 16.55,
        pitch: 64,
        bearing: -18,
        maxPitch: 82,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        minZoom: 12,
        maxZoom: 21.5,
        renderWorldCopies: false,
        canvasContextAttributes: { antialias: true },
        attributionControl: false,
      })
    } catch (error) {
      setMapError(error instanceof Error ? error.message : 'Could not start the interactive map.')
      setMapLoading(false)
      return
    }
    mapRef.current = instance
    instance.addControl(new NavigationControl({ visualizePitch: true, showZoom: true, showCompass: true }), 'bottom-left')
    instance.addControl(new AttributionControl({ compact: true }), 'top-right')

    let tileErrorCount = 0
    const applyLocalFallback = (reason: string) => {
      if (localFallbackRef.current) return
      localFallbackRef.current = true
      buildingFallbackRef.current = true
      setMapError(`${reason} Showing the local procedural Bengaluru simulation network.`)
      try {
        instance.setStyle(createLocalFallbackMap(center, themeRef.current === 'dark').style)
        instance.easeTo({ center: [center.longitude, center.latitude], zoom: 16.55, pitch: 64, bearing: -18, duration: 650 })
      } catch (error) {
        setMapError(error instanceof Error ? `Local simulation map failed: ${error.message}` : 'Local simulation map failed to load.')
      }
      setMapLoading(false)
    }
    const configure = () => {
      let configurationError: string | null = null
      const isLocalStyle = localFallbackRef.current
      if (isLocalStyle) {
        buildingFallbackRef.current = true
      } else {
        try {
          const mode = addBuildingExtrusions(instance, themeRef.current, center)
          buildingFallbackRef.current = mode === 'procedural'
        } catch (error) {
          configurationError = error instanceof Error ? `3D building setup failed: ${error.message}` : '3D building data is unavailable.'
        }
      }
      if (!isLocalStyle) {
        try { addTerrain(instance) } catch { configurationError = 'Terrain is unavailable; the 3D road and building scene can still run.' }
      }
      setMapError(isLocalStyle ? null : configurationError)
      setMap(instance)
      setStyleRevision((revision) => revision + 1)
    }
    const onMapError = (event: ErrorEventType['error']) => {
      const message = event.error.message ?? 'Map tile loading failed.'
      if (instance.getStyle() && !instance.isStyleLoaded()) setMapError(`Map style or tiles could not load: ${message}`)
      const hasSource = Boolean((event as unknown as { sourceId?: string }).sourceId)
      if (!localFallbackRef.current && (hasSource || /tile|404|failed to fetch|network/i.test(message))) {
        tileErrorCount += 1
        if (tileErrorCount >= 5 && queryRoadPaths(instance).length === 0) {
          applyLocalFallback('Remote Bengaluru map tiles failed.')
        }
      }
    }
    instance.on('style.load', configure)
    instance.on('error', onMapError)
    const updateRoads = () => {
      if (localFallbackRef.current) return
      if (!buildingFallbackRef.current && instance.getLayer('signal-demo-buildings')) {
        let visibleBuildings = 0
        try { visibleBuildings = instance.queryRenderedFeatures({ layers: ['signal-demo-buildings'] }).length } catch { /* A missing source tile uses the local building fallback. */ }
        if (visibleBuildings === 0) {
          try {
            addProceduralBuildings(instance, themeRef.current, center, instance.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id)
            buildingFallbackRef.current = true
          } catch (error) {
            setMapError(error instanceof Error ? `3D building fallback failed: ${error.message}` : '3D building fallback is unavailable.')
          }
        }
      }
      const paths = queryRoadPaths(instance)
      if (!paths.length) return
      const signature = paths.map((path) => path.id).join('|')
      if (signature === roadSignature.current) return
      roadSignature.current = signature
      // The city renderer may discover richer map geometry, but the shared
      // simulation road graph stays stable for every page and vehicle.
      setMapLoading(false)
    }
    instance.on('idle', updateRoads)
    const fallbackTimer = window.setTimeout(() => {
      if (!roadSignature.current && !localFallbackRef.current) applyLocalFallback('Bengaluru road tiles are unavailable or timed out.')
    }, 5_500)

    return () => {
      window.clearTimeout(fallbackTimer)
      instance.off('style.load', configure)
      instance.off('error', onMapError)
      instance.off('idle', updateRoads)
      if (mapRef.current === instance) mapRef.current = null
      instance.remove()
    }
    // The map is created once; style changes are handled in the dedicated effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!map) return
    if (localFallbackRef.current) {
      setMapLoading(false)
      map.setStyle(createLocalFallbackMap(center, mapTheme === 'dark').style)
      return
    }
    const styleUrl = mapTheme === 'dark' ? DARK_STYLE : LIGHT_STYLE
    if (styleUrlRef.current === styleUrl) return
    styleUrlRef.current = styleUrl
    // A style switch can reuse the current road graph. Keep its rendered scene
    // in place rather than flashing an empty map while vector tiles reload.
    if (!network) setMapLoading(true)
    roadSignature.current = ''
    map.setStyle(styleUrl)
  }, [map, network, mapTheme])

  useEffect(() => {
    if (!map || !network || !snapshot) return
    if (cameraMode === 'OVERVIEW' || cameraMode === 'TOP_DOWN') {
      const coordinates = network.roads.flatMap((road) => road.coordinates)
      if (coordinates.length < 2) return
      const west = Math.min(...coordinates.map((point) => point.longitude))
      const east = Math.max(...coordinates.map((point) => point.longitude))
      const south = Math.min(...coordinates.map((point) => point.latitude))
      const north = Math.max(...coordinates.map((point) => point.latitude))
      const sidePadding = Math.min(220, Math.round(map.getCanvas().width * 0.18))
      const key = `overview:${dimension}:${overviewRequest}:${network.roads.length}:${west}:${east}:${south}:${north}`
      if (key !== lastCameraPresetKey.current) {
        lastCameraPresetKey.current = key
        const camera = map.cameraForBounds([[west, south], [east, north]], {
          padding: { top: 96, right: sidePadding, bottom: 112, left: sidePadding },
          maxZoom: 19.25,
          pitch: cameraMode === 'TOP_DOWN' ? 0 : dimension === '3d' ? 52 : 0,
          bearing: cameraMode === 'TOP_DOWN' ? 0 : dimension === '3d' ? -18 : 0,
        })
        if (camera) map.easeTo({ ...camera, duration: 1_050, essential: true })
      }
      return
    }
    if (cameraMode === 'AMBULANCE' && (snapshot.ambulanceId || snapshot.ambulanceMission?.vehicleId)) {
      lastCameraPresetKey.current = ''
      const ambulance = snapshot.vehicles.find((vehicle) => vehicle.id === (snapshot.ambulanceId ?? snapshot.ambulanceMission?.vehicleId))
      const now = performance.now()
      if (ambulance && now - lastFollowCameraAt.current >= 650) {
        lastFollowCameraAt.current = now
        map.easeTo({ center: [ambulance.longitude, ambulance.latitude], zoom: Math.min(20.2, Math.max(19.7, map.getZoom())), pitch: 56, duration: 620, essential: true })
      }
    } else if (cameraMode === 'HOSPITAL' && network.hospital) {
      const destination = network.hospital.position
      const key = 'hospital:' + network.hospital.id + ':' + destination.longitude + ':' + destination.latitude
      if (key !== lastCameraPresetKey.current) {
        lastCameraPresetKey.current = key
        map.easeTo({ center: [destination.longitude, destination.latitude], zoom: 19.1, pitch: 58, bearing: -18, duration: 1_050, essential: true })
      }
    } else if (cameraMode === 'VEHICLE' && selectedTrackId !== null) {
      lastCameraPresetKey.current = ''
      const vehicle = snapshot.vehicles.find((item) => item.trackId === selectedTrackId)
      const now = performance.now()
      if (vehicle && now - lastFollowCameraAt.current >= 650) {
        lastFollowCameraAt.current = now
        map.easeTo({ center: [vehicle.longitude, vehicle.latitude], zoom: Math.min(20.2, Math.max(19.7, map.getZoom())), pitch: 56, duration: 620, essential: true })
      }
    } else if (cameraMode === 'LOCATION' && locationFocus) {
      const key = `location:${locationFocus.longitude}:${locationFocus.latitude}`
      if (key !== lastCameraPresetKey.current) {
        lastCameraPresetKey.current = key
        map.easeTo({ center: [locationFocus.longitude, locationFocus.latitude], zoom: 18.6, pitch: 60, duration: 900, essential: true })
      }
    } else if (cameraMode === 'INTERSECTION' || cameraMode === 'HOTSPOT') {
      const target = snapshot.signals[selectedIntersection]
      const key = target ? `intersection:${target.id}:${target.point.longitude}:${target.point.latitude}` : ''
      if (target && key !== lastCameraPresetKey.current) {
        lastCameraPresetKey.current = key
        map.easeTo({ center: [target.point.longitude, target.point.latitude], zoom: 20, pitch: 62, duration: 950, essential: true })
      }
    } else if (cameraMode === 'CORRIDOR') {
      const points = snapshot.corridorIntersectionIds
        .map((id) => snapshot.signals.find((signal) => signal.id === id)?.point)
        .filter((point): point is GeoPoint => Boolean(point))
      const key = `corridor:${snapshot.corridorIntersectionIds.join('|')}:${points.map((point) => `${point.longitude},${point.latitude}`).join('|')}`
      if (points.length > 1 && key !== lastCameraPresetKey.current) {
        lastCameraPresetKey.current = key
        const west = Math.min(...points.map((point) => point.longitude))
        const east = Math.max(...points.map((point) => point.longitude))
        const south = Math.min(...points.map((point) => point.latitude))
        const north = Math.max(...points.map((point) => point.latitude))
        const camera = map.cameraForBounds([[west, south], [east, north]], { padding: 170, maxZoom: 17.5, pitch: 54, bearing: -18 })
        if (camera) map.easeTo({ ...camera, duration: 1_050, essential: true })
      } else if (points[0] && key !== lastCameraPresetKey.current) {
        lastCameraPresetKey.current = key
        map.easeTo({ center: [points[0].longitude, points[0].latitude], zoom: 17.8, pitch: 56, duration: 950, essential: true })
      }
    } else if (cameraMode === 'ROAD_LEVEL' || cameraMode === 'CINEMATIC') {
      const vehicle = snapshot.vehicles.find((item) => item.trackId === selectedTrackId)
      const point = vehicle ?? snapshot.vehicles.find((item) => item.id === snapshot.ambulanceId)
      const intersectionPoint = snapshot.signals[selectedIntersection]?.point
      const target = point ? { longitude: point.longitude, latitude: point.latitude } : intersectionPoint
      const now = performance.now()
      if (target && now - lastFollowCameraAt.current >= 650) {
        lastFollowCameraAt.current = now
        const heading = point?.direction === 'east' ? 90 : point?.direction === 'south' ? 180 : point?.direction === 'west' ? -90 : 0
        map.easeTo({
          center: [target.longitude, target.latitude],
          zoom: cameraMode === 'ROAD_LEVEL' ? 20.3 : 18.8,
          pitch: cameraMode === 'ROAD_LEVEL' ? 76 : 68,
          bearing: cameraMode === 'ROAD_LEVEL' ? heading : -24,
          duration: cameraMode === 'ROAD_LEVEL' ? 600 : 1_050,
          essential: true,
        })
      }
    }
  }, [cameraMode, dimension, locationFocus?.latitude, locationFocus?.longitude, map, network, overviewRequest, selectedIntersection, selectedTrackId, snapshot?.ambulanceId, snapshot?.corridorIntersectionIds.join('|'), snapshot?.vehicles.map((vehicle) => `${vehicle.id}:${vehicle.timestamp}`).join('|')])

  useEffect(() => {
    snapshotRef.current = snapshot
  }, [snapshot])

  // Let scenario changes suggest a useful camera once, while leaving all
  // simulation state and user-selected camera controls in the page layer.
  useEffect(() => {
    if (!snapshot) return
    const scenarioChanged = previousScenarioRef.current !== snapshot.activeScenario
    previousScenarioRef.current = snapshot.activeScenario
    if (!scenarioChanged && snapshot.activeScenario !== 'AMBULANCE') return
    if (snapshot.activeScenario === 'NORMAL') {
      requestCameraPreset('OVERVIEW')
    } else if (snapshot.activeScenario === 'PEAK_HOUR'
      || snapshot.activeScenario === 'TRAFFIC_SURGE'
      || snapshot.activeScenario === 'CONGESTION') {
      const hotspot = findTrafficHotspot(snapshot.signals, snapshot.adaptiveControllers, snapshot.vehicles, network?.intersections.map((item) => item.id))
      if (hotspot) {
        setSelectedIntersection(hotspot.index)
        requestCameraPreset('HOTSPOT')
      }
    } else if (snapshot.activeScenario === 'AMBULANCE' && snapshot.ambulanceId) {
      const vehicle = snapshot.vehicles.find((item) => item.id === snapshot.ambulanceId)
      if (vehicle) {
        setSelectedTrackId(vehicle.trackId)
        requestCameraPreset('AMBULANCE')
      }
    }
  }, [network, snapshot?.activeScenario, snapshot?.ambulanceId, requestCameraPreset])

  // Optional deterministic camera tour. Every destination is selected from
  // the current simulation snapshot; there are no generated traffic events.
  useEffect(() => {
    if (!autoCameraEnabled) return
    const timer = window.setTimeout(() => {
      const data = snapshotRef.current
      if (!data) return
      const nextStep = (autoCameraStep + 1) % 6
      setAutoCameraStep(nextStep)
      if (nextStep === 0) requestCameraPreset('OVERVIEW')
      else if (nextStep === 1) focusHotspot(data, true)
      else if (nextStep === 2) {
        const vehicle = data.vehicles.find((item) => !item.isEmergency && (item.speed ?? 0) > 1) ?? data.vehicles[0]
        if (vehicle) {
          setSelectedTrackId(vehicle.trackId)
          requestCameraPreset('VEHICLE')
        }
      } else if (nextStep === 3) {
        const hotspot = findTrafficHotspot(data.signals, data.adaptiveControllers, data.vehicles, network?.intersections.map((item) => item.id))
        if (hotspot && data.signals.length > 1) {
          setSelectedIntersection((hotspot.index + 1) % data.signals.length)
          requestCameraPreset('INTERSECTION')
        } else if (hotspot) focusHotspot(data, true)
      } else if (nextStep === 4) {
        if (data.ambulanceId) followAmbulance(data, true)
        else requestCameraPreset('OVERVIEW')
      } else if (data.corridorIntersectionIds.length > 1) requestCameraPreset('CORRIDOR')
      else requestCameraPreset('OVERVIEW')
    }, 5_000)
    return () => window.clearTimeout(timer)
  }, [autoCameraEnabled, autoCameraStep, focusHotspot, followAmbulance, network, requestCameraPreset])

  // Presentation tour: the first overview lasts five seconds, then the camera
  // inspects a measured hotspot, a moving vehicle and another real junction.
  // The ambulance segment waits for the user to start that scenario.
  useEffect(() => {
    if (demoCameraPhase === null || demoCameraPhase === 4) return
    const timer = window.setTimeout(() => {
      const data = snapshotRef.current
      if (!data) return
      if (demoCameraPhase === 0) {
        focusHotspot(data, true)
        setDemoCameraPhase(1)
      } else if (demoCameraPhase === 1) {
        const vehicle = data.vehicles.find((item) => !item.isEmergency && (item.speed ?? 0) > 1) ?? data.vehicles[0]
        if (vehicle) {
          setSelectedTrackId(vehicle.trackId)
        requestCameraPreset('VEHICLE')
        }
        setDemoCameraPhase(2)
      } else if (demoCameraPhase === 2) {
        const hotspot = findTrafficHotspot(data.signals, data.adaptiveControllers, data.vehicles, network?.intersections.map((item) => item.id))
        if (hotspot && data.signals.length > 1) {
          setSelectedIntersection((hotspot.index + 1) % data.signals.length)
          setSelectedTrackId(null)
          requestCameraPreset('INTERSECTION')
        }
        setDemoCameraPhase(3)
      } else if (demoCameraPhase === 3) setDemoCameraPhase(4)
      else if (demoCameraPhase === 5) {
        requestCameraPreset(data.corridorIntersectionIds.length > 1 ? 'CORRIDOR' : 'OVERVIEW')
        setDemoCameraPhase(6)
      } else if (demoCameraPhase === 6) {
        requestCameraPreset('OVERVIEW')
        setDemoCameraPhase(7)
      } else setDemoCameraPhase(null)
    }, 5_000)
    return () => window.clearTimeout(timer)
  }, [demoCameraPhase, focusHotspot, network, requestCameraPreset])

  useEffect(() => {
    if (demoCameraPhase !== 4 || !snapshot?.ambulanceId) return
    const vehicle = snapshot.vehicles.find((item) => item.id === snapshot.ambulanceId)
    if (!vehicle) return
    setSelectedTrackId(vehicle.trackId)
    requestCameraPreset('AMBULANCE')
    setDemoCameraPhase(5)
  }, [demoCameraPhase, snapshot?.ambulanceId, requestCameraPreset])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const isTyping = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || Boolean(target?.isContentEditable)
      if (isTyping || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
      const key = event.key.toLowerCase()
      if (key === '?') {
        setCameraHelpOpen((open) => !open)
        return
      }
      if (key === 'escape') {
        if (cameraMode === 'VEHICLE' || cameraMode === 'AMBULANCE') {
          stopCameraAutomation()
          requestCameraPreset('OVERVIEW')
        }
        return
      }
      if (key === 'o' || key === 'r' || key === '1') {
        stopCameraAutomation()
        requestCameraPreset('OVERVIEW')
        setSelectedRoadId(null)
      } else if (key === '2') {
        stopCameraAutomation()
        requestCameraPreset('TOP_DOWN')
      } else if (key === '3') {
        const data = snapshotRef.current
        const vehicle = data?.vehicles.find((item) => item.trackId === selectedTrackId)
          ?? data?.vehicles.find((item) => item.id === data.ambulanceId)
          ?? data?.vehicles.find((item) => item.speed !== null && item.speed > 0)
          ?? data?.vehicles[0]
        if (!vehicle) return
        stopCameraAutomation()
        setSelectedTrackId(vehicle.trackId)
        requestCameraPreset('ROAD_LEVEL')
      } else if (key === '4') {
        stopCameraAutomation()
        setSelectedTrackId(null)
        requestCameraPreset('INTERSECTION')
      } else if (key === '5') {
        const data = snapshotRef.current
        const vehicle = data?.vehicles.find((item) => item.trackId === selectedTrackId)
        if (!vehicle) return
        stopCameraAutomation()
        requestCameraPreset(vehicle.isEmergency ? 'AMBULANCE' : 'VEHICLE')
      } else if (key === 'f') {
        const vehicle = snapshotRef.current?.vehicles.find((item) => item.trackId === selectedTrackId)
        if (!vehicle) return
        stopCameraAutomation()
        requestCameraPreset(vehicle.isEmergency ? 'AMBULANCE' : 'VEHICLE')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cameraMode, selectedTrackId, requestCameraPreset, stopCameraAutomation])

  const toggleFullscreen = useCallback(() => {
    const element = sectionRef.current
    if (!element) return
    const action = document.fullscreenElement === element ? document.exitFullscreen() : element.requestFullscreen()
    void action.catch(() => setFullscreenError('Fullscreen is unavailable in this browser context.'))
  }, [])

  const resetSimulation = () => {
    stopCameraAutomation()
    simulation.reset('ADAPTIVE')
    requestCameraPreset('OVERVIEW')
    setSelectedIntersection(0)
    setSelectedTrackId(null)
    setSelectedRoadId(null)
    setSignalComparison(null)
    simulation.resume()
  }

  const runSignalComparison = useCallback(async () => {
    if (!network || comparisonRunningRef.current) return
    comparisonRunningRef.current = true
    setSignalComparison(null)
    setComparisonProgress(0)
    try {
      const result = await compareSignalControl(network, 120, (elapsed, duration) => {
        setComparisonProgress(Math.min(100, Math.round(elapsed / duration * 100)))
      }, snapshot.activeScenario)
      setSignalComparison(result)
    } catch {
      engine?.addEvent('Paired signal comparison failed · see the browser console for details', 'warning')
    } finally {
      comparisonRunningRef.current = false
      setComparisonProgress(null)
    }
  }, [engine, network, snapshot.activeScenario])

  const simulationVehicles = snapshot.vehicles
  const selectedVehicle = simulationVehicles.find((vehicle) => vehicle.trackId === selectedTrackId) ?? null
  const selectedRoadMetrics = selectedRoadId ? snapshot?.roadMetrics[selectedRoadId] ?? null : null
  const ambulance = simulationVehicles.find((vehicle) => vehicle.id === snapshot?.ambulanceId)
    ?? simulationVehicles.find((vehicle) => vehicle.id === snapshot?.ambulanceMission?.vehicleId)
    ?? null
  const corridorPoints = (snapshot?.corridorIntersectionIds ?? []).flatMap((id) => {
    const signal = snapshot?.signals.find((item) => item.id === id)
    return signal ? [signal.point] : []
  })
  const focusPoint = cameraMode === 'LOCATION'
    ? locationFocus
    : cameraMode === 'HOSPITAL'
      ? network?.hospital.position ?? null
    : cameraMode === 'AMBULANCE'
    ? ambulance ? { longitude: ambulance.longitude, latitude: ambulance.latitude } : null
    : cameraMode === 'VEHICLE'
      ? selectedVehicle ? { longitude: selectedVehicle.longitude, latitude: selectedVehicle.latitude } : null
      : cameraMode === 'INTERSECTION' || cameraMode === 'HOTSPOT'
        ? snapshot?.signals[selectedIntersection]?.point ?? null
        : cameraMode === 'CORRIDOR' && corridorPoints.length
          ? {
            longitude: corridorPoints.reduce((sum, point) => sum + point.longitude, 0) / corridorPoints.length,
            latitude: corridorPoints.reduce((sum, point) => sum + point.latitude, 0) / corridorPoints.length,
          }
          : cameraMode === 'ROAD_LEVEL' || cameraMode === 'CINEMATIC'
            ? selectedVehicle ? { longitude: selectedVehicle.longitude, latitude: selectedVehicle.latitude }
              : ambulance ? { longitude: ambulance.longitude, latitude: ambulance.latitude }
                : snapshot?.signals[selectedIntersection]?.point ?? null
            : null
  const sceneElements = (network?.roads.length ?? 0)
    + simulationVehicles.length
    + (snapshot?.signals.length ?? 0) * 4
    + (network?.intersections.length ?? 0)
  const intersection = snapshot?.signals[selectedIntersection] ?? null
  const northSouthState = intersection?.approaches.NORTH === intersection?.approaches.SOUTH
    ? intersection?.approaches.NORTH ?? 'RED'
    : 'MIXED'
  const eastWestState = intersection?.approaches.EAST === intersection?.approaches.WEST
    ? intersection?.approaches.EAST ?? 'RED'
    : 'MIXED'
  const controllerDebug = intersection ? snapshot?.adaptiveControllers[intersection.id] : undefined
  const intersectionCameraMetrics = intersection
    ? getIntersectionCameraMetrics(intersection, controllerDebug, simulationVehicles, network?.intersections[selectedIntersection]?.id)
    : null
  const simulationStatus = !engine || !snapshot ? 'INITIALIZING' : running ? 'RUNNING' : 'PAUSED'
  const currentScenario = snapshot?.activeScenario ?? 'NORMAL'
  const configuredArrivalRate = SCENARIO_TRAFFIC[currentScenario].arrivalsPerSecond
  const currentAutoPhase = simulation.autoDemoPhase >= 0 ? AUTO_DEMO_SEQUENCE[simulation.autoDemoPhase] : null
  const cameraLabel = cameraMode === 'VEHICLE' && selectedVehicle
    ? `FOLLOWING · ${selectedVehicle.vehicleType.toUpperCase()} #${selectedVehicle.trackId}`
    : cameraMode === 'AMBULANCE' && ambulance
      ? `FOLLOWING · AMBULANCE #${ambulance.trackId}`
      : cameraMode === 'HOSPITAL'
        ? 'HOSPITAL · EMERGENCY DEPARTMENT'
      : cameraMode === 'INTERSECTION' || cameraMode === 'HOTSPOT'
        ? `${cameraMode === 'HOTSPOT' ? 'HOTSPOT · ' : ''}${intersection?.id ?? 'INTERSECTION'}`
        : cameraMode.replace(/_/g, ' ')

  return (
    <main className={`sim-demo ${theme === 'light' ? 'sim-demo--light' : ''} flex min-h-screen flex-col`}>
      <header className="sim-demo-topbar">
        <div className="flex min-w-0 items-center gap-3">
          <div className="sim-demo-brand-mark"><Signal size={16} /></div>
          <div className="min-w-0">
            <h1 className="sim-demo-title">TRAFFIC OPERATIONS CENTER</h1>
            <p className="sim-demo-subtitle">3D ADAPTIVE SIGNAL SIMULATION <span>·</span> SYNTHETIC DATA</p>
            {currentAutoPhase && <p data-testid="auto-demo-progress" className="sim-demo-auto-progress">AUTO DEMO {simulation.autoDemoPhase + 1}/{AUTO_DEMO_SEQUENCE.length} · {currentAutoPhase.label}</p>}
          </div>
        </div>
          <div className="sim-demo-status-group">
            <span
              role="status"
              aria-live="polite"
              data-testid="simulation-status"
              className={`sim-demo-status sim-demo-status--${simulationStatus.toLowerCase()}`}
            >
              <span className="sim-demo-status-dot" />
              SIMULATION {simulationStatus}
            </span>
            <span data-testid="simulation-clock" className="sim-demo-status-chip">SIM TIME <strong>{formatSimulationClock(snapshot?.simulatedSeconds ?? 0)}</strong></span>
            <span data-testid="camera-state" aria-live="polite" className="sim-demo-status-chip sim-demo-camera-chip">CAMERA · {cameraZoomRatio.toFixed(1)}× · {cameraLabel}</span>
            <span data-testid="simulation-fps" aria-label="Three.js rendered frames per second" className="sim-demo-status-chip">FPS <strong>{renderFps === null || renderFps <= 0 ? '—' : renderFps}</strong></span>
            <span className="sim-demo-local-badge"><span className="sim-demo-status-dot" />LOCAL SIMULATION</span>
            <button type="button" className="sim-demo-button sim-demo-button--compact" aria-label={`Switch to ${demoMode ? 'developer' : 'demo'} mode`} aria-pressed={demoMode} onClick={() => setDemoMode((value) => !value)} title={demoMode ? 'Show development diagnostics' : 'Hide development diagnostics'}>{demoMode ? 'DEMO MODE' : 'DEV MODE'}</button>
            <button type="button" className="sim-demo-button sim-demo-button--compact sim-demo-icon-button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title="Toggle light or dark theme" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>{theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}</button>
            <Link className="sim-demo-button sim-demo-button--compact" to={searchParams.get('from') === 'map' ? '/map' : '/dashboard'}>EXIT DEMO</Link>
        </div>
      </header>

      <section className="sim-demo-control-bar" aria-label="Simulation and scenario controls">
        <div className="sim-demo-control-group sim-demo-control-group--simulation">
          <p className="sim-demo-label">Simulation</p>
          <div className="sim-demo-control-items">
            <button type="button" data-testid="start-demo" className="sim-demo-button sim-demo-button--primary" onClick={resetSimulation}><Play size={12} />START</button>
            <button type="button" className="sim-demo-button" aria-pressed={!running} onClick={() => running ? simulation.pause() : simulation.resume()}><Pause size={12} />{running ? 'PAUSE' : 'RESUME'}</button>
            <button type="button" data-testid="reset-simulation" className="sim-demo-button" onClick={resetSimulation}><RotateCcw size={12} />RESET</button>
            <button type="button" className="sim-demo-button" aria-pressed={simulation.autoDemoRunning} onClick={() => {
              if (simulation.autoDemoRunning) simulation.stopAutoDemo()
              else { requestCameraPreset('OVERVIEW'); simulation.startAutoDemo() }
            }}><Zap size={12} />{simulation.autoDemoRunning ? 'STOP AUTO DEMO' : 'AUTO DEMO'}</button>
          </div>
        </div>
        <div className="sim-demo-control-group sim-demo-control-group--scenario">
          <p className="sim-demo-label">Scenario</p>
          <div className="sim-demo-control-items">
            {([
              ['NORMAL', 'NORMAL'], ['UNBALANCED', 'UNBALANCED'], ['PEAK_HOUR', 'PEAK HOUR'],
              ['TRAFFIC_SURGE', 'TRAFFIC SURGE'], ['AMBULANCE', 'AMBULANCE'],
            ] as Array<[SimulationScenario, string]>).map(([scenario, label]) => (
              <button key={scenario} type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={snapshot?.activeScenario === scenario} onClick={() => {
                simulation.stopAutoDemo()
                if (scenario === 'AMBULANCE') {
                  simulation.setSignalMode('ADAPTIVE')
                  requestCameraPreset('AMBULANCE')
                }
                engine?.setScenario(scenario)
              }}>{label}</button>
            ))}
            <button type="button" className="sim-demo-button sim-demo-button--compact" onClick={() => engine?.createCongestion(intersection?.id ?? 'INTERSECTION 01')}>CREATE CONGESTION</button>
          </div>
        </div>
        <div className="sim-demo-control-group sim-demo-control-group--signals">
          <p className="sim-demo-label">Signal mode</p>
          <div className="sim-demo-control-items">
            {(['FIXED', 'ADAPTIVE', 'MANUAL'] as const).map((mode) => <button key={mode} type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={signalMode === mode} onClick={() => simulation.setSignalMode(mode)}>{mode}</button>)}
          </div>
        </div>
        <div className="sim-demo-control-group sim-demo-control-group--environment">
          <p className="sim-demo-label">Environment <span className="sim-demo-range-value">· demand {snapshot?.trafficVolume ?? 55}%</span></p>
          <div className="sim-demo-control-items">
            <label className="sim-demo-range-label">VOLUME<input aria-label="Traffic volume" type="range" min={0} max={100} step={5} value={snapshot?.trafficVolume ?? 55} onChange={(event) => engine?.setTrafficVolume(Number(event.target.value))} className="w-24 accent-emerald-400" /></label>
            <label className="sim-demo-select-label">SPEED
              <select aria-label="Simulation speed" value={snapshot?.simulationSpeed ?? 1} onChange={(event) => engine?.setSimulationSpeed(Number(event.target.value))} className="sim-demo-select">
                {[0.25, 0.5, 1, 2, 5, 10].map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
              </select>
            </label>
            <label className="sim-demo-select-label">TIME
              <select aria-label="Time of day" value={snapshot?.timeOfDay ?? 'MORNING'} onChange={(event) => engine?.setTimeOfDay(event.target.value as SimulationTimeOfDay)} className="sim-demo-select">
                {(['DAWN', 'MORNING', 'NOON', 'EVENING', 'NIGHT'] as SimulationTimeOfDay[]).map((time) => <option key={time} value={time}>{time}</option>)}
              </select>
            </label>
            <label className="sim-demo-select-label">WEATHER
              <select aria-label="Weather" value={snapshot?.weather ?? 'CLEAR'} onChange={(event) => engine?.setWeather(event.target.value as SimulationWeather)} className="sim-demo-select">
                {(['CLEAR', 'CLOUDY', 'RAIN'] as SimulationWeather[]).map((weather) => <option key={weather} value={weather}>{weather}</option>)}
              </select>
            </label>
          </div>
        </div>
      </section>

      <section className="sim-demo-view-bar" aria-label="Map view and camera controls">
        <div className="sim-demo-view-group"><span className="sim-demo-label">View</span>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={dimension === '3d' && cameraMode !== 'TOP_DOWN'} onClick={() => { setDimension('3d'); if (cameraMode === 'TOP_DOWN') requestCameraPreset('OVERVIEW') }}>3D</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={cameraMode === 'TOP_DOWN' || dimension === '2d'} onClick={() => { setDimension('2d'); stopCameraAutomation(); requestCameraPreset('TOP_DOWN') }}>2D</button>
        </div>
        <div className="sim-demo-view-group"><span className="sim-demo-label">Overlay</span>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={trailsVisible} onClick={() => setTrailsVisible((value) => !value)}>TRAILS</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={densityVisible} onClick={() => setDensityVisible((value) => !value)}>DENSITY</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={flowVisible} onClick={() => setFlowVisible((value) => !value)}>FLOW</button>
        </div>
        <div className="sim-demo-view-group sim-demo-view-group--camera"><span className="sim-demo-label">Camera</span>
          <button type="button" className="sim-demo-button sim-demo-button--compact" onClick={() => { stopCameraAutomation(); setSelectedRoadId(null); requestCameraPreset('OVERVIEW') }}>OVERVIEW</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={cameraMode === 'TOP_DOWN'} onClick={() => { stopCameraAutomation(); requestCameraPreset('TOP_DOWN') }}>TOP DOWN</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" disabled={!selectedVehicle && !ambulance && !simulationVehicles.length} onClick={() => {
            const vehicle = selectedVehicle ?? ambulance ?? simulationVehicles.find((item) => item.speed !== null && item.speed > 0) ?? simulationVehicles[0]
            if (!vehicle) return
            stopCameraAutomation()
            setSelectedTrackId(vehicle.trackId)
            setSelectedRoadId(null)
            requestCameraPreset('ROAD_LEVEL')
          }}>ROAD LEVEL</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" onClick={() => { stopCameraAutomation(); requestCameraPreset('CINEMATIC') }}>CINEMATIC</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" disabled={!selectedVehicle} onClick={() => selectedVehicle && onSelectVehicle(selectedVehicle.trackId)}>FOLLOW VEHICLE</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" disabled={!ambulance} onClick={() => followAmbulance()}>FOLLOW AMBULANCE</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={cameraMode === 'HOSPITAL'} onClick={() => { stopCameraAutomation(); setSelectedTrackId(null); requestCameraPreset('HOSPITAL') }}>HOSPITAL VIEW</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" onClick={() => { stopCameraAutomation(); setSelectedTrackId(null); requestCameraPreset('INTERSECTION') }}>INTERSECTION</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" onClick={() => focusHotspot()}>HOTSPOT</button>
          {(cameraMode === 'VEHICLE' || cameraMode === 'AMBULANCE') && <button type="button" className="sim-demo-button sim-demo-button--compact sim-demo-button--warning" onClick={() => { stopCameraAutomation(); requestCameraPreset('OVERVIEW') }}>EXIT FOLLOW</button>}
        </div>
        <div className="sim-demo-view-group sim-demo-view-group--tools"><span className="sim-demo-label">Tour & location</span>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={autoCameraEnabled} onClick={() => {
            if (autoCameraEnabled) setAutoCameraEnabled(false)
            else { setDemoCameraPhase(null); setAutoCameraStep(0); requestCameraPreset('OVERVIEW'); setAutoCameraEnabled(true) }
          }}>{autoCameraEnabled ? 'STOP AUTO CAMERA' : 'AUTO CAMERA'}</button>
          <button type="button" className="sim-demo-button sim-demo-button--compact" aria-pressed={demoCameraPhase !== null} onClick={() => {
            if (demoCameraPhase !== null) setDemoCameraPhase(null)
            else { setAutoCameraEnabled(false); setAutoCameraStep(0); requestCameraPreset('OVERVIEW'); setDemoCameraPhase(0) }
          }}>{demoCameraPhase !== null ? 'STOP DEMO CAMERA' : 'DEMO CAMERA'}</button>
          <label className="sim-demo-select-label">LOCATION
            <select aria-label="Simulation locations" value="" onChange={(event) => {
              const value = event.target.value
              if (value === 'overview') { stopCameraAutomation(); requestCameraPreset('OVERVIEW') }
              else if (value === 'corridor') { stopCameraAutomation(); requestCameraPreset('CORRIDOR') }
              else if (value !== '') {
                stopCameraAutomation()
                const index = Number(value)
                setSelectedTrackId(null)
                setSelectedRoadId(null)
                setSelectedIntersection(index)
                requestCameraPreset('INTERSECTION')
              }
            }} className="sim-demo-select sim-demo-location-select">
              <option value="" disabled>Choose</option>
              <option value="overview">Traffic network</option>
              {snapshot?.signals.map((signal, index) => <option key={`location-${signal.id}`} value={index}>{signal.id}</option>)}
              <option value="corridor" disabled={!snapshot?.corridorIntersectionIds.length}>Emergency corridor</option>
            </select>
          </label>
          <button type="button" className="sim-demo-button sim-demo-button--compact" onClick={toggleFullscreen}><Expand size={11} />FULLSCREEN</button>
        </div>
      </section>

      <section ref={sectionRef} className="sim-demo-workspace">
        <div id="signal-demo-map" className="absolute inset-0" aria-label="Interactive three-dimensional Bengaluru signal simulation" />
        <VehicleLayer3D
          network={network}
          darkTheme={mapTheme === 'dark'}
          timeOfDay={snapshot?.timeOfDay ?? 'MORNING'}
          vehicles={simulationVehicles}
          signals={snapshot?.signals ?? []}
          visible
          dimension={cameraMode === 'TOP_DOWN' ? '2d' : dimension}
          trailsVisible={trailsVisible}
          selectedTrackId={selectedTrackId}
          selectedSignalId={snapshot?.signals[selectedIntersection]?.id ?? null}
          focusPoint={focusPoint}
          overview={cameraMode === 'OVERVIEW' || cameraMode === 'TOP_DOWN'}
           showDebug={!demoMode}
          onFpsChange={setRenderFps}
          cameraPreset={cameraMode}
          cameraPresetKey={cameraPresetKey}
          cameraDirection={selectedVehicle?.direction ?? ambulance?.direction ?? null}
          onCameraZoomChange={setCameraZoomRatio}
          onSelectTrack={onSelectVehicle}
          onSelectSignal={onSelectSignal}
          onSelectRoad={onSelectRoad}
        />
        {snapshot?.weather === 'RAIN' && <div aria-hidden="true" className="sim-demo-weather-overlay pointer-events-none z-[2] opacity-[.13]" style={{ backgroundImage: 'repeating-linear-gradient(108deg, transparent 0 18px, rgba(170,220,238,.55) 19px, transparent 20px 43px)' }} />}
        {map && network && (
          <>
            <TrafficDensityLayer key={`density-${styleRevision}`} map={map} camera={null} density={snapshot?.density ?? null} vehicles={simulationVehicles} visible={densityVisible} />
            <RoadTrafficLayer key={`trails-${styleRevision}`} map={map} vehicles={simulationVehicles} visible={trailsVisible} />
            <TrafficFlowLayer key={`flow-${styleRevision}`} map={map} roadPaths={network.roadPaths} density={snapshot?.density ?? null} vehicles={simulationVehicles} visible={flowVisible} highlightedRoadIds={[...new Set([...(snapshot?.corridorRoadIds ?? []), ...(selectedVehicle?.routeRoadIds ?? [])])]} />
          </>
        )}

        <div className="sim-demo-map-meta sim-demo-map-card pointer-events-none z-[7] flex flex-wrap items-center gap-2 px-3 py-2 text-[9px]">
          <span className="inline-flex items-center gap-1.5 font-bold tracking-wide text-emerald-200"><MapPin size={11} />BENGALURU, KARNATAKA</span>
          <span className="h-3 w-px bg-white/15" />
          <span>{network?.intersections.length ?? 0} SIGNALIZED INTERSECTIONS</span>
          <span className="rounded-full border border-emerald-300/20 bg-emerald-300/10 px-1.5 py-0.5 text-[8px] font-bold tracking-wide text-emerald-200">SIMULATION DATA</span>
          {import.meta.env.DEV && !demoMode && <details className="pointer-events-auto relative rounded border border-white/10 bg-black/20 px-1.5 py-0.5 text-[8px] text-white/80">
            <summary className="cursor-pointer font-bold tracking-wide">DEBUG</summary>
            <div className="absolute left-0 top-full z-20 mt-1 w-60 rounded-lg border border-white/10 bg-[#081018]/95 p-2 leading-4 shadow-xl">
              <p>Renderer: dedicated Three.js canvas</p>
              <p>WebGL: independent from MapLibre</p>
              <p>Scene: local geometry · {sceneElements} entities</p>
              <p>Camera: independent perspective camera</p>
               <p>Rendered FPS: {renderFps === null || renderFps <= 0 ? 'WAITING FOR RENDER LOOP' : `${renderFps} frames/s`} · Simulation time: {snapshot?.simulatedSeconds.toFixed(1) ?? '0.0'}s</p>
              <p>Loop: {engine && running ? 'RUNNING' : 'PAUSED'} · Scenario: {snapshot?.activeScenario ?? 'NORMAL'}</p>
              <p>Active: {snapshot?.totalVehicles ?? 0} · Spawned: {snapshot?.vehiclesSpawned ?? 0} · Completed: {snapshot?.vehiclesCompleted ?? 0}</p>
              <p>Waiting: {snapshot?.waitingVehicles ?? 0} · Moving: {snapshot?.movingVehicles ?? 0}</p>
              <p>Intersections: {snapshot?.signals.length ?? 0} · Signals: {(snapshot?.signals.length ?? 0) * 4} · Demand: {snapshot?.trafficVolume ?? 0}%</p>
              <p>Approach vehicles N/S/E/W: {snapshot ? `${snapshot.demands.NORTH.vehicles}/${snapshot.demands.SOUTH.vehicles}/${snapshot.demands.EAST.vehicles}/${snapshot.demands.WEST.vehicles}` : '0/0/0/0'}</p>
              <p>Approach queues N/S/E/W: {snapshot ? `${snapshot.demands.NORTH.queue}/${snapshot.demands.SOUTH.queue}/${snapshot.demands.EAST.queue}/${snapshot.demands.WEST.queue}` : '0/0/0/0'}</p>
              {controllerDebug && <>
                <p>Adaptive phase: {controllerDebug.currentPhase} {controllerDebug.stage} · green {controllerDebug.greenElapsedSeconds.toFixed(1)}/{controllerDebug.maximumGreenSeconds}s · min {controllerDebug.minimumGreenSeconds}s</p>
                <p>N/S: queue {controllerDebug.northSouth.queue} · approaching {controllerDebug.northSouth.approaching} · wait {controllerDebug.northSouth.averageWaitingSeconds.toFixed(1)}s avg / {controllerDebug.northSouth.oldestWaitingSeconds.toFixed(1)}s max · score {controllerDebug.northSouth.demandScore.toFixed(1)}</p>
                <p>E/W: queue {controllerDebug.eastWest.queue} · approaching {controllerDebug.eastWest.approaching} · wait {controllerDebug.eastWest.averageWaitingSeconds.toFixed(1)}s avg / {controllerDebug.eastWest.oldestWaitingSeconds.toFixed(1)}s max · score {controllerDebug.eastWest.demandScore.toFixed(1)}</p>
                <p>Last phase change: {controllerDebug.lastPhaseChangeSeconds.toFixed(1)}s · Reason: {controllerDebug.reason}</p>
              </>}
              <p>Road graph: {network?.isFallback ? 'procedural local network' : 'Bengaluru vector geometry'} · {network?.roads.length ?? 0} segments</p>
              <p>Buildings: dedicated local Three.js geometry · Backend: {backendStatus}</p>
              <p>Roads, buildings, vehicles and signals use simulation-local meter coordinates</p>
            </div>
          </details>}
        </div>

        <aside className="sim-demo-card sim-demo-panel sim-demo-telemetry-panel p-3">
          <div className="flex items-center justify-between gap-2"><span className="sim-demo-label">Simulation telemetry</span><span className="rounded border border-amber-300/20 bg-amber-300/10 px-1.5 py-1 text-[8px] font-bold text-amber-200">SIMULATED</span></div>
          {currentAutoPhase && <div data-testid="auto-demo-stage" className="mt-2 rounded-lg border border-amber-300/20 bg-amber-300/[.06] px-2.5 py-2">
             <p className="sim-demo-label text-amber-200">SCENARIO · {currentScenario.replace(/_/g, ' ')}</p>
             <p className="mt-1 text-[8px] text-[var(--sim-muted)]">Configured arrivals: {configuredArrivalRate.toFixed(2)} vehicles/sec</p>
             <p className="mt-1 text-[8px] leading-4">Expected behavior: {currentAutoPhase.expected}</p>
             <p className="mt-1 text-[8px] text-[var(--sim-muted)]">Live engine · {snapshot?.totalVehicles ?? 0} active · {snapshot?.queuedVehicles ?? 0} queued · {snapshot?.flowRatePerMinute ?? 0} crossings/min</p>
          </div>}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div data-testid="metric-active-vehicles"><Metric icon={CarFront} label="Active vehicles" value={String(snapshot?.totalVehicles ?? 0)} unit="vehicles" /></div>
            <div data-testid="metric-density"><Metric icon={Gauge} label="Density" value={`${Math.round((snapshot?.density ?? 0) * 100)}%`} unit={snapshot?.densityLevel ?? 'LOW'} /></div>
            <div data-testid="metric-average-speed"><Metric icon={Activity} label="Avg speed" value={(snapshot?.averageSpeedKmh ?? 0).toFixed(1)} unit="km/h · sim" /></div>
            <div data-testid="metric-waiting-time"><Metric icon={Clock3} label="Avg wait" value={(snapshot?.averageWaitSeconds ?? 0).toFixed(1)} unit="sec · sim" /></div>
          </div>
          <div aria-label="Additional simulation metrics" className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg border border-[var(--sim-border)] px-2 py-2 text-center">
            <div data-testid="metric-flow-rate"><p className="sim-demo-label !text-[7px]">Flow rate</p><p className="mt-1 text-[11px] font-bold tabular-nums">{snapshot?.flowRatePerMinute ?? 0}<span className="ml-1 text-[7px] font-medium text-[var(--sim-muted)]">/min</span></p></div>
            <div data-testid="metric-queue-length"><p className="sim-demo-label !text-[7px]">Queue length</p><p className="mt-1 text-[11px] font-bold tabular-nums">{snapshot?.queuedVehicles ?? 0}<span className="ml-1 text-[7px] font-medium text-[var(--sim-muted)]">vehicles</span></p></div>
            <div data-testid="metric-completed-vehicles"><p className="sim-demo-label !text-[7px]">Completed</p><p className="mt-1 text-[11px] font-bold tabular-nums">{snapshot?.vehiclesCompleted ?? 0}<span className="ml-1 text-[7px] font-medium text-[var(--sim-muted)]">vehicles</span></p></div>
           </div>
          <label className="mt-2 grid grid-cols-[auto_1fr] items-center gap-2 text-[9px] text-[var(--sim-muted)]">
            Inspect vehicle
            <select
              aria-label="Inspect vehicle"
              value={selectedTrackId ?? ''}
              onChange={(event) => {
                const value = event.target.value
                setSelectedTrackId(value === '' ? null : Number(value))
                setSelectedRoadId(null)
                if (value !== '') {
                  lastCameraPresetKey.current = ''
                  requestCameraPreset('VEHICLE')
                }
              }}
              className="min-w-0 rounded-md border border-[var(--sim-border)] bg-[var(--sim-panel)] px-2 py-1 text-[9px] font-semibold text-[var(--sim-text)]"
            >
              <option value="">Choose a tracked vehicle</option>
              {simulationVehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.trackId}>{vehicle.vehicleType.toUpperCase()} #{vehicle.trackId}</option>)}
            </select>
          </label>
          {selectedVehicle && <div className="mt-2 rounded-lg border border-blue-300/20 bg-blue-300/[.06] px-3 py-2 text-[9px]">
            <div className="flex items-center justify-between gap-2"><span className="font-semibold">SELECTED · {selectedVehicle.vehicleType.toUpperCase()} #{selectedVehicle.trackId}</span><span className="shrink-0 tabular-nums text-[var(--sim-muted)]">{selectedVehicle.speed === null ? '—' : `${selectedVehicle.speed.toFixed(1)} km/h sim`}</span></div>
            {selectedVehicle.isEmergency && <p className="mt-1 font-bold tracking-wide text-red-300">AMBULANCE · EMERGENCY PRIORITY · {snapshot?.emergencyStatus ?? 'UNKNOWN'}</p>}
            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[var(--sim-muted)]">
              <span>{selectedVehicle.direction ? selectedVehicle.direction[0].toUpperCase() + selectedVehicle.direction.slice(1) : 'Direction unavailable'}</span>
              <span>{selectedVehicle.state ?? 'TRACKED'}</span>
              {selectedVehicle.lane !== undefined && <span>Lane {selectedVehicle.lane + 1}</span>}
              {selectedVehicle.roadId && <span className="max-w-full truncate">{selectedVehicle.roadId.replace(/[-_]/g, ' ').toUpperCase()}</span>}
              <span>Wait {selectedVehicle.waitingSeconds === undefined ? '—' : `${selectedVehicle.waitingSeconds.toFixed(1)}s`}</span>
              {selectedVehicle.currentWaypoint && <span>Next {selectedVehicle.currentWaypoint}</span>}
            </div>
            <p className="mt-1 break-words text-[8px] leading-4 text-[var(--sim-muted)]">Route: {(selectedVehicle.routeNodeIds ?? []).join(' → ') || 'route unavailable'}</p>
            <div className="mt-2 grid grid-cols-3 gap-1">
              <button type="button" className="sim-demo-button !min-h-[28px] !px-1 !text-[7px]" onClick={() => selectedVehicle.manuallyPaused ? engine?.resumeVehicle(selectedVehicle.trackId) : engine?.pauseVehicle(selectedVehicle.trackId)}>{selectedVehicle.manuallyPaused ? 'RESUME' : 'PAUSE'}</button>
              <button type="button" className="sim-demo-button !min-h-[28px] !px-1 !text-[7px]" onClick={() => engine?.adjustVehicleSpeed(selectedVehicle.trackId, 0.15)}>SPEED +</button>
              <button type="button" className="sim-demo-button !min-h-[28px] !px-1 !text-[7px]" onClick={() => engine?.adjustVehicleSpeed(selectedVehicle.trackId, -0.15)}>SPEED −</button>
              <button type="button" className="sim-demo-button !min-h-[28px] !px-1 !text-[7px]" onClick={() => engine?.changeVehicleLane(selectedVehicle.trackId)}>CHANGE LANE</button>
              <button type="button" className="sim-demo-button !min-h-[28px] !px-1 !text-[7px]" onClick={() => engine?.rerouteVehicle(selectedVehicle.trackId)}>REROUTE</button>
              <button type="button" className="sim-demo-button !min-h-[28px] !px-1 !text-[7px]" onClick={() => onSelectVehicle(selectedVehicle.trackId)}>FOLLOW</button>
            </div>
          </div>}
          {snapshot?.ambulanceMission && <section data-testid="ambulance-mission" aria-label="Ambulance hospital journey" className="mt-2 rounded-lg border border-red-300/25 bg-red-950/20 px-3 py-2.5 text-[9px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold tracking-wide text-red-200">🚑 EMERGENCY RESPONSE · SIMULATION</span>
              <span className="shrink-0 rounded-full border border-red-300/25 px-2 py-0.5 text-[8px] font-bold text-red-200">
                {snapshot.ambulanceMission.status === 'EN_ROUTE' ? 'PRIORITY ACTIVE' : snapshot.ambulanceMission.status}
              </span>
            </div>
            <p className="mt-1 text-[var(--sim-muted)]">{snapshot.hospital.name} · {snapshot.hospital.department} · {snapshot.hospital.availability}</p>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[var(--sim-muted)]">
              {snapshot.ambulanceMission.status === 'EN_ROUTE' ? <>
                <span>Distance remaining <strong className="text-[var(--sim-text)]">{(snapshot.ambulanceMission.distanceRemainingMeters / 1000).toFixed(2)} km</strong></span>
                <span>ETA <strong className="text-[var(--sim-text)]">~{snapshot.ambulanceMission.etaSeconds ?? '—'} sim s</strong></span>
                <span>Current road <strong className="text-[var(--sim-text)]">{snapshot.ambulanceMission.currentRoadId ?? '—'}</strong></span>
                <span>Next signal <strong className="text-[var(--sim-text)]">{snapshot.ambulanceMission.nextIntersectionId ?? 'Hospital approach'}</strong></span>
              </> : <>
                <span>Arrival <strong className="text-[var(--sim-text)]">{snapshot.ambulanceMission.status === 'COMPLETED' ? 'CONFIRMED' : 'AT HOSPITAL'}</strong></span>
                <span>Travel time <strong className="text-[var(--sim-text)]">{snapshot.ambulanceMission.durationSeconds ?? '—'} sim s</strong></span>
              </>}
              <span>Route distance <strong className="text-[var(--sim-text)]">{(snapshot.ambulanceMission.routeDistanceMeters / 1000).toFixed(2)} km</strong></span>
              <span>Corridor <strong className="text-[var(--sim-text)]">{snapshot.ambulanceMission.status === 'EN_ROUTE' ? 'ACTIVE' : snapshot.ambulanceMission.status === 'COMPLETED' ? 'COMPLETED' : 'CLEARING'}</strong></span>
            </div>
            <div className="mt-2 flex gap-1.5">
              <button type="button" className="sim-demo-button !min-h-[28px] flex-1 !px-2 !text-[8px]" onClick={() => followAmbulance()}>FOLLOW AMBULANCE</button>
              <button type="button" className="sim-demo-button !min-h-[28px] flex-1 !px-2 !text-[8px]" onClick={() => { stopCameraAutomation(); setSelectedTrackId(null); requestCameraPreset('HOSPITAL') }}>HOSPITAL VIEW</button>
            </div>
          </section>}
          {selectedRoadId && selectedRoadMetrics && <div className="mt-2 rounded-lg border border-cyan-300/20 bg-cyan-300/[.06] px-3 py-2 text-[9px]">
            <div className="flex items-center justify-between gap-2"><span className="font-semibold">ROAD SEGMENT · {selectedRoadId.replace(/[-_]/g, ' ').toUpperCase()}</span><button type="button" className="text-[var(--sim-muted)] hover:text-white" aria-label="Close road inspector" onClick={() => setSelectedRoadId(null)}>×</button></div>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-[var(--sim-muted)]">
              <span>Vehicles <strong className="text-[var(--sim-text)]">{selectedRoadMetrics.vehicleCount}</strong></span>
              <span>Average speed <strong className="text-[var(--sim-text)]">{selectedRoadMetrics.averageSpeedKmh.toFixed(1)} km/h sim</strong></span>
              <span>Density <strong className="text-[var(--sim-text)]">{Math.round(selectedRoadMetrics.density * 100)}%</strong></span>
              <span>Queue <strong className="text-[var(--sim-text)]">{selectedRoadMetrics.queue}</strong></span>
              <span>Transitions/min <strong className="text-[var(--sim-text)]">{selectedRoadMetrics.flowRatePerMinute}</strong></span>
            </div>
          </div>}
          <div className="mt-2 flex items-center justify-between gap-2 text-[9px] text-[var(--sim-muted)]"><span>Density is computed from vehicles per loaded road segment.</span><span className={`shrink-0 rounded-full px-1.5 py-0.5 font-bold ${snapshot?.densityLevel === 'SEVERE' ? 'bg-red-400/15 text-red-300' : snapshot?.densityLevel === 'HIGH' ? 'bg-orange-300/15 text-orange-300' : 'bg-emerald-300/10 text-emerald-300'}`}>{snapshot?.densityLevel ?? 'LOW'}</span></div>
        </aside>

        <details className="sim-demo-card sim-demo-panel sim-demo-signal-panel p-3" open>
          <summary className="sim-demo-signal-heading">
            <div><p className="sim-demo-label">Signal control · {signalMode}</p><h2 className="mt-1 text-[12px] font-bold">{intersection?.id ?? 'INTERSECTION 01'}</h2></div>
            <div className="text-right"><p className="sim-demo-label">{signalMode === 'MANUAL' && intersection?.stage === 'CLEARANCE' ? 'MANUAL RED' : intersection?.stage ?? 'GREEN'}</p><p className="text-2xl font-bold tabular-nums text-emerald-300">{intersection?.countdown ?? 0}<span className="ml-1 text-[9px] font-semibold text-[var(--sim-muted)]">SEC</span></p></div>
            <span className="sim-demo-collapse-mark" aria-hidden="true">⌄</span>
          </summary>
          <div className="sim-demo-signal-body">
          <label className="mt-2 flex items-center justify-between gap-2 text-[9px] text-[var(--sim-muted)]">Focus signalized intersection
            <select aria-label="Focus signalized intersection" value={selectedIntersection} onChange={(event) => {
              stopCameraAutomation()
              setSelectedTrackId(null)
              setSelectedIntersection(Number(event.target.value))
              requestCameraPreset('INTERSECTION')
            }} className="max-w-[180px] rounded-md border border-[var(--sim-border)] bg-[var(--sim-panel)] px-2 py-1 text-[9px] font-semibold text-[var(--sim-text)]">
              {snapshot?.signals.map((signal, index) => <option key={signal.id} value={index}>{signal.id}</option>)}
            </select>
          </label>
          <div aria-label="Selected intersection traffic snapshot" className="mt-2 grid grid-cols-3 gap-1 rounded-lg border border-[var(--sim-border)] px-2 py-2 text-center text-[8px]">
            <span>Queue <strong className="text-[var(--sim-text)]">{intersectionCameraMetrics?.queue ?? '—'}</strong></span>
            <span>Waiting <strong className="text-[var(--sim-text)]">{intersectionCameraMetrics?.averageWaitingSeconds === null || intersectionCameraMetrics?.averageWaitingSeconds === undefined ? '—' : `${intersectionCameraMetrics.averageWaitingSeconds.toFixed(1)}s`}</strong></span>
            <span>Control <strong className="text-[var(--sim-text)]">{intersection?.signalMode ?? '—'}</strong></span>
            <span>Incoming <strong className="text-[var(--sim-text)]">{intersectionCameraMetrics?.incoming ?? '—'}</strong></span>
            <span>Outgoing <strong className="text-[var(--sim-text)]">{intersectionCameraMetrics?.outgoing ?? '—'}</strong></span>
            <span>Approaching <strong className="text-[var(--sim-text)]">{intersectionCameraMetrics?.approaching ?? '—'}</strong></span>
          </div>
          {cameraMode === 'HOTSPOT' && intersectionCameraMetrics && <div role="status" className="mt-2 rounded-lg border border-amber-300/25 bg-amber-300/[.06] px-2.5 py-2 text-[8px]">
            <p className="sim-demo-label text-amber-200">Traffic hotspot · {intersection?.id}</p>
            <p className="mt-1 text-[var(--sim-muted)]">Queue {intersectionCameraMetrics.queue} · Waiting {intersectionCameraMetrics.averageWaitingSeconds?.toFixed(1) ?? '—'}s · Approaching {intersectionCameraMetrics.approaching}</p>
            <p className="mt-1 font-bold text-amber-100">Demand {intersectionCameraMetrics.demandLevel} · measured snapshot score {intersectionCameraMetrics.demandScore.toFixed(1)}</p>
          </div>}
           <div data-testid="signal-phase-summary" className="mt-2 grid grid-cols-2 gap-1.5 text-[8px]">
             <div className="rounded-md border border-[var(--sim-border)] px-2 py-1.5"><span className="sim-demo-label !text-[7px]">N / S</span><p className="mt-0.5 font-bold">{northSouthState} · {intersection?.countdown ?? 0}s</p></div>
             <div className="rounded-md border border-[var(--sim-border)] px-2 py-1.5"><span className="sim-demo-label !text-[7px]">E / W</span><p className="mt-0.5 font-bold">{eastWestState} · {intersection?.countdown ?? 0}s</p></div>
           </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <button type="button" className="sim-demo-button !min-h-[28px] !px-1.5 !text-[7px]" disabled={signalMode === 'MANUAL'} onClick={() => engine?.extendSignal(intersection?.id ?? '')}>EXTEND GREEN +10s</button>
            <button type="button" className="sim-demo-button !min-h-[28px] !px-1.5 !text-[7px]" onClick={() => simulation.setSignalMode('ADAPTIVE')}>RESUME ADAPTIVE</button>
          </div>
          {signalMode === 'MANUAL' && <div className="mt-2 rounded-lg border border-amber-300/20 bg-amber-300/[.06] p-2">
            <p className="sim-demo-label text-amber-200">Manual phase control</p>
            {([['NS', 'N / S'], ['EW', 'E / W']] as const).map(([group, label]) => <div key={group} className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[8px] font-bold text-[var(--sim-muted)]">{label}</span>
              <div className="flex gap-1">{(['GREEN', 'YELLOW', 'RED'] as const).map((stage) => <button key={`${group}-${stage}`} type="button" className="sim-demo-button !min-h-[26px] !px-1.5 !text-[7px]" aria-label={`${label} ${stage.toLowerCase()}`} onClick={() => intersection && engine?.setManualSignal(intersection.id, group, stage)}>{stage}</button>)}</div>
            </div>)}
          </div>}
          <div className="mt-3 grid grid-cols-2 gap-1.5">
            {(['NS', 'EW'] as const).map((group) => {
              const demand = group === 'NS' ? controllerDebug?.northSouth : controllerDebug?.eastWest
              const label = group === 'NS' ? 'N / S' : 'E / W'
              const lights = group === 'NS'
                ? `${intersection?.approaches.NORTH ?? '—'} / ${intersection?.approaches.SOUTH ?? '—'}`
                : `${intersection?.approaches.EAST ?? '—'} / ${intersection?.approaches.WEST ?? '—'}`
              return <div key={group} className="rounded-lg border border-[var(--sim-border)] px-2.5 py-2">
                <div className="flex items-center justify-between"><p className="sim-demo-label !text-[8px]">{label} approaches</p><span className="text-[8px] font-bold">{lights}</span></div>
                <p className="mt-1 text-[8px] text-[var(--sim-muted)]">Approaching {demand?.approaching ?? 0} · Queue {demand?.queue ?? 0}</p>
                <p className="text-[8px] text-[var(--sim-muted)]">Average wait {demand?.averageWaitingSeconds.toFixed(1) ?? '0.0'}s</p>
              </div>
            })}
          </div>
          <div className="mt-3 rounded-lg border border-emerald-300/20 bg-emerald-300/[.07] p-2.5">
            <p className="sim-demo-label text-emerald-300">Current decision</p>
            <p className="mt-1 text-[11px] font-bold">{snapshot?.decision ?? 'BALANCED FLOW'}</p>
            <p className="mt-1 text-[9px] leading-4 text-[var(--sim-muted)]">Reason: {snapshot?.decisionReason ?? 'DEMAND IS EVEN ACROSS APPROACHES'}</p>
            <p className="mt-1 text-[9px] font-semibold text-emerald-300">Extension: +{snapshot?.extensionSeconds ?? 0} sec · based on simulated demand</p>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(['FIXED', 'ADAPTIVE'] as const).map((mode) => {
              const result = mode === 'FIXED'
                ? signalComparison?.fixed ?? snapshot?.fixedResult
                : signalComparison?.adaptive ?? snapshot?.adaptiveResult
              return <div key={mode} className="rounded-lg border border-[var(--sim-border)] p-2">
                <p className="sim-demo-label">{mode} SIGNAL</p>
                <p className="mt-1 text-[9px]">Avg wait <strong>{formatModeResult(result?.averageWait ?? null, 's')}</strong></p>
                <p className="text-[9px]">Queue <strong>{formatModeResult(result?.queue ?? null)}</strong></p>
                <p className="text-[9px]">Road transitions/min <strong>{formatModeResult(result?.flowRatePerMinute ?? null)}</strong></p>
              </div>
            })}
          </div>
          <button type="button" className="sim-demo-button mt-2 w-full !min-h-[30px] !text-[8px]" disabled={comparisonProgress !== null} onClick={() => void runSignalComparison()}>
            {comparisonProgress !== null ? `COMPARING MATCHED 120s RUNS · ${comparisonProgress}%` : 'COMPARE MATCHED 120s RUNS'}
          </button>
          <p className="mt-1 text-center text-[8px] text-[var(--sim-muted)]">Both runs use the current {snapshot?.activeScenario ?? 'NORMAL'} demand, same seeded vehicles, road graph, 55% volume, clear weather, and morning lighting.</p>
          <p className="mt-1 text-center text-[8px] font-bold tracking-[.1em] text-amber-300">SIMULATION RESULT · NOT A FIELD MEASUREMENT</p>
          </div>
        </details>

        <div className="sim-demo-card sim-demo-emergency-dock p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2"><span className="sim-demo-label shrink-0">Emergency green corridor</span><span className={`sim-demo-emergency-status ${snapshot?.emergencyStatus === 'ACTIVE' || snapshot?.emergencyStatus === 'CLEARING' ? 'sim-demo-emergency-status--active' : ''}`}>{ambulance ? `AMBULANCE EN ROUTE · SIM ETA ~${snapshot?.ambulanceEtaSeconds ?? '—'}s` : snapshot?.emergencyStatus === 'ARRIVED' ? 'ARRIVED AT HOSPITAL' : snapshot?.emergencyStatus === 'CLEARING' ? 'CLEARING' : 'CLEAR'}</span><span className="hidden text-[8px] text-[var(--sim-muted)] xl:inline">Safe yellow → all-red clearance → priority green</span></div>
            <div className="flex shrink-0 items-center gap-1.5">
              {(snapshot?.corridorIntersectionIds ?? []).slice(0, 3).map((signalId, index) => {
                const signal = snapshot?.signals.find((candidate) => candidate.id === signalId)
                if (!signal) return null
                const active = true
                const label = index === 0 ? 'CURRENT' : index === 1 ? 'NEXT' : 'FOLLOWING'
                return <div key={signal.id} className={`rounded-md border px-2 py-1 text-center ${active ? 'border-cyan-300/40 bg-cyan-300/10' : 'border-[var(--sim-border)]'}`}>
                  <p className="text-[7px] font-bold tracking-[.1em] text-[var(--sim-muted)]">{label}</p>
                  <p className={`mt-0.5 text-[8px] font-bold ${active ? 'text-cyan-300' : signal.prepared ? 'text-amber-300' : 'text-[var(--sim-muted)]'}`}>{active ? signal.stage === 'GREEN' ? 'GREEN' : signal.stage : signal.prepared ? 'READY' : 'HOLD'}</p>
                </div>
              })}
              {!snapshot?.ambulanceId && <span className="text-[9px] font-semibold text-[var(--sim-muted)]">{snapshot?.emergencyStatus === 'ARRIVED' ? 'ARRIVED' : snapshot?.emergencyStatus === 'CLEARING' ? 'CLEARING' : 'CLEAR'}</span>}
            </div>
          </div>
          {snapshot?.corridorRoadIds.length ? <div className="mt-2 h-1 overflow-hidden rounded-full bg-cyan-950"><div className="h-full w-2/3 animate-pulse rounded-full bg-cyan-300 shadow-[0_0_10px_#58e8ff]" /></div> : null}
        </div>

        <div className="sim-demo-card sim-demo-timeline flex items-center gap-2 overflow-x-auto p-2">
          <div className="min-w-[96px] border-r border-[var(--sim-border)] pr-2"><p className="sim-demo-label">Event timeline</p><p className="mt-1 text-[8px] text-[var(--sim-muted)]">SIMULATION EVENTS</p></div>
          {(snapshot?.events ?? []).slice(0, 8).map((event) => <div key={event.id} className={`sim-demo-event sim-demo-event--${event.kind} min-w-[145px] max-w-[200px] px-2.5 py-1.5`}><p className="text-[8px] leading-4">{event.message}</p><p className="text-[7px] text-[var(--sim-muted)]">{formatClock(event.timestamp)}</p></div>)}
        </div>

        <div className="sim-demo-map-legend sim-demo-map-card pointer-events-none z-[5] hidden items-center gap-2 px-2 py-1 text-[8px] sm:flex">
          <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: densityColors.LOW }} />LOW</span>
          <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: densityColors.MEDIUM }} />MEDIUM</span>
          <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: densityColors.HIGH }} />HIGH</span>
          <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: densityColors.CRITICAL }} />SEVERE</span>
        </div>

        <div className="sim-demo-map-tools z-[7] flex items-start gap-1.5">
          <button type="button" aria-label="3D camera controls help" aria-expanded={cameraHelpOpen} onClick={() => setCameraHelpOpen((open) => !open)} className="sim-demo-map-card grid h-7 w-7 place-items-center text-[11px] font-bold">?</button>
          <button type="button" aria-label="Toggle simulation minimap" aria-expanded={minimapOpen} onClick={() => setMinimapOpen((open) => !open)} className="sim-demo-button sim-demo-button--compact sim-demo-map-card">MINIMAP</button>
          {cameraHelpOpen && <div role="dialog" aria-label="3D camera controls" className="sim-demo-card w-[210px] p-2.5 text-[8px] shadow-2xl">
            <div className="mb-1.5 flex items-center justify-between"><span className="sim-demo-label">3D camera controls</span><button type="button" aria-label="Close camera help" onClick={() => setCameraHelpOpen(false)}>×</button></div>
            <p>Scroll · zoom smoothly</p><p>Drag · rotate · Shift + drag or right drag · pan</p>
            <p>Click a vehicle or junction · inspect</p><p>F · follow selected · Esc · exit follow</p>
            <p>R / O / 1 · overview · 2 · top down · 3 · road level</p><p>4 · intersection · 5 · follow selected</p>
          </div>}
          {minimapOpen && <div className="sim-demo-map-card absolute bottom-9 left-0 p-1.5">
            <div className="mb-1 flex items-center justify-between px-1"><span className="sim-demo-label !text-[7px]">Simulation navigation</span><button type="button" aria-label="Close minimap" className="text-[10px] text-white/70" onClick={() => setMinimapOpen(false)}>×</button></div>
            <SimulationMiniMap
              network={network}
              vehicles={simulationVehicles}
              signals={snapshot?.signals ?? []}
              selectedTrackId={selectedTrackId}
              selectedIntersection={selectedIntersection}
              onSelectIntersection={(index) => {
                stopCameraAutomation()
                setLocationFocus(null)
                setSelectedRoadId(null)
                setSelectedTrackId(null)
                setSelectedIntersection(index)
                requestCameraPreset('INTERSECTION')
              }}
              onNavigate={(point) => {
                stopCameraAutomation()
                setSelectedRoadId(null)
                setSelectedTrackId(null)
                setLocationFocus(point)
                requestCameraPreset('LOCATION')
              }}
            />
            <p className="mt-1 px-1 text-[7px] text-[var(--sim-muted)]">Click a junction or point to inspect its coordinates.</p>
          </div>}
        </div>
        {demoCameraPhase !== null && <div role="status" className="sim-demo-tour-status sim-demo-map-card z-[7] max-w-[240px] px-2.5 py-1.5 text-[8px] text-cyan-100">
          DEMO CAMERA · {demoCameraPhase === 0 ? 'NETWORK OVERVIEW · 5 SEC' : demoCameraPhase === 1 ? 'INSPECTING MEASURED HOTSPOT' : demoCameraPhase === 2 ? 'FOLLOWING MOVING VEHICLE' : demoCameraPhase === 3 ? 'INSPECTING ANOTHER INTERSECTION' : demoCameraPhase === 4 ? 'WAITING · START AMBULANCE SCENARIO' : demoCameraPhase === 5 ? 'FOLLOWING ACTIVE AMBULANCE' : demoCameraPhase === 6 ? 'EMERGENCY CORRIDOR' : 'RETURNING TO OVERVIEW'}
        </div>}
        {autoCameraEnabled && <div role="status" className="sim-demo-tour-status sim-demo-map-card z-[7] px-2.5 py-1.5 text-[8px] text-cyan-100">AUTO CAMERA · DETERMINISTIC SNAPSHOT TOUR</div>}

        {mapLoading && <div role="status" className="sim-demo-loading-overlay absolute inset-0 z-[5] grid place-items-center"><div className="sim-demo-card max-w-sm p-5 text-center"><div className="mx-auto grid h-10 w-10 animate-pulse place-items-center rounded-xl bg-emerald-300/10 text-emerald-300"><Signal size={18} /></div><p className="mt-3 text-xs font-bold">Loading Bengaluru 3D simulation</p><p className="mt-1 text-[9px] text-[var(--sim-muted)]">Reading local road geometry and preparing signalized intersections.</p></div></div>}
        {mapError && <div role="alert" className="sim-demo-map-error sim-demo-alert sim-demo-alert--warning z-[9] rounded-lg px-3 py-2 text-[9px] leading-4 shadow-xl">{mapError}</div>}
        {fullscreenError && <div role="alert" className="sim-demo-fullscreen-error sim-demo-alert sim-demo-alert--critical z-[9] rounded-lg px-3 py-2 text-[9px]">{fullscreenError}</div>}
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sim-border)] px-3 py-2 text-[8px] text-[var(--sim-muted)] sm:px-5">
        <span className="inline-flex items-center gap-1.5"><Radio size={10} className="text-emerald-300" />{network?.isFallback ? 'BASEMAP UNAVAILABLE — LOCAL 3D SIMULATION ACTIVE · Bengaluru geographic anchor' : 'BENGALURU VECTOR ROAD GEOMETRY · LOCAL SIGNAL SIMULATOR'}</span>
        <span className="inline-flex items-center gap-2"><span>Three.js buildings: local procedural scene</span><span>·</span><span>Simulation time {(snapshot?.simulatedSeconds ?? 0).toFixed(0)}s</span><span>·</span><span>{running ? 'RUNNING' : 'PAUSED'}</span></span>
      </footer>
    </main>
  )
}

export function SimulationSceneFallback({
  snapshot,
  network,
  center,
}: {
  snapshot: SimulationSnapshot | null
  network: DemoNetwork | null
  center: GeoPoint
}) {
  const points = network?.roads.flatMap((road) => road.coordinates) ?? []
  const longitudes = points.map((point) => point.longitude)
  const latitudes = points.map((point) => point.latitude)
  const minLongitude = longitudes.length ? Math.min(...longitudes) : center.longitude - 0.01
  const maxLongitude = longitudes.length ? Math.max(...longitudes) : center.longitude + 0.01
  const minLatitude = latitudes.length ? Math.min(...latitudes) : center.latitude - 0.01
  const maxLatitude = latitudes.length ? Math.max(...latitudes) : center.latitude + 0.01
  const project = (point: GeoPoint) => ({
    x: 40 + ((point.longitude - minLongitude) / Math.max(0.0001, maxLongitude - minLongitude)) * 920,
    y: 40 + ((maxLatitude - point.latitude) / Math.max(0.0001, maxLatitude - minLatitude)) * 720,
  })
  const buildingBlocks = Array.from({ length: 42 }, (_, index) => ({
    x: 55 + (index % 7) * 130,
    y: 46 + Math.floor(index / 7) * 124,
    width: 36 + (index * 13) % 42,
    height: 34 + (index * 17) % 39,
  }))
  const colors: Record<string, string> = { RED: '#ef535d', YELLOW: '#ffd35a', GREEN: '#41e69b', PREPARED: '#5be4ff' }

  return <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 800" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Local two-dimensional adaptive traffic simulation fallback">
    <rect width="1000" height="800" fill="#10191b" />
    {buildingBlocks.map((building, index) => <rect key={`building-${index}`} x={building.x} y={building.y} width={building.width} height={building.height} rx="5" fill="#354541" stroke="#60736b" strokeWidth="1" />)}
    {network?.roads.map((road) => <polyline
      key={road.id}
      points={road.coordinates.map((point) => { const pixel = project(point); return `${pixel.x},${pixel.y}` }).join(' ')}
      fill="none" stroke="#727c77" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round"
    />)}
    {network?.roads.map((road) => <polyline
      key={`marking-${road.id}`}
      points={road.coordinates.map((point) => { const pixel = project(point); return `${pixel.x},${pixel.y}` }).join(' ')}
      fill="none" stroke="#dbd4b2" strokeWidth="1.3" strokeDasharray="10 10" opacity=".6"
    />)}
    {(snapshot?.signals ?? []).map((signal) => {
      const pixel = project(signal.point)
      return <g key={signal.id}>
        <circle cx={pixel.x} cy={pixel.y} r="14" fill="#172123" stroke="#7b8982" strokeWidth="2" />
        {(['NORTH', 'EAST', 'SOUTH', 'WEST'] as const).map((side, index) => {
          const angle = index * Math.PI / 2
          const x = pixel.x + Math.cos(angle) * 8
          const y = pixel.y + Math.sin(angle) * 8
          return <circle key={side} cx={x} cy={y} r="3.4" fill={colors[signal.approaches[side]] ?? '#7f8884'} stroke="#091011" strokeWidth="1" />
        })}
      </g>
    })}
    {(snapshot?.vehicles ?? []).map((vehicle) => {
      const pixel = project({ longitude: vehicle.longitude, latitude: vehicle.latitude })
      const isAmbulance = vehicle.vehicleType === 'ambulance'
      return <g key={vehicle.id} transform={`translate(${pixel.x} ${pixel.y})`}>
        {vehicle.trail.length > 1 && <polyline points={vehicle.trail.map((point) => { const p = project(point); return `${p.x - pixel.x},${p.y - pixel.y}` }).join(' ')} fill="none" stroke={isAmbulance ? '#ff7883' : '#52dcb5'} strokeWidth="2" opacity=".35" />}
        <rect x="-7" y="-4" width="14" height="8" rx="3" fill={isAmbulance ? '#f05261' : '#53e3b9'} stroke="#08110f" strokeWidth="2" />
        <text x="9" y="-5" fill="#eef7f3" fontSize="8" fontWeight="700">#{vehicle.trackId}</text>
      </g>
    })}
    <text x="24" y="780" fill="#c1d2cb" fontSize="12" fontWeight="700" letterSpacing="2">LOCAL 2D SIMULATION FALLBACK · SYNTHETIC DATA</text>
  </svg>
}
