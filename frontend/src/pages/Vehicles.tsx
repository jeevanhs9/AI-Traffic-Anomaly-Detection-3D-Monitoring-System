import { useMemo, useState } from 'react'
import { CarFront, MapPin, Search, Siren } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Badge, EmptyState, MetricTile, Panel, buttonClass, inputClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import { formatDateTime } from '../utils/format'
import type { TrackedVehicleUpdate } from '../types'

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
}

function isAmbulance(vehicle: VehicleRow) { return vehicle.emergency || vehicle.vehicle_type.toLowerCase().includes('ambulance') }

function localIntersection(vehicle: { latitude: number | null; longitude: number | null; currentWaypoint?: string }, intersections: Array<{ id: string; point: { latitude: number; longitude: number } }>): string | null {
  const waypointIndex = intersections.findIndex((intersection) => intersection.id === vehicle.currentWaypoint)
  if (waypointIndex >= 0) return `INTERSECTION ${String(waypointIndex + 1).padStart(2, '0')}`
  if (vehicle.latitude === null || vehicle.longitude === null || !intersections.length) return null
  const nearestIndex = intersections.reduce((bestIndex, intersection, index) => {
    const latitudeScale = 111_000
    const longitudeScale = latitudeScale * Math.cos(vehicle.latitude! * Math.PI / 180)
    const distance = Math.hypot(
      (intersection.point.latitude - vehicle.latitude!) * latitudeScale,
      (intersection.point.longitude - vehicle.longitude!) * longitudeScale,
    )
    const best = intersections[bestIndex]
    const bestDistance = Math.hypot(
      (best.point.latitude - vehicle.latitude!) * latitudeScale,
      (best.point.longitude - vehicle.longitude!) * longitudeScale,
    )
    return distance < bestDistance ? index : bestIndex
  }, 0)
  return `NEAREST · INTERSECTION ${String(nearestIndex + 1).padStart(2, '0')}`
}

