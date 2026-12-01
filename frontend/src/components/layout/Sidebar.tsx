import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, AlertTriangle, BarChart3, Camera, CarFront, Check, ChevronLeft, ChevronRight,
  Command, Expand, Layers3, LayoutDashboard, Map, MapPinPlus, Moon, RadioTower, Settings2,
  ShieldAlert, Siren, Signal, Sun, X,
} from 'lucide-react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useTraffic } from '../../context/TrafficContext'
import type { SystemStatus } from '../../types'

const navigationGroups = [
  {
    label: 'COMMAND CENTER',
    items: [
      { to: '/dashboard', label: 'Command Center', icon: LayoutDashboard },
      { to: '/monitor', label: 'Live Traffic', icon: Camera },
    ],
  },
  {
    label: 'TRAFFIC NETWORK',
    items: [
      { to: '/map', label: '3D City', icon: Map },
      { to: '/simulation', label: 'Simulation', icon: Signal },
      { to: '/vehicles', label: 'Vehicles', icon: CarFront },
      { to: '/signals', label: 'Signals', icon: RadioTower },
    ],
  },
  {
    label: 'INTELLIGENCE',
    items: [
      { to: '/anomalies', label: 'Anomalies', icon: ShieldAlert },
      { to: '/emergency', label: 'Emergency', icon: Siren },
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
    ],
  },
]

interface SidebarProps {
  collapsed: boolean
  mobileOpen: boolean
  systemStatus: SystemStatus | null
  onToggle: () => void
  onCloseMobile: () => void
}

type StatusTone = 'online' | 'simulation' | 'offline' | 'unknown'

function ServiceStatus({ label, value, tone }: { label: string; value: string; tone: StatusTone }) {
  return <div className="traffic-sidebar__service" title={`${label}: ${value}`}>
    <span className={`traffic-sidebar__status-dot traffic-sidebar__status-dot--${tone}`} aria-hidden="true" />
    <span className="traffic-sidebar__service-label">{label}</span>
    <span className={`traffic-sidebar__service-value traffic-sidebar__service-value--${tone}`}>{value}</span>
  </div>
}

