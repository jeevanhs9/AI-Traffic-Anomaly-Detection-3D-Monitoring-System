import type { VehicleViolationRecord, VehicleViolationType, ViolationSourceMode } from '../types'

export type VehicleViolationSummary = Record<VehicleViolationType, number>

export interface ActiveViolationVehicle {
  violationTypes: VehicleViolationType[]
}

/** Counts the currently visible violation records, including record-only demos. */
export function countActiveViolations(vehicles: ActiveViolationVehicle[]): VehicleViolationSummary {
  return vehicles.reduce<VehicleViolationSummary>((counts, vehicle) => {
    for (const type of vehicle.violationTypes) counts[type] += 1
    return counts
  }, { OVER_SPEEDING: 0, WRONG_WAY: 0, WRONG_LANE: 0, RED_LIGHT: 0 })
}

/** Keeps stored and session history inside the selected source and demo toggle. */
export function filterViolationEvents<T extends Pick<VehicleViolationRecord, 'source_mode' | 'registration_number'>>(
  events: T[],
  sourceMode: ViolationSourceMode,
  demoViolationsEnabled: boolean,
  demoRegistrations: ReadonlySet<string>,
): T[] {
  return events.filter((event) => event.source_mode === sourceMode
    && !(sourceMode === 'SIMULATION' && !demoViolationsEnabled && demoRegistrations.has(event.registration_number)))
}
