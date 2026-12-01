import type { GeoPoint } from '../components/map/types'

export const DEMO_CENTER: GeoPoint = { longitude: 77.5946, latitude: 12.9716 }
export const DEMO_ROADS = 90
export const DEMO_INTERSECTIONS = 3
export const DEMO_VEHICLE_COUNT = 56
// Presentation-only sequence configuration; each action below still invokes
// the corresponding real simulation-engine operation in DemoSimulationPage.
export const AUTO_DEMO_SEQUENCE = [
  { action: 'NORMAL', label: 'Normal traffic', durationMs: 16_000, expected: 'Baseline arrivals and normal signal timing.' },
  { action: 'PEAK_HOUR', label: 'Peak traffic demand', durationMs: 18_000, expected: 'Higher arrivals can raise density and queues.' },
  { action: 'TRAFFIC_SURGE', label: 'Traffic surge arrivals', durationMs: 15_000, expected: 'A short burst of arrivals builds traffic quickly.' },
  { action: 'CONGESTION', label: 'Congestion and queue build', durationMs: 23_000, expected: 'Reduced speeds and a growing signal queue.' },
  { action: 'ADAPTIVE_RECOVERY', label: 'Adaptive recovery', durationMs: 20_000, expected: 'Adaptive phases respond to measured approach demand.' },
  { action: 'AMBULANCE_DISPATCH', label: 'Ambulance dispatch', durationMs: 2_500, expected: 'A simulated ambulance enters the active road network.' },
  { action: 'EMERGENCY_CORRIDOR', label: 'Emergency corridor route', durationMs: 0, expected: 'Signals prepare the route and grant priority after clearance.' },
  { action: 'NORMAL_RECOVERY', label: 'Normal traffic recovery', durationMs: 8_000, expected: 'The arrival profile returns to normal traffic.' },
] as const
export const AUTO_DEMO_ROUTE_TIMEOUT_MS = 75_000
// Approximate maximum vehicles per road segment before the demo corridor is full.
export const DEMO_VEHICLES_PER_ROAD_DENSITY = 8
// Scenario profiles tune actual arrival rate, physical speed and occupancy
// ceiling; dashboard metrics continue to be computed from live engine objects.
export const SCENARIO_TRAFFIC = {
  NORMAL: { arrivalsPerSecond: 0.55, activeLimit: 58, speedFactor: 1 },
  UNBALANCED: { arrivalsPerSecond: 0.72, activeLimit: 66, speedFactor: 0.95 },
  // Reverse-direction pressure is used by deterministic controller validation;
  // the dashboard continues to expose the existing UNBALANCED scenario.
  UNBALANCED_NS: { arrivalsPerSecond: 0.72, activeLimit: 66, speedFactor: 0.95 },
  UNBALANCED_EW: { arrivalsPerSecond: 0.72, activeLimit: 66, speedFactor: 0.95 },
  PEAK_HOUR: { arrivalsPerSecond: 1.8, activeLimit: 110, speedFactor: 0.72 },
  TRAFFIC_SURGE: { arrivalsPerSecond: 3.2, activeLimit: 145, speedFactor: 0.78 },
  // The local fallback graph has only twelve bidirectional road segments.
  // Keep congestion above the peak profile without oversaturating every lane.
  CONGESTION: { arrivalsPerSecond: 1.5, activeLimit: 125, speedFactor: 0.42 },
  AMBULANCE: { arrivalsPerSecond: 0.55, activeLimit: 58, speedFactor: 1 },
} as const
export const DEMO_TICK_MS = 50
export const EMERGENCY_PRIORITY_LOOKAHEAD_METERS = 500
export const METERS_PER_DEGREE_LAT = 110_540
export const DEMO_LANE_WIDTH_METERS = 3.2

export const SIGNAL_TIMING = {
  minGreenSeconds: 12,
  maxGreenSeconds: 34,
  adaptiveBaseGreenSeconds: 18,
  adaptiveEvaluationIntervalSeconds: 3,
  adaptiveExtensionSeconds: 5,
  adaptiveApproachLookaheadMeters: 260,
  adaptiveQueueWeight: 4,
  adaptiveApproachingWeight: 1.2,
  adaptiveAverageWaitWeight: 0.8,
  adaptiveOldestWaitWeight: 0.35,
  adaptiveTotalWaitWeight: 0.04,
  adaptiveStarvationSeconds: 24,
  adaptiveSwitchScoreMargin: 8,
  adaptiveSwitchDemandRatio: 1.6,
  adaptiveExtensionScoreMargin: 10,
  adaptiveExtensionDemandRatio: 1.5,
  adaptiveMinimumDemandScore: 10,
  fixedGreenSeconds: 18,
  yellowSeconds: 3,
  redClearanceSeconds: 1.5,
  stopLineMeters: 13,
  vehicleGapMeters: 8,
  maxWaitSeconds: 48,
} as const

export function offsetGeoPoint(center: GeoPoint, eastMeters: number, northMeters: number): GeoPoint {
  const longitudeMeters = METERS_PER_DEGREE_LAT * Math.cos(center.latitude * Math.PI / 180)
  return {
    longitude: center.longitude + eastMeters / Math.max(1, longitudeMeters),
    latitude: center.latitude + northMeters / METERS_PER_DEGREE_LAT,
  }
}