export function Sidebar({ collapsed, mobileOpen, systemStatus, onToggle, onCloseMobile }: SidebarProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const { backendConnected, sourceMode, setSourceMode, theme, setTheme, data, simulation } = useTraffic()
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement | null>(null)
  const isSimulation = location.pathname === '/simulation' || location.pathname === '/demo'
  const isMap = location.pathname === '/map'
  const query = search.trim().toLocaleLowerCase()
  const filteredGroups = useMemo(() => navigationGroups
    .map((group) => ({ ...group, items: group.items.filter((item) => item.label.toLocaleLowerCase().includes(query)) }))
    .filter((group) => group.items.length > 0), [query])

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault()
        if (collapsed) {
          onToggle()
          window.requestAnimationFrame(() => searchRef.current?.focus())
        } else {
          searchRef.current?.focus()
        }
      }
      if (event.key === 'Escape' && mobileOpen) onCloseMobile()
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [collapsed, mobileOpen, onCloseMobile, onToggle])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    else void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }

  const apiStatus = sourceMode === 'SIMULATION'
    ? { value: 'NOT REQUIRED', tone: 'unknown' as const }
    : systemStatus ? systemStatus.api === 'ok'
    ? { value: 'ONLINE', tone: 'online' as const }
    : { value: 'OFFLINE', tone: 'offline' as const }
    : { value: 'CHECKING', tone: 'unknown' as const }
  const signalStatus = sourceMode === 'SIMULATION'
    ? simulation.running
      ? { value: 'RUNNING', tone: 'simulation' as const }
      : { value: 'PAUSED', tone: 'unknown' as const }
    : { value: 'NOT REPORTED', tone: 'unknown' as const }
  const aiStatus = sourceMode === 'SIMULATION'
    ? { value: 'NOT REQUIRED', tone: 'unknown' as const }
    : systemStatus ? backendConnected
      ? { value: 'NOT REPORTED', tone: 'unknown' as const }
      : { value: 'BACKEND OFFLINE', tone: 'offline' as const }
      : { value: 'CHECKING', tone: 'unknown' as const }
  const eventCount = sourceMode === 'SIMULATION' ? simulation.snapshot.events.length : data.anomalies.length

  return <>
    {mobileOpen && <button aria-label="Close navigation" onClick={onCloseMobile} className="traffic-sidebar__backdrop" />}
    <aside className={`traffic-sidebar ${collapsed ? 'traffic-sidebar--collapsed' : ''} ${mobileOpen ? 'traffic-sidebar--mobile-open' : ''} ${isMap ? 'traffic-sidebar--map' : ''} ${isSimulation ? 'traffic-sidebar--simulation' : ''}`} aria-label="Traffic Ops navigation">
      <div className="traffic-sidebar__main">
        <div className="traffic-sidebar__header">
          <Link to="/dashboard" onClick={onCloseMobile} aria-label="Traffic Ops command center" className="traffic-sidebar__brand">
            <span className={`traffic-sidebar__brand-mark ${backendConnected ? 'traffic-sidebar__brand-mark--online' : ''}`}><Command size={18} strokeWidth={1.8} /></span>
            <span className="traffic-sidebar__brand-copy">
              <strong>TRAFFIC OPS</strong>
              <small>AI URBAN MOBILITY</small>
            </span>
          </Link>
          <button type="button" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} className="traffic-sidebar__collapse">
            {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>
          <button type="button" onClick={onCloseMobile} aria-label="Close navigation" className="traffic-sidebar__mobile-close"><X size={17} /></button>
        </div>

        <label className="traffic-sidebar__search" aria-label="Search navigation" title={collapsed ? 'Expand and search workspace' : undefined} onClick={() => { if (collapsed) onToggle() }}>
          <Activity size={15} aria-hidden="true" />
            <input ref={searchRef} tabIndex={collapsed ? -1 : 0} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workspace" aria-label="Search workspace navigation" />
          <kbd>/</kbd>
        </label>

        <nav className="traffic-sidebar__navigation" aria-label="Primary navigation">
          {filteredGroups.map((group) => <section key={group.label} className="traffic-sidebar__group" aria-label={group.label}>
            <h2>{group.label}</h2>
            {group.items.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === '/dashboard'} onClick={onCloseMobile} aria-label={label} title={collapsed ? label : undefined} className={({ isActive }) => `traffic-sidebar__link ${isActive || (to === '/simulation' && isSimulation) ? 'traffic-sidebar__link--active' : ''}`}>
              <span className="traffic-sidebar__active-line" aria-hidden="true" />
              <Icon className="traffic-sidebar__nav-icon" size={17} strokeWidth={1.8} aria-hidden="true" />
              <span className="traffic-sidebar__nav-label">{label}</span>
              {label === 'Anomalies' && eventCount > 0 && <span className="traffic-sidebar__badge" aria-label={`${eventCount} events`}>{eventCount > 99 ? '99+' : eventCount}</span>}
              {label === 'Live Traffic' && <span className={`traffic-sidebar__live-dot ${backendConnected ? 'traffic-sidebar__live-dot--online' : ''}`} aria-label={backendConnected ? 'Backend online' : 'Backend offline'} />}
              <span className="traffic-sidebar__nav-chevron" aria-hidden="true">›</span>
            </NavLink>)}
          </section>)}
          {!filteredGroups.length && <p className="traffic-sidebar__empty">No matching sections</p>}
        </nav>

        <div className="traffic-sidebar__footer">
          <p className="traffic-sidebar__section-label">SYSTEM</p>
          <NavLink to="/settings" onClick={onCloseMobile} title={collapsed ? 'Settings' : undefined} aria-label="Settings" className={({ isActive }) => `traffic-sidebar__link ${isActive ? 'traffic-sidebar__link--active' : ''}`}>
            <span className="traffic-sidebar__active-line" aria-hidden="true" /><Settings2 className="traffic-sidebar__nav-icon" size={17} strokeWidth={1.8} />
            <span className="traffic-sidebar__nav-label">Settings</span><span className="traffic-sidebar__nav-chevron" aria-hidden="true">›</span>
          </NavLink>
          <button type="button" className="traffic-sidebar__link traffic-sidebar__theme" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title={collapsed ? `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme` : undefined}>
            {theme === 'dark' ? <Sun className="traffic-sidebar__nav-icon" size={17} /> : <Moon className="traffic-sidebar__nav-icon" size={17} />}
            <span className="traffic-sidebar__nav-label">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span><span className="traffic-sidebar__nav-chevron" aria-hidden="true">›</span>
          </button>

          <div className="traffic-sidebar__status-card" aria-label="Service status">
            <div className="traffic-sidebar__status-heading"><span>SYSTEM STATUS</span><span className="traffic-sidebar__status-pulse" title={apiStatus.value === 'ONLINE' ? 'API reachable' : `API ${apiStatus.value.toLowerCase()}`} /></div>
            <ServiceStatus label="TRAFFIC API" {...apiStatus} />
            <ServiceStatus label="AI DETECTION" {...aiStatus} />
            <ServiceStatus label="SIGNAL ENGINE" {...signalStatus} />
            <ServiceStatus label="3D CITY" value={isMap ? 'VIEW OPEN' : 'AVAILABLE'} tone={isMap ? 'online' : 'unknown'} />
            {sourceMode === 'SIMULATION' && <div className="traffic-sidebar__source"><span className="traffic-sidebar__status-dot traffic-sidebar__status-dot--simulation" />SIMULATED DATA SOURCE</div>}
          </div>
        </div>
      </div>

      <div className="traffic-sidebar__rail" aria-label="Quick controls">
        <span className="traffic-sidebar__rail-rule" />
        <Link to="/map" onClick={onCloseMobile} className="traffic-sidebar__rail-button" aria-label="Map layers" title="Map layers"><Layers3 size={17} /></Link>
        <button type="button" onClick={() => { onCloseMobile(); navigate('/map?placeMarker=1') }} className="traffic-sidebar__rail-button" aria-label="Add a temporary map pin" title="Add temporary map pin"><MapPinPlus size={17} /></button>
        <Link to="/monitor" onClick={onCloseMobile} className="traffic-sidebar__rail-button" aria-label="Open live camera" title="Live camera"><Camera size={17} /></Link>
        <button type="button" onClick={() => setSourceMode(sourceMode === 'SIMULATION' ? 'LIVE_VIDEO' : 'SIMULATION')} className="traffic-sidebar__rail-button" aria-label={`Switch traffic source to ${sourceMode === 'SIMULATION' ? 'live video' : 'simulation'}`} title={`Switch to ${sourceMode === 'SIMULATION' ? 'live video' : 'simulation'}`}>
          {sourceMode === 'SIMULATION' ? <RadioTower size={17} /> : <Signal size={17} />}
        </button>
        <button type="button" onClick={toggleFullscreen} className="traffic-sidebar__rail-button" aria-label="Toggle fullscreen" title="Toggle fullscreen"><Expand size={16} /></button>
        <span className="traffic-sidebar__rail-spacer" />
        <Link to="/emergency" onClick={onCloseMobile} className="traffic-sidebar__rail-button traffic-sidebar__rail-emergency" aria-label="Emergency response" title="Emergency response"><AlertTriangle size={17} /></Link>
        <Link to="/dashboard" onClick={onCloseMobile} className="traffic-sidebar__rail-button traffic-sidebar__rail-home" aria-label="Command center" title="Command center"><Check size={16} /></Link>
      </div>
    </aside>
  </>
}
