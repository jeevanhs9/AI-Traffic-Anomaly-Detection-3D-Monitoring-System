import { Bell, Check, ChevronDown, Menu, Moon, Sun, UserRound } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useTraffic } from '../../context/TrafficContext'
import type { SourceMode } from '../../types'
import { AUTO_DEMO_SEQUENCE } from '../../demo/demoConfig'

const routeCopy: Record<string, { title: string; description: string }> = {
  '/dashboard': { title: 'Command Center', description: 'Real-time Bengaluru traffic intelligence' },
  '/map': { title: '3D City', description: 'Geospatial traffic, vehicles, density and incidents' },
  '/simulation': { title: 'Simulation', description: 'Adaptive signals and synthetic traffic operations' },
  '/demo': { title: 'Simulation', description: 'Adaptive signals and synthetic traffic operations' },
  '/monitor': { title: 'Live Traffic', description: 'Annotated camera video and backend-reported metrics' },
  '/signals': { title: 'Signal Control', description: 'Intersection telemetry and SUMO signal scenarios' },
  '/anomalies': { title: 'Anomalies', description: 'Review backend-detected traffic events' },
  '/vehicles': { title: 'Vehicles', description: 'Latest tracked observations and vehicle registry' },
  '/emergency': { title: 'Emergency Corridor', description: 'Ambulance observations and priority simulation' },
  '/analytics': { title: 'Analytics', description: 'Historical metrics from the selected camera' },
  '/settings': { title: 'Settings', description: 'Appearance, map preferences and system status' },
}

interface TopBarProps { onOpenMenu: () => void }

export function TopBar({ onOpenMenu }: TopBarProps) {
  const location = useLocation()
  const { sourceMode, setSourceMode, systemStatus, theme, setTheme, data, simulation } = useTraffic()
  const page = routeCopy[location.pathname] ?? routeCopy['/dashboard']
  const backendOnline = systemStatus?.api === 'ok'
  const simulationActive = sourceMode === 'SIMULATION' && simulation.running
  const eventCount = sourceMode === 'SIMULATION' ? simulation.snapshot.events.length : data.anomalies.length
  const autoDemoStage = simulation.autoDemoPhase >= 0 ? AUTO_DEMO_SEQUENCE[simulation.autoDemoPhase] : null
  const setMode = (mode: SourceMode) => setSourceMode(mode)
  return (
    <header className="app-topbar sticky top-0 z-20 flex min-h-[74px] items-center justify-between gap-3 border-b border-app-line bg-app-canvas/90 px-4 backdrop-blur-xl sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button onClick={onOpenMenu} aria-label="Open navigation" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-app-line text-app-muted hover:bg-white/5 lg:hidden"><Menu size={17} /></button>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-bold tracking-wide text-app-text">{page.title}</p>
          <p className="mt-0.5 hidden truncate text-[10px] text-app-muted sm:block">{page.description}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <div className="hidden items-center gap-1.5 rounded-lg border border-app-line bg-app-panel px-2.5 py-2 md:flex">
          <span className={`h-1.5 w-1.5 rounded-full ${backendOnline ? 'bg-emerald-400' : systemStatus ? 'bg-rose-400' : 'bg-amber-300'}`} />
          <span className="text-[9px] font-bold uppercase tracking-wider text-app-muted">{backendOnline ? 'Backend online' : systemStatus ? 'Backend offline' : 'Checking backend'}</span>
        </div>
        <label className="relative flex h-9 items-center rounded-lg border border-app-line bg-app-panel pl-2.5 pr-7 text-[9px] font-bold tracking-wide text-app-text">
          <span className="mr-1.5 hidden text-app-muted sm:inline">SOURCE</span>
          <select aria-label="Traffic data source" value={sourceMode} onChange={(event) => setMode(event.target.value as SourceMode)} className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent opacity-0">
            <option value="LIVE_VIDEO">LIVE VIDEO</option><option value="SIMULATION">SIMULATION</option>
          </select>
          <span>{sourceMode === 'SIMULATION' ? 'SIMULATION' : 'LIVE VIDEO'}</span><ChevronDown size={11} className="absolute right-2 text-app-muted" />
        </label>
        {simulation.autoDemoRunning && autoDemoStage && <span role="status" aria-live="polite" className="hidden max-w-64 truncate rounded-lg border border-amber-300/25 bg-amber-300/10 px-2.5 py-2 text-[8px] font-bold tracking-wide text-amber-200 xl:inline-flex">AUTO DEMO {simulation.autoDemoPhase + 1}/{AUTO_DEMO_SEQUENCE.length} · {autoDemoStage.label}</span>}
        <span className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[9px] font-bold tracking-wide sm:flex ${simulationActive ? 'border-amber-300/25 bg-amber-300/10 text-amber-200' : 'border-app-line bg-app-panel text-app-muted'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${simulationActive ? 'bg-amber-300 animate-pulse' : 'bg-slate-500'}`} />{simulationActive ? 'SIM ACTIVE' : 'SIM STANDBY'}
        </span>
        <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title="Toggle theme" className="grid h-9 w-9 place-items-center rounded-lg border border-app-line bg-app-panel text-app-muted hover:text-app-text">{theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}</button>
          <Link to="/anomalies" aria-label="Open event notifications" title={sourceMode === 'SIMULATION' ? `${eventCount} simulation engine events` : `${eventCount} backend anomaly records`} className="relative grid h-9 w-9 place-items-center rounded-lg border border-app-line bg-app-panel text-app-muted hover:text-app-text"><Bell size={15} />{eventCount > 0 && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-orange-400" />}</Link>
        <button aria-label="User profile" title="Traffic Ops user" className="hidden h-9 w-9 place-items-center rounded-lg border border-app-line bg-app-panel text-app-muted sm:grid"><UserRound size={15} /></button>
        <span className="sr-only" aria-live="polite">{systemStatus?.api === 'ok' ? <Check /> : null}</span>
      </div>
    </header>
  )
}
