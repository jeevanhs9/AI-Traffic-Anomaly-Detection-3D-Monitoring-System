import { AlertTriangle, MapPin, ShieldAlert } from 'lucide-react'
import type { Anomaly, Severity } from '../types'
import { formatDateTime, formatLocation } from '../utils/format'

interface AnomalyPanelProps {
  anomalies: Anomaly[]
  onSelect?: (anomaly: Anomaly) => void
}

const severityOrder: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']
const severityStyle: Record<string, string> = {
  CRITICAL: 'border-red-400/25 bg-red-400/10 text-red-300',
  HIGH: 'border-orange-400/25 bg-orange-400/10 text-orange-300',
  MEDIUM: 'border-amber-300/25 bg-amber-300/10 text-amber-200',
  LOW: 'border-sky-300/25 bg-sky-300/10 text-sky-200',
}

export function AnomalyPanel({ anomalies, onSelect }: AnomalyPanelProps) {
  const counts = severityOrder.reduce<Record<string, number>>((result, severity) => {
    result[severity] = anomalies.filter((event) => event.severity.toUpperCase() === severity).length
    return result
  }, {})

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-panel">
      <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-orange-400/10 text-orange-300"><ShieldAlert size={16} /></div>
          <div>
            <h2 className="text-xs font-semibold text-slate-100">Anomaly alerts</h2>
            <p className="mt-0.5 text-[10px] text-muted">Backend events · latest first</p>
          </div>
        </div>
        <span className="rounded-md border border-line px-2 py-1 text-[10px] tabular-nums text-slate-300">{anomalies.length} loaded</span>
      </div>

      <div className="grid grid-cols-4 gap-1.5 border-b border-line px-3 py-3 sm:px-4">
        {severityOrder.map((severity) => (
          <div key={severity} className={`rounded-lg border px-1.5 py-2 text-center ${severityStyle[severity]}`}>
            <div className="text-[17px] font-semibold leading-none tabular-nums">{counts[severity]}</div>
            <div className="mt-1 text-[8px] font-bold tracking-[0.08em] sm:text-[9px]">{severity}</div>
          </div>
        ))}
      </div>

      <div className="divide-y divide-line/80">
        {anomalies.slice(0, 4).map((event) => (
          <article key={event.id} className="px-4 py-3 transition hover:bg-white/[0.02]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertTriangle size={14} className={`mt-0.5 shrink-0 ${event.severity === 'CRITICAL' || event.severity === 'HIGH' ? 'text-orange-300' : 'text-amber-200'}`} />
                <div className="min-w-0">
                  <h3 className="truncate text-[11px] font-semibold text-slate-100">{event.type.replaceAll('_', ' ')}</h3>
                  <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-400">{event.description}</p>
                </div>
              </div>
              <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[8px] font-bold tracking-wide ${severityStyle[event.severity] ?? severityStyle.MEDIUM}`}>
                {event.severity}
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-[22px] text-[9px] text-slate-500">
              <span>{formatDateTime(event.detected_at)}</span>
              <span>{Math.round(event.confidence * 100)}% confidence</span>
              <span className="inline-flex items-center gap-1"><MapPin size={10} />{formatLocation(event.latitude, event.longitude, event.image_location)}</span>
              {onSelect && <button type="button" onClick={() => onSelect(event)} className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-semibold text-accent hover:bg-accent/10"><MapPin size={10} />VIEW ON MAP</button>}
            </div>
          </article>
        ))}
        {!anomalies.length && (
          <div className="px-4 py-8 text-center">
            <p className="text-xs font-medium text-slate-300">No anomaly events in backend history</p>
            <p className="mt-1 text-[10px] text-slate-500">New events will appear here when the AI pipeline reports them.</p>
          </div>
        )}
      </div>
      {anomalies.length > 4 && <div className="border-t border-line px-4 py-2 text-center text-[10px] text-muted">Showing 4 of {anomalies.length} loaded events</div>}
    </section>
  )
}
