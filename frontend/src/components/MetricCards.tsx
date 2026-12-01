import { Activity, ArrowRightLeft, CarFront, Gauge, Waves } from 'lucide-react'
import type { TrafficMetric } from '../types'
import { displayMetric } from '../utils/format'

interface MetricCardsProps {
  metric: TrafficMetric | null
}

export function MetricCards({ metric }: MetricCardsProps) {
  const density = metric ? `${displayMetric(metric.density * 100)}%` : '—'
  const cards = [
    { label: 'Vehicles', value: metric ? displayMetric(metric.vehicle_count) : '—', unit: 'active', icon: CarFront, tone: 'text-accent' },
    {
      label: 'Avg speed',
      value: displayMetric(metric?.average_speed, 1),
      unit: metric ? (metric.speed_unit === 'px/s' ? 'relative px/s' : metric.speed_unit) : '—',
      icon: Gauge,
      tone: 'text-sky-300',
    },
    { label: 'Density', value: density, unit: metric?.congestion_level ?? '—', icon: Waves, tone: 'text-violet-300' },
    { label: 'Congestion', value: metric?.congestion_level ?? '—', unit: 'current level', icon: Activity, tone: 'text-amber-300' },
    { label: 'Flow rate', value: displayMetric(metric?.flow_rate, 1), unit: 'vehicles / min', icon: ArrowRightLeft, tone: 'text-orange-300' },
  ]

  return (
    <section aria-label="Current traffic metrics" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-2 2xl:grid-cols-3">
      {cards.map(({ label, value, unit, icon: Icon, tone }) => (
        <article key={label} className="min-w-0 rounded-xl border border-line bg-panel p-3 shadow-panel sm:p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[10px] font-semibold uppercase tracking-[0.13em] text-muted">{label}</span>
            <Icon size={15} className={`shrink-0 ${tone}`} />
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="truncate text-[22px] font-semibold leading-none tracking-tight text-white tabular-nums sm:text-2xl">{value}</span>
          </div>
          <p className="mt-1.5 truncate text-[10px] font-medium uppercase tracking-wide text-slate-500">{unit}</p>
        </article>
      ))}
    </section>
  )
}
