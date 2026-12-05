import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react'
import { api } from '../services/api'
import { useDashboardData } from '../hooks/useDashboardData'
import { AUTO_DEMO_ROUTE_TIMEOUT_MS, AUTO_DEMO_SEQUENCE, DEMO_CENTER } from '../demo/demoConfig'
import { buildDemoNetwork, type DemoNetwork } from '../demo/demoNetwork'
import { TrafficSignalSimulationEngine } from '../demo/simulationEngine'
import type { AdaptiveControllerDebug, SignalMode, SimulationEvent, SimulationScenario, SimulationSnapshot, SignalVisual } from '../demo/simulationEngine'
import type { SourceMode, SystemStatus, TrafficMetric, Anomaly, TrackedVehicleUpdate } from '../types'
import type { MapVehicle } from '../components/map/types'

export type ThemeMode = 'dark' | 'light'

export interface SimulationHistoryPoint extends TrafficMetric {
  simulated_seconds: number
  queue_length: number
  average_wait_seconds: number
  completed_vehicles: number
  event_count: number
}

export interface SimulationRuntime {
  engine: TrafficSignalSimulationEngine
  network: DemoNetwork
  snapshot: SimulationSnapshot
  history: SimulationHistoryPoint[]
  running: boolean
  autoDemoRunning: boolean
  autoDemoPhase: number
  startDemo: () => void
  startAutoDemo: () => void
  stopAutoDemo: () => void
  reset: (signalMode?: SignalMode) => void
  pause: () => void
  resume: () => void
  setScenario: (scenario: SimulationScenario) => void
  setSignalMode: (mode: SignalMode) => void
  setDemoViolationsEnabled: (enabled: boolean) => void
  refresh: () => void
}

/** One source-aware snapshot for every page: simulation events stay separate from AI anomalies. */
export interface TrafficRuntimeState {
  source: 'live' | 'simulation'
  simulationStatus: 'initializing' | 'running' | 'paused' | 'stopped'
  simulationTime: number
  vehicles: MapVehicle[] | TrackedVehicleUpdate[]
  signals: SignalVisual[]
  metrics: TrafficMetric | null
  history: TrafficMetric[]
  anomalies: Anomaly[]
  simulationEvents: SimulationEvent[]
  emergency: {
    status: SimulationSnapshot['emergencyStatus']
    vehicle: MapVehicle | null
    destination: SimulationSnapshot['ambulanceDestination']
    etaSeconds: number | null
    corridorIntersectionIds: string[]
  } | null
  controllerState: Record<string, AdaptiveControllerDebug> | null
}
export type TrafficRuntime = TrafficRuntimeState

export interface TrafficRuntimeInputs {
  sourceMode: SourceMode
  snapshot: SimulationSnapshot
  simulationHistory: SimulationHistoryPoint[]
  runtimeRunning: boolean
  live: Pick<ReturnType<typeof useDashboardData>, 'currentMetric' | 'history' | 'anomalies' | 'trackedVehicles'>
}

export function buildTrafficRuntimeState({ sourceMode, snapshot, simulationHistory, runtimeRunning, live }: TrafficRuntimeInputs): TrafficRuntime {
  const isSimulation = sourceMode === 'SIMULATION'
  const latestSimulationMetric = simulationHistory.at(-1) ?? makeSimulationMetric(snapshot)
  const simulatedAmbulance = snapshot.vehicles.find((vehicle) => vehicle.id === snapshot.ambulanceId) ?? null
  return {
    source: isSimulation ? 'simulation' : 'live',
    simulationStatus: isSimulation ? (runtimeRunning ? 'running' : 'paused') : 'stopped',
    simulationTime: isSimulation ? snapshot.simulatedSeconds : 0,
    vehicles: isSimulation ? snapshot.vehicles : live.trackedVehicles,
    signals: isSimulation ? snapshot.signals : [],
    metrics: isSimulation ? latestSimulationMetric : live.currentMetric,
    history: isSimulation ? simulationHistory : live.history,
    anomalies: isSimulation ? [] : live.anomalies,
    simulationEvents: isSimulation ? snapshot.events : [],
    emergency: isSimulation ? {
      status: snapshot.emergencyStatus,
      vehicle: simulatedAmbulance,
      destination: snapshot.ambulanceDestination,
      etaSeconds: snapshot.ambulanceEtaSeconds,
      corridorIntersectionIds: snapshot.corridorIntersectionIds,
    } : null,
    controllerState: isSimulation ? snapshot.adaptiveControllers : null,
  }
}

