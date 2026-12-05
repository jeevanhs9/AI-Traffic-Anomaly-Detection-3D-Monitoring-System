/**
 * Stable IDs refer to vehicles seeded by TrafficSignalSimulationEngine.
 * If one is no longer active, the engine selects the next active vehicle by
 * ascending simulation ID for that role. No vehicle is invented for the demo.
 */
export const DEMO_VIOLATION_SCENARIO = {
  speeding: [
    { preferredId: 5, registrationNumber: 'KA 05 EV 6412', targetSpeedKmh: 72, speedLimitKmh: 50 },
    { preferredId: 8, registrationNumber: 'KA 04 XY 6721', targetSpeedKmh: 68, speedLimitKmh: 40 },
  ],
  wrongWay: { preferredId: 7, registrationNumber: 'KA 01 AB 4521', expectedDirection: 'north' },
  redLight: { preferredId: 10, registrationNumber: 'KA 03 PQ 2198', recordOnly: true },
  wrongLane: { preferredId: 12, registrationNumber: 'KA 02 MN 7834', expectedLane: 0, actualLane: 1 },
} as const

export type DemoViolationType = 'OVER_SPEEDING' | 'WRONG_WAY' | 'WRONG_LANE' | 'RED_LIGHT'

export const DEMO_VIOLATION_REGISTRATIONS: Record<DemoViolationType, string[]> = {
  OVER_SPEEDING: DEMO_VIOLATION_SCENARIO.speeding.map((item) => item.registrationNumber),
  WRONG_WAY: [DEMO_VIOLATION_SCENARIO.wrongWay.registrationNumber],
  WRONG_LANE: [DEMO_VIOLATION_SCENARIO.wrongLane.registrationNumber],
  RED_LIGHT: [DEMO_VIOLATION_SCENARIO.redLight.registrationNumber],
}
