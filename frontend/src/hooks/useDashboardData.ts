import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../services/api'
import { anomalySocket, trafficSocket } from '../services/websocket'
import type {
  Anomaly,
  AnomalyMessage,
  Camera,
  SocketState,
  TrafficMetric,
  TrafficUpdateMessage,
  SourceMode,
  TrackedVehicleUpdate,
  VehicleRecord,
} from '../types'

const HISTORY_LIMIT = 500

function metricKey(metric: TrafficMetric): string {
  return `${metric.session_id ?? 'stored'}:${metric.frame_number ?? metric.timestamp}`
}

function mergeMetrics(existing: TrafficMetric[], incoming: TrafficMetric[]): TrafficMetric[] {
  const rows = new Map<string, TrafficMetric>()
  for (const metric of [...existing, ...incoming]) rows.set(metricKey(metric), metric)
  return [...rows.values()]
    .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp))
    .slice(-HISTORY_LIMIT)
}

function mergeAnomalies(existing: Anomaly[], incoming: Anomaly[]): Anomaly[] {
  const rows = new Map<string, Anomaly>()
  for (const anomaly of [...existing, ...incoming]) rows.set(String(anomaly.id), anomaly)
  return [...rows.values()]
    .sort((left, right) => Date.parse(right.detected_at) - Date.parse(left.detected_at))
    .slice(0, HISTORY_LIMIT)
}

