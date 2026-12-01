import { lazy, Suspense } from 'react'
import { Activity, ArrowRight, Clock3, MapPin, Siren, TriangleAlert } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Badge, EmptyState, MetricTile, Panel, buttonClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import { formatDateTime } from '../utils/format'
import type { Anomaly } from '../types'

const TrafficMap3D = lazy(() => import('../components/map/TrafficMap3D').then((module) => ({ default: module.TrafficMap3D })))

function nearestIntersectionLabel(vehicle: { latitude: number; longitude: number } | null, intersections: Array<{ point: { latitude: number; longitude: number } }>): string {
  if (!vehicle || !intersections.length) return 'Not reported'
  const latitudeScale = 111_000
  const longitudeScale = latitudeScale * Math.cos(vehicle.latitude * Math.PI / 180)
  const nearestIndex = intersections.reduce((bestIndex, intersection, index) => {
    const distance = Math.hypot(
      (intersection.point.latitude - vehicle.latitude) * latitudeScale,
      (intersection.point.longitude - vehicle.longitude) * longitudeScale,
    )
    const best = intersections[bestIndex]
    const bestDistance = Math.hypot(
      (best.point.latitude - vehicle.latitude) * latitudeScale,
      (best.point.longitude - vehicle.longitude) * longitudeScale,
    )
    return distance < bestDistance ? index : bestIndex
  }, 0)
  return `NEAREST · INTERSECTION ${String(nearestIndex + 1).padStart(2, '0')}`
}

