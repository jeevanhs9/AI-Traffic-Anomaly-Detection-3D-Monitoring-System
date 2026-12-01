import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, MapPin, Search, Video } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Badge, EmptyState, Panel, SeverityBadge, buttonClass, inputClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import { api } from '../services/api'
import { formatDateTime, formatLocation } from '../utils/format'
import type { Anomaly, VehicleTrackRecord } from '../types'

const filters = ['ALL', 'SUDDEN_STOP', 'WRONG_WAY', 'SPEED', 'CONGESTION', 'TRAFFIC_SURGE']

export function Anomalies() {
  const { data, sourceMode, simulation, setSourceMode, backendConnected, systemStatus } = useTraffic()
  const [params, setParams] = useSearchParams()
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [severityFilter, setSeverityFilter] = useState('ALL')
  const [search, setSearch] = useState('')
  const [trajectory, setTrajectory] = useState<VehicleTrackRecord[]>([])
  const [trajectoryError, setTrajectoryError] = useState<string | null>(null)
  const requestedId = params.get('id')
  const selected = data.anomalies.find((event) => String(event.id) === requestedId) ?? null

  const visible = useMemo(() => data.anomalies.filter((event) => {
    const type = event.type.toUpperCase().replaceAll('_', '')
    const filter = typeFilter.toUpperCase().replaceAll('_', '')
    const matchesType = typeFilter === 'ALL' || type.includes(filter)
    const matchesSeverity = severityFilter === 'ALL' || event.severity.toUpperCase() === severityFilter
    const text = `${event.type} ${event.description} ${event.status ?? ''} ${formatLocation(event.latitude, event.longitude, event.image_location)}`.toLowerCase()
    return matchesType && matchesSeverity && text.includes(search.toLowerCase())
  }), [data.anomalies, search, severityFilter, typeFilter])

  useEffect(() => {
    if (sourceMode === 'SIMULATION') { setTrajectory([]); setTrajectoryError(null); return }
    if (!selected?.vehicle_id) { setTrajectory([]); setTrajectoryError(null); return }
    const controller = new AbortController()
    setTrajectory([])
    setTrajectoryError(null)
    api.vehicleTracks(selected.vehicle_id, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) setTrajectory(rows) })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setTrajectoryError(reason instanceof Error ? reason.message : 'Trajectory is unavailable.') })
    return () => controller.abort()
  }, [selected?.id, selected?.vehicle_id])

  if (sourceMode === 'SIMULATION') return <SimulationEventsPage events={simulation.snapshot.events} />

  const select = (event: Anomaly | null) => {
    if (!event) { const next = new URLSearchParams(params); next.delete('id'); setParams(next, { replace: true }); return }
    setParams({ id: String(event.id) }, { replace: true })
  }

  return <PageContainer eyebrow="AI event desk" title="Anomaly management" description="Review the events reported by the backend anomaly engine. Events are not manually generated in this view."
    actions={<><Badge tone={backendConnected ? 'good' : 'warn'}>{!systemStatus ? 'CONNECTING' : backendConnected ? 'LIVE DATA' : 'BACKEND OFFLINE'}</Badge><Badge>{data.anomalies.length} loaded</Badge></>}>
    {systemStatus && !backendConnected && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-300/20 bg-rose-300/[0.06] px-3 py-2 text-[9px] text-rose-100"><span>BACKEND OFFLINE · Live anomaly records are unavailable.</span><button className="font-bold underline" onClick={() => setSourceMode('SIMULATION')}>Switch to Simulation</button></div>}
    <Panel title="Filters" subtitle="Filter the stored and live anomaly records.">
      <div className="flex flex-wrap items-center gap-2 p-4">
        {filters.map((filter) => <button key={filter} onClick={() => setTypeFilter(filter)} aria-pressed={typeFilter === filter} className={`rounded-md border px-2.5 py-1.5 text-[8px] font-bold tracking-wide transition ${typeFilter === filter ? 'border-accent/40 bg-accent/10 text-accent' : 'border-app-line bg-app-panel text-app-muted hover:text-app-text'}`}>{filter.replaceAll('_', ' ')}</button>)}
        <label className="relative ml-auto"><Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-app-muted" /><input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search anomaly records" placeholder="Search events" className={`${inputClass} pl-8`} /></label>
        <select value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)} aria-label="Filter by severity" className={inputClass}><option value="ALL">All severities</option>{['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((value) => <option key={value}>{value}</option>)}</select>
      </div>
    </Panel>

    <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,.8fr)]">
      <Panel title="Event log" subtitle={`Showing ${visible.length} of ${data.anomalies.length} records`}>
        {visible.length ? <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead><tr className="border-b border-app-line text-[8px] font-bold uppercase tracking-[0.13em] text-app-muted">{['ID / type', 'Vehicle', 'Location', 'Severity', 'Time', 'Status'].map((name) => <th key={name} className="px-4 py-3">{name}</th>)}</tr></thead>
            <tbody>{visible.map((event) => <tr key={event.id} onClick={() => select(event)} className={`cursor-pointer border-b border-app-line/70 transition hover:bg-white/[0.025] ${requestedId === String(event.id) ? 'bg-accent/[0.055]' : ''}`}>
              <td className="px-4 py-3"><p className="text-[10px] font-semibold text-app-text">{event.type.replaceAll('_', ' ')}</p><p className="mt-1 text-[8px] text-app-muted">#{event.id}</p></td>
              <td className="px-4 py-3 text-[9px] text-app-muted">{event.vehicle_id ? `Vehicle ${event.vehicle_id}` : event.affected_vehicle_ids?.length ? `${event.affected_vehicle_ids.length} affected` : '—'}</td>
              <td className="max-w-[180px] truncate px-4 py-3 text-[9px] text-app-muted">{formatLocation(event.latitude, event.longitude, event.image_location)}</td>
              <td className="px-4 py-3"><SeverityBadge severity={event.severity} /></td>
              <td className="whitespace-nowrap px-4 py-3 text-[9px] tabular-nums text-app-muted">{formatDateTime(event.detected_at)}</td>
              <td className="px-4 py-3 text-[8px] font-semibold uppercase tracking-wide text-app-muted">{event.status ?? 'Not reported'}</td>
            </tr>)}</tbody>
          </table>
        </div> : <EmptyState title={data.anomalies.length ? 'No events match these filters' : 'No backend anomaly records'} detail={data.anomalies.length ? 'Adjust the type, severity, or search filters.' : data.anomaliesLoading ? 'Loading stored events…' : 'New AI events will appear when the backend reports them.'} />}
      </Panel>

      <Panel title="Event details" subtitle={selected ? `Camera ${selected.camera_id} · ${formatDateTime(selected.detected_at)}` : 'Select an event to inspect its details.'}>
        {selected ? <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-app-text">{selected.type.replaceAll('_', ' ')}</h3><SeverityBadge severity={selected.severity} /></div>
          <p className="text-[10px] leading-5 text-app-muted">{selected.description}</p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3 rounded-lg border border-app-line bg-app-canvas/45 p-3 text-[9px]">
            <div><dt className="text-app-muted">Confidence</dt><dd className="mt-1 font-semibold text-app-text">{Math.round(selected.confidence * 100)}%</dd></div>
            <div><dt className="text-app-muted">Status</dt><dd className="mt-1 font-semibold text-app-text">{selected.status ?? 'Not reported'}</dd></div>
            <div className="col-span-2"><dt className="text-app-muted">Location</dt><dd className="mt-1 font-semibold text-app-text">{formatLocation(selected.latitude, selected.longitude, selected.image_location)}</dd></div>
            <div className="col-span-2"><dt className="text-app-muted">Affected vehicles</dt><dd className="mt-1 font-semibold text-app-text">{(selected.affected_vehicle_ids ?? selected.affected_vehicles ?? []).length ? (selected.affected_vehicle_ids ?? selected.affected_vehicles ?? []).join(', ') : selected.vehicle_id ?? 'Not reported'}</dd></div>
          </dl>
          <div className="flex flex-wrap gap-2"><Link to={`/map?anomaly=${encodeURIComponent(String(selected.id))}`} className={buttonClass}><MapPin size={12} />View on map</Link><Link to={`/monitor?camera=${selected.camera_id}&anomaly=${encodeURIComponent(String(selected.id))}`} onClick={() => data.setSelectedCameraId(selected.camera_id)} className={buttonClass}><Video size={12} />Camera context</Link><Link to={`/vehicles?track=${selected.vehicle_id ?? ''}`} className={buttonClass}>Vehicle registry <ArrowUpRight size={12} /></Link></div>
          {selected.vehicle_id && <div className="border-t border-app-line pt-3"><p className="text-[9px] font-bold uppercase tracking-wider text-app-muted">Recorded trajectory</p>{trajectoryError ? <p className="mt-2 text-[9px] text-amber-200">{trajectoryError}</p> : trajectory.length ? <div className="mt-2 max-h-40 space-y-1 overflow-auto">{trajectory.slice(-12).map((point) => <div key={point.id} className="flex justify-between gap-3 text-[8px] text-app-muted"><span>{formatDateTime(point.timestamp)}</span><span>{point.latitude !== null && point.longitude !== null ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : 'Coordinates unavailable'}</span><span>{point.speed !== null ? `${point.speed} ${point.speed_unit}` : 'Speed unavailable'}</span></div>)}</div> : <p className="mt-2 text-[9px] text-app-muted">No stored track points returned for this vehicle.</p>}</div>}
        </div> : <EmptyState title="No event selected" detail="Choose an anomaly from the event log to view its confidence, location, affected vehicles, and available track history." />}
      </Panel>
    </div>
  </PageContainer>
}

