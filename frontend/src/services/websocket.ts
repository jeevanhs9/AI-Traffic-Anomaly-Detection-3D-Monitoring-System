import type { AnomalyMessage, SocketState, TrafficUpdateMessage } from '../types'
import { websocketUrl } from './api'

type MessageHandler<T> = (message: T) => void

export interface SocketSubscription {
  close: () => void
}

function connect<T>(
  path: string,
  eventType: string,
  onMessage: MessageHandler<T>,
  onState: (state: SocketState) => void,
): SocketSubscription {
  let socket: WebSocket | undefined
  let retryTimer: number | undefined
  let stableTimer: number | undefined
  let retryDelay = 800
  let closedByClient = false

  const scheduleRetry = () => {
    if (closedByClient || retryTimer !== undefined) return
    // Keep reconnect attempts bounded and spaced out when an endpoint is down.
    const delay = retryDelay * (0.9 + Math.random() * 0.2)
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined
      open()
    }, delay)
    retryDelay = Math.min(retryDelay * 1.8, 15_000)
  }

  const open = () => {
    if (closedByClient) return
    onState('connecting')
    try {
      socket = new WebSocket(websocketUrl(path))
    } catch {
      onState('disconnected')
      scheduleRetry()
      return
    }
    const current = socket
    current.onopen = () => {
      if (socket !== current || closedByClient) return
      onState('connected')
      if (stableTimer !== undefined) window.clearTimeout(stableTimer)
      // Do not reset backoff for a socket that opens and immediately drops.
      stableTimer = window.setTimeout(() => {
        stableTimer = undefined
        retryDelay = 800
      }, 10_000)
    }
    current.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as { event?: string }
        if (parsed.event === eventType) onMessage(parsed as T)
      } catch {
        // Ignore malformed frames and keep the live dashboard connected.
      }
    }
    current.onerror = () => {
      // The corresponding close event schedules the single bounded retry.
      if (socket === current) current.close()
    }
    current.onclose = () => {
      if (socket !== current) return
      socket = undefined
      if (stableTimer !== undefined) window.clearTimeout(stableTimer)
      stableTimer = undefined
      onState('disconnected')
      scheduleRetry()
    }
  }

  open()
  return {
    close: () => {
      closedByClient = true
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      if (stableTimer !== undefined) window.clearTimeout(stableTimer)
      retryTimer = undefined
      stableTimer = undefined
      const active = socket
      socket = undefined
      if (active) {
        active.onopen = null
        active.onmessage = null
        active.onerror = null
        active.onclose = null
        active.close()
      }
    },
  }
}

export const trafficSocket = (
  onMessage: MessageHandler<TrafficUpdateMessage>,
  onState: (state: SocketState) => void,
) => connect('/ws/traffic', 'TRAFFIC_UPDATE', onMessage, onState)

export const anomalySocket = (
  onMessage: MessageHandler<AnomalyMessage>,
  onState: (state: SocketState) => void,
) => connect('/ws/anomalies', 'ANOMALY_DETECTED', onMessage, onState)
