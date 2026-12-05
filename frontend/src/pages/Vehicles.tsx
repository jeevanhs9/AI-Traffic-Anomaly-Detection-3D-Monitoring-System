import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CarFront, Eye, MapPin, Search, ShieldAlert, Siren, X } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Link, useSearchParams } from 'react-router-dom'
import { Badge, EmptyState, MetricTile, Panel, SeverityBadge, buttonClass, inputClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import { VehicleComplianceTracker, syntheticRegistrationNumber, type VehicleViolationEvent } from '../domain/vehicleCompliance'
import { DEMO_VIOLATION_REGISTRATIONS } from '../demo/violationScenario'
import { countActiveViolations, filterViolationEvents } from '../domain/vehicleViolationDashboard'
import { api } from '../services/api'
import { formatDateTime } from '../utils/format'
import type { TrackedVehicleUpdate, VehicleViolationRecord, VehicleViolationType } from '../types'
import type { MapVehicle } from '../components/map/types'

const VIOLATION_SEVERITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])

function isViolationSeverity(value: string | null): value is VehicleViolationEvent['severity'] {
  return value !== null && VIOLATION_SEVERITIES.has(value)
}

interface VehicleRow extends TrackedVehicleUpdate {
  state: string | null
  waitingSeconds: number | null
  roadId: string | null
  route: string[]
  destination: string | null
  currentIntersection: string | null
  distanceTravelledMeters: number | null
  emergency: boolean
  simulated: boolean
  registrationNumber: string
  speedLimitKmh: number | null
  expectedLane: number | null
  expectedDirection: string | null
  violationTypes: VehicleViolationType[]
  demoRecordOnlyTypes: VehicleViolationType[]
  severity: string | null
  mapVehicle?: MapVehicle
}

const VIOLATION_LABELS: Record<VehicleViolationType, string> = {
  OVER_SPEEDING: 'OVER SPEEDING', WRONG_WAY: 'WRONG WAY', WRONG_LANE: 'WRONG LANE', RED_LIGHT: 'RED LIGHT',
}

function isAmbulance(vehicle: VehicleRow) { return vehicle.emergency || vehicle.vehicle_type.toLowerCase().includes('ambulance') }

function localIntersection(vehicle: { latitude: number | null; longitude: number | null; currentWaypoint?: string }, intersections: Array<{ id: string; point: { latitude: number; longitude: number } }>): string | null {
  const waypointIndex = intersections.findIndex((intersection) => intersection.id === vehicle.currentWaypoint)
  if (waypointIndex >= 0) return `INTERSECTION ${String(waypointIndex + 1).padStart(2, '0')}`
  if (vehicle.latitude === null || vehicle.longitude === null || !intersections.length) return null
  const nearestIndex = intersections.reduce((bestIndex, intersection, index) => {
    const latitudeScale = 111_000
    const longitudeScale = latitudeScale * Math.cos(vehicle.latitude! * Math.PI / 180)
    const distance = Math.hypot((intersection.point.latitude - vehicle.latitude!) * latitudeScale,
      (intersection.point.longitude - vehicle.longitude!) * longitudeScale)
    const best = intersections[bestIndex]
    const bestDistance = Math.hypot((best.point.latitude - vehicle.latitude!) * latitudeScale,
      (best.point.longitude - vehicle.longitude!) * longitudeScale)
    return distance < bestDistance ? index : bestIndex
  }, 0)
  return `NEAREST · INTERSECTION ${String(nearestIndex + 1).padStart(2, '0')}`
}

function eventToRecord(event: VehicleViolationEvent): Omit<VehicleViolationRecord, 'id'> {
  return {
    ...event,
    expected_lane: event.expected_lane,
    expected_direction: event.expected_direction,
  }
}

function currentEventFor(vehicle: VehicleRow, type: VehicleViolationType): VehicleViolationEvent | null {
  if (!vehicle.simulated) return null
  const speed = vehicle.speed
  const limit = vehicle.speedLimitKmh
  const excess = speed !== null && limit !== null ? speed - limit : null
  const severity: VehicleViolationEvent['severity'] = (isViolationSeverity(vehicle.severity) ? vehicle.severity : null) ?? (type === 'OVER_SPEEDING' && excess !== null
    ? excess >= 25 ? 'CRITICAL' : excess >= 15 ? 'HIGH' : excess >= 8 ? 'MEDIUM' : 'LOW'
    : type === 'WRONG_WAY' || type === 'RED_LIGHT' ? 'HIGH' : 'MEDIUM')
  const timestamp = vehicle.mapVehicle?.violationTimestamp ?? vehicle.timestamp
  return {
    event_key: `SIMULATION:SIM-${vehicle.track_id}:${type}:current`,
    vehicle_id: `SIM-${vehicle.track_id}`,
    registration_number: vehicle.registrationNumber,
    vehicle_type: vehicle.vehicle_type,
    violation_type: type,
    speed,
    speed_limit: type === 'OVER_SPEEDING' ? limit : null,
    lane: vehicle.lane === null ? null : `L${Number(vehicle.lane) + 1}`,
    expected_lane: vehicle.expectedLane === null ? null : `L${vehicle.expectedLane + 1}`,
    direction: vehicle.direction,
    expected_direction: vehicle.expectedDirection,
    camera_id: null,
    location: vehicle.roadId ?? vehicle.currentIntersection,
    intersection: vehicle.currentIntersection,
    latitude: vehicle.latitude,
    longitude: vehicle.longitude,
    timestamp,
    severity,
    evidence_reference: type === 'RED_LIGHT'
      ? 'DEMO RECORD ONLY — no vehicle crossed a red signal; adaptive signal safety remains unchanged.'
      : null,
    challan_status: 'DEMO ONLY',
    source_mode: 'SIMULATION',
  }
}

function formatSpeed(value: number | null, unit = 'km/h') {
  return value === null ? 'Not reported' : `${value.toFixed(1)} ${unit}`
}

function buildHourlySummary(events: VehicleViolationRecord[]) {
  const hours = new Map<string, number>()
  for (const event of events) {
    const date = new Date(event.timestamp)
    if (!Number.isFinite(date.getTime())) continue
    const key = `${String(date.getHours()).padStart(2, '0')}:00`
    hours.set(key, (hours.get(key) ?? 0) + 1)
  }
  return [...hours].sort(([left], [right]) => left.localeCompare(right)).map(([hour, count]) => ({ hour, count }))
}