export function useDashboardData(sourceMode: SourceMode, historyHours = 6) {
  const liveAnomalySequence = useRef(0)
  const pendingCameraSelection = useRef<number | null>(null)
  const [cameras, setCameras] = useState<Camera[]>([])
  const [selectedCameraId, setSelectedCameraId] = useState<number | null>(null)
  const [cameraLoading, setCameraLoading] = useState(true)
  const [currentMetric, setCurrentMetric] = useState<TrafficMetric | null>(null)
  const [history, setHistory] = useState<TrafficMetric[]>([])
  const [anomalies, setAnomalies] = useState<Anomaly[]>([])
  const [trackedVehicles, setTrackedVehicles] = useState<TrackedVehicleUpdate[]>([])
  const [registeredVehicles, setRegisteredVehicles] = useState<VehicleRecord[]>([])
  const [latestLiveAnomaly, setLatestLiveAnomaly] = useState<{ sequence: number; anomaly: Anomaly } | null>(null)
  const [anomaliesLoading, setAnomaliesLoading] = useState(false)
  const [trafficSocketState, setTrafficSocketState] = useState<SocketState>('connecting')
  const [anomalySocketState, setAnomalySocketState] = useState<SocketState>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    setCameraLoading(true)
    api.cameras(controller.signal)
      .then((items) => {
        setCameras(items)
        const eligible = items.filter((camera) => camera.source_type === sourceMode)
        setError(null)
        setSelectedCameraId((current) => {
          const preferred = pendingCameraSelection.current
          if (preferred !== null && eligible.some((camera) => camera.id === preferred)) {
            pendingCameraSelection.current = null
            return preferred
          }
          if (preferred !== null) return preferred
          if (current !== null && eligible.some((camera) => camera.id === current)) return current
          return eligible[0]?.id ?? null
        })
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Could not load cameras.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCameraLoading(false)
      })
    return () => controller.abort()
  }, [refreshKey, sourceMode])

  useEffect(() => {
    const eligible = cameras.filter((camera) => camera.source_type === sourceMode)
    if (pendingCameraSelection.current !== null) {
      if (eligible.some((camera) => camera.id === pendingCameraSelection.current)) {
        const preferred = pendingCameraSelection.current
        pendingCameraSelection.current = null
        if (selectedCameraId !== preferred) setSelectedCameraId(preferred)
      }
      return
    }
    if (selectedCameraId !== null && eligible.some((camera) => camera.id === selectedCameraId)) return
    setSelectedCameraId(eligible[0]?.id ?? null)
  }, [cameras, selectedCameraId, sourceMode])

  const selectCamera = useCallback((cameraId: number) => {
    if (!cameras.some((camera) => camera.id === cameraId)) pendingCameraSelection.current = cameraId
    setSelectedCameraId(cameraId)
  }, [cameras])

  useEffect(() => {
    if (selectedCameraId === null) {
      setCurrentMetric(null)
      setHistory([])
      setAnomalies([])
      setTrackedVehicles([])
      setRegisteredVehicles([])
      setAnomaliesLoading(false)
      return
    }
    const controller = new AbortController()
    setCurrentMetric(null)
    setHistory([])
    setAnomalies([])
    setTrackedVehicles([])
    setRegisteredVehicles([])
    setAnomaliesLoading(true)

    Promise.all([
      api.currentTraffic(controller.signal),
      api.trafficHistory(selectedCameraId, controller.signal, historyHours),
      api.anomalies(selectedCameraId, controller.signal),
    ])
      .then(([currentRows, historyRows, anomalyRows]) => {
        if (controller.signal.aborted) return
        const current = currentRows.find((metric) => metric.camera_id === selectedCameraId) ?? null
        setCurrentMetric((live) => {
          if (!live) return current
          return current && Date.parse(current.timestamp) > Date.parse(live.timestamp) ? current : live
        })
        setHistory((live) => mergeMetrics(historyRows, live))
        setAnomalies((live) => mergeAnomalies(live, anomalyRows))
        setAnomaliesLoading(false)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setAnomaliesLoading(false)
          setError(reason instanceof Error ? reason.message : 'Could not load traffic data.')
        }
      })
    return () => controller.abort()
  }, [historyHours, selectedCameraId, refreshKey])

  useEffect(() => {
    if (selectedCameraId === null) {
      setRegisteredVehicles([])
      return
    }
    const controller = new AbortController()
    api.vehicles(selectedCameraId, controller.signal)
      .then((items) => { if (!controller.signal.aborted) setRegisteredVehicles(items) })
      .catch(() => { if (!controller.signal.aborted) setRegisteredVehicles([]) })
    return () => controller.abort()
  }, [selectedCameraId, refreshKey])

  useEffect(() => {
    const onTraffic = (message: TrafficUpdateMessage) => {
      if (message.camera_id !== selectedCameraId) return
      const metric: TrafficMetric = {
        ...message.metrics,
        camera_id: message.camera_id,
        timestamp: message.timestamp,
        session_id: message.session_id,
        frame_number: message.frame_number,
      }
      setCurrentMetric(metric)
      setHistory((rows) => mergeMetrics(rows, [metric]))
      setTrackedVehicles(message.tracked_vehicles ?? [])
      setError(null)
    }
    const onAnomaly = (message: AnomalyMessage) => {
      if (message.camera_id !== selectedCameraId) return
      setAnomalies((rows) => mergeAnomalies(rows, [message]))
      setLatestLiveAnomaly({ sequence: ++liveAnomalySequence.current, anomaly: message })
    }

    const traffic = trafficSocket(onTraffic, setTrafficSocketState)
    const anomaly = anomalySocket(onAnomaly, setAnomalySocketState)
    return () => {
      traffic.close()
      anomaly.close()
    }
  }, [selectedCameraId])

  // REST polling keeps read-only pages useful if a reverse proxy or browser
  // blocks WebSockets. The socket status remains visible so fallback is clear.
  useEffect(() => {
    if (trafficSocketState === 'connected' && anomalySocketState === 'connected') return
    const timer = window.setInterval(refresh, 5_000)
    return () => window.clearInterval(timer)
  }, [anomalySocketState, refresh, trafficSocketState])

  const selectedCamera = useMemo(
    () => cameras.find((camera) => camera.id === selectedCameraId) ?? null,
    [cameras, selectedCameraId],
  )

  return {
    cameras,
    selectedCamera,
    selectedCameraId,
    setSelectedCameraId: selectCamera,
    cameraLoading,
    currentMetric,
    history,
    anomalies,
    trackedVehicles,
    registeredVehicles,
    latestLiveAnomaly,
    anomaliesLoading,
    trafficSocketState,
    anomalySocketState,
    error,
    refresh,
  }
}