interface TrafficContextValue {
  sourceMode: SourceMode
  setSourceMode: (mode: SourceMode) => void
  historyHours: number
  setHistoryHours: (hours: number) => void
  theme: ThemeMode
  setTheme: (theme: ThemeMode) => void
  systemStatus: SystemStatus | null
  backendConnected: boolean
  data: ReturnType<typeof useDashboardData>
  simulation: SimulationRuntime
  runtime: TrafficRuntime
}

const TrafficContext = createContext<TrafficContextValue | null>(null)

function storedTheme(): ThemeMode {
  return window.localStorage.getItem('traffic-ops-theme') === 'light' ? 'light' : 'dark'
}

function makeSimulationMetric(snapshot: SimulationSnapshot): SimulationHistoryPoint {
  return {
    camera_id: 0,
    timestamp: new Date().toISOString(),
    vehicle_count: snapshot.totalVehicles,
    average_speed: snapshot.averageSpeedKmh,
    speed_unit: 'simulated km/h',
    density: snapshot.density,
    flow_rate: snapshot.flowRatePerMinute,
    congestion_level: snapshot.densityLevel,
    stopped_vehicle_count: snapshot.waitingVehicles,
    simulated_seconds: snapshot.simulatedSeconds,
    queue_length: snapshot.queuedVehicles,
    average_wait_seconds: snapshot.averageWaitSeconds,
    completed_vehicles: snapshot.vehiclesCompleted,
    event_count: snapshot.events.length,
  }
}

