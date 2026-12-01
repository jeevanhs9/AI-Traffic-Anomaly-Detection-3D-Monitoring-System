import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Play, RadioTower, Square, TriangleAlert } from 'lucide-react'
import { api } from '../services/api'
import type { SimulationScenario, SimulationStatus } from '../types'
import { Link } from 'react-router-dom'

interface SimulationControlProps {
  onStarted: (cameraId: number) => void
}

export function SimulationControl({ onStarted }: SimulationControlProps) {
  const [scenarios, setScenarios] = useState<SimulationScenario[]>([])
  const [status, setStatus] = useState<SimulationStatus | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const lastNotifiedCamera = useRef<number | null>(null)
  const onStartedRef = useRef(onStarted)

  useEffect(() => { onStartedRef.current = onStarted }, [onStarted])

  useEffect(() => {
    let active = true
    let timer: number | undefined
    let retryDelay = 5_000
    const load = async () => {
      let failed = false
      try {
        const [scenarioRows, current] = await Promise.all([api.simulationScenarios(), api.simulationStatus()])
        if (!active) return
        setScenarios(scenarioRows)
        setStatus(current)
        setError(null)
        retryDelay = 15_000
        if (current.camera_id && current.camera_id !== lastNotifiedCamera.current) {
          lastNotifiedCamera.current = current.camera_id
          onStartedRef.current(current.camera_id)
        }
      } catch (reason) {
        failed = true
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load simulation status.')
      } finally {
        if (active) {
          timer = window.setTimeout(() => { void load() }, retryDelay)
          if (failed) retryDelay = Math.min(retryDelay * 2, 30_000)
        }
      }
    }
    void load()
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer) }
  }, [])

  const startScenario = async (scenarioId: string) => {
    setBusy(scenarioId)
    setError(null)
    try {
      const next = await api.startSimulation(scenarioId)
      setStatus((current) => current ? { ...current, ...next } : null)
      if (next.camera_id) {
        lastNotifiedCamera.current = next.camera_id
        onStartedRef.current(next.camera_id)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start the SUMO simulation.')
    } finally {
      setBusy(null)
    }
  }

  const stop = async () => {
    setBusy('STOP')
    setError(null)
    try {
      const stopped = await api.stopSimulation()
      setStatus((current) => current ? { ...current, ...stopped } : null)
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not stop the simulation.') }
    finally { setBusy(null) }
  }

  const running = status?.status === 'RUNNING'
  const ready = status?.prerequisites.available === true

  return (
    <section className="rounded-xl border border-amber-300/20 bg-panel shadow-panel" aria-label="SUMO simulation controls">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-amber-300/10 text-amber-200"><RadioTower size={15} /></div>
          <div>
            <h2 className="text-xs font-semibold text-slate-100">SUMO demo controller</h2>
            <p className="mt-0.5 text-[10px] text-muted">Outputs are simulated, not real-world measurements.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[9px] font-bold tracking-wide ${running ? 'border-emerald-300/25 bg-emerald-300/10 text-emerald-200' : status?.status === 'ERROR' ? 'border-red-300/25 bg-red-300/10 text-red-200' : 'border-slate-600/60 bg-slate-800/60 text-slate-400'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${running ? 'animate-pulse bg-emerald-300' : status?.status === 'ERROR' ? 'bg-red-300' : 'bg-slate-500'}`} />
            {status?.status ?? 'CHECKING'}{status?.scenario ? ` · ${status.scenario.replaceAll('_', ' ')}` : ''}
          </span>
          {running && <button type="button" disabled={busy !== null} onClick={() => void stop()} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-[9px] font-bold text-slate-200 hover:bg-white/5 disabled:opacity-50"><Square size={11} />STOP</button>}
        </div>
      </div>

      <div className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(245px,0.62fr)]">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {scenarios.map((scenario) => (
            <button key={scenario.id} type="button" title={scenario.description} disabled={!ready || busy !== null}
              onClick={() => void startScenario(scenario.id)}
              className={`min-h-[68px] rounded-lg border px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${status?.scenario === scenario.id && running ? 'border-amber-200/40 bg-amber-200/[0.08]' : 'border-line bg-[#101821] hover:border-slate-500'}`}>
              <span className="flex items-center justify-between gap-2 text-[10px] font-semibold text-slate-100"><span>{scenario.label}</span>{busy === scenario.id ? <span className="h-3 w-3 animate-spin rounded-full border border-amber-200 border-t-transparent" /> : <Play size={11} className="shrink-0 text-amber-200" />}</span>
              <span className="mt-1 block text-[9px] leading-4 text-slate-500">{scenario.description}</span>
            </button>
          ))}
        </div>

        <div className="rounded-lg border border-line bg-[#101821] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400">Simulation readiness</p>
            <span className={`inline-flex items-center gap-1 text-[9px] font-semibold ${ready ? 'text-emerald-200' : 'text-amber-200'}`}>{ready ? <CheckCircle2 size={12} /> : <TriangleAlert size={12} />}{ready ? 'READY' : 'OPTIONAL SETUP NEEDED'}</span>
          </div>
          <p className="mt-2 text-[10px] leading-4 text-slate-400">SUMO CLI: {status?.prerequisites.binary ?? 'not found'} · TraCI: {status?.prerequisites.traci ? 'available' : 'not found'} · netconvert: {status?.prerequisites.netconvert ? 'available' : 'not found'}</p>
          {!ready && <p className="mt-2 text-[10px] leading-4 text-slate-500">SUMO is optional. The local three-intersection simulation is available <Link className="font-semibold text-amber-100 underline" to="/simulation">here</Link>. To enable SUMO controls, install <code className="text-amber-100">requirements-simulation.txt</code> and the SUMO CLI.</p>}
          {error && <p role="alert" className="mt-2 flex gap-1.5 break-words text-[10px] leading-4 text-red-200"><AlertCircle size={12} className="mt-0.5 shrink-0" />{error}</p>}
          {status?.status === 'ERROR' && status.error && <pre className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded bg-black/20 p-2 text-[9px] leading-4 text-red-100/70">{status.error}</pre>}
        </div>
      </div>
    </section>
  )
}
