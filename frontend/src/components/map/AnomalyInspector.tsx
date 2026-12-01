import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowUpRight, Camera, CircleDot, MapPin, X } from 'lucide-react'
import type { Anomaly, Camera as CameraRecord, TrafficMetric } from '../../types'
import { api } from '../../services/api'
import { formatDateTime } from '../../utils/format'

interface AnomalyInspectorProps {
  anomalies: Anomaly[]
  loading: boolean
  selected: Anomaly | null
  camera: CameraRecord | null
  onSelect: (anomaly: Anomaly) => void
  onClose: () => void
  onViewIncident: (anomaly: Anomaly) => void
}

const severityTone: Record<string, string> = {
  CRITICAL: 'border-red-400/30 bg-red-400/10 text-red-200',
  HIGH: 'border-orange-400/30 bg-orange-400/10 text-orange-200',
  MEDIUM: 'border-amber-300/30 bg-amber-300/10 text-amber-100',
  LOW: 'border-sky-300/30 bg-sky-300/10 text-sky-100',
}

function vehicleIds(anomaly: Anomaly): number[] {
  return anomaly.affected_vehicle_ids ?? anomaly.affected_vehicles ?? []
}

function conditionsFor(anomaly: Anomaly, nearestMetric: TrafficMetric | null) {
  return anomaly.traffic_conditions ?? nearestMetric
}

function formatGeoLocation(anomaly: Anomaly): string {
  if (typeof anomaly.latitude === 'number' && typeof anomaly.longitude === 'number') {
    return `${anomaly.latitude.toFixed(5)}, ${anomaly.longitude.toFixed(5)}`
  }
  const image = anomaly.image_location
  if (image && Object.keys(image).length) return `Image coordinates · ${JSON.stringify(image)}`
  return 'Geographic location not supplied'
}

