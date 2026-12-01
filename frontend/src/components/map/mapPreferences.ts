export interface MapPreferences {
  dimension: '3d' | '2d'
  buildings: boolean
  traffic: boolean
  density: boolean
  trails: boolean
  vehicles: boolean
  flow: boolean
  anomalies: boolean
}

export const defaultMapPreferences: MapPreferences = {
  dimension: '3d',
  buildings: true,
  traffic: true,
  density: true,
  trails: true,
  vehicles: true,
  flow: true,
  anomalies: true,
}

export function readMapPreferences(): MapPreferences {
  try {
    const value = window.localStorage.getItem('traffic-ops-map-preferences')
    return value ? { ...defaultMapPreferences, ...JSON.parse(value) as Partial<MapPreferences> } : defaultMapPreferences
  } catch {
    return defaultMapPreferences
  }
}

export function saveMapPreferences(preferences: MapPreferences) {
  window.localStorage.setItem('traffic-ops-map-preferences', JSON.stringify(preferences))
}
