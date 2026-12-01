import { useMemo } from 'react'
import { BarChart3, Clock3, Gauge, Waves } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, MetricTile, Panel } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import type { TrafficMetric } from '../types'
import { displayMetric } from '../utils/format'

const ranges = [{ label: '1H', hours: 1 }, { label: '6H', hours: 6 }, { label: '24H', hours: 24 }, { label: '7D', hours: 168 }]
type Key = 'vehicle_count' | 'average_speed' | 'density_pct' | 'flow_rate' | 'stopped_vehicle_count'
type ChartMetric = TrafficMetric & { density_pct: number }

function TrendChart({ title, unit, dataKey, history, color, source }: { title: string; unit: string; dataKey: Key; history: TrafficMetric[]; color: string; source: string }) {
  const rows: ChartMetric[] = history.map((metric) => ({ ...metric, density_pct: metric.density * 100 }))
  const formatTime = (value: string) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const latest = [...rows].reverse().find((row) => row[dataKey] !== null && row[dataKey] !== undefined)
  const latestValue = latest ? Number(latest[dataKey]) : null
  const actualUnit = dataKey === 'average_speed' && latest?.speed_unit === 'px/s' ? 'relative px/s' : unit
  return <Panel title={title} subtitle={`${rows.length} ${source.toLowerCase()} samples`} actions={<span className="text-[10px] font-semibold tabular-nums text-app-text">{displayMetric(latestValue, 1)} <span className="text-[8px] text-app-muted">{actualUnit}</span></span>}>
    <div className="h-[220px] p-3">
      {rows.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={rows} margin={{ top: 8, right: 8, bottom: 2, left: -18 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="timestamp" tickFormatter={(value) => formatTime(String(value))} tick={{ fill: 'var(--text-tertiary)', fontSize: 8 }} axisLine={false} tickLine={false} minTickGap={28} /><YAxis hide domain={['auto', 'auto']} />
        <Tooltip labelFormatter={(value) => new Date(String(value)).toLocaleString()} formatter={(value) => [`${displayMetric(Number(value), 1)} ${actualUnit}`, title]} contentStyle={{ background: '#111a23', border: '1px solid #25313d', borderRadius: 8, fontSize: 9 }} labelStyle={{ color: '#a8b4bf' }} />
        <Line type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 3 }} connectNulls isAnimationActive={false} />
      </LineChart></ResponsiveContainer> : <div className="grid h-full place-items-center text-center text-[10px] text-app-muted">{source === 'SIMULATION' ? 'Simulation history is collected while the shared engine runs.' : 'No backend metric samples in this range.'}</div>}
    </div>
  </Panel>
}