export function AnomalyInspector({ anomalies, loading, selected, camera, onSelect, onClose, onViewIncident }: AnomalyInspectorProps) {
  const [nearbyMetric, setNearbyMetric] = useState<TrafficMetric | null>(null)
  const [conditionsLoading, setConditionsLoading] = useState(false)
  const [conditionsError, setConditionsError] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(12)

  useEffect(() => {
    if (!selected || selected.traffic_conditions) {
      setNearbyMetric(null)
      setConditionsLoading(false)
      setConditionsError(null)
      return
    }
    const controller = new AbortController()
    setNearbyMetric(null)
    setConditionsLoading(true)
    setConditionsError(null)
    api.trafficMetricsNear(selected.camera_id, selected.detected_at, controller.signal)
      .then((metrics) => {
        if (controller.signal.aborted) return
        const eventTime = Date.parse(selected.detected_at)
        const nearest = metrics.reduce<TrafficMetric | null>((best, metric) => {
          if (!best) return metric
          return Math.abs(Date.parse(metric.timestamp) - eventTime) < Math.abs(Date.parse(best.timestamp) - eventTime)
            ? metric
            : best
        }, null)
        setNearbyMetric(nearest)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setConditionsError(reason instanceof Error ? reason.message : 'Could not load traffic conditions.')
      })
      .finally(() => { if (!controller.signal.aborted) setConditionsLoading(false) })
    return () => controller.abort()
  }, [selected])

  const conditions = selected ? conditionsFor(selected, nearbyMetric) : null
  const latest = anomalies.slice(0, visibleCount)

  return (
    <aside className="absolute bottom-[88px] right-3 top-[116px] z-[9] flex w-[min(380px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0b1118]/95 shadow-2xl backdrop-blur-xl sm:right-4">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-red-400/10 text-red-300"><AlertTriangle size={15} /></div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-100">Anomaly inspector</p>
            <p className="mt-0.5 text-[9px] text-slate-500">Backend events · newest first</p>
          </div>
        </div>
        {selected && <button type="button" onClick={onClose} aria-label="Close selected anomaly" className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-white/5 hover:text-white"><X size={14} /></button>}
      </div>

      {selected ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="border-b border-white/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">{selected.type.replaceAll('_', ' ')}</h2>
              <span className={`rounded border px-2 py-1 text-[9px] font-bold tracking-wide ${severityTone[selected.severity.toUpperCase()] ?? severityTone.MEDIUM}`}>
                {selected.severity.toUpperCase()}
              </span>
            </div>
            <p className="mt-2 text-[10px] leading-4 text-slate-400">{selected.description}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Detail label="Confidence" value={`${Math.round(selected.confidence * 100)}%${selected.confidence_semantics ? ` · ${selected.confidence_semantics}` : ''}`} />
              <Detail label="Detected" value={formatDateTime(selected.detected_at)} />
              <Detail label="Location" value={formatGeoLocation(selected)} icon={<MapPin size={10} />} />
              <Detail label="Camera" value={camera?.name ?? `Camera ${selected.camera_id}`} icon={<Camera size={10} />} />
            </div>
            <div className="mt-3 rounded-lg border border-white/8 bg-white/[0.025] p-2.5">
              <div className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-wider text-slate-400"><CircleDot size={10} />Affected vehicles</div>
              {vehicleIds(selected).length ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {vehicleIds(selected).slice(0, 24).map((id) => <span key={id} className="rounded border border-orange-300/20 bg-orange-300/10 px-1.5 py-1 text-[9px] font-semibold text-orange-100">TRACK #{id}</span>)}
                  {vehicleIds(selected).length > 24 && <span className="px-1 py-1 text-[9px] text-slate-500">+{vehicleIds(selected).length - 24} more</span>}
                </div>
              ) : <p className="mt-1.5 text-[9px] text-slate-500">No affected vehicle IDs were supplied with this event.</p>}
            </div>

            <div className="mt-3 rounded-lg border border-white/8 bg-white/[0.025] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">Traffic conditions at event</p>
                {conditions?.timestamp && <time className="text-[8px] text-slate-600">{formatDateTime(conditions.timestamp)}</time>}
              </div>
              {conditions ? (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <Metric label="Vehicles" value={String(conditions.vehicle_count)} />
                  <Metric label="Avg speed" value={conditions.average_speed === null ? '—' : `${conditions.average_speed.toFixed(1)} ${conditions.speed_unit}`} />
                  <Metric label="Density" value={`${(conditions.density * 100).toFixed(0)}%`} />
                  <Metric label="Congestion" value={conditions.congestion_level} />
                  <Metric label="Flow" value={`${conditions.flow_rate.toFixed(1)} veh/min`} />
                  <Metric label="Stopped" value={String(conditions.stopped_vehicle_count)} />
                </div>
              ) : (
                <p className="mt-2 text-[9px] text-slate-500">
                  {conditionsLoading ? 'Loading the nearest recorded traffic metrics…' : conditionsError ? `Traffic conditions unavailable: ${conditionsError}` : 'No traffic metrics were recorded near this event.'}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!camera}
              onClick={() => onViewIncident(selected)}
              className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-accent/30 bg-accent/10 text-[10px] font-bold tracking-[0.12em] text-accent transition hover:bg-accent/15 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.02] disabled:text-slate-600"
            ><ArrowUpRight size={13} />VIEW INCIDENT · OPEN CAMERA</button>
            <p className="mt-1.5 text-center text-[8px] text-slate-600">Opens the camera’s current annotated stream; archived replay is not available.</p>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-slate-500">Anomaly timeline</p>
          <span className="text-[8px] tabular-nums text-slate-600">{anomalies.length} backend event{anomalies.length === 1 ? '' : 's'}</span>
        </div>
        {loading && !latest.length ? (
          <div role="status" className="grid min-h-32 place-items-center rounded-lg border border-white/8 text-center text-[9px] text-slate-400">Loading backend anomaly history…</div>
        ) : latest.length ? (
          <>
            <ol className="space-y-1">
              {latest.map((event) => {
                const active = selected && String(event.id) === String(selected.id)
                return (
                  <li key={event.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(event)}
                      aria-current={active ? 'true' : undefined}
                      className={`flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${active ? 'border-accent/25 bg-accent/[0.07]' : 'border-transparent hover:border-white/8 hover:bg-white/[0.025]'}`}
                    >
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: severityToneColor(event.severity) }} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className="truncate text-[9px] font-semibold text-slate-200">{event.type.replaceAll('_', ' ')}</span>
                          <time className="shrink-0 text-[8px] tabular-nums text-slate-500">{formatDateTime(event.detected_at)}</time>
                        </span>
                        <span className="mt-1 block truncate text-[8px] text-slate-500">{event.severity.toUpperCase()} · {formatGeoLocation(event)}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
            {latest.length < anomalies.length && (
              <button type="button" onClick={() => setVisibleCount((count) => Math.min(count + 12, anomalies.length))} className="mt-2 w-full rounded-md border border-white/8 py-2 text-[9px] font-semibold text-slate-400 hover:border-white/15 hover:text-white">
                SHOW EARLIER EVENTS · {anomalies.length - latest.length} REMAINING
              </button>
            )}
          </>
        ) : (
          <div className="grid min-h-32 place-items-center rounded-lg border border-dashed border-white/10 px-4 text-center">
            <div>
              <AlertTriangle size={17} className="mx-auto text-slate-600" />
              <p className="mt-2 text-[10px] font-medium text-slate-300">No anomaly events</p>
              <p className="mt-1 text-[9px] text-slate-500">This timeline only uses records received from the backend.</p>
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}

function Detail({ label, value, icon }: { label: string; value: string; icon?: ReactNode }) {
  return <div className="min-w-0 rounded-md border border-white/5 bg-[#0f1720] px-2 py-1.5">
    <p className="text-[8px] uppercase tracking-wider text-slate-600">{label}</p>
    <p className="mt-1 flex items-start gap-1 text-[9px] leading-4 text-slate-300">{icon && <span className="mt-0.5 shrink-0 text-slate-500">{icon}</span>}<span className="break-words">{value}</span></p>
  </div>
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0">
    <p className="text-[8px] text-slate-600">{label}</p>
    <p className="mt-0.5 truncate text-[9px] font-semibold text-slate-200">{value}</p>
  </div>
}

function severityToneColor(severity: string): string {
  switch (severity.toUpperCase()) {
    case 'CRITICAL': return '#ff3d55'
    case 'HIGH': return '#ff7048'
    case 'MEDIUM': return '#f3c54e'
    default: return '#7fc9e8'
  }
}
