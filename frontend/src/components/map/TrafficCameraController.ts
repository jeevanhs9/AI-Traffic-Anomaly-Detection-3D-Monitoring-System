export type TrafficCameraPreset =
  | 'OVERVIEW'
  | 'TOP_DOWN'
  | 'AMBULANCE'
  | 'HOSPITAL'
  | 'VEHICLE'
  | 'INTERSECTION'
  | 'HOTSPOT'
  | 'LOCATION'
  | 'CORRIDOR'
  | 'ROAD_LEVEL'
  | 'CINEMATIC'

export interface CameraPose {
  yaw: number
  pitch: number
  distance: number
  panX: number
  panZ: number
}

/** Input and damping state for the existing Three.js perspective camera. */
export class TrafficCameraController {
  private readonly minimumClearance = 75
  private readonly roadLevelMinDistance = 18
  readonly minDistance: number
  readonly maxDistance: number
  private yaw = 0.25
  private targetYaw = 0.25
  private pitch = 0.72
  private targetPitch = 0.72
  private distance: number
  private targetDistance: number
  private preset: TrafficCameraPreset = 'OVERVIEW'
  private panX = 0
  private panZ = 0
  private targetPanX = 0
  private targetPanZ = 0

  constructor(initialDistance: number) {
    this.minDistance = 90
    this.maxDistance = Math.max(1_200, initialDistance * 4)
    this.distance = this.clampDistance(initialDistance)
    this.targetDistance = this.distance
  }

  rotate(deltaX: number, deltaY: number): void {
    this.targetYaw -= deltaX * 0.006
    // Keep enough camera height to stay above ground and low buildings.
    this.targetPitch = Math.max(0.58, Math.min(1.34, this.targetPitch - deltaY * 0.004))
  }

  zoom(deltaY: number): void {
    const exponent = Math.max(-0.45, Math.min(0.45, deltaY * 0.0012))
    this.targetDistance = this.clampDistance(this.targetDistance * Math.exp(exponent))
  }

  pan(deltaX: number, deltaY: number, viewportHeight: number): void {
    const scale = this.distance / Math.max(1, viewportHeight)
    const rightX = Math.cos(this.yaw)
    const rightZ = -Math.sin(this.yaw)
    const towardCameraX = Math.sin(this.yaw)
    const towardCameraZ = Math.cos(this.yaw)
    this.targetPanX += -deltaX * scale * rightX + deltaY * scale * towardCameraX
    this.targetPanZ += -deltaX * scale * rightZ + deltaY * scale * towardCameraZ
  }

  applyPreset(preset: TrafficCameraPreset, initialDistance: number, vehicleDirection?: string | null): void {
    this.preset = preset
    this.targetPanX = 0
    this.targetPanZ = 0
    if (preset === 'OVERVIEW' || preset === 'TOP_DOWN') {
      this.targetDistance = this.clampDistance(initialDistance)
      this.targetYaw = 0.25
      this.targetPitch = 0.66
      return
    }
    if (preset === 'INTERSECTION' || preset === 'HOTSPOT') {
      this.targetDistance = this.clampDistance(115)
      this.targetPitch = 0.76
      return
    }
    if (preset === 'ROAD_LEVEL') {
      this.targetPitch = 0.62
      const roadViewYaw: Record<string, number> = {
        north: Math.PI,
        east: -Math.PI / 2,
        south: 0,
        west: Math.PI / 2,
      }
      if (vehicleDirection && vehicleDirection in roadViewYaw) {
        this.targetDistance = this.clampDistance(34)
        this.targetYaw = roadViewYaw[vehicleDirection]
      } else this.targetDistance = this.clampDistance(150)
      return
    }
    if (preset === 'CORRIDOR') {
      this.targetDistance = this.clampDistance(Math.max(260, initialDistance * 0.88))
      this.targetPitch = 0.78
      return
    }
    if (preset === 'HOSPITAL') {
      this.targetDistance = this.clampDistance(165)
      this.targetPitch = 0.78
      return
    }
    if (preset === 'CINEMATIC') {
      this.targetDistance = this.clampDistance(260)
      this.targetPitch = 0.76
      this.targetYaw += Math.PI * 0.35
      return
    }
    this.targetDistance = this.clampDistance(175)
    this.targetPitch = 0.72
  }

  update(): CameraPose {
    this.yaw += (this.targetYaw - this.yaw) * 0.12
    this.pitch += (this.targetPitch - this.pitch) * 0.12
    const safeDistance = this.preset === 'ROAD_LEVEL'
      ? this.roadLevelMinDistance
      : Math.max(this.minDistance, this.minimumClearance / Math.sin(this.pitch))
    this.distance += (Math.max(this.targetDistance, safeDistance) - this.distance) * 0.14
    this.panX += (this.targetPanX - this.panX) * 0.16
    this.panZ += (this.targetPanZ - this.panZ) * 0.16
    return { yaw: this.yaw, pitch: this.pitch, distance: this.distance, panX: this.panX, panZ: this.panZ }
  }

  zoomRatio(referenceDistance: number): number {
    const safeDistance = this.preset === 'ROAD_LEVEL'
      ? this.roadLevelMinDistance
      : Math.max(this.minDistance, this.minimumClearance / Math.sin(this.targetPitch))
    return referenceDistance / Math.max(this.targetDistance, safeDistance)
  }

  private clampDistance(value: number): number {
    const minimum = this.preset === 'ROAD_LEVEL' ? this.roadLevelMinDistance : this.minDistance
    return Math.max(minimum, Math.min(this.maxDistance, value))
  }
}