export function Vehicles() {
  const { data, sourceMode, setSourceMode, backendConnected, systemStatus, simulation } = useTraffic()
  const [params] = useSearchParams()
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [selectedTrackId, setSelectedTrackId] = useState<number | null>(() => Number(params.get('track') ?? params.get('vehicle')) || null)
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
  }))
  const liveVehicles: VehicleRow[] = data.trackedVehicles.map((vehicle) => ({
    ...vehicle,
    state: vehicle.speed === null ? null : vehicle.speed <= 0 ? 'STOPPED' : 'MOVING',
    waitingSeconds: null,
    roadId: null,
    route: [],
    destination: null,
    currentIntersection: null,
    distanceTravelledMeters: null,
    emergency: false,
    simulated: false,
  }))
  const current = sourceMode === 'SIMULATION' ? localVehicles : liveVehicles
  const moving = current.filter((vehicle) => vehicle.state === 'MOVING' || vehicle.state === 'TURNING' || (vehicle.state === null && vehicle.speed !== null && vehicle.speed > 0)).length
  const stopped = current.filter((vehicle) => vehicle.state === 'STOPPED' || vehicle.state === 'QUEUED' || (vehicle.state === null && vehicle.speed === 0)).length
  const queued = sourceMode === 'SIMULATION' ? simulation.snapshot.queuedVehicles : null
  const emergency = current.filter(isAmbulance).length
  const selected = current.find((vehicle) => vehicle.track_id === selectedTrackId) ?? null
  const types = ['ALL', ...new Set(current.map((vehicle) => vehicle.vehicle_type.toUpperCase()))]
  const visible = useMemo(() => current.filter((vehicle) => {
    const matchesType = typeFilter === 'ALL' || vehicle.vehicle_type.toUpperCase() === typeFilter
    const matchesSearch = `${vehicle.vehicle_type} ${vehicle.track_id} ${vehicle.direction ?? ''} ${vehicle.lane ?? ''} ${vehicle.roadId ?? ''}`.toLowerCase().includes(search.toLowerCase())
    return matchesType && matchesSearch
  }), [current, search, typeFilter])
  const sourceLabel = sourceMode === 'SIMULATION' ? 'SIMULATION DATA' : !systemStatus ? 'CONNECTING' : backendConnected ? 'LIVE DATA' : 'BACKEND OFFLINE'

  return <PageContainer eyebrow="Fleet monitor" title="Tracked vehicles" description={sourceMode === 'SIMULATION' ? 'Current vehicle state from the shared local traffic simulation.' : 'Latest tracked observations received from the live backend stream.'}
    actions={<Badge tone={sourceMode === 'SIMULATION' ? 'simulation' : backendConnected ? 'good' : 'warn'}>{sourceLabel}</Badge>}>
    {sourceMode === 'SIMULATION' && <div className="rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-[9px] font-semibold tracking-wide text-amber-100">SIMULATION DATA · These vehicles are generated by the local traffic engine, not camera measurements.</div>}
    {sourceMode === 'LIVE_VIDEO' && systemStatus && !backendConnected && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-300/20 bg-rose-300/[0.06] px-3 py-2 text-[9px] text-rose-100"><span>BACKEND OFFLINE · Live track observations are unavailable.</span><button onClick={() => setSourceMode('SIMULATION')} className="font-bold underline">Switch to Simulation</button></div>}
    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      <MetricTile label="Current tracks" value={current.length} unit={sourceMode === 'SIMULATION' ? 'active simulated' : 'latest backend frame'} icon={CarFront} />
      <MetricTile label="Moving" value={moving} unit="engine state / reported speed" icon={CarFront} tone="text-accent" />
      <MetricTile label="Stopped" value={stopped} unit="stopped or queued" icon={CarFront} tone="text-amber-200" />
      <MetricTile label="Queued" value={queued ?? '—'} unit={queued === null ? 'not reported by live API' : 'simulated queue'} icon={CarFront} tone="text-app-muted" />
      <MetricTile label="Ambulance tracks" value={emergency} unit={sourceMode === 'SIMULATION' ? 'active simulation' : 'latest frame'} icon={Siren} tone="text-rose-300" />
    </section>

    <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,.7fr)]">
      <Panel title="Current vehicle registry" subtitle={`${visible.length} of ${current.length} vehicles in the selected source`} actions={<div className="flex gap-2"><label className="relative"><Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-app-muted" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search" aria-label="Search vehicles" className={`${inputClass} w-32 pl-7`} /></label><select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} aria-label="Filter vehicle type" className={`${inputClass} max-w-36`}>{types.map((type) => <option key={type} value={type}>{type === 'ALL' ? 'All types' : type}</option>)}</select></div>}>
        {visible.length ? <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left"><thead><tr className="border-b border-app-line text-[8px] font-bold uppercase tracking-wider text-app-muted">{['Vehicle', 'Speed', 'Lane / road', 'Status', 'Intersection', 'Waiting', 'Emergency', 'Last observed'].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody>{visible.map((vehicle) => <tr key={`${vehicle.track_id}:${vehicle.timestamp}`} onClick={() => setSelectedTrackId(vehicle.track_id)} className={`cursor-pointer border-b border-app-line/70 hover:bg-white/[0.025] ${selectedTrackId === vehicle.track_id ? 'bg-accent/[0.055]' : ''}`}>
          <td className="px-4 py-3"><p className="text-[10px] font-semibold text-app-text">{vehicle.vehicle_type.toUpperCase()} #{vehicle.track_id}</p><span className="mt-1 inline-block text-[7px] font-bold tracking-wider text-app-muted">{vehicle.simulated ? 'SIMULATED VEHICLE' : 'LIVE TRACK'}</span></td>
          <td className="px-4 py-3 text-[9px] text-app-text">{vehicle.speed !== null ? `${vehicle.speed.toFixed(1)} ${vehicle.speed_unit}` : 'Not reported'}</td>
          <td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.lane ? `Lane ${vehicle.lane}` : '—'}{vehicle.roadId ? ` · ${vehicle.roadId}` : ''}</td><td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.state ?? 'Unknown'}</td><td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.currentIntersection ?? 'Not reported'}</td><td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.waitingSeconds === null ? 'Not reported' : `${vehicle.waitingSeconds.toFixed(1)} s`}</td><td className="px-4 py-3 text-[9px] text-app-muted">{vehicle.emergency ? 'ACTIVE' : 'No'}</td><td className="whitespace-nowrap px-4 py-3 text-[8px] text-app-muted">{formatDateTime(vehicle.timestamp)}</td>
        </tr>)}</tbody></table></div> : <EmptyState title={current.length ? 'No tracks match these filters' : sourceMode === 'SIMULATION' ? 'Initializing simulation vehicles' : !systemStatus ? 'Connecting to backend' : 'No live track observations'} detail={current.length ? 'Change the search or vehicle type filter.' : sourceMode === 'SIMULATION' ? 'The shared simulation state will populate as it advances.' : !systemStatus ? 'Checking API health and loading the camera stream.' : backendConnected ? 'Start video detection to publish tracked vehicles.' : 'Connect the backend or switch to Simulation to inspect vehicle telemetry.'} />}
      </Panel>

      <div className="space-y-4">
        <Panel title="Vehicle detail" subtitle={selected ? `${selected.simulated ? 'Simulated vehicle' : 'Live track'} · #${selected.track_id}` : 'Select a current vehicle to inspect it.'}>
          {selected ? <div className="space-y-3 p-4">
            <div className="flex items-center justify-between"><span className="text-sm font-bold text-app-text">{selected.vehicle_type.toUpperCase()} #{selected.track_id}</span><Badge tone={selected.state === 'STOPPED' || selected.state === 'QUEUED' ? 'warn' : 'good'}>{selected.state ?? (selected.speed === null ? 'State unknown' : selected.speed === 0 ? 'Stopped' : 'Moving')}</Badge></div>
            <dl className="grid grid-cols-2 gap-3 text-[9px]"><div><dt className="text-app-muted">Vehicle ID</dt><dd className="mt-1 font-semibold text-app-text">{selected.track_id}</dd></div><div><dt className="text-app-muted">Type</dt><dd className="mt-1 font-semibold text-app-text">{selected.vehicle_type}</dd></div><div><dt className="text-app-muted">Speed</dt><dd className="mt-1 font-semibold text-app-text">{selected.speed !== null ? `${selected.speed.toFixed(1)} ${selected.speed_unit}` : 'Not reported'}</dd></div><div><dt className="text-app-muted">Lane</dt><dd className="mt-1 font-semibold text-app-text">{selected.lane ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Status</dt><dd className="mt-1 font-semibold text-app-text">{selected.state ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Waiting time</dt><dd className="mt-1 font-semibold text-app-text">{selected.waitingSeconds === null ? 'Not reported' : `${selected.waitingSeconds.toFixed(1)} s`}</dd></div><div><dt className="text-app-muted">Distance travelled</dt><dd className="mt-1 font-semibold text-app-text">{selected.distanceTravelledMeters === null ? 'Not reported' : `${selected.distanceTravelledMeters.toFixed(0)} m · simulated`}</dd></div><div><dt className="text-app-muted">Current / nearest intersection</dt><dd className="mt-1 font-semibold text-app-text">{selected.currentIntersection ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Destination</dt><dd className="mt-1 font-semibold text-app-text">{selected.destination ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">Emergency status</dt><dd className="mt-1 font-semibold text-app-text">{selected.emergency ? `SIMULATED · ${simulation.snapshot.emergencyStatus}` : 'Not an emergency vehicle'}</dd></div><div className="col-span-2"><dt className="text-app-muted">Route</dt><dd className="mt-1 font-semibold text-app-text">{selected.route.length ? selected.route.join(' → ') : 'Not reported'}</dd></div></dl>
            {selected.latitude !== null && selected.longitude !== null && <p className="flex items-center gap-1 text-[9px] text-app-muted"><MapPin size={11} />{selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}</p>}
            <Link to={selected.simulated ? `/map?vehicle=${selected.track_id}` : `/map?vehicle=${selected.track_id}`} className={buttonClass}>Follow vehicle on map <MapPin size={12} /></Link>
          </div> : <EmptyState title="No vehicle selected" detail="Select a row to inspect its actual telemetry and follow it on the map." />}
        </Panel>
        {sourceMode === 'LIVE_VIDEO' && <Panel title="Stored vehicle registry" subtitle="Persisted identity records; position and speed are not live in this table.">
          <div className="max-h-56 divide-y divide-app-line overflow-auto">{data.registeredVehicles.slice(0, 12).map((vehicle) => <div key={vehicle.id} className="flex items-center justify-between gap-3 px-4 py-2.5"><div><p className="text-[9px] font-semibold text-app-text">{vehicle.vehicle_type.toUpperCase()} · tracker #{vehicle.tracker_id}</p><p className="mt-1 text-[8px] text-app-muted">First seen {formatDateTime(vehicle.first_seen)}</p></div><span className="text-right text-[8px] text-app-muted">Last seen<br />{formatDateTime(vehicle.last_seen)}</span></div>)}{!data.registeredVehicles.length && <div className="px-4 py-5 text-center text-[9px] text-app-muted">No stored vehicle identities for this camera.</div>}</div>
        </Panel>}
      </div>
    </div>
  </PageContainer>
}