export function Analytics() {
  const { data, sourceMode, setSourceMode, historyHours, setHistoryHours, backendConnected, systemStatus, simulation } = useTraffic()
  const now = Date.now()
  const cutoff = now - historyHours * 60 * 60 * 1000
  const history = useMemo(() => (sourceMode === 'SIMULATION' ? simulation.history : data.history).filter((row) => Date.parse(row.timestamp) >= cutoff), [cutoff, data.history, simulation.history, sourceMode])
  const snapshot = simulation.snapshot
  const liveAnomalyRows = data.anomalies.filter((event) => {
    const time = Date.parse(event.detected_at)
    return Number.isFinite(time) && time >= cutoff
  })
  const simulationEvents = snapshot.events.filter((event) => {
    const time = Date.parse(event.timestamp)
    return Number.isFinite(time) && time >= cutoff
  })
  const buckets = Array.from({ length: 12 }, (_, index) => {
    const bucketEnd = now - ((11 - index) * historyHours / 12) * 60 * 60 * 1000
    const bucketStart = now - ((12 - index) * historyHours / 12) * 60 * 60 * 1000
    const count = sourceMode === 'SIMULATION'
      ? simulationEvents.filter((event) => { const time = Date.parse(event.timestamp); return time > bucketStart && time <= bucketEnd }).length
      : liveAnomalyRows.filter((event) => { const time = Date.parse(event.detected_at); return time > bucketStart && time <= bucketEnd }).length
    return { timestamp: new Date(bucketEnd).toISOString(), label: new Date(bucketEnd).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), count }
  })
  const source = sourceMode === 'SIMULATION' ? 'SIMULATION' : !systemStatus ? 'CONNECTING' : backendConnected ? 'LIVE DATA' : 'BACKEND OFFLINE'
  const current = data.currentMetric
  const peakTraffic = history.reduce((peak, row) => Math.max(peak, row.vehicle_count), 0)
  const avgQueue = history.length ? history.reduce((sum, row) => sum + ('queue_length' in row && typeof row.queue_length === 'number' ? row.queue_length : 0), 0) / history.length : null
  const avgWait = history.length && sourceMode === 'SIMULATION' ? history.reduce((sum, row) => sum + ('average_wait_seconds' in row && typeof row.average_wait_seconds === 'number' ? row.average_wait_seconds : 0), 0) / history.length : null
  const chartHistory = history as TrafficMetric[]

  return <PageContainer eyebrow="Traffic intelligence" title="Analytics" description={sourceMode === 'SIMULATION' ? 'Metrics and time-series samples recorded from the shared local simulation engine.' : 'Historical values are read from traffic metric records and live WebSocket updates.'}
    actions={<><Badge tone={sourceMode === 'SIMULATION' ? 'simulation' : backendConnected ? 'good' : 'warn'}>{source}</Badge><div className="flex rounded-lg border border-app-line bg-app-panel p-1">{ranges.map(({ label, hours }) => <button key={label} onClick={() => setHistoryHours(hours)} aria-pressed={historyHours === hours} className={`rounded-md px-2.5 py-1.5 text-[8px] font-bold ${historyHours === hours ? 'bg-accent/10 text-accent' : 'text-app-muted hover:text-app-text'}`}>{label}</button>)}</div></>}>
    {sourceMode === 'SIMULATION' && <div className="rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-[9px] font-semibold tracking-wide text-amber-100">SIMULATION DATA · Values describe the local traffic model and are not real-world measurements.</div>}
    {sourceMode === 'LIVE_VIDEO' && systemStatus && !backendConnected && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-300/20 bg-rose-300/[0.06] px-3 py-2 text-[9px] text-rose-100"><span>BACKEND OFFLINE · Live history and metrics are unavailable.</span><button className="font-bold underline" onClick={() => setSourceMode('SIMULATION')}>Switch to Simulation</button></div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <MetricTile label="Current vehicles" value={sourceMode === 'SIMULATION' ? snapshot.totalVehicles : current?.vehicle_count ?? '—'} unit={sourceMode === 'SIMULATION' ? 'active simulated' : 'latest backend observation'} icon={BarChart3} />
      <MetricTile label="Peak traffic" value={history.length ? peakTraffic : '—'} unit="max vehicles in selected history" icon={Waves} tone="text-danger" />
      <MetricTile label="Average speed" value={sourceMode === 'SIMULATION' ? snapshot.averageSpeedKmh.toFixed(1) : displayMetric(current?.average_speed, 1)} unit={sourceMode === 'SIMULATION' ? 'simulated km/h' : current?.speed_unit ?? 'not reported'} icon={Gauge} tone="text-accent-blue" />
      <MetricTile label="Stopped vehicles" value={sourceMode === 'SIMULATION' ? snapshot.waitingVehicles : current?.stopped_vehicle_count ?? '—'} unit={sourceMode === 'SIMULATION' ? 'stopped / queued' : 'current backend frame'} icon={Clock3} tone="text-signal-yellow" />
    </div>
    {sourceMode === 'SIMULATION' && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><MetricTile label="Average waiting time" value={avgWait === null ? '—' : avgWait.toFixed(1)} unit="seconds · sampled history" icon={Clock3} /><MetricTile label="Average queue" value={avgQueue === null ? '—' : avgQueue.toFixed(1)} unit="vehicles · sampled history" icon={Waves} /><MetricTile label="Traffic density" value={`${(snapshot.density * 100).toFixed(0)}%`} unit={snapshot.densityLevel} icon={Gauge} /><MetricTile label="Flow rate" value={snapshot.flowRatePerMinute} unit="crossings / simulated minute" icon={BarChart3} /></div>}
    <section className="grid min-w-0 gap-4 xl:grid-cols-2">
      <TrendChart title="Traffic volume" unit="vehicles" dataKey="vehicle_count" history={chartHistory} color="var(--accent)" source={sourceMode === 'SIMULATION' ? 'SIMULATION' : 'BACKEND'} />
      <TrendChart title="Average speed" unit={sourceMode === 'SIMULATION' ? 'simulated km/h' : current?.speed_unit === 'px/s' ? 'relative px/s' : current?.speed_unit ?? 'speed'} dataKey="average_speed" history={chartHistory} color="var(--accent-blue)" source={sourceMode === 'SIMULATION' ? 'SIMULATION' : 'BACKEND'} />
      <TrendChart title="Traffic density" unit="% occupancy" dataKey="density_pct" history={chartHistory} color="var(--signal-yellow)" source={sourceMode === 'SIMULATION' ? 'SIMULATION' : 'BACKEND'} />
      <TrendChart title="Traffic flow" unit={sourceMode === 'SIMULATION' ? 'crossings / minute' : 'vehicles / min'} dataKey="flow_rate" history={chartHistory} color="var(--accent-blue)" source={sourceMode === 'SIMULATION' ? 'SIMULATION' : 'BACKEND'} />
      <TrendChart title="Stopped vehicles" unit="vehicles" dataKey="stopped_vehicle_count" history={chartHistory} color="var(--signal-red)" source={sourceMode === 'SIMULATION' ? 'SIMULATION' : 'BACKEND'} />
      <Panel title={sourceMode === 'SIMULATION' ? 'Simulation engine events' : 'Anomalies over time'} subtitle={sourceMode === 'SIMULATION' ? `${simulationEvents.length} actual engine events in selected range · not AI anomalies` : `${liveAnomalyRows.length} backend-reported anomaly events in the selected range`}>
        <div className="h-[220px] p-3">{(sourceMode === 'SIMULATION' ? simulationEvents : liveAnomalyRows).length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={buckets} margin={{ top: 8, right: 8, bottom: 2, left: -18 }}><CartesianGrid stroke="rgba(148,163,184,.14)" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="label" tick={{ fill: '#80909d', fontSize: 8 }} axisLine={false} tickLine={false} minTickGap={24} /><YAxis allowDecimals={false} hide /><Tooltip contentStyle={{ background: '#111a23', border: '1px solid #25313d', borderRadius: 8, fontSize: 9 }} /><Bar dataKey="count" name={sourceMode === 'SIMULATION' ? 'Engine events' : 'Backend events'} fill="#ef8c5b" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer> : <div className="grid h-full place-items-center text-center text-[10px] text-app-muted">No {sourceMode === 'SIMULATION' ? 'simulation engine' : 'backend anomaly'} events in this range.</div>}</div>
      </Panel>
    </section>
    {sourceMode === 'LIVE_VIDEO' && <Panel title="Unavailable performance measures" subtitle="The live backend contract does not expose these fields."><div className="grid gap-3 p-4 text-[9px] text-app-muted sm:grid-cols-3"><div className="rounded-lg border border-app-line p-3"><p className="font-semibold text-app-text">Average waiting time</p><p className="mt-1">Not reported by camera metrics.</p></div><div className="rounded-lg border border-app-line p-3"><p className="font-semibold text-app-text">Queue length</p><p className="mt-1">Not reported; stopped count is not treated as a queue.</p></div><div className="rounded-lg border border-app-line p-3"><p className="font-semibold text-app-text">Intersection performance</p><p className="mt-1">No intersection identity, phase, or controller metrics are exposed.</p></div></div></Panel>}
  </PageContainer>
}