export function TrafficProvider({ children }: PropsWithChildren) {
  const [sourceMode, setSourceMode] = useState<SourceMode>(() =>
    window.localStorage.getItem('traffic-ops-source') === 'SIMULATION' ? 'SIMULATION' : 'LIVE_VIDEO',
  )
  const [historyHours, setHistoryHours] = useState(6)
  const [theme, setTheme] = useState<ThemeMode>(storedTheme)
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null)
  // Live API state continues to be the one shared backend stream; local mode
  // consumes the in-memory engine below instead of backend SUMO camera records.
  const data = useDashboardData('LIVE_VIDEO', historyHours)

  const runtimeRef = useRef<{ network: DemoNetwork; engine: TrafficSignalSimulationEngine } | null>(null)
  if (runtimeRef.current === null) {
    const network = buildDemoNetwork([], DEMO_CENTER)
    runtimeRef.current = { network, engine: new TrafficSignalSimulationEngine(network, 'ADAPTIVE') }
  }
  const { network, engine } = runtimeRef.current
  const [snapshot, setSnapshot] = useState<SimulationSnapshot>(() => engine.getSnapshot())
  const [simulationHistory, setSimulationHistory] = useState<SimulationHistoryPoint[]>([])
  const [wantsToRun, setWantsToRun] = useState(true)
  const lastHistorySecond = useRef(-1)
  const autoDemoTimer = useRef<number | null>(null)
  const autoDemoToken = useRef(0)
  const [autoDemoRunning, setAutoDemoRunning] = useState(false)
  const [autoDemoPhase, setAutoDemoPhase] = useState(-1)
  const runtimeRunning = sourceMode === 'SIMULATION' && wantsToRun

  const refresh = useCallback(() => setSnapshot(engine.getSnapshot()), [engine])
  const stopAutoDemo = useCallback(() => {
    autoDemoToken.current += 1
    if (autoDemoTimer.current !== null) window.clearTimeout(autoDemoTimer.current)
    autoDemoTimer.current = null
    setAutoDemoRunning(false)
    setAutoDemoPhase(-1)
  }, [])
  const reset = useCallback((signalMode: SignalMode = 'ADAPTIVE') => {
    stopAutoDemo()
    engine.reset(signalMode)
    lastHistorySecond.current = -1
    setSimulationHistory([])
    setSnapshot(engine.getSnapshot())
  }, [engine, stopAutoDemo])
  const pause = useCallback(() => {
    engine.pause()
    setWantsToRun(false)
    setSnapshot(engine.getSnapshot())
  }, [engine])
  const resume = useCallback(() => {
    engine.resume()
    setWantsToRun(true)
  }, [engine])
  const setScenario = useCallback((scenario: SimulationScenario) => {
    engine.setScenario(scenario)
    setSnapshot(engine.getSnapshot())
  }, [engine])
  const setSignalMode = useCallback((mode: SignalMode) => {
    engine.setSignalMode(mode)
    setSnapshot(engine.getSnapshot())
  }, [engine])
  const setDemoViolationsEnabled = useCallback((enabled: boolean) => {
    engine.setDemoViolationsEnabled(enabled)
    setSnapshot(engine.getSnapshot())
  }, [engine])
  const startDemo = useCallback(() => {
    stopAutoDemo()
    engine.reset('ADAPTIVE')
    engine.setScenario('PEAK_HOUR')
    lastHistorySecond.current = -1
    setSimulationHistory([])
    setSnapshot(engine.getSnapshot())
    setWantsToRun(true)
    setSourceMode('SIMULATION')
  }, [engine, stopAutoDemo])

  const startAutoDemo = useCallback(() => {
    stopAutoDemo()
    const token = ++autoDemoToken.current
    engine.reset('FIXED')
    lastHistorySecond.current = -1
    setSimulationHistory([])
    setSnapshot(engine.getSnapshot())
    setWantsToRun(true)
    setSourceMode('SIMULATION')
    setAutoDemoRunning(true)

    const runPhase = (index: number) => {
      if (token !== autoDemoToken.current) return
      if (index >= AUTO_DEMO_SEQUENCE.length) {
        setAutoDemoRunning(false)
        setAutoDemoPhase(-1)
        engine.addEvent('Auto demo complete · adaptive control remains active', 'info', 'auto-demo-complete')
        setSnapshot(engine.getSnapshot())
        return
      }
      const phase = AUTO_DEMO_SEQUENCE[index]
      setAutoDemoPhase(index)
      const emergencyStage = phase.action === 'AMBULANCE_DISPATCH' || phase.action === 'EMERGENCY_CORRIDOR'
      engine.addEvent(`AUTO DEMO ${String(index + 1).padStart(2, '0')}/${AUTO_DEMO_SEQUENCE.length} · ${phase.label}`, emergencyStage ? 'priority' : 'info', `auto-phase-${index}`)
      if (phase.action === 'NORMAL') {
        engine.setScenario('NORMAL')
        engine.setSignalMode('FIXED')
      } else if (phase.action === 'PEAK_HOUR') {
        engine.setScenario('PEAK_HOUR')
      } else if (phase.action === 'TRAFFIC_SURGE') {
        engine.triggerTrafficSurge()
      } else if (phase.action === 'CONGESTION') {
        engine.createCongestion(engine.getSnapshot().signals[0]?.id ?? 'INTERSECTION 01')
      } else if (phase.action === 'ADAPTIVE_RECOVERY') {
        engine.setSignalMode('ADAPTIVE')
      } else if (phase.action === 'AMBULANCE_DISPATCH') {
        engine.setScenario('AMBULANCE')
      } else if (phase.action === 'NORMAL_RECOVERY') {
        engine.setSignalMode('ADAPTIVE')
        engine.setScenario('NORMAL')
      }
      setSnapshot(engine.getSnapshot())

      if (phase.action === 'EMERGENCY_CORRIDOR') {
        const startedAt = Date.now()
        const waitForRoute = () => {
          if (token !== autoDemoToken.current) return
          const current = engine.getSnapshot()
          setSnapshot(current)
          if (current.emergencyStatus === 'INACTIVE' || Date.now() - startedAt > AUTO_DEMO_ROUTE_TIMEOUT_MS) {
            autoDemoTimer.current = window.setTimeout(() => runPhase(index + 1), 1_200)
            return
          }
          autoDemoTimer.current = window.setTimeout(waitForRoute, 1_000)
        }
        autoDemoTimer.current = window.setTimeout(waitForRoute, Math.max(phase.durationMs, 18_000))
      } else {
        autoDemoTimer.current = window.setTimeout(() => runPhase(index + 1), phase.durationMs)
      }
    }
    runPhase(0)
  }, [engine, stopAutoDemo])

  useEffect(() => () => {
    autoDemoToken.current += 1
    if (autoDemoTimer.current !== null) window.clearTimeout(autoDemoTimer.current)
  }, [])

  useEffect(() => {
    window.localStorage.setItem('traffic-ops-source', sourceMode)
  }, [sourceMode])

  useEffect(() => {
    // An explicit switch back to live mode pauses local simulation and cancels
    // its remaining scheduled scenario phases instead of mutating hidden state.
    if (sourceMode !== 'SIMULATION' && autoDemoRunning) stopAutoDemo()
  }, [autoDemoRunning, sourceMode, stopAutoDemo])

  useEffect(() => {
    window.localStorage.setItem('traffic-ops-theme', theme)
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    if (!runtimeRunning) {
      engine.pause()
      engine.stop()
      return
    }
    engine.start(() => undefined)
    const timer = window.setInterval(() => {
      const next = engine.getSnapshot()
      setSnapshot(next)
      const elapsedSecond = Math.floor(next.simulatedSeconds)
      if (elapsedSecond > lastHistorySecond.current) {
        lastHistorySecond.current = elapsedSecond
        setSimulationHistory((previous) => [...previous, makeSimulationMetric(next)].slice(-600))
      }
    }, 200)
    return () => {
      window.clearInterval(timer)
      engine.pause()
      engine.stop()
    }
  }, [engine, runtimeRunning])

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const check = () => api.systemStatus(controller.signal)
      .then((status) => { if (active) setSystemStatus(status) })
      .catch(() => { if (active) setSystemStatus(null) })
    void check()
    const timer = window.setInterval(() => { void check() }, 15_000)
    return () => { active = false; controller.abort(); window.clearInterval(timer) }
  }, [])

  const simulation = useMemo<SimulationRuntime>(() => ({
    engine,
    network,
    snapshot,
    history: simulationHistory,
    running: runtimeRunning,
    autoDemoRunning,
    autoDemoPhase,
    startDemo,
    startAutoDemo,
    stopAutoDemo,
    reset,
    pause,
    resume,
    setScenario,
    setSignalMode,
    setDemoViolationsEnabled,
    refresh,
  }), [engine, network, snapshot, simulationHistory, runtimeRunning, autoDemoRunning, autoDemoPhase, startDemo, startAutoDemo, stopAutoDemo, reset, pause, resume, setScenario, setSignalMode, setDemoViolationsEnabled, refresh])

  const runtime = useMemo(() => buildTrafficRuntimeState({
    sourceMode,
    snapshot,
    simulationHistory,
    runtimeRunning,
    live: data,
  }), [data, runtimeRunning, simulationHistory, snapshot, sourceMode])

  const value = useMemo<TrafficContextValue>(() => ({
    sourceMode,
    setSourceMode,
    historyHours,
    setHistoryHours,
    theme,
    setTheme,
    systemStatus,
    backendConnected: systemStatus?.api === 'ok',
    data,
    simulation,
    runtime,
  }), [data, historyHours, runtime, simulation, sourceMode, systemStatus, theme])

  return <TrafficContext.Provider value={value}>{children}</TrafficContext.Provider>
}

export function useTraffic(): TrafficContextValue {
  const value = useContext(TrafficContext)
  if (!value) throw new Error('useTraffic must be used inside TrafficProvider.')
  return value
}
