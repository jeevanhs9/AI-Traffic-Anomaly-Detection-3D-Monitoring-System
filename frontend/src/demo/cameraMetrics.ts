import type { MapVehicle } from '../components/map/types'
import type { AdaptiveControllerDebug, SignalVisual } from './simulationEngine'

export interface IntersectionCameraMetrics {
  queue: number
  approaching: number
  incoming: number
  outgoing: number
  averageWaitingSeconds: number | null
  demandScore: number
  demandLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
}

export function getIntersectionCameraMetrics(
  signal: SignalVisual,
  controller: AdaptiveControllerDebug | undefined,
  vehicles: MapVehicle[],
  intersectionNodeId = signal.id,
): IntersectionCameraMetrics {
  const queue = controller
    ? controller.northSouth.queue + controller.eastWest.queue
    : signal.queue
  const approaching = controller
    ? controller.northSouth.approaching + controller.eastWest.approaching
    : 0
  const totalWaiting = controller
    ? controller.northSouth.totalWaitingSeconds + controller.eastWest.totalWaitingSeconds
    : null
  const averageWaitingSeconds = totalWaiting === null
    ? null
    : queue > 0 ? totalWaiting / queue : 0
  const incoming = vehicles.filter((vehicle) => vehicle.currentWaypoint === intersectionNodeId).length
  const outgoing = vehicles.filter((vehicle) => {
    const segment = vehicle.currentRouteSegment
    return segment !== undefined && vehicle.routeNodeIds?.[segment] === intersectionNodeId
  }).length
  // One waiting-time point represents five seconds, keeping the mixed-unit
  // score legible while using only values already present in the snapshot.
  const demandScore = queue + approaching + (averageWaitingSeconds ?? 0) / 5
  const demandLevel = demandScore >= 24 ? 'CRITICAL'
    : demandScore >= 14 ? 'HIGH'
      : demandScore >= 6 ? 'MEDIUM' : 'LOW'
  return { queue, approaching, incoming, outgoing, averageWaitingSeconds, demandScore, demandLevel }
}

export function findTrafficHotspot(
  signals: SignalVisual[],
  controllers: Record<string, AdaptiveControllerDebug>,
  vehicles: MapVehicle[],
  intersectionNodeIds: string[] = [],
): { index: number; signal: SignalVisual; metrics: IntersectionCameraMetrics } | null {
  let hotspot: { index: number; signal: SignalVisual; metrics: IntersectionCameraMetrics } | null = null
  for (const [index, signal] of signals.entries()) {
    const metrics = getIntersectionCameraMetrics(signal, controllers[signal.id], vehicles, intersectionNodeIds[index] ?? signal.id)
    if (!hotspot || metrics.demandScore > hotspot.metrics.demandScore) hotspot = { index, signal, metrics }
  }
  return hotspot
}
