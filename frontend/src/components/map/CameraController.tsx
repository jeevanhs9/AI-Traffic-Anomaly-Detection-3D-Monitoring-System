import { useCallback, useEffect } from 'react'
import { LocateFixed, Radio, RadioTower } from 'lucide-react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { Anomaly, Camera } from '../../types'
import type { MapVehicle } from './types'

export interface AnomalyFocusRequest {
  token: number
  anomaly: Anomaly
}

function hasMapLatitude(latitude: number | null): latitude is number {
  return typeof latitude === 'number' && Number.isFinite(latitude) && latitude >= -85.0511 && latitude <= 85.0511
}

interface CameraControllerProps {
  map: MapLibreMap | null
  camera: Camera | null
  focusRequest: AnomalyFocusRequest | null
  followAnomaly: boolean
  onFollowChange: (follow: boolean) => void
  selectedVehicle: MapVehicle | null
  followVehicle: boolean
  onFollowVehicleChange: (follow: boolean) => void
  onOverview: () => void
  visible?: boolean
}

export function CameraController({ map, camera, focusRequest, followAnomaly, onFollowChange, selectedVehicle, followVehicle, onFollowVehicleChange, onOverview, visible = true }: CameraControllerProps) {
  const focusCamera = useCallback(() => {
    if (!map || !camera || camera.latitude === null || camera.longitude === null) return
    const currentBearing = map.getBearing()
    map.easeTo({
      center: [camera.longitude, camera.latitude],
      zoom: Math.max(map.getZoom(), 15.5),
      pitch: Math.max(map.getPitch(), 58),
      bearing: currentBearing - 24,
      duration: 1_450,
      essential: true,
    })
  }, [camera, map])

  useEffect(() => {
    const anomaly = focusRequest?.anomaly
    if (!map || !focusRequest || !anomaly || !hasMapLatitude(anomaly.latitude) || anomaly.longitude === null) return
    if (!Number.isFinite(anomaly.longitude) || anomaly.longitude < -180 || anomaly.longitude > 180) return
    map.stop()
    map.easeTo({
      center: [anomaly.longitude, anomaly.latitude],
      zoom: Math.max(map.getZoom(), 16.5),
      pitch: 66,
      bearing: map.getBearing() + 32,
      duration: 1_850,
      easing: (progress) => 1 - (1 - progress) ** 3,
      essential: true,
    })
  }, [focusRequest?.token, map])

  useEffect(() => {
    if (!map || !followVehicle || !selectedVehicle) return
    map.easeTo({
      center: [selectedVehicle.longitude, selectedVehicle.latitude],
      zoom: Math.max(16.5, map.getZoom()),
      pitch: Math.max(60, map.getPitch()),
      duration: 520,
      essential: true,
    })
  }, [followVehicle, map, selectedVehicle?.latitude, selectedVehicle?.longitude, selectedVehicle?.timestamp])

  const hasGeo = Boolean(camera && camera.latitude !== null && camera.longitude !== null)

  if (!visible) return null

  return (
    <div className="absolute right-3 top-[124px] z-10 flex max-w-[calc(100%-24px)] flex-wrap justify-end gap-1.5 sm:right-4 sm:top-[66px]">
      <button
        type="button"
        onClick={() => onFollowChange(!followAnomaly)}
        aria-pressed={followAnomaly}
        title="Automatically follow incoming anomaly events"
        className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[10px] font-semibold shadow-lg backdrop-blur-md transition ${followAnomaly ? 'border-red-300/40 bg-red-950/90 text-red-100' : 'border-white/10 bg-[#0b1118]/90 text-slate-300 hover:border-red-300/30 hover:text-white'}`}
      >
        <RadioTower size={13} className={followAnomaly ? 'animate-pulse text-red-300' : ''} />
        {followAnomaly ? 'FOLLOW ANOMALY · ON' : 'FOLLOW ANOMALY'}
      </button>
      <button
        type="button"
        disabled={!selectedVehicle}
        onClick={() => onFollowVehicleChange(!followVehicle)}
        aria-pressed={followVehicle}
        title={selectedVehicle ? `Follow vehicle ${selectedVehicle.trackId}` : 'Select a vehicle on the map first'}
        className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[10px] font-semibold shadow-lg backdrop-blur-md transition ${followVehicle ? 'border-blue-300/40 bg-blue-950/90 text-blue-100' : 'border-white/10 bg-[#0b1118]/90 text-slate-300 hover:border-blue-300/30 hover:text-white'} disabled:cursor-not-allowed disabled:opacity-40`}
      >
        <Radio size={13} />{followVehicle ? `FOLLOW #${selectedVehicle?.trackId}` : 'FOLLOW VEHICLE'}
      </button>
      <button
        type="button"
        onClick={onOverview}
        title="Reset to Bengaluru overview"
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-[#0b1118]/90 px-3 text-[10px] font-semibold text-slate-200 shadow-lg backdrop-blur-md transition hover:border-accent/30 hover:text-accent"
      ><LocateFixed size={13} />Overview</button>
      <button
        type="button"
        onClick={focusCamera}
        disabled={!hasGeo}
        title={hasGeo ? 'Cinematic focus on selected camera' : 'Camera has no geographic coordinates'}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-[#0b1118]/90 px-3 text-[10px] font-semibold text-slate-200 shadow-lg backdrop-blur-md transition hover:border-accent/30 hover:text-accent disabled:cursor-not-allowed disabled:text-slate-600"
      >
        <LocateFixed size={13} />Focus camera
      </button>
    </div>
  )
}
