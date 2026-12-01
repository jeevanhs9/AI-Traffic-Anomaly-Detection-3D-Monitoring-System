import type { PropsWithChildren, ReactNode } from 'react'

interface PageContainerProps extends PropsWithChildren {
  title?: string
  eyebrow?: string
  description?: string
  actions?: ReactNode
  className?: string
}

export function PageContainer({ title, eyebrow, description, actions, className = '', children }: PageContainerProps) {
  return <div className={`mx-auto w-full max-w-[1680px] space-y-5 ${className}`}>
    {(title || actions) && <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">{eyebrow && <p className="mb-1 text-[9px] font-bold uppercase tracking-[0.18em] text-accent">{eyebrow}</p>}{title && <h1 className="text-xl font-bold tracking-tight text-app-text">{title}</h1>}{description && <p className="mt-1 text-xs text-app-muted">{description}</p>}</div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>}
    {children}
  </div>
}