function SimulationEventsPage({ events }: { events: ReturnType<typeof useTraffic>['simulation']['snapshot']['events'] }) {
  const [params, setParams] = useSearchParams()
  const [kindFilter, setKindFilter] = useState('ALL')
  const [search, setSearch] = useState('')
  const selectedId = Number(params.get('id')) || null
  const visible = events.filter((event) => (kindFilter === 'ALL' || event.kind.toUpperCase() === kindFilter)
    && event.message.toLowerCase().includes(search.toLowerCase()))
  const selected = events.find((event) => event.id === selectedId) ?? null
  const select = (id: number | null) => {
    const next = new URLSearchParams(params)
    if (id === null) next.delete('id')
    else next.set('id', String(id))
    setParams(next, { replace: true })
  }

  return <PageContainer eyebrow="AI event desk" title="Anomaly management" description="Simulation engine events are listed for the demo. These are scenario and priority events, not AI anomaly detections."
    actions={<><Badge tone="simulation">SIMULATION DATA</Badge><Badge>{events.length} engine events</Badge></>}>
    <div className="rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-[9px] font-semibold text-amber-100">SIMULATED ENGINE EVENTS · No anomaly confidence or severity is inferred from scenario logs. Possible incident and accident labels are not generated here.</div>
    <Panel title="Simulation event filters" subtitle="Filter the actual event log emitted by the shared traffic engine.">
      <div className="flex flex-wrap items-center gap-2 p-4">{['ALL', 'INFO', 'WARNING', 'PRIORITY'].map((kind) => <button key={kind} onClick={() => setKindFilter(kind)} aria-pressed={kindFilter === kind} className={`rounded-md border px-2.5 py-1.5 text-[8px] font-bold tracking-wide ${kindFilter === kind ? 'border-accent/40 bg-accent/10 text-accent' : 'border-app-line bg-app-panel text-app-muted'}`}>{kind}</button>)}<label className="relative ml-auto"><Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-app-muted" /><input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search simulation events" placeholder="Search events" className={`${inputClass} pl-8`} /></label></div>
    </Panel>
    <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,.8fr)]">
      <Panel title="Engine event log" subtitle={`${visible.length} of ${events.length} recorded events`}>
        {visible.length ? <div className="divide-y divide-app-line">{visible.map((event) => <button key={event.id} onClick={() => select(event.id)} className={`flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-white/[0.025] ${selectedId === event.id ? 'bg-accent/[0.055]' : ''}`}><span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${event.kind === 'priority' ? 'bg-rose-400' : event.kind === 'warning' ? 'bg-amber-300' : 'bg-sky-300'}`} /><span className="min-w-0 flex-1"><span className="block text-[10px] font-semibold text-app-text">{event.message}</span><span className="mt-1 block text-[8px] uppercase tracking-wider text-app-muted">SIMULATED {event.kind} EVENT · {formatDateTime(event.timestamp)}</span></span><span className="text-[8px] text-app-muted">#{event.id}</span></button>)}</div> : <EmptyState title="No matching engine events" detail="Events appear when the selected simulation scenario generates them." />}
      </Panel>
      <Panel title="Event details" subtitle={selected ? `Simulation event #${selected.id}` : 'Select an engine event to inspect it.'}>
        {selected ? <div className="space-y-3 p-4"><Badge tone={selected.kind === 'priority' ? 'warn' : 'simulation'}>SIMULATED {selected.kind.toUpperCase()}</Badge><h3 className="text-sm font-bold text-app-text">{selected.message}</h3><dl className="grid grid-cols-2 gap-3 rounded-lg border border-app-line bg-app-canvas/45 p-3 text-[9px]"><div><dt className="text-app-muted">Time</dt><dd className="mt-1 font-semibold text-app-text">{formatDateTime(selected.timestamp)}</dd></div><div><dt className="text-app-muted">Anomaly confidence</dt><dd className="mt-1 font-semibold text-app-text">Not applicable</dd></div><div><dt className="text-app-muted">Location</dt><dd className="mt-1 font-semibold text-app-text">Not included in engine event</dd></div><div><dt className="text-app-muted">Affected vehicles</dt><dd className="mt-1 font-semibold text-app-text">Not reported</dd></div></dl><Link to="/map" className={buttonClass}><MapPin size={12} />Open simulation map</Link></div> : <EmptyState title="No event selected" detail="Choose an item from the engine event log." />}
      </Panel>
    </div>
  </PageContainer>
}
