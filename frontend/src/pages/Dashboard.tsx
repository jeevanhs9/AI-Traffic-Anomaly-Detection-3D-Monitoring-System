import { ArrowRight, CarFront, Gauge, RadioTower, ShieldAlert, Siren, Waves } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { AnomalyPanel } from '../components/AnomalyPanel'
import { HistoryChart } from '../components/HistoryChart'
import { Badge, EmptyState, MetricTile, Panel, buttonClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import { formatDateTime } from '../utils/format'
import type { Anomaly } from '../types'

export function Dashboard() {
  const { data, sourceMode, setSourceMode, systemStatus, backendConnected, simulation } = useTraffic()
  const navigate = useNavigate()
  const snapshot = simulation.snapshot
  const metric = data.currentMetric
  const activeAnomalies = data.anomalies.filter((event) => event.status?.toUpperCase() !== 'RESOLVED').length
  const sourceName = sourceMode === 'SIMULATION' ? 'SIMULATION DATA' : !systemStatus ? 'CONNECTING' : backendConnected ? 'LIVE DATA' : 'BACKEND OFFLINE'
  const flow = sourceMode === 'SIMULATION' ? snapshot.flowRatePerMinute : metric?.flow_rate
  const vehicles = sourceMode === 'SIMULATION' ? snapshot.totalVehicles : metric?.vehicle_count
  const speed = sourceMode === 'SIMULATION' ? snapshot.averageSpeedKmh : metric?.average_speed
  const density = sourceMode === 'SIMULATION' ? snapshot.density : metric?.density
  const stopped = sourceMode === 'SIMULATION' ? snapshot.waitingVehicles : metric?.stopped_vehicle_count
  const history = sourceMode === 'SIMULATION' ? simulation.history : data.history
  const topRoads = Object.entries(snapshot.roadMetrics).sort(([, left], [, right]) => right.queue - left.queue || right.vehicleCount - left.vehicleCount).slice(0, 5)

  const goToAnomaly = (event: Anomaly) => navigate('/anomalies?id=' + encodeURIComponent(String(event.id)))
  return <PageContainer className="dashboard-page space-y-6" eyebrow="Traffic operations · Bengaluru" title="Command center" description="Shared traffic status for the selected live or simulation source."
    actions={<><Badge tone={sourceMode === 'SIMULATION' ? 'simulation' : backendConnected ? 'good' : 'warn'}>{sourceName}</Badge><button className={buttonClass} onClick={simulation.startDemo}>START DEMO</button><Link className={buttonClass} to={sourceMode === 'SIMULATION' ? '/map' : '/monitor'}>{sourceMode === 'SIMULATION' ? 'Open 3D City' : 'Open Live Traffic'} <ArrowRight size={13} /></Link></>}>
    {sourceMode === 'SIMULATION' ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.07] px-4 py-3 text-[10px] text-amber-100"><span><strong>SIMULATION DATA</strong> · Values come from the shared local engine, not real-world measurements. Scenario: {snapshot.activeScenario} · {simulation.running ? 'RUNNING' : 'PAUSED'}.</span><button className={buttonClass} onClick={() => simulation.reset()}>RESET DEMO</button></div> : <>
      {!backendConnected && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300/20 bg-rose-300/[0.06] px-4 py-3 text-[10px] text-rose-100"><span><strong className="mr-2">BACKEND OFFLINE</strong>{data.error ?? 'Live data is unavailable. Start the backend or use the local simulation.'}</span><div className="flex gap-2"><button className={buttonClass} onClick={data.refresh}>Retry connection</button><button className={buttonClass} onClick={() => setSourceMode('SIMULATION')}>Switch to Simulation</button></div></div>}
      {data.error && backendConnected && <div role="alert" className="rounded-xl border border-amber-300/20 bg-amber-300/[0.06] px-4 py-3 text-[10px] text-amber-100">Live observation stream unavailable · {data.error}<button className="ml-3 font-bold underline" onClick={data.refresh}>Retry</button></div>}
    </>}

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Traffic overview">
      <MetricTile label="Vehicles" value={vehicles ?? '—'} unit={sourceMode === 'SIMULATION' ? 'active simulated' : 'latest backend metric'} icon={CarFront} />
      <MetricTile label="Average speed" value={speed === null || speed === undefined ? '—' : Number(speed).toFixed(1)} unit={sourceMode === 'SIMULATION' ? 'simulated km/h' : metric?.speed_unit ?? 'not reported'} icon={Gauge} tone="text-accent-blue" />
      <MetricTile label="Traffic density" value={density === null || density === undefined ? '—' : `${(density * 100).toFixed(0)}%`} unit={sourceMode === 'SIMULATION' ? snapshot.densityLevel : metric?.congestion_level ?? 'not reported'} icon={Waves} tone="text-signal-yellow" />
      <MetricTile label="Traffic flow" value={flow ?? '—'} unit={sourceMode === 'SIMULATION' ? 'crossings / minute' : 'vehicles / minute'} icon={RadioTower} />
      <MetricTile label="Stopped / queued" value={stopped ?? '—'} unit={sourceMode === 'SIMULATION' ? 'actual engine state' : 'backend reported'} icon={CarFront} tone="text-amber-200" />
      <MetricTile label="Anomalies" value={sourceMode === 'SIMULATION' ? 'Not generated' : data.anomalies.length ? activeAnomalies : '—'} unit={sourceMode === 'SIMULATION' ? 'scenario events are not AI anomalies' : 'backend events'} icon={ShieldAlert} tone="text-rose-300" />
      <MetricTile label="Active emergency" value={sourceMode === 'SIMULATION' ? snapshot.emergencyStatus : data.trackedVehicles.filter((vehicle) => vehicle.vehicle_type.toLowerCase().includes('ambulance')).length} unit={sourceMode === 'SIMULATION' ? snapshot.ambulanceId ? `ambulance ${snapshot.ambulanceId}` : 'simulation state' : 'ambulance tracks'} icon={Siren} tone="text-rose-300" />
      <MetricTile label="Signal controllers" value={sourceMode === 'SIMULATION' ? snapshot.signals.length : '—'} unit={sourceMode === 'SIMULATION' ? `${snapshot.signalMode} · shared engine` : 'not exposed by live API'} icon={RadioTower} tone="text-accent" />
    </section>

    <section className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,.8fr)]">
      <Panel title={sourceMode === 'SIMULATION' ? 'Shared simulation network' : 'Live traffic network'} subtitle={sourceMode === 'SIMULATION' ? `Scenario ${snapshot.activeScenario} · ${snapshot.signals.length} active intersections · ${snapshot.vehiclesSpawned} spawned · ${snapshot.vehiclesCompleted} completed` : data.selectedCamera ? `${data.selectedCamera.name}${data.selectedCamera.location ? ` · ${data.selectedCamera.location}` : ''}` : 'Current backend camera observations'} actions={<Link className="text-[9px] font-bold text-accent" to={sourceMode === 'SIMULATION' ? '/map' : '/monitor'}>{sourceMode === 'SIMULATION' ? 'OPEN 3D CITY' : 'OPEN LIVE VIDEO'} <ArrowRight size={11} className="inline" /></Link>}>
        {sourceMode === 'SIMULATION' ? <div className="grid gap-3 p-4 sm:grid-cols-2">{snapshot.signals.map((signal, index) => <Link key={signal.id} to={`/map?intersection=${index}`} className="rounded-lg border border-app-line bg-app-canvas/40 p-3 transition hover:border-accent/30"><div className="flex items-center justify-between"><p className="text-[9px] font-bold text-app-text">{signal.id}</p><Badge tone={signal.priority ? 'warn' : 'simulation'}>{signal.priority ? 'PRIORITY' : `${signal.countdown}s`}</Badge></div><p className="mt-2 text-[9px] text-app-muted">{signal.activeGroup} {signal.stage} · queue {signal.queue} · {signal.signalMode}</p></Link>)}{!snapshot.signals.length && <EmptyState title="Initializing signal state" detail="The local simulation is preparing its intersection controllers." />}<div className="sm:col-span-2"><p className="mb-2 text-[8px] font-bold uppercase tracking-wider text-app-muted">Most congested roads by queue</p>{topRoads.length ? <div className="grid gap-2 sm:grid-cols-2">{topRoads.map(([id, road]) => <div key={id} className="flex items-center justify-between rounded-lg border border-app-line px-3 py-2 text-[8px]"><span className="truncate text-app-text">{id}</span><span className="ml-3 text-app-muted">queue {road.queue} · {road.vehicleCount} vehicles</span></div>)}</div> : <p className="text-[9px] text-app-muted">No road metrics reported.</p>}</div></div> : metric ? <div className="p-4 text-[9px] text-app-muted">Latest metric: {formatDateTime(metric.timestamp)} · {metric.vehicle_count} vehicles · density {(metric.density * 100).toFixed(0)}% · congestion {metric.congestion_level}. Camera image coordinates are not drawn as geographic positions without calibration.</div> : <EmptyState title="No live metric yet" detail={backendConnected ? 'Start camera detection to publish observations.' : 'The backend is offline. Use Start Demo to load the local simulation.'} />}
      </Panel>
      <Panel title="Traffic trend" subtitle={sourceMode === 'SIMULATION' ? `${simulation.history.length} samples · simulation seconds ${snapshot.simulatedSeconds.toFixed(0)}` : `${data.history.length} backend samples`}><HistoryChart history={history} /></Panel>
    </section>

    <section className="grid min-w-0 gap-4 xl:grid-cols-2">
          <Panel title={sourceMode === 'SIMULATION' ? 'Simulation event timeline' : 'Recent anomaly events'} subtitle={sourceMode === 'SIMULATION' ? 'Engine scenario events · not AI detections' : 'Backend anomaly records · newest first'}>
        {sourceMode === 'SIMULATION' ? <div className="divide-y divide-app-line">{snapshot.events.slice(0, 8).map((event) => <div key={event.id} className="flex items-start gap-3 px-4 py-3"><span className={`mt-1.5 h-2 w-2 rounded-full ${event.kind === 'priority' ? 'bg-rose-400' : event.kind === 'warning' ? 'bg-amber-300' : 'bg-sky-300'}`} /><div className="min-w-0 flex-1"><p className="text-[9px] font-semibold text-app-text">{event.message}</p><p className="mt-1 text-[8px] uppercase text-app-muted">SIMULATED {event.kind} · {formatDateTime(event.timestamp)}</p></div></div>)}{!snapshot.events.length && <EmptyState title="No simulation events yet" detail="Events appear when a scenario or controller action emits them." />}</div> : <><AnomalyPanel anomalies={data.anomalies.slice(0, 5)} onSelect={goToAnomaly} />{!data.anomalies.length && <EmptyState title="No backend anomaly events" detail="Events will appear here when reported by the anomaly engine." />}{data.anomalies.length > 0 && <div className="border-t border-app-line px-4 py-3"><button className="text-[10px] font-bold text-accent" onClick={() => navigate('/anomalies')}>Review event history <ArrowRight size={12} /></button></div>}</>}
      </Panel>
      <Panel title="System health" subtitle="Status based on backend health and local simulation state.">
        <div className="divide-y divide-app-line px-4 text-[9px]">
          <HealthRow label="Traffic API" value={sourceMode === 'SIMULATION' ? 'NOT REQUIRED' : systemStatus?.api === 'ok' ? 'ONLINE' : systemStatus ? 'OFFLINE' : 'UNKNOWN'} good={sourceMode === 'LIVE_VIDEO' && systemStatus?.api === 'ok'} />
          <HealthRow label="Database" value={sourceMode === 'SIMULATION' ? 'NOT REQUIRED' : systemStatus?.database.status?.toUpperCase() ?? 'UNKNOWN'} good={sourceMode === 'LIVE_VIDEO' && systemStatus?.database.status === 'ok'} />
          <HealthRow label="AI detection" value={sourceMode === 'SIMULATION' ? 'NOT REQUIRED' : systemStatus ? systemStatus.api === 'ok' ? 'NOT REPORTED' : 'BACKEND OFFLINE' : 'UNKNOWN'} good={false} />
          <HealthRow label="Simulation engine" value={sourceMode === 'SIMULATION' ? simulation.running ? 'RUNNING' : 'PAUSED' : 'READY'} good={sourceMode === 'SIMULATION'} />
          <HealthRow label="3D City" value="AVAILABLE" good={false} />
        </div>
        <div className="flex flex-wrap gap-2 border-t border-app-line p-4"><Link className={buttonClass} to="/vehicles">Vehicles</Link><Link className={buttonClass} to="/signals">Signals</Link><Link className={buttonClass} to="/analytics">Analytics</Link><Link className={buttonClass} to="/anomalies">Events</Link><Link className={buttonClass} to="/emergency">Emergency</Link></div>
      </Panel>
    </section>
    {sourceMode === 'LIVE_VIDEO' && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-app-line pt-4 text-[10px] text-app-muted"><span>Live API signal phase, queue length and waiting time are not reported.</span><span>Latest metric: {formatDateTime(metric?.timestamp)}</span></div>}
  </PageContainer>
}

function HealthRow({ label, value, good }: { label: string; value: string; good: boolean }) {
  return <div className="flex items-center justify-between py-3"><span className="text-app-muted">{label}</span><span className={`font-bold ${good ? 'text-emerald-300' : value === 'OFFLINE' ? 'text-rose-300' : 'text-app-muted'}`}>{value}</span></div>
}
