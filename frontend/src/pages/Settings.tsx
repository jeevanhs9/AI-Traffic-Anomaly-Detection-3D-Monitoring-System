import { useEffect, useState } from 'react'
import { Check, Moon, Sun } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge, Panel, buttonClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import { defaultMapPreferences, readMapPreferences, saveMapPreferences, type MapPreferences } from '../components/map/mapPreferences'

function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (checked: boolean) => void; label: string; description: string }) {
  return <label className="flex cursor-pointer items-center justify-between gap-4 border-b border-app-line/70 py-3 last:border-0">
    <span><span className="block text-[10px] font-semibold text-app-text">{label}</span><span className="mt-1 block text-[9px] text-app-muted">{description}</span></span>
    <input className="peer sr-only" type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span aria-hidden="true" className={`relative h-5 w-9 shrink-0 rounded-full border transition ${checked ? 'border-accent/40 bg-accent/35' : 'border-app-line bg-app-canvas'} after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition ${checked ? 'after:translate-x-4 after:bg-accent' : ''}`} />
  </label>
}

export function Settings() {
  const { theme, setTheme, systemStatus, backendConnected, data, sourceMode, setSourceMode, simulation } = useTraffic()
  const [mapPreferences, setMapPreferences] = useState<MapPreferences>(readMapPreferences)
  const updateMap = (key: keyof MapPreferences, value: boolean | '3d' | '2d') => setMapPreferences((current) => ({ ...current, [key]: value }))
  useEffect(() => { saveMapPreferences(mapPreferences) }, [mapPreferences])
  const apiBaseConfigured = Boolean(import.meta.env.VITE_API_BASE_URL)

  return <PageContainer eyebrow="Workspace preferences" title="Settings" description="Configure this browser's presentation preferences and review service status. Secrets are never displayed."
    actions={<Badge tone={backendConnected ? 'good' : systemStatus ? 'critical' : 'neutral'}>{!systemStatus ? 'Checking backend' : backendConnected ? 'Backend connected' : 'Backend offline'}</Badge>}>
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <Panel title="Appearance" subtitle="Theme preference is stored in this browser.">
        <div className="flex flex-wrap gap-2 p-4">
          <button onClick={() => setTheme('dark')} aria-pressed={theme === 'dark'} className={`${buttonClass} ${theme === 'dark' ? 'border-accent/40 bg-accent/10 text-accent' : ''}`}><Moon size={13} />Dark mode{theme === 'dark' && <Check size={12} />}</button>
          <button onClick={() => setTheme('light')} aria-pressed={theme === 'light'} className={`${buttonClass} ${theme === 'light' ? 'border-accent/40 bg-accent/10 text-accent' : ''}`}><Sun size={13} />Light mode{theme === 'light' && <Check size={12} />}</button>
        </div>
      </Panel>

      <Panel title="Map display" subtitle="Preferences apply when the 3D map is opened and are saved locally.">
        <div className="px-4">
          <div className="flex items-center justify-between gap-3 border-b border-app-line/70 py-3"><div><p className="text-[10px] font-semibold text-app-text">Default camera</p><p className="mt-1 text-[9px] text-app-muted">Choose the initial map pitch.</p></div><div className="flex gap-1 rounded-lg border border-app-line p-1">{(['3d', '2d'] as const).map((dimension) => <button key={dimension} onClick={() => updateMap('dimension', dimension)} aria-pressed={mapPreferences.dimension === dimension} className={`rounded-md px-3 py-1.5 text-[8px] font-bold uppercase ${mapPreferences.dimension === dimension ? 'bg-accent/10 text-accent' : 'text-app-muted'}`}>{dimension}</button>)}</div></div>
          <Toggle label="3D buildings" description="Show extruded building footprints where available." checked={mapPreferences.buildings} onChange={(value) => updateMap('buildings', value)} />
          <Toggle label="Traffic overlay" description="Show road traffic context." checked={mapPreferences.traffic} onChange={(value) => updateMap('traffic', value)} />
          <Toggle label="Density layer" description="Show density from the selected traffic source." checked={mapPreferences.density} onChange={(value) => updateMap('density', value)} />
          <Toggle label="Vehicle trails" description="Show recent observed movement paths." checked={mapPreferences.trails} onChange={(value) => updateMap('trails', value)} />
          <Toggle label="Vehicle layer" description="Show geographic vehicles provided by the map adapter." checked={mapPreferences.vehicles} onChange={(value) => updateMap('vehicles', value)} />
          <Toggle label="Flow indicators" description="Show road direction and flow visualization." checked={mapPreferences.flow} onChange={(value) => updateMap('flow', value)} />
        </div>
      </Panel>

      <Panel title="Local simulation" subtitle="One shared engine supplies the Simulation, 3D City, Vehicles, Signals, Analytics, Events, and Emergency pages.">
        <div className="space-y-3 p-4">
          <div className="flex items-center justify-between rounded-lg border border-app-line bg-app-canvas/40 p-3"><div><p className="text-[10px] font-semibold text-app-text">Engine state</p><p className="mt-1 text-[9px] text-app-muted">{sourceMode === 'SIMULATION' ? simulation.running ? 'Running' : 'Paused' : 'Ready · inactive source'} · {simulation.snapshot.activeScenario}</p></div><Badge tone={sourceMode === 'SIMULATION' ? 'simulation' : 'neutral'}>{sourceMode === 'SIMULATION' ? simulation.running ? 'RUNNING' : 'PAUSED' : 'READY'}</Badge></div>
          <div className="grid gap-2 text-[9px] text-app-muted sm:grid-cols-2"><p className="rounded-lg border border-app-line p-3">Current engine vehicles: <strong className="text-app-text">{simulation.snapshot.totalVehicles}</strong></p><p className="rounded-lg border border-app-line p-3">Intersection controllers: <strong className="text-app-text">{simulation.snapshot.signals.length}</strong> · mode {simulation.snapshot.signalMode}</p></div>
          <div className="flex flex-wrap gap-2"><button className={buttonClass} onClick={simulation.startDemo}>Start PEAK HOUR demo</button><button className={buttonClass} onClick={() => setSourceMode('SIMULATION')}>Use simulation source</button><button className={buttonClass} onClick={() => simulation.running ? simulation.pause() : simulation.resume()}>{simulation.running ? 'Pause' : 'Resume'}</button><button className={buttonClass} onClick={() => simulation.reset()}>Reset engine</button></div>
          <Link to="/signals" className={buttonClass}>Open signal controls</Link>
        </div>
      </Panel>

      <Panel title="Optional SUMO backend" subtitle="SUMO is separate from the local in-browser demo engine.">
        <dl className="divide-y divide-app-line px-4 text-[9px]"><div className="flex items-center justify-between py-3"><dt className="text-app-muted">SUMO installed</dt><dd className="font-semibold text-app-text">{systemStatus?.sumo.available ? 'Available' : 'Not available'}</dd></div><div className="flex items-center justify-between py-3"><dt className="text-app-muted">Backend SUMO run</dt><dd className="font-semibold text-app-text">{systemStatus?.simulation.status ?? 'Unknown'}</dd></div><div className="flex items-center justify-between py-3"><dt className="text-app-muted">Source mode</dt><dd className="font-semibold text-app-text">{sourceMode === 'SIMULATION' ? 'Local SIMULATION' : 'LIVE VIDEO'}</dd></div></dl>
      </Panel>

      <Panel title="System connections" subtitle="Health is polled from the backend status endpoint; no URL credentials are shown.">
        <dl className="divide-y divide-app-line px-4">
          <div className="flex items-center justify-between gap-3 py-3"><dt className="text-[9px] text-app-muted">API</dt><dd className="text-[9px] font-semibold text-app-text">{backendConnected ? systemStatus?.api?.toUpperCase() : 'OFFLINE'}</dd></div>
          <div className="flex items-center justify-between gap-3 py-3"><dt className="text-[9px] text-app-muted">Database</dt><dd className="text-[9px] font-semibold text-app-text">{systemStatus?.database.status.toUpperCase() ?? 'UNKNOWN'}</dd></div>
          <div className="flex items-center justify-between gap-3 py-3"><dt className="text-[9px] text-app-muted">Traffic WebSocket</dt><dd className="text-[9px] font-semibold text-app-text">{data.trafficSocketState.toUpperCase()}</dd></div>
          <div className="flex items-center justify-between gap-3 py-3"><dt className="text-[9px] text-app-muted">Anomaly WebSocket</dt><dd className="text-[9px] font-semibold text-app-text">{data.anomalySocketState.toUpperCase()}</dd></div>
          <div className="flex items-center justify-between gap-3 py-3"><dt className="text-[9px] text-app-muted">API base</dt><dd className="text-right text-[9px] font-semibold text-app-text">{apiBaseConfigured ? 'Environment configured' : 'Same-origin / dev proxy'}</dd></div>
          <div className="flex items-center justify-between gap-3 py-3"><dt className="text-[9px] text-app-muted">Simulation prerequisites</dt><dd className="text-[9px] font-semibold text-app-text">{systemStatus?.sumo.available ? 'SUMO ready' : 'Optional / unavailable'}</dd></div>
        </dl>
      </Panel>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-app-line pt-3 text-[9px] text-app-muted"><span>Map and theme preferences are stored locally. Live traffic remains backend-authoritative.</span><button onClick={() => setMapPreferences(defaultMapPreferences)} className="font-semibold text-accent">Reset map defaults</button></div>
  </PageContainer>
}