export function Vehicles() {
  const { data, sourceMode, setSourceMode, backendConnected, systemStatus, simulation } = useTraffic()
  const [params] = useSearchParams()
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [violationFilter, setViolationFilter] = useState('ALL')
  const [selectedTrackId, setSelectedTrackId] = useState<number | null>(() => Number(params.get('track') ?? params.get('vehicle')) || null)
  const [sessionEvents, setSessionEvents] = useState<VehicleViolationEvent[]>([])
  const [currentViolations, setCurrentViolations] = useState<Record<string, VehicleViolationType[]>>({})
  const [storedViolations, setStoredViolations] = useState<VehicleViolationRecord[]>([])
  const [persistenceIssue, setPersistenceIssue] = useState<string | null>(null)
  const [modal, setModal] = useState<{ kind: 'evidence' | 'challan' | 'observation'; event: VehicleViolationRecord | VehicleViolationEvent } | null>(null)
  const trackerRef = useRef(new VehicleComplianceTracker())
  const persistedEventKeys = useRef(new Set<string>())
  const pendingEventKeys = useRef(new Set<string>())
  const localVehicles: VehicleRow[] = simulation.snapshot.vehicles.map((vehicle) => ({
    track_id: vehicle.trackId,
    vehicle_type: vehicle.vehicleType,
    latitude: vehicle.latitude ?? null,
    longitude: vehicle.longitude ?? null,
    timestamp: vehicle.timestamp,
    speed: vehicle.speed ?? null,
    speed_unit: vehicle.speedUnit ?? 'simulated km/h',
    direction: vehicle.direction ?? null,
    lane: vehicle.lane === undefined || vehicle.lane === null ? null : String(vehicle.lane),
    state: vehicle.state ?? null,
    waitingSeconds: vehicle.waitingSeconds ?? null,
    roadId: vehicle.roadId ?? null,
    route: vehicle.routeNodeIds ?? [],
    destination: vehicle.destinationNode ?? vehicle.routeNodeIds?.at(-1) ?? null,
    currentIntersection: localIntersection(vehicle, simulation.network.intersections),
    distanceTravelledMeters: vehicle.distanceTravelledMeters ?? null,
    emergency: vehicle.isEmergency === true,
    simulated: true,
    registrationNumber: vehicle.registrationNumber ?? syntheticRegistrationNumber(`SIM-${vehicle.trackId}`),
    speedLimitKmh: vehicle.speedLimitKmh ?? null,
    expectedLane: vehicle.expectedLane ?? null,
    expectedDirection: vehicle.expectedDirection ?? null,
    violationTypes: [...new Set([
      ...(currentViolations[`SIM-${vehicle.trackId}`] ?? (vehicle.violationType ? [vehicle.violationType] : [])),
      ...(simulation.snapshot.demoViolationsEnabled && simulation.snapshot.demoViolationVehicleIds.RED_LIGHT.includes(vehicle.trackId) ? ['RED_LIGHT' as const] : []),
    ])],
    demoRecordOnlyTypes: simulation.snapshot.demoViolationsEnabled && simulation.snapshot.demoViolationVehicleIds.RED_LIGHT.includes(vehicle.trackId) ? ['RED_LIGHT'] : [],
    severity: vehicle.violationSeverity ?? null,
    mapVehicle: vehicle,
  }))
  const liveVehicles: VehicleRow[] = data.trackedVehicles.map((vehicle) => ({
    ...vehicle,
    state: vehicle.speed === null ? null : vehicle.speed <= 0 ? 'STOPPED' : 'MOVING',
    waitingSeconds: null,
    roadId: vehicle.road_id ?? null,
    route: [],
    destination: null,
    currentIntersection: vehicle.intersection_id ?? null,
    distanceTravelledMeters: null,
    emergency: vehicle.is_emergency === true,
    simulated: false,
    registrationNumber: 'NOT READ',
    speedLimitKmh: vehicle.speed_limit_kmh ?? null,
    lane: vehicle.lane_index === null || vehicle.lane_index === undefined ? vehicle.lane : String(vehicle.lane_index),
    expectedLane: null,
    expectedDirection: vehicle.expected_direction ?? null,
    violationTypes: vehicle.active_violations ?? [],
    demoRecordOnlyTypes: [],
    severity: vehicle.violation_severity ?? null,
  }))
  const current = sourceMode === 'SIMULATION' ? localVehicles : liveVehicles

  useEffect(() => {
    trackerRef.current = new VehicleComplianceTracker()
    setCurrentViolations({})
    setSessionEvents([])
    setPersistenceIssue(null)
  }, [sourceMode])

  useEffect(() => {
    if (sourceMode !== 'SIMULATION') {
      setCurrentViolations({})
      return
    }
    const observations = simulation.snapshot.vehicles.map((vehicle) => {
      const road = simulation.network.roads.find((item) => item.roadId === vehicle.roadId)
      const laneCount = road ? Math.max(1, Math.min(3, road.direction === 'two-way' ? Math.floor(road.lanes / 2) : road.lanes)) : null
      return {
        vehicleId: `SIM-${vehicle.trackId}`,
        registrationNumber: vehicle.registrationNumber ?? syntheticRegistrationNumber(`SIM-${vehicle.trackId}`),
        vehicleType: vehicle.vehicleType,
        sourceMode: 'SIMULATION' as const,
        speedKmh: vehicle.speed ?? null,
        speedLimitKmh: vehicle.speedLimitKmh ?? (road ? road.speedLimit * 3.6 : null),
        laneIndex: vehicle.lane ?? null,
        laneCount,
        expectedLane: vehicle.expectedLane ?? vehicle.lane ?? null,
        direction: vehicle.direction ?? null,
        expectedDirection: vehicle.expectedDirection ?? null,
        routeSegment: vehicle.currentRouteSegment ?? null,
        routeNodeIds: vehicle.routeNodeIds ?? [],
        timestamp: vehicle.violationTimestamp ?? vehicle.timestamp,
        elapsedSeconds: simulation.snapshot.simulatedSeconds,
        cameraId: null,
        location: vehicle.roadId ?? vehicle.currentWaypoint ?? null,
        intersection: localIntersection(vehicle, simulation.network.intersections),
        latitude: vehicle.latitude,
        longitude: vehicle.longitude,
        turning: vehicle.state === 'TURNING',
      }
    })
    const observation = trackerRef.current.observe(observations, simulation.snapshot.signals)
    setCurrentViolations(observation.currentByVehicle)
    if (!observation.events.length) return
    setSessionEvents((prior) => {
      const known = new Set(prior.map((event) => event.event_key))
      return [...prior, ...observation.events.filter((event) => !known.has(event.event_key))].slice(-500)
    })

  }, [simulation.network.roads, simulation.snapshot, sourceMode, systemStatus?.database.status])

  useEffect(() => {
    if (sourceMode !== 'SIMULATION' || systemStatus?.database.status !== 'ok') return
    const pending = sessionEvents.filter((event) => !persistedEventKeys.current.has(event.event_key)
      && !pendingEventKeys.current.has(event.event_key))
    if (!pending.length) return
    pending.forEach((event) => pendingEventKeys.current.add(event.event_key))
    void Promise.all(pending.map((event) => api.createViolation(eventToRecord(event))))
      .then((records) => {
        const byKey = new Map(storedViolations.map((event) => [event.event_key, event]))
        for (const record of records) {
          persistedEventKeys.current.add(record.event_key)
          byKey.set(record.event_key, record)
        }
        setStoredViolations([...byKey.values()].sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp)))
        setPersistenceIssue(null)
      })
      .catch((reason: unknown) => {
        setPersistenceIssue(reason instanceof Error ? reason.message : 'Violation event could not be saved.')
      })
      .finally(() => pending.forEach((event) => pendingEventKeys.current.delete(event.event_key)))
  }, [sessionEvents, sourceMode, storedViolations, systemStatus?.database.status])

  useEffect(() => {
    if (!backendConnected || sourceMode === 'LIVE_VIDEO' && data.selectedCameraId === null) {
      setStoredViolations([])
      return
    }
    let disposed = false
    let activeController: AbortController | null = null
    const load = () => {
      activeController?.abort()
      const controller = new AbortController()
      activeController = controller
      void api.violations(sourceMode === 'LIVE_VIDEO' ? data.selectedCameraId ?? undefined : undefined, controller.signal)
      .then((items) => {
        if (disposed) return
        const filtered = items.filter((item) => item.source_mode === (sourceMode === 'SIMULATION' ? 'SIMULATION' : 'LIVE_VIDEO'))
        setStoredViolations(filtered)
        filtered.forEach((item) => persistedEventKeys.current.add(item.event_key))
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted && !disposed) setPersistenceIssue(reason instanceof Error ? reason.message : 'Stored violation history is unavailable.')
      })
    }
    // Load persisted history once when the source/camera changes. Current live tracks
    // and violation states arrive over the traffic WebSocket, not a DB polling loop.
    load()
    return () => {
      disposed = true
      activeController?.abort()
    }
  }, [backendConnected, data.selectedCameraId, sourceMode])

  const moving = current.filter((vehicle) => vehicle.state === 'MOVING' || vehicle.state === 'TURNING' || (vehicle.state === null && vehicle.speed !== null && vehicle.speed > 0)).length
  const stopped = current.filter((vehicle) => vehicle.state === 'STOPPED' || vehicle.state === 'QUEUED' || (vehicle.state === null && vehicle.speed === 0)).length
  const queued = sourceMode === 'SIMULATION' ? simulation.snapshot.queuedVehicles : null
  const emergency = current.filter(isAmbulance).length
  const selected = current.find((vehicle) => vehicle.track_id === selectedTrackId) ?? null
  const types = ['ALL', ...new Set(current.map((vehicle) => vehicle.vehicle_type.toUpperCase()))]
  const currentViolationCounts = countActiveViolations(current)
  const totalActiveViolations = Object.values(currentViolationCounts).reduce((sum, count) => sum + count, 0)
  const allEvents = useMemo(() => {
    const demoRegistrations = new Set(Object.values(DEMO_VIOLATION_REGISTRATIONS).flat())
    const byKey = new Map<string, VehicleViolationRecord | VehicleViolationEvent>()
    const selectedEvents = filterViolationEvents([...storedViolations, ...sessionEvents], sourceMode, simulation.snapshot.demoViolationsEnabled, demoRegistrations)
    for (const event of selectedEvents) byKey.set(event.event_key, event)
    if (sourceMode === 'SIMULATION' && simulation.snapshot.demoViolationsEnabled) {
      for (const trackId of simulation.snapshot.demoViolationVehicleIds.RED_LIGHT) {
        const vehicle = localVehicles.find((item) => item.track_id === trackId)
        const event = vehicle ? currentEventFor(vehicle, 'RED_LIGHT') : null
        if (event) byKey.set(event.event_key, event)
      }
    }
    return [...byKey.values()].sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp))
  }, [localVehicles, sessionEvents, simulation.snapshot.demoViolationVehicleIds.RED_LIGHT, simulation.snapshot.demoViolationsEnabled, sourceMode, storedViolations])
  const currentEventsByVehicle = new Map<string, VehicleViolationRecord | VehicleViolationEvent>()
  for (const event of allEvents) if (!currentEventsByVehicle.has(event.vehicle_id)) currentEventsByVehicle.set(event.vehicle_id, event)
  const eventForVehicle = (vehicle: VehicleRow, type: VehicleViolationType) => vehicle.simulated
    ? currentEventFor(vehicle, type) ?? currentEventsByVehicle.get(`SIM-${vehicle.track_id}`) ?? null
    : currentEventsByVehicle.get(vehicle.compliance_vehicle_id ?? '') ?? null
  const hasConfiguredLiveContext = current.some((vehicle) => vehicle.compliance_context_status === 'configured'
    || vehicle.compliance_context_status === 'outside_configured_lanes')
  const hasOutsideLiveTracks = current.some((vehicle) => vehicle.compliance_context_status === 'outside_configured_lanes')

  const filtered = useMemo(() => current.filter((vehicle) => {
    const matchesType = typeFilter === 'ALL' || vehicle.vehicle_type.toUpperCase() === typeFilter
    const searchable = `${vehicle.vehicle_type} ${vehicle.track_id} ${vehicle.registrationNumber} ${vehicle.direction ?? ''} ${vehicle.lane ?? ''} ${vehicle.roadId ?? ''}`.toLowerCase()
    const matchesSearch = searchable.includes(search.toLowerCase())
    const matchesViolation = violationFilter === 'ALL'
      || (violationFilter === 'CLEAR' ? vehicle.violationTypes.length === 0 : vehicle.violationTypes.includes(violationFilter as VehicleViolationType))
    return matchesType && matchesSearch && matchesViolation
  }), [current, search, typeFilter, violationFilter])

  const violationByType = (['OVER_SPEEDING', 'WRONG_WAY', 'WRONG_LANE', 'RED_LIGHT'] as VehicleViolationType[])
    .map((type) => ({ type: VIOLATION_LABELS[type], count: allEvents.filter((event) => event.violation_type === type).length }))
  const violationsByVehicle = [...new Set(allEvents.map((event) => event.vehicle_type.toUpperCase()))]
    .map((type) => ({ type, count: allEvents.filter((event) => event.vehicle_type.toUpperCase() === type).length }))
    .sort((left, right) => right.count - left.count).slice(0, 6)
  const hourly = buildHourlySummary(allEvents)
  const peakViolationPeriod = [...hourly].sort((left, right) => right.count - left.count || left.hour.localeCompare(right.hour))[0] ?? null
  const speedingEvents = allEvents.filter((event) => event.violation_type === 'OVER_SPEEDING' && event.speed !== null)
  const averageSpeedDuringSpeeding = speedingEvents.length
    ? speedingEvents.reduce((total, event) => total + (event.speed ?? 0), 0) / speedingEvents.length
    : null
  const roadCounts = new Map<string, number>()
  for (const event of allEvents) if (event.location) roadCounts.set(event.location, (roadCounts.get(event.location) ?? 0) + 1)
  const mostCommonRoad = [...roadCounts].sort((left, right) => right[1] - left[1])[0] ?? null
  const intersectionCounts = new Map<string, number>()
  for (const event of allEvents) if (event.intersection) intersectionCounts.set(event.intersection, (intersectionCounts.get(event.intersection) ?? 0) + 1)
  const violationsByIntersection = [...intersectionCounts].map(([intersection, count]) => ({ intersection, count }))
    .sort((left, right) => right.count - left.count).slice(0, 6)
  const mostCommonIntersection = violationsByIntersection[0] ?? null
  const commonType = [...violationByType].sort((left, right) => right.count - left.count)[0]
  const sourceLabel = sourceMode === 'SIMULATION' ? 'SIMULATION DATA' : !systemStatus ? 'CONNECTING' : backendConnected ? 'LIVE AI DATA' : 'BACKEND OFFLINE'

  return <PageContainer eyebrow="Fleet monitor" title="Tracked vehicles" description={sourceMode === 'SIMULATION' ? 'Live simulation telemetry and deterministic academic traffic-rule demonstrations.' : 'Latest YOLO + ByteTrack vehicle observations received from the live backend stream.'}
    actions={<div className="flex flex-wrap items-center gap-2"><Badge tone={sourceMode === 'SIMULATION' ? 'simulation' : backendConnected ? 'good' : 'warn'}>{sourceLabel}</Badge>{sourceMode === 'SIMULATION' && <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-lg border border-app-line bg-app-panel px-3 text-[8px] font-bold tracking-wide text-app-text"><input type="checkbox" checked={simulation.snapshot.demoViolationsEnabled} onChange={(event) => simulation.setDemoViolationsEnabled(event.target.checked)} className="accent-rose-500" />DEMO VIOLATIONS: {simulation.snapshot.demoViolationsEnabled ? 'ON' : 'OFF'}</label>}</div>}>
    {sourceMode === 'SIMULATION' && <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[9px] font-semibold tracking-wide text-app-text">SIMULATION DATA · Deterministic academic scenario, not camera measurements or legal enforcement. {simulation.snapshot.demoViolationsEnabled ? 'Synthetic demo plates are active. The red-light item is a record-only example and does not cross a red signal.' : 'DEMO VIOLATIONS OFF · synthetic demo records are hidden; simulation telemetry remains available.'}</div>}
    {sourceMode === 'LIVE_VIDEO' && <div className={`rounded-lg border px-3 py-2 text-[9px] ${hasConfiguredLiveContext ? 'border-app-success/20 bg-app-success/5 text-app-muted' : 'border-app-warning/20 bg-app-warning/5 text-app-muted'}`}>
      {hasConfiguredLiveContext
        ? `CAMERA CONTEXT ACTIVE · Checks use configured road/lane polygons and camera-relative direction. ${hasOutsideLiveTracks ? 'Tracks outside configured lane regions remain not checkable.' : ''} Speed-limit checks require a measured meters-per-pixel calibration.`
        : 'LANE CONTEXT NOT CONFIGURED · Choose a calibrated camera profile in Traffic Video. No road, lane, direction, or speed-limit violations are inferred without it.'}
    </div>}
    {sourceMode === 'LIVE_VIDEO' && systemStatus && !backendConnected && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-300/20 bg-rose-300/[0.06] px-3 py-2 text-[9px] text-rose-100"><span>BACKEND OFFLINE · Live track observations and stored violation history are unavailable.</span><button onClick={() => setSourceMode('SIMULATION')} className="font-bold underline">Switch to Simulation</button></div>}
    {persistenceIssue && <p role="status" className="rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2 text-[9px] text-amber-100">Violation history save/load issue · {persistenceIssue}. Current simulation violations remain visible in this session.</p>}

    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      <MetricTile label="Current tracks" value={current.length} unit={sourceMode === 'SIMULATION' ? 'active simulated' : 'latest backend frame'} icon={CarFront} />
      <MetricTile label="Moving" value={moving} unit="engine state / reported speed" icon={CarFront} tone="text-accent" />
      <MetricTile label="Stopped" value={stopped} unit="stopped or queued" icon={CarFront} tone="text-amber-200" />
      <MetricTile label="Queued" value={queued ?? '—'} unit={queued === null ? 'not reported by live API' : 'simulated queue'} icon={CarFront} tone="text-app-muted" />
      <MetricTile label="Emergency tracks" value={emergency} unit={sourceMode === 'SIMULATION' ? 'active simulation' : 'latest frame'} icon={Siren} tone="text-rose-300" />
    </section>

    <section aria-label="Current violation summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      <article className="rounded-xl border border-rose-400/20 bg-rose-400/[0.045] px-4 py-3"><p className="text-[8px] font-bold tracking-[0.12em] text-rose-300">TOTAL VIOLATIONS</p><p className="mt-2 text-2xl font-semibold tabular-nums text-app-text">{totalActiveViolations}</p><p className="mt-1 text-[8px] text-app-muted">derived from current selected-source records</p></article>
      {(['OVER_SPEEDING', 'WRONG_WAY', 'WRONG_LANE', 'RED_LIGHT'] as const).map((type) => <article key={type} className="rounded-xl border border-app-line bg-app-panel px-4 py-3"><p className="text-[8px] font-bold tracking-[0.12em] text-app-muted">{type === 'OVER_SPEEDING' ? 'OVER-SPEEDING' : VIOLATION_LABELS[type]}</p><p className="mt-2 text-2xl font-semibold tabular-nums text-app-text">{currentViolationCounts[type]}</p><p className="mt-1 text-[8px] text-app-muted">{type === 'RED_LIGHT' && sourceMode === 'SIMULATION' && simulation.snapshot.demoViolationsEnabled ? 'includes a record-only demo example' : 'current selected-source records'}</p></article>)}
    </section>

    <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,.7fr)]">
      <Panel title="Current vehicle registry" subtitle={`${filtered.length} of ${current.length} vehicles in the selected source`} actions={<div className="flex flex-wrap gap-2"><label className="relative"><Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-app-muted" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search ID or DEMO plate" aria-label="Search vehicles" className={`${inputClass} w-44 pl-7`} /></label><select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} aria-label="Filter vehicle type" className={`${inputClass} max-w-36`}>{types.map((type) => <option key={type} value={type}>{type === 'ALL' ? 'All types' : type}</option>)}</select><select value={violationFilter} onChange={(event) => setViolationFilter(event.target.value)} aria-label="Filter violation status" className={`${inputClass} max-w-40`}><option value="ALL">All rule states</option><option value="CLEAR">No current violation</option>{Object.entries(VIOLATION_LABELS).map(([type, label]) => <option value={type} key={type}>{label}</option>)}</select></div>}>
        {filtered.length ? <div className="overflow-x-auto"><table className="w-full min-w-[1340px] text-left"><thead><tr className="border-b border-app-line text-[8px] font-bold uppercase tracking-wider text-app-muted">{['Vehicle / registration', 'Speed / limit', 'Confidence', 'Lane / road', 'Direction', 'Status', 'Intersection', 'Waiting', 'Violation', 'Emergency'].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody>{filtered.map((vehicle) => <tr key={`${vehicle.track_id}:${vehicle.timestamp}`} onClick={() => setSelectedTrackId(vehicle.track_id)} className={`cursor-pointer border-b border-app-line/70 hover:bg-white/[0.025] ${selectedTrackId === vehicle.track_id ? 'bg-accent/[0.055]' : ''}`}>
          <td className="px-4 py-3"><p className="text-[10px] font-semibold text-app-text">{vehicle.vehicle_type.toUpperCase()} #{vehicle.track_id}</p><span className="mt-1 block text-[8px] font-semibold text-app-muted">{vehicle.registrationNumber}</span><span className="mt-1 inline-block text-[7px] font-bold tracking-wider text-app-muted">{vehicle.simulated ? 'SIMULATED VEHICLE' : 'LIVE TRACK'}</span></td>
          <td className="px-4 py-3 text-[9px] text-app-text"><span className={vehicle.violationTypes.includes('OVER_SPEEDING') ? 'font-bold text-rose-400' : ''}>{formatSpeed(vehicle.speed, vehicle.speed_unit)}</span><span className="mt-1 block text-[8px] text-app-muted">Limit {vehicle.speedLimitKmh === null ? 'not provided' : `${vehicle.speedLimitKmh.toFixed(1)} km/h`}</span></td>
          <td className="px-4 py-3 text-[9px] text-app-text">{vehicle.confidence === null || vehicle.confidence === undefined ? 'Not reported' : `${(vehicle.confidence * 100).toFixed(0)}%`}</td>
          <td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.lane_id ?? (vehicle.lane === null ? 'Not reported' : `Lane ${Number(vehicle.lane) + 1}`)}{vehicle.roadId ? ` · ${vehicle.roadId}` : ''}{vehicle.violationTypes.includes('WRONG_LANE') && <span className="mt-1 block font-bold text-amber-300">{vehicle.expectedLane === null ? 'RESTRICTED LANE' : `EXPECTED LANE ${vehicle.expectedLane + 1}`}</span>}</td>
          <td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.direction ?? 'Not reported'}{vehicle.violationTypes.includes('WRONG_WAY') && <span className="mt-1 block font-bold text-rose-300">Expected {vehicle.expectedDirection ?? 'unknown'}</span>}</td>
          <td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.state ?? 'Unknown'}</td><td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.currentIntersection ?? 'Not reported'}</td><td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.waitingSeconds === null ? 'Not reported' : `${vehicle.waitingSeconds.toFixed(1)} s`}</td>
          <td className="px-4 py-3">{vehicle.violationTypes.length ? <div className="flex flex-wrap gap-1">{vehicle.violationTypes.map((type) => <Badge key={type} tone={type === 'WRONG_LANE' || vehicle.demoRecordOnlyTypes.includes(type) ? 'warn' : 'critical'}>{VIOLATION_LABELS[type]}{vehicle.demoRecordOnlyTypes.includes(type) ? ' · DEMO RECORD' : ''}</Badge>)}</div> : <span className="text-[8px] text-app-muted">CLEAR / NOT CHECKABLE</span>}</td>
          <td className="px-4 py-3">{vehicle.emergency ? <Badge tone="critical">AMBULANCE · PRIORITY NOT ROUTED</Badge> : <span className="text-[8px] text-app-muted">No emergency class</span>}</td>
        </tr>)}</tbody></table></div> : <EmptyState title={current.length ? 'No tracks match these filters' : sourceMode === 'SIMULATION' ? 'Initializing simulation vehicles' : !systemStatus ? 'Connecting to backend' : 'No live track observations'} detail={current.length ? 'Change the search or vehicle filters.' : sourceMode === 'SIMULATION' ? 'The shared simulation state will populate as it advances.' : !systemStatus ? 'Checking API health and loading the camera stream.' : backendConnected ? 'Start video detection to publish tracked vehicles.' : 'Connect the backend or switch to Simulation to inspect vehicle telemetry.'} />}
      </Panel>

      <div className="space-y-4">
        <Panel title="Vehicle detail" subtitle={selected ? `${selected.simulated ? 'Simulated vehicle' : 'Live track'} · #${selected.track_id}` : 'Select a current vehicle to inspect it.'}>
          {selected ? <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2"><div><p className="text-sm font-bold text-app-text">{selected.vehicle_type.toUpperCase()} #{selected.track_id}</p><p className="mt-1 text-[10px] font-semibold tracking-wide text-app-muted">{selected.registrationNumber}</p></div><Badge tone={selected.state === 'STOPPED' || selected.state === 'QUEUED' ? 'warn' : 'good'}>{selected.state ?? (selected.speed === null ? 'State unknown' : selected.speed === 0 ? 'Stopped' : 'Moving')}</Badge></div>
            <dl className="grid grid-cols-2 gap-3 text-[9px]"><div><dt className="text-app-muted">Registration number</dt><dd className="mt-1 font-semibold text-app-text">{selected.registrationNumber}</dd></div><div><dt className="text-app-muted">Internal vehicle ID</dt><dd className="mt-1 font-semibold text-app-text">{selected.simulated ? `SIM-${selected.track_id}` : selected.vehicle_id ?? `LIVE-${selected.track_id}`}</dd></div><div><dt className="text-app-muted">Vehicle type</dt><dd className="mt-1 font-semibold text-app-text">{selected.vehicle_type}</dd></div><div><dt className="text-app-muted">Detection confidence</dt><dd className="mt-1 font-semibold text-app-text">{selected.confidence === null || selected.confidence === undefined ? 'Not reported' : `${(selected.confidence * 100).toFixed(1)}%`}</dd></div><div><dt className="text-app-muted">Emergency status</dt><dd className="mt-1 font-semibold text-app-text">{selected.emergency ? 'AMBULANCE DETECTED · PRIORITY NOT ROUTED' : 'Not identified as emergency'}</dd></div><div><dt className="text-app-muted">Current speed</dt><dd className="mt-1 font-semibold text-app-text">{formatSpeed(selected.speed, selected.speed_unit)}</dd></div><div><dt className="text-app-muted">Speed limit</dt><dd className="mt-1 font-semibold text-app-text">{selected.speedLimitKmh === null ? 'Not available' : `${selected.speedLimitKmh.toFixed(1)} km/h`}</dd></div><div><dt className="text-app-muted">Excess speed</dt><dd className="mt-1 font-semibold text-app-text">{selected.speed === null || selected.speedLimitKmh === null ? 'Not available' : `${selected.speed - selected.speedLimitKmh >= 0 ? '+' : ''}${(selected.speed - selected.speedLimitKmh).toFixed(1)} km/h`}</dd></div><div><dt className="text-app-muted">Lane / expected lane</dt><dd className="mt-1 font-semibold text-app-text">{selected.lane === null ? 'Not reported' : `${Number(selected.lane) + 1}`}{selected.expectedLane === null ? '' : ` / ${selected.expectedLane + 1}`}</dd></div><div><dt className="text-app-muted">Expected direction</dt><dd className="mt-1 font-semibold text-app-text">{selected.expectedDirection ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Actual direction</dt><dd className="mt-1 font-semibold text-app-text">{selected.direction ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Status</dt><dd className="mt-1 font-semibold text-app-text">{selected.state ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Waiting time</dt><dd className="mt-1 font-semibold text-app-text">{selected.waitingSeconds === null ? 'Not reported' : `${selected.waitingSeconds.toFixed(1)} s`}</dd></div><div><dt className="text-app-muted">Road</dt><dd className="mt-1 font-semibold text-app-text">{selected.roadId ?? selected.mapVehicle?.roadId ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Intersection</dt><dd className="mt-1 font-semibold text-app-text">{selected.currentIntersection ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Violation state</dt><dd className="mt-1 font-semibold text-app-text">{selected.violationTypes.map((type) => `${VIOLATION_LABELS[type]}${selected.demoRecordOnlyTypes.includes(type) ? ' · DEMO RECORD ONLY' : ''}`).join(', ') || 'None currently confirmed'}</dd></div><div><dt className="text-app-muted">Severity</dt><dd className="mt-1 font-semibold text-app-text">{selected.severity ?? (selected.demoRecordOnlyTypes.length ? 'HIGH · DEMONSTRATION' : 'Not applicable')}</dd></div><div><dt className="text-app-muted">Violation timestamp</dt><dd className="mt-1 font-semibold text-app-text">{selected.mapVehicle?.violationTimestamp ? formatDateTime(selected.mapVehicle.violationTimestamp) : selected.violationTypes[0] ? formatDateTime(eventForVehicle(selected, selected.violationTypes[0])?.timestamp ?? selected.timestamp) : 'Not available'}</dd></div><div><dt className="text-app-muted">Distance travelled</dt><dd className="mt-1 font-semibold text-app-text">{selected.distanceTravelledMeters === null ? 'Not reported' : `${selected.distanceTravelledMeters.toFixed(0)} m · simulated`}</dd></div><div><dt className="text-app-muted">Destination</dt><dd className="mt-1 font-semibold text-app-text">{selected.destination ?? 'Not reported'}</dd></div><div className="col-span-2"><dt className="text-app-muted">Route</dt><dd className="mt-1 font-semibold text-app-text">{selected.route.length ? selected.route.join(' → ') : 'Not reported'}</dd></div></dl>
            {selected.latitude !== null && selected.longitude !== null && <p className="flex items-center gap-1 text-[9px] text-app-muted"><MapPin size={11} />{selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}</p>}
            {selected.violationTypes.length > 0 && <div className="flex flex-wrap gap-2">{selected.violationTypes.map((type) => {
              const event = eventForVehicle(selected, type)
              return <div className="flex gap-2" key={type}>
                <button type="button" className={buttonClass} disabled={!event} onClick={() => { if (event) setModal({ kind: 'evidence', event }) }}><Eye size={12} /> View evidence</button>
                {selected.simulated
                  ? <button type="button" className={buttonClass} disabled={!event} onClick={() => { if (event) setModal({ kind: 'challan', event }) }}><ShieldAlert size={12} /> View demo e-challan</button>
                  : <button type="button" className={buttonClass} disabled={!event} onClick={() => { if (event) setModal({ kind: 'observation', event }) }}><ShieldAlert size={12} /> Review observation</button>}
              </div>
            })}</div>}
            <Link to={`/map?vehicle=${selected.track_id}`} className={buttonClass}>Follow vehicle on map <MapPin size={12} /></Link>
          </div> : <EmptyState title="No vehicle selected" detail="Select a row to inspect its actual telemetry and follow it on the map." />}
        </Panel>
        {sourceMode === 'LIVE_VIDEO' && <Panel title="Stored vehicle registry" subtitle="Persisted identity records; position and speed are not live in this table."><div className="max-h-56 divide-y divide-app-line overflow-auto">{data.registeredVehicles.slice(0, 12).map((vehicle) => <div key={vehicle.id} className="flex items-center justify-between gap-3 px-4 py-2.5"><div><p className="text-[9px] font-semibold text-app-text">{vehicle.vehicle_type.toUpperCase()} · tracker #{vehicle.tracker_id}</p><p className="mt-1 text-[8px] text-app-muted">First seen {formatDateTime(vehicle.first_seen)}</p></div><span className="text-right text-[8px] text-app-muted">Last seen<br />{formatDateTime(vehicle.last_seen)}</span></div>)}{!data.registeredVehicles.length && <div className="px-4 py-5 text-center text-[9px] text-app-muted">No stored vehicle identities for this camera.</div>}</div></Panel>}
      </div>
    </div>

    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <Panel title="DMW violation analysis" subtitle={`${sourceMode === 'SIMULATION' ? simulation.snapshot.demoViolationsEnabled ? 'Demo simulation records' : 'Simulation records' : 'Live AI observations'} only · source-isolated aggregates`}>
        {allEvents.length ? <div className="grid gap-4 md:grid-cols-2"><div className="h-48"><p className="mb-2 text-[8px] font-bold tracking-wide text-app-muted">VIOLATIONS BY TYPE</p><ResponsiveContainer width="100%" height="90%"><BarChart data={violationByType}><CartesianGrid stroke="var(--app-line)" strokeDasharray="3 3" /><XAxis dataKey="type" tick={{ fill: 'var(--app-muted)', fontSize: 8 }} interval={0} angle={-18} height={46} /><YAxis allowDecimals={false} tick={{ fill: 'var(--app-muted)', fontSize: 8 }} /><Tooltip /><Bar dataKey="count" fill="#ef6b65" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div><div className="h-48"><p className="mb-2 text-[8px] font-bold tracking-wide text-app-muted">VIOLATIONS BY VEHICLE TYPE</p><ResponsiveContainer width="100%" height="90%"><BarChart data={violationsByVehicle}><CartesianGrid stroke="var(--app-line)" strokeDasharray="3 3" /><XAxis dataKey="type" tick={{ fill: 'var(--app-muted)', fontSize: 8 }} /><YAxis allowDecimals={false} tick={{ fill: 'var(--app-muted)', fontSize: 8 }} /><Tooltip /><Bar dataKey="count" fill="#d69a43" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div><div className="h-44"><p className="mb-2 text-[8px] font-bold tracking-wide text-app-muted">VIOLATIONS BY INTERSECTION</p><ResponsiveContainer width="100%" height="90%"><BarChart data={violationsByIntersection}><CartesianGrid stroke="var(--app-line)" strokeDasharray="3 3" /><XAxis dataKey="intersection" tick={{ fill: 'var(--app-muted)', fontSize: 8 }} /><YAxis allowDecimals={false} tick={{ fill: 'var(--app-muted)', fontSize: 8 }} /><Tooltip /><Bar dataKey="count" fill="#75a8df" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div><div className="h-44"><p className="mb-2 text-[8px] font-bold tracking-wide text-app-muted">RECORDED EVENTS BY HOUR OF DAY</p><ResponsiveContainer width="100%" height="90%"><LineChart data={hourly}><CartesianGrid stroke="var(--app-line)" strokeDasharray="3 3" /><XAxis dataKey="hour" tick={{ fill: 'var(--app-muted)', fontSize: 8 }} /><YAxis allowDecimals={false} tick={{ fill: 'var(--app-muted)', fontSize: 8 }} /><Tooltip /><Line dataKey="count" stroke="#71b9a1" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer></div></div> : <EmptyState title="No recorded violation events" detail="When the simulation rule checks confirm an event and the configured database is available, it will appear in the DMW summaries." />}
        <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-app-line pt-3 text-[9px] sm:grid-cols-3 xl:grid-cols-7"><div><dt className="text-app-muted">Recorded events</dt><dd className="mt-1 font-semibold text-app-text">{allEvents.length}</dd></div><div><dt className="text-app-muted">Avg speed during speeding</dt><dd className="mt-1 font-semibold text-app-text">{formatSpeed(averageSpeedDuringSpeeding)}</dd></div><div><dt className="text-app-muted">Most common violation</dt><dd className="mt-1 font-semibold text-app-text">{commonType?.count ? commonType.type : 'No data'}</dd></div><div><dt className="text-app-muted">Most recorded road</dt><dd className="mt-1 font-semibold text-app-text">{mostCommonRoad?.[0] ?? 'No data'}</dd></div><div><dt className="text-app-muted">Most recorded intersection</dt><dd className="mt-1 font-semibold text-app-text">{mostCommonIntersection?.intersection ?? 'No data'}</dd></div><div><dt className="text-app-muted">Peak violation period</dt><dd className="mt-1 font-semibold text-app-text">{peakViolationPeriod ? `${peakViolationPeriod.hour} · ${peakViolationPeriod.count}` : 'No data'}</dd></div><div><dt className="text-app-muted">Time buckets</dt><dd className="mt-1 font-semibold text-app-text">{hourly.length} hours represented</dd></div></dl>
      </Panel>
      <Panel title="Violation history" subtitle={`${allEvents.length} recorded events · chronological newest first`}>
        {allEvents.length ? <div className="max-h-[420px] divide-y divide-app-line overflow-auto">{allEvents.map((event) => <article key={event.event_key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><div className="min-w-0"><p className="text-[9px] font-bold text-app-text">{VIOLATION_LABELS[event.violation_type]}{event.evidence_reference?.startsWith('DEMO RECORD ONLY') ? ' · DEMO RECORD ONLY' : ''} · {event.registration_number}</p><p className="mt-1 truncate text-[8px] text-app-muted">{event.source_mode === 'SIMULATION' ? 'SIMULATION' : 'LIVE AI'} · {event.vehicle_type} #{event.vehicle_id.replace(/^SIM-/, '')} · {event.location ?? 'Location not available'} · {formatDateTime(event.timestamp)}</p></div><div className="flex items-center gap-2"><SeverityBadge severity={event.severity} /><button className={buttonClass} onClick={() => setModal({ kind: event.source_mode === 'SIMULATION' ? 'challan' : 'observation', event })}>{event.source_mode === 'SIMULATION' ? 'View demo e-challan' : 'Review observation'}</button></div></article>)}</div> : <EmptyState title="No violation history yet" detail="No event is generated until a configured rule check observes the condition." />}
      </Panel>
    </div>

    {modal && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/65 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null) }}><section role="dialog" aria-modal="true" aria-labelledby="violation-dialog-title" className="w-full max-w-lg rounded-2xl border border-app-line bg-app-panel p-5 shadow-2xl"><header className="flex items-start justify-between gap-4"><div><p className="text-[8px] font-bold tracking-[0.16em] text-amber-300">{modal.event.source_mode === 'SIMULATION' ? 'DEMO / ACADEMIC SIMULATION' : 'LIVE AI · RULE OBSERVATION'}</p><h2 id="violation-dialog-title" className="mt-2 text-base font-semibold text-app-text">{modal.kind === 'challan' ? 'Demo e-challan preview' : modal.kind === 'observation' ? 'Live rule observation' : 'Evidence availability'}</h2></div><button type="button" aria-label="Close dialog" className="rounded-md border border-app-line p-1.5 text-app-muted hover:text-app-text" onClick={() => setModal(null)}><X size={15} /></button></header><div className="mt-4 rounded-lg border border-app-line bg-app-canvas/50 p-4"><p className="text-xs font-bold text-app-text">{VIOLATION_LABELS[modal.event.violation_type]} · {modal.event.registration_number}</p><dl className="mt-3 grid grid-cols-2 gap-3 text-[9px]"><div><dt className="text-app-muted">Internal vehicle ID</dt><dd className="mt-1 text-app-text">{modal.event.vehicle_id}</dd></div><div><dt className="text-app-muted">Vehicle type</dt><dd className="mt-1 text-app-text">{modal.event.vehicle_type}</dd></div><div><dt className="text-app-muted">{modal.event.source_mode === 'SIMULATION' ? 'Measured/demo speed · permitted speed' : 'Observed speed / limit'}</dt><dd className="mt-1 text-app-text">{formatSpeed(modal.event.speed)} / {modal.event.speed_limit === null ? 'Not available' : formatSpeed(modal.event.speed_limit)}</dd></div>{modal.event.violation_type === 'OVER_SPEEDING' && modal.event.speed !== null && modal.event.speed_limit !== null && <div><dt className="text-app-muted">Excess</dt><dd className="mt-1 text-app-text">+{(modal.event.speed - modal.event.speed_limit).toFixed(1)} km/h</dd></div>}<div><dt className="text-app-muted">Lane</dt><dd className="mt-1 text-app-text">{modal.event.lane ?? 'Not reported'}{modal.event.expected_lane ? ` · expected ${modal.event.expected_lane}` : ''}</dd></div><div><dt className="text-app-muted">Direction</dt><dd className="mt-1 text-app-text">{modal.event.direction ?? 'Not reported'}{modal.event.expected_direction ? ` · expected ${modal.event.expected_direction}` : ''}</dd></div><div><dt className="text-app-muted">Severity / status</dt><dd className="mt-1 text-app-text">{modal.event.severity} · {modal.event.source_mode === 'SIMULATION' ? 'DEMO ONLY' : 'OBSERVED ONLY'}</dd></div><div className="col-span-2"><dt className="text-app-muted">Time and location</dt><dd className="mt-1 text-app-text">{formatDateTime(modal.event.timestamp)} · {modal.event.location ?? 'Not available'} · {modal.event.intersection ?? 'Intersection not available'}</dd></div><div className="col-span-2"><dt className="text-app-muted">Available evidence</dt><dd className="mt-1 text-app-text">{modal.event.evidence_reference ?? 'No evidence frame captured for this record.'}</dd></div></dl></div>{modal.kind === 'evidence' ? <div className="mt-4 flex gap-2 rounded-lg border border-amber-300/20 bg-amber-500/10 p-3 text-[9px] text-app-text"><AlertTriangle size={14} className="shrink-0" /><p>No evidence frame was captured for this rule event, so no image is shown. The application will not substitute a synthetic or unrelated frame.</p></div> : modal.kind === 'challan' ? <div className="mt-4 rounded-lg border border-rose-400/20 bg-rose-500/10 p-3 text-[9px] text-app-text"><p className="font-bold">ACADEMIC DEMONSTRATION ONLY &#8212; NOT A LEGAL FINE.</p><p className="mt-1">This preview does not issue a fine, create a legal record, or request payment. {modal.event.violation_type === 'RED_LIGHT' ? 'This red-light entry is record-only; no vehicle crossed the signal.' : 'Any displayed behavior is generated by the deterministic traffic simulation.'}</p></div> : <div className="mt-4 rounded-lg border border-amber-300/20 bg-amber-500/10 p-3 text-[9px] text-app-text"><p className="font-bold">OBSERVED ONLY · NOT AN ENFORCEMENT NOTICE</p><p className="mt-1">This rule observation uses the selected camera profile and tracked image motion. It is not a legal determination; registration plates and geographic camera calibration are not available.</p></div>}<button type="button" className={`${buttonClass} mt-4 w-full`} onClick={() => setModal(null)}>{modal.kind === 'challan' ? 'Close demo preview' : 'Close details'}</button></section></div>}
  </PageContainer>
}
