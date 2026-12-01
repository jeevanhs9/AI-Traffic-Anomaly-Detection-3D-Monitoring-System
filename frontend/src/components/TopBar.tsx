import { useEffect, useState } from 'react'
import { Activity, ChevronDown, Clock3, Map as MapIcon, RadioTower, RefreshCw, Video } from 'lucide-react'
import type { Camera, SocketState, SourceMode, SystemStatus } from '../types'

interface TopBarProps {
  view: 'monitor' | 'map'
  onViewChange: (view: 'monitor' | 'map') => void
  cameras: Camera[]
  selectedCameraId: number | null
  onSelectCamera: (id: number) => void
  onRefresh: () => void
  trafficSocketState: SocketState
  anomalySocketState: SocketState
  sourceMode: SourceMode
  onSourceModeChange: (mode: SourceMode) => void
  systemStatus: SystemStatus | null
}

export function TopBar({
  view,
  onViewChange,
  cameras,
  selectedCameraId,
  onSelectCamera,
  onRefresh,
  trafficSocketState,
  anomalySocketState,
  sourceMode,
  onSourceModeChange,
  systemStatus,
}: TopBarProps) {
  const socketsConnected = trafficSocketState === 'connected' && anomalySocketState === 'connected'

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-[#0b1118]/95 backdrop-blur-sm">
      <div className="mx-auto flex min-h-[68px] max-w-[1720px] items-center justify-between gap-4 px-4 sm:px-6 xl:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-accent/25 bg-accent/10 text-accent">
            <Activity size={19} strokeWidth={2.2} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold tracking-wide text-slate-100">TRAFFIC OPS</span>
              <span className="hidden rounded border border-line px-1.5 py-0.5 text-[9px] font-semibold tracking-[0.14em] text-muted sm:inline">MONITOR</span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-muted">{sourceMode === 'SIMULATION' ? 'SUMO traffic simulation · simulated data' : 'Live vehicle intelligence'}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="hidden items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-xs sm:flex">
            <RadioTower size={14} className={socketsConnected ? 'text-accent' : 'text-amber-300'} />
            <span className="text-slate-300">API stream</span>
            <span className={`h-1.5 w-1.5 rounded-full ${socketsConnected ? 'bg-accent' : 'bg-amber-300'}`} />
          </div>
          <div className="hidden items-center gap-2 xl:flex" aria-label="System health">
            <HealthPill label="API" healthy={systemStatus?.api === 'ok'} unknown={!systemStatus} />
            <HealthPill label="DB" healthy={systemStatus?.database.status === 'ok'} unknown={!systemStatus} />
            <HealthPill label="SUMO" healthy={Boolean(systemStatus?.sumo.available)} unknown={!systemStatus} />
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-2 py-1.5 text-[8px] font-bold text-slate-300 xl:hidden" aria-label="System health">
            <span className={`h-1.5 w-1.5 rounded-full ${systemStatus?.api === 'ok' && systemStatus.database.status === 'ok' ? 'bg-emerald-300' : systemStatus ? 'bg-amber-300' : 'bg-slate-600'}`} />
            {systemStatus?.api === 'ok' && systemStatus.database.status === 'ok' ? 'SYSTEM OK' : systemStatus ? 'CHECK HEALTH' : 'HEALTH…'}
          </div>
          <div className="hidden items-center gap-2 text-xs tabular-nums text-muted lg:flex">
            <Clock3 size={14} />
            <LiveClock />
          </div>
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh backend data"
            className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-panel text-slate-300 transition hover:border-slate-500 hover:text-white"
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      <div className="mx-auto flex max-w-[1720px] flex-wrap items-center justify-between gap-3 border-t border-line/70 px-4 py-2.5 sm:px-6 xl:px-8">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">Monitoring</p>
          <h1 className="mt-0.5 text-sm font-semibold text-slate-100 sm:text-base">{view === 'monitor' ? sourceMode === 'SIMULATION' ? 'Simulation traffic overview' : 'Live traffic overview' : '3D traffic map'}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Traffic data source" className="flex items-center gap-1 rounded-lg border border-line bg-[#0d151d] p-1">
          {(['LIVE_VIDEO', 'SIMULATION'] as const).map((mode) => (
            <button key={mode} type="button" aria-pressed={sourceMode === mode} onClick={() => onSourceModeChange(mode)}
              className={`h-8 rounded-md px-2.5 text-[9px] font-bold tracking-wide transition sm:px-3 ${sourceMode === mode ? mode === 'SIMULATION' ? 'bg-amber-300/15 text-amber-200' : 'bg-accent/15 text-accent' : 'text-slate-400 hover:text-slate-100'}`}>
              {mode === 'LIVE_VIDEO' ? 'LIVE VIDEO' : 'SIMULATION'}
            </button>
          ))}
        </nav>
        <nav aria-label="Monitoring views" className="flex items-center gap-1 rounded-lg border border-line bg-[#0d151d] p-1">
          <button
            type="button"
            aria-current={view === 'monitor' ? 'page' : undefined}
            onClick={() => onViewChange('monitor')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[10px] font-semibold transition sm:px-3 ${view === 'monitor' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-100'}`}
          ><Video size={13} />Live monitor</button>
          <button
            type="button"
            aria-current={view === 'map' ? 'page' : undefined}
            onClick={() => onViewChange('map')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[10px] font-semibold transition sm:px-3 ${view === 'map' ? 'bg-accent/15 text-accent' : 'text-slate-400 hover:text-slate-100'}`}
          ><MapIcon size={13} />3D map</button>
        </nav>
        <label className="relative flex items-center">
          <span className="sr-only">Select {sourceMode === 'SIMULATION' ? 'simulation' : 'camera'}</span>
          <select
            value={selectedCameraId ?? ''}
            onChange={(event) => onSelectCamera(Number(event.target.value))}
            disabled={!cameras.length}
            className="min-w-[160px] appearance-none rounded-lg border border-line bg-panel py-2 pl-3 pr-9 text-xs font-medium text-slate-200 outline-none transition focus:border-accent/60 disabled:cursor-not-allowed disabled:opacity-60 sm:min-w-[220px]"
          >
            {cameras.length ? cameras.map((camera) => (
              <option key={camera.id} value={camera.id}>{camera.name}</option>
            )) : <option value="">{sourceMode === 'SIMULATION' ? 'Start simulation to create source' : 'No live cameras registered'}</option>}
          </select>
          <ChevronDown size={14} className="pointer-events-none absolute right-3 text-muted" />
        </label>
        </div>
      </div>
    </header>
  )
}

function HealthPill({ label, healthy, unknown }: { label: string; healthy: boolean; unknown: boolean }) {
  const color = unknown ? 'text-slate-500 border-line' : healthy ? 'text-emerald-300 border-emerald-300/20' : 'text-amber-200 border-amber-300/20'
  return <span className={`inline-flex items-center gap-1 rounded-md border bg-panel px-2 py-1 text-[8px] font-bold tracking-wide ${color}`}><span className={`h-1.5 w-1.5 rounded-full ${unknown ? 'bg-slate-600' : healthy ? 'bg-emerald-300' : 'bg-amber-300'}`} />{label}</span>
}

function LiveClock() {
  // Time is presentation-only and does not imply that traffic data is live.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <span>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
}
