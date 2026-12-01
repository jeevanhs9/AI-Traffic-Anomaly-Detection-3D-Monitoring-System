import type { PropsWithChildren, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { Severity } from '../../types'

export function Panel({ title, subtitle, actions, children, className = '' }: PropsWithChildren<{ title?: string; subtitle?: string; actions?: ReactNode; className?: string }>) {
  return <section className={`min-w-0 rounded-xl border border-app-line bg-app-panel shadow-panel ${className}`}>
    {(title || subtitle || actions) && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-app-line px-4 py-3.5 sm:px-5">
      <div>{title && <h2 className="text-[12px] font-semibold text-app-text">{title}</h2>}{subtitle && <p className="mt-1 text-[10px] leading-4 text-app-muted">{subtitle}</p>}</div>{actions}
    </div>}
    <div>{children}</div>
  </section>
}

export function MetricTile({ label, value, unit, icon: Icon, tone = 'text-accent', footnote }: { label: string; value: string | number; unit?: string; icon?: LucideIcon; tone?: string; footnote?: string }) {
  return <article className="min-w-0 rounded-xl border border-app-line bg-app-panel p-4 shadow-panel">
    <div className="flex items-center justify-between gap-2"><p className="truncate text-[9px] font-bold uppercase tracking-[0.14em] text-app-muted">{label}</p>{Icon && <Icon size={15} className={`shrink-0 ${tone}`} />}</div>
    <div className="mt-3 flex items-baseline gap-1.5"><span className="truncate text-2xl font-semibold tracking-tight text-app-text tabular-nums">{value}</span>{unit && <span className="text-[10px] text-app-muted">{unit}</span>}</div>
    {footnote && <p className="mt-1.5 truncate text-[9px] text-app-muted">{footnote}</p>}
  </article>
}

export function Badge({ children, tone = 'neutral' }: PropsWithChildren<{ tone?: 'neutral' | 'good' | 'warn' | 'critical' | 'simulation' }>) {
  const styles = {
    neutral: 'border-app-line bg-app-canvas/60 text-app-muted',
    good: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
    warn: 'border-amber-300/25 bg-amber-300/10 text-amber-200',
    critical: 'border-rose-400/25 bg-rose-400/10 text-rose-300',
    simulation: 'border-amber-300/25 bg-amber-300/10 text-amber-200',
  }
  return <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[8px] font-bold uppercase tracking-[0.12em] ${styles[tone]}`}>{children}</span>
}

export function SeverityBadge({ severity }: { severity: Severity | string }) {
  const value = severity.toUpperCase()
  const tone = value === 'CRITICAL' || value === 'HIGH' ? 'critical' : value === 'MEDIUM' ? 'warn' : 'neutral'
  return <Badge tone={tone}>{value}</Badge>
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <div className="grid min-h-[180px] place-items-center px-5 py-8 text-center">
    <div className="max-w-sm"><p className="text-xs font-semibold text-app-text">{title}</p><p className="mt-1.5 text-[10px] leading-5 text-app-muted">{detail}</p>{action && <div className="mt-3">{action}</div>}</div>
  </div>
}

export const buttonClass = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-app-line bg-app-panel px-3 text-[9px] font-bold tracking-wide text-app-text transition hover:border-accent/35 hover:bg-accent/[0.04]'
export const inputClass = 'h-9 rounded-lg border border-app-line bg-app-panel px-3 text-[10px] text-app-text outline-none focus:border-accent/50'