export function Emergency() {
  const { data, sourceMode, setSourceMode, backendConnected, systemStatus } = useTraffic()
  const navigate = useNavigate()
  const ambulances = data.trackedVehicles.filter((vehicle) => vehicle.vehicle_type.toLowerCase().includes('ambulance'))
  const viewIncident = (event: Anomaly) => {
    data.setSelectedCameraId(event.camera_id)
    navigate(`/monitor?camera=${event.camera_id}&anomaly=${encodeURIComponent(String(event.id))}`)
  }
  if (sourceMode === 'SIMULATION') return <SimulationEmergency />
  return <PageContainer eyebrow="Priority response" title="Emergency corridor" description="Ambulance observations and corridor readiness from the currently available traffic feed."
    actions={<Badge tone={ambulances.length ? 'warn' : 'neutral'}>{ambulances.length ? 'Ambulance observed' : !systemStatus ? 'Connecting' : backendConnected ? 'Corridor standby' : 'Backend offline'}</Badge>}>
    {systemStatus && !backendConnected && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-300/20 bg-rose-300/[0.06] px-3 py-2 text-[9px] text-rose-100"><span>BACKEND OFFLINE · Live ambulance and signal telemetry are unavailable.</span><button className="font-bold underline" onClick={() => setSourceMode('SIMULATION')}>Switch to Simulation</button></div>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <MetricTile label="Ambulance tracks" value={ambulances.length} unit="latest camera frame" icon={Siren} tone="text-rose-300" />
      <MetricTile label="Corridor state" value="—" unit="not reported by API" icon={TriangleAlert} tone="text-amber-200" />
      <MetricTile label="Signal priority" value="—" unit="controller endpoint unavailable" icon={Siren} tone="text-app-muted" />
      <MetricTile label="Traffic stream" value={data.trafficSocketState.toUpperCase()} unit="WebSocket status" icon={MapPin} tone={data.trafficSocketState === 'connected' ? 'text-accent' : 'text-amber-200'} />
    </section>

    <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,.8fr)]">
      <Panel title="Current emergency observations" subtitle="Only ambulance types reported in the latest WebSocket frame are shown here." actions={<Link to="/demo" className={buttonClass}>Open green-corridor demo <ArrowRight size={12} /></Link>}>
        {ambulances.length ? <div className="divide-y divide-app-line">{ambulances.map((vehicle) => <article key={`${vehicle.track_id}:${vehicle.timestamp}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-lg border border-rose-400/20 bg-rose-400/10 text-rose-300"><Siren size={16} /></span><div><p className="text-[10px] font-bold text-app-text">AMBULANCE · TRACK #{vehicle.track_id}</p><p className="mt-1 text-[9px] text-app-muted">Last observed {formatDateTime(vehicle.timestamp)}</p></div></div>
          <div className="flex flex-wrap items-center gap-3 text-[9px] text-app-muted"><span>{vehicle.speed !== null ? `${vehicle.speed} ${vehicle.speed_unit}` : 'Speed not reported'}</span><span>{vehicle.direction ?? 'Direction not reported'}</span><span>{vehicle.latitude !== null && vehicle.longitude !== null ? `${vehicle.latitude.toFixed(4)}, ${vehicle.longitude.toFixed(4)}` : 'Position not reported'}</span>{vehicle.latitude !== null && vehicle.longitude !== null && <Link to={`/map?vehicle=${vehicle.track_id}`} className="font-bold text-accent">FOLLOW</Link>}</div>
        </article>)}</div> : <EmptyState title="No ambulance in the latest frame" detail="The backend currently reports no ambulance vehicle track for this camera. Corridor status cannot be inferred from an empty feed." />}
      </Panel>
      <Panel title="Corridor lifecycle" subtitle="Backend emergency stage events are not currently part of the API/WebSocket contract.">
        <div className="p-4">
          <div className="rounded-lg border border-app-line bg-app-canvas/45 p-3"><p className="text-[10px] font-semibold text-app-text">Emergency stages unavailable</p><p className="mt-1 text-[9px] leading-5 text-app-muted">No priority request, intersection preparation, green phase, or vehicle-passed events are reported, so this panel does not fabricate a timeline.</p></div>
          <div className="mt-3 grid gap-2">{['Ambulance detected', 'Priority request', 'Signal prepared', 'Green corridor active', 'Ambulance passed'].map((stage) => <div key={stage} className="flex items-center gap-2 text-[9px] text-app-muted"><span className="h-1.5 w-1.5 rounded-full bg-slate-600" />{stage}<span className="ml-auto text-[8px] uppercase tracking-wider">not reported</span></div>)}</div>
        </div>
      </Panel>
    </div>

    <Panel title="Traffic context map" subtitle="Map positions appear only when the traffic provider receives geographic coordinates.">
      <div className="relative h-[320px] overflow-hidden rounded-b-xl bg-[#10171e]">
        <Suspense fallback={<div className="h-full animate-pulse bg-app-canvas" aria-label="Loading emergency map" />}>
          <TrafficMap3D cameras={data.cameras} selectedCameraId={data.selectedCameraId} initialAnomalies={data.anomalies} anomaliesLoading={data.anomaliesLoading} currentMetric={data.currentMetric} focusedAnomalyId={null} latestLiveAnomaly={data.latestLiveAnomaly} onViewIncident={viewIncident} sourceMode={sourceMode} compact />
        </Suspense>
      </div>
    </Panel>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/15 bg-accent/[0.04] p-4"><div><p className="text-[10px] font-semibold text-app-text">Local corridor demonstration available</p><p className="mt-1 text-[9px] text-app-muted">The existing interactive demo includes vehicle movement, signal phases, adaptive control, and an emergency green-corridor simulation.</p></div><Link to="/demo" className={buttonClass}>Launch local demo <ArrowRight size={12} /></Link></div>
  </PageContainer>
}

function SimulationEmergency() {
  const { simulation } = useTraffic()
  const snapshot = simulation.snapshot
  const network = simulation.network
  const ambulance = snapshot.vehicles.find((vehicle) => vehicle.id === snapshot.ambulanceId) ?? null
  const active = snapshot.emergencyStatus === 'ACTIVE' || snapshot.emergencyStatus === 'CLEARING'
  const location = ambulance && ambulance.latitude != null && ambulance.longitude != null
    ? `${ambulance.latitude.toFixed(5)}, ${ambulance.longitude.toFixed(5)}`
    : 'Not reported by engine'
  const nextIntersectionNode = ambulance?.routeNodeIds?.slice((ambulance.currentRouteSegment ?? 0) + 1)
    .find((nodeId) => network.intersections.some((intersection) => intersection.id === nodeId))
  const nextIntersectionIndex = nextIntersectionNode
    ? network.intersections.findIndex((intersection) => intersection.id === nextIntersectionNode)
    : -1
  return <PageContainer eyebrow="Priority response" title="Emergency corridor" description="Ambulance position, route, ETA, and priority signal state from the shared local traffic simulation."
    actions={<Badge tone={active ? 'warn' : 'simulation'}>{active ? 'EMERGENCY CORRIDOR ACTIVE' : snapshot.emergencyStatus === 'ARRIVED' ? 'AMBULANCE ARRIVED' : 'NO ACTIVE EMERGENCY'}</Badge>}>
    <div className="rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-[9px] font-semibold text-amber-100">SIMULATION DATA · Ambulance behavior and ETA are model outputs, not real dispatch or travel-time measurements.</div>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <MetricTile label="Emergency status" value={snapshot.emergencyStatus} unit="simulation engine" icon={Siren} tone="text-rose-300" />
      <MetricTile label="Ambulance" value={ambulance ? `#${ambulance.trackId}` : snapshot.ambulanceId ? snapshot.ambulanceId.replace('sim-', '#') : 'Standby'} unit={ambulance?.vehicleType ?? 'none active'} icon={Siren} />
      <MetricTile label="Current speed" value={ambulance?.speed?.toFixed(1) ?? '—'} unit={ambulance?.speedUnit ?? 'simulated km/h'} icon={Activity} tone="text-accent" />
      <MetricTile label="ETA" value={snapshot.ambulanceEtaSeconds ?? '—'} unit="simulated seconds" icon={Clock3} tone="text-amber-200" />
    </section>
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(320px,.8fr)]">
      <Panel title="Active emergency" subtitle={ambulance ? `Simulated vehicle ${ambulance.id} · ${ambulance.vehicleType}` : 'The simulation has no active ambulance route.'} actions={<button className={buttonClass} onClick={() => simulation.setScenario('AMBULANCE')}>{active ? 'TRIGGER ANOTHER DISPATCH' : 'TRIGGER AMBULANCE'} <Siren size={12} /></button>}>
        <div className="space-y-4 p-4">
          {ambulance ? <><dl className="grid grid-cols-2 gap-3 rounded-lg border border-app-line bg-app-canvas/40 p-3 text-[9px] sm:grid-cols-3"><div><dt className="text-app-muted">Vehicle ID</dt><dd className="mt-1 font-semibold text-app-text">{ambulance.id}</dd></div><div><dt className="text-app-muted">Current location</dt><dd className="mt-1 font-semibold text-app-text">{location}</dd></div><div><dt className="text-app-muted">Speed</dt><dd className="mt-1 font-semibold text-app-text">{ambulance.speed?.toFixed(1) ?? '—'} {ambulance.speedUnit}</dd></div><div><dt className="text-app-muted">Destination</dt><dd className="mt-1 font-semibold text-app-text">{snapshot.ambulanceDestination ? `${snapshot.ambulanceDestination.latitude.toFixed(5)}, ${snapshot.ambulanceDestination.longitude.toFixed(5)}` : 'Not reported'}</dd></div><div><dt className="text-app-muted">Nearest intersection</dt><dd className="mt-1 font-semibold text-app-text">{nearestIntersectionLabel(ambulance, network.intersections)}</dd></div><div><dt className="text-app-muted">Next intersection</dt><dd className="mt-1 font-semibold text-app-text">{nextIntersectionIndex >= 0 ? `INTERSECTION ${String(nextIntersectionIndex + 1).padStart(2, '0')}` : ambulance.currentWaypoint ?? 'Not reported'}</dd></div><div><dt className="text-app-muted">ETA</dt><dd className="mt-1 font-semibold text-app-text">{snapshot.ambulanceEtaSeconds ?? 'Not reported'} simulated seconds</dd></div><div><dt className="text-app-muted">Route</dt><dd className="mt-1 font-semibold text-app-text">{ambulance.routeNodeIds?.join(' → ') || 'Not reported'}</dd></div><div><dt className="text-app-muted">Priority status</dt><dd className="mt-1 font-semibold text-app-text">{active ? 'Active' : snapshot.emergencyStatus}</dd></div></dl><Link to={`/map?vehicle=${ambulance.trackId}`} className={buttonClass}>FOLLOW AMBULANCE ON 3D CITY <MapPin size={12} /></Link></> : <div className="rounded-lg border border-app-line bg-app-canvas/40 p-4 text-[9px] leading-5 text-app-muted">No active ambulance. Trigger a dispatch to see a vehicle, route, destination, ETA, and signal corridor generated by the simulation engine.</div>}
        </div>
      </Panel>
      <Panel title="Emergency corridor" subtitle="Priority and prepared states read from current signal controllers.">
        <div className="space-y-2 p-4">{snapshot.corridorIntersectionIds.length ? snapshot.corridorIntersectionIds.map((id, index) => {
          const signal = snapshot.signals.find((item) => item.id === id)
          return <div key={id} className="flex items-center gap-3 rounded-lg border border-app-line bg-app-canvas/40 px-3 py-2.5"><span className={`grid h-6 w-6 place-items-center rounded-full text-[9px] font-bold ${signal?.priority ? 'bg-rose-400/15 text-rose-200' : signal?.prepared ? 'bg-cyan-300/15 text-cyan-200' : 'bg-app-panel text-app-muted'}`}>{index + 1}</span><div className="min-w-0 flex-1"><p className="text-[9px] font-semibold text-app-text">{id}</p><p className="mt-1 text-[8px] text-app-muted">{signal ? `${signal.activeGroup} ${signal.stage} · ${signal.countdown}s` : 'Signal state unavailable'}</p></div><Badge tone={signal?.priority ? 'warn' : signal?.prepared ? 'simulation' : 'neutral'}>{signal?.priority ? 'PRIORITY' : signal?.prepared ? 'PREPARED' : 'NOT ON ROUTE'}</Badge></div>
        }) : <div className="rounded-lg border border-app-line bg-app-canvas/40 p-4 text-[9px] text-app-muted">Corridor is inactive. The engine will expose route intersections when an ambulance is dispatched.</div>}{snapshot.ambulanceDestination && <div className="rounded-lg border border-rose-300/20 bg-rose-300/[0.05] p-3 text-[9px] text-rose-100">Simulated hospital destination · {snapshot.ambulanceDestination.latitude.toFixed(5)}, {snapshot.ambulanceDestination.longitude.toFixed(5)}</div>}</div>
      </Panel>
    </div>
    <Panel title="Simulation context" subtitle="This page shares its engine, vehicles and signals with the Command Center and 3D City."><div className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="text-[9px] text-app-muted">Scenario: <strong className="text-app-text">{snapshot.activeScenario}</strong> · active vehicles: <strong className="text-app-text">{snapshot.totalVehicles}</strong> · signal controllers: <strong className="text-app-text">{snapshot.signals.length}</strong></div><Link to="/map" className={buttonClass}>Open 3D City <ArrowRight size={12} /></Link></div></Panel>
  </PageContainer>
}
