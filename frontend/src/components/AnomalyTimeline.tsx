import { AlertOctagon, ArrowUpRight, MapPin } from 'lucide-react'
import type { Anomaly } from '../types'
import { formatDateTime, formatLocation } from '../utils/format'

interface AnomalyTimelineProps {
  anomalies: Anomaly[]
  onSelect?: (anomaly: Anomaly) => void
}

const markerTone: Record<string, string> = {
  CRITICAL: 'border-red-400 bg-red-400/15 text-red-300',
  HIGH: 'border-orange-400 bg-orange-400/15 text-orange-300',
  MEDIUM: 'border-amber-300 bg-amber-300/15 text-amber-200',
  LOW: 'border-sky-300 bg-sky-300/15 text-sky-200',
}

export function AnomalyTimeline({ anomalies, onSelect }: AnomalyTimelineProps) {
  const chronological = [...anomalies].sort((left, right) => Date.parse(right.detected_at) - Date.parse(left.detected_at)).slice(0, 8)

  return (
    <section className="rounded-xl border border-line bg-panel p-4 shadow-panel sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold text-slate-100">Anomaly timeline</h2>
          <p className="mt-1 text-[10px] text-muted">Chronological event log</p>
        </div>
        <ArrowUpRight size={15} className="text-slate-500" />
      </div>

      {chronological.length ? (
        <ol className="mt-5">
          {chronological.map((event, index) => (
            <li key={event.id} className="relative flex gap-3 pb-5 last:pb-0">
              {index < chronological.length - 1 && <span className="absolute bottom-0 left-[13px] top-7 w-px bg-line" />}
              <span className={`relative z-[1] grid h-[27px] w-[27px] shrink-0 place-items-center rounded-full border ${markerTone[event.severity] ?? markerTone.MEDIUM}`}>
                <AlertOctagon size={13} />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate text-[10px] font-semibold text-slate-200">{event.type.replaceAll('_', ' ')}</p>
                  <time className="shrink-0 text-[9px] tabular-nums text-slate-500">{formatDateTime(event.detected_at)}</time>
                </div>
                <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-500">{event.description}</p>
                <div className="mt-1.5 flex items-center gap-2 text-[9px] text-slate-500">
                  <span className="font-semibold text-slate-400">{event.severity}</span>
                  <span>·</span>
                  <span>{Math.round(event.confidence * 100)}% confidence</span>
                  <span>·</span>
                  <span className="inline-flex min-w-0 items-center gap-1 truncate"><MapPin size={9} />{formatLocation(event.latitude, event.longitude, event.image_location)}</span>
                  {onSelect && <button type="button" onClick={() => onSelect(event)} className="ml-auto inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 font-semibold text-accent hover:bg-accent/10"><MapPin size={9} />OPEN MAP</button>}
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="grid h-[170px] place-items-center text-center">
          <div>
            <AlertOctagon size={19} className="mx-auto text-slate-600" />
            <p className="mt-2 text-xs font-medium text-slate-300">No events to display</p>
            <p className="mt-1 text-[10px] text-slate-500">The timeline uses backend anomaly records only.</p>
          </div>
        </div>
      )}
    </section>
  )
}
