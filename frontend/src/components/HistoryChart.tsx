import { Activity, Gauge, TrendingUp } from 'lucide-react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { TrafficMetric } from '../types'
import { displayMetric } from '../utils/format'

interface HistoryChartProps {
  history: TrafficMetric[]
}

const chartSpecs = [
  { key: 'vehicle_count', title: 'Vehicles', unit: 'vehicles', color: 'var(--accent)', icon: Activity, decimals: 0 },
  { key: 'average_speed', title: 'Average speed', unit: 'speed unit', color: 'var(--accent-blue)', icon: Gauge, decimals: 1 },
  { key: 'density_pct', title: 'Traffic density', unit: '% occupancy', color: 'var(--signal-yellow)', icon: TrendingUp, decimals: 0 },
] as const

type ChartRow = TrafficMetric & { density_pct: number }

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function HistoryChart({ history }: HistoryChartProps) {
  const data: ChartRow[] = history.map((metric) => ({ ...metric, density_pct: metric.density * 100 }))

  return (
    <section className="rounded-xl border border-line bg-panel p-4 shadow-panel sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold text-app-text">Traffic history</h2>
          <p className="mt-1 text-[10px] text-muted">Stored metrics and live WebSocket updates · last 6 hours</p>
        </div>
        <span className="rounded-md border border-line px-2 py-1 text-[10px] tabular-nums text-slate-400">{history.length} points</span>
      </div>

      {data.length ? (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-3">
          {chartSpecs.map(({ key, title, unit, color, icon: Icon, decimals }) => {
            const latest = [...data].reverse().find((row) => row[key] !== null && row[key] !== undefined)
            const value = latest ? Number(latest[key]) : null
            const chartUnit = key === 'average_speed'
              ? (latest?.speed_unit === 'px/s' ? 'relative px/s' : latest?.speed_unit ?? 'waiting')
              : unit
            return (
              <div key={key} className="min-w-0 rounded-lg border border-line/80 bg-surface-elevated px-3 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon size={13} style={{ color }} />
                    <span className="text-[10px] font-semibold text-app-text">{title}</span>
                  </div>
                  <span className="text-xs font-semibold tabular-nums text-app-text">{displayMetric(value, decimals)}<span className="ml-1 text-[9px] font-medium text-app-muted">{chartUnit}</span></span>
                </div>
                <div className="mt-2 h-[115px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data} margin={{ top: 5, right: 4, bottom: 0, left: -24 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                      <XAxis
                        dataKey="timestamp"
                        tickFormatter={formatTime}
                        tick={{ fill: 'var(--text-tertiary)', fontSize: 9 }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={28}
                        tickMargin={7}
                      />
                      <YAxis hide domain={['auto', 'auto']} />
                      <Tooltip
                        labelFormatter={(label) => new Date(String(label)).toLocaleString()}
                        formatter={(amount) => [
                          typeof amount === 'number' ? `${displayMetric(amount, decimals)} ${chartUnit}` : 'Unavailable',
                          title,
                        ]}
                        contentStyle={{ background: 'var(--surface-elevated)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 10, color: 'var(--text-primary)' }}
                        labelStyle={{ color: 'var(--text-secondary)', marginBottom: 4 }}
                      />
                      <Line
                        type="monotone"
                        dataKey={key}
                        stroke={color}
                        strokeWidth={1.8}
                        dot={false}
                        activeDot={{ r: 3, strokeWidth: 0 }}
                        connectNulls
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="mt-4 grid h-[170px] place-items-center rounded-lg border border-dashed border-line bg-surface-elevated px-4 text-center">
          <div>
            <Activity size={19} className="mx-auto text-app-muted" />
            <p className="mt-2 text-xs font-medium text-app-text">No traffic history available</p>
            <p className="mt-1 text-[10px] text-app-muted">Chart points appear when stored metrics or live updates arrive.</p>
          </div>
        </div>
      )}
    </section>
  )
}
