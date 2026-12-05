import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { GeoPoint, MapVehicle } from './types'
import type { MapDimension } from './MapControls'
import type { DemoNetwork, DemoRoadEdge, ApproachSide } from '../../demo/demoNetwork'
import type { SignalVisual, SimulationTimeOfDay } from '../../demo/simulationEngine'
import { TrafficCameraController, type TrafficCameraPreset } from './TrafficCameraController'
import { createRoadScene } from './roadMesh'
import { createUrbanEnvironment } from './UrbanEnvironment3D'
import { createHospitalModel } from './hospitalModel'
import { createVehicleGeometry, VEHICLE_PARTS, vehiclePaintColor } from './vehicleModels'
import type { VehicleType } from './vehicleModels'

const MAX_VEHICLES = 500
const TRAIL_LIMIT = 18
const SIDES: ApproachSide[] = ['NORTH', 'SOUTH', 'EAST', 'WEST']
const LIGHTS = ['RED', 'YELLOW', 'GREEN'] as const
const SIGNAL_FACING: Record<ApproachSide, { x: number; z: number }> = {
  NORTH: { x: 0, z: 1 }, SOUTH: { x: 0, z: -1 }, EAST: { x: -1, z: 0 }, WEST: { x: 1, z: 0 },
}
const ROAD_CAMERA_DIRECTIONS: Record<string, { x: number; z: number }> = {
  north: { x: 0, z: 1 }, east: { x: 1, z: 0 }, south: { x: 0, z: -1 }, west: { x: -1, z: 0 },
}
type SignalLight = typeof LIGHTS[number]
type RenderStatus = 'recovering' | 'ready' | 'unavailable'

interface VehicleTrack {
  vehicle: MapVehicle
  from: GeoPoint
  target: GeoPoint
  startedAt: number
  duration: number
  yaw: number
  paint: THREE.Color
}

interface SignalBulb {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>
  glow: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>
  intersectionIndex: number
  signalId: string
  side: ApproachSide
  light: SignalLight
}

interface DebugStats {
  width: number
  height: number
  clientWidth: number
  clientHeight: number
  drawingBufferWidth: number
  drawingBufferHeight: number
  rendererCanvasMatches: boolean
  objectCount: number
  fps: number
  context: string
}

export interface VehicleLayer3DProps {
  network: DemoNetwork
  vehicles: MapVehicle[]
  signals: SignalVisual[]
  visible?: boolean
  dimension: MapDimension
  trailsVisible: boolean
  selectedTrackId: number | null
  selectedSignalId: string | null
  focusPoint: GeoPoint | null
  overview: boolean
  cameraPreset: TrafficCameraPreset
  cameraPresetKey: string
  cameraDirection?: string | null
  darkTheme?: boolean
  timeOfDay?: SimulationTimeOfDay
  showDebug?: boolean
  onFpsChange?: (fps: number | null) => void
  onCameraZoomChange?: (zoomRatio: number) => void
  onSelectTrack: (trackId: number) => void
  onSelectSignal: (signalId: string) => void
  onSelectRoad?: (roadId: string) => void
}

function vehicleType(value: string): VehicleType | null {
  const name = value.toLowerCase()
  return name === 'car' || name === 'suv' || name === 'bus' || name === 'truck' || name === 'motorcycle'
    || name === 'auto_rickshaw' || name === 'ambulance' || name === 'police' ? name : null
}

function debugCubeIsEnabled(): boolean {
  return import.meta.env.DEV && (
    import.meta.env.VITE_THREE_DEBUG === 'true'
    || new URLSearchParams(window.location.search).get('debug3d') === '1'
  )
}

function localPoint(point: GeoPoint, center: GeoPoint): GeoPoint {
  const longitudeScale = 111_320 * Math.cos(center.latitude * Math.PI / 180)
  return {
    longitude: (point.longitude - center.longitude) * longitudeScale,
    latitude: -(point.latitude - center.latitude) * 110_540,
  }
}

function signalPoint(point: GeoPoint, side: ApproachSide, center: GeoPoint, distance: number): THREE.Vector3 {
  const scale = 111_320 * Math.cos(point.latitude * Math.PI / 180)
  const east = side === 'EAST' ? distance : side === 'WEST' ? -distance : 0
  const north = side === 'NORTH' ? distance : side === 'SOUTH' ? -distance : 0
  const geo = { longitude: point.longitude + east / Math.max(1, scale), latitude: point.latitude + north / 110_540 }
  const local = localPoint(geo, center)
  return new THREE.Vector3(local.longitude, 0, local.latitude)
}

function positionAt(track: VehicleTrack, now: number): GeoPoint {
  const amount = track.duration <= 0 ? 1 : Math.max(0, Math.min(1, (now - track.startedAt) / track.duration))
  return {
    longitude: track.from.longitude + (track.target.longitude - track.from.longitude) * amount,
    latitude: track.from.latitude + (track.target.latitude - track.from.latitude) * amount,
  }
}

function isActiveSignalLight(state: string, light: SignalLight, pulse: boolean): boolean {
  return state === light || (state === 'PREPARED' && light === 'YELLOW' && pulse)
}

function colorForLight(state: string, light: SignalLight, pulse: boolean): number {
  if (isActiveSignalLight(state, light, pulse)) {
    return light === 'RED' ? 0xff2945 : light === 'YELLOW' ? 0xffbe35 : 0x26f49a
  }
  return light === 'RED' ? 0x30191e : light === 'YELLOW' ? 0x2b2418 : 0x14271f
}

function closestRoadAt(point: THREE.Vector3, roads: DemoRoadEdge[], center: GeoPoint): { roadId: string; distance: number } | null {
  let nearest: { roadId: string; distance: number } | null = null
  for (const road of roads) {
    for (let index = 1; index < road.coordinates.length; index += 1) {
      const from = localPoint(road.coordinates[index - 1], center)
      const to = localPoint(road.coordinates[index], center)
      const dx = to.longitude - from.longitude
      const dz = to.latitude - from.latitude
      const lengthSquared = dx * dx + dz * dz
      const amount = lengthSquared
        ? Math.max(0, Math.min(1, ((point.x - from.longitude) * dx + (point.z - from.latitude) * dz) / lengthSquared))
        : 0
      const distance = Math.hypot(point.x - (from.longitude + dx * amount), point.z - (from.latitude + dz * amount))
      if (!nearest || distance < nearest.distance) nearest = { roadId: road.roadId, distance }
    }
  }
  return nearest && nearest.distance <= 10 ? nearest : null
}

function ambulanceRoutePoints(network: DemoNetwork, vehicle: MapVehicle): THREE.Vector3[] {
  const nodes = vehicle.routeNodeIds ?? []
  const roadIds = vehicle.routeRoadIds ?? []
  const points: THREE.Vector3[] = []
  for (let index = 0; index < roadIds.length; index += 1) {
    const fromNode = nodes[index]
    const toNode = nodes[index + 1]
    const road = network.roads.find((candidate) => candidate.roadId === roadIds[index]
      && ((candidate.fromNode === fromNode && candidate.toNode === toNode)
        || (candidate.fromNode === toNode && candidate.toNode === fromNode)))
    if (!road) continue
    const ordered = road.fromNode === fromNode ? road.coordinates : [...road.coordinates].reverse()
    for (const coordinate of ordered) {
      const local = localPoint(coordinate, network.center)
      const previous = points[points.length - 1]
      if (!previous || Math.hypot(previous.x - local.longitude, previous.z - local.latitude) > 0.4) {
        points.push(new THREE.Vector3(local.longitude, 0.22, local.latitude))
      }
    }
  }
  return points
}

export function VehicleLayer3D({
  network,
  vehicles,
  signals,
  visible = true,
  dimension,
  trailsVisible,
  selectedTrackId,
  selectedSignalId,
  focusPoint,
  overview,
  cameraPreset,
  cameraPresetKey,
  cameraDirection,
  darkTheme = true,
  timeOfDay = 'MORNING',
  showDebug = false,
  onFpsChange,
  onCameraZoomChange,
  onSelectTrack,
  onSelectSignal,
  onSelectRoad,
}: VehicleLayer3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const tracksRef = useRef(new Map<string, VehicleTrack>())
  const vehiclesRef = useRef(vehicles)
  const signalsRef = useRef(signals)
  const onSelectTrackRef = useRef(onSelectTrack)
  const onSelectSignalRef = useRef(onSelectSignal)
  const onSelectRoadRef = useRef(onSelectRoad)
  const onFpsChangeRef = useRef(onFpsChange)
  const onCameraZoomChangeRef = useRef(onCameraZoomChange)
  const selectedTrackRef = useRef(selectedTrackId)
  const selectedSignalRef = useRef(selectedSignalId)
  const focusPointRef = useRef(focusPoint)
  const ambulanceRouteLineRef = useRef<THREE.Line | null>(null)
  const syncAmbulanceRouteRef = useRef<() => void>(() => {})
  const cameraPresetRef = useRef(cameraPreset)
  const cameraPresetKeyRef = useRef(cameraPresetKey)
  const cameraDirectionRef = useRef(cameraDirection)
  const dimensionRef = useRef(dimension)
  const trailsVisibleRef = useRef(trailsVisible)
  const darkThemeRef = useRef(darkTheme)
  const timeOfDayRef = useRef(timeOfDay)
  const [status, setStatus] = useState<RenderStatus>('recovering')
  const [stats, setStats] = useState<DebugStats>({
    width: 0, height: 0, clientWidth: 0, clientHeight: 0,
    drawingBufferWidth: 0, drawingBufferHeight: 0, rendererCanvasMatches: false,
    objectCount: 0, fps: 0, context: 'WAITING',
  })

  vehiclesRef.current = vehicles
  signalsRef.current = signals
  onSelectTrackRef.current = onSelectTrack
  onSelectSignalRef.current = onSelectSignal
  onSelectRoadRef.current = onSelectRoad
  onFpsChangeRef.current = onFpsChange
  onCameraZoomChangeRef.current = onCameraZoomChange
  selectedTrackRef.current = selectedTrackId
  selectedSignalRef.current = selectedSignalId
  focusPointRef.current = focusPoint
  cameraPresetRef.current = cameraPreset
  cameraPresetKeyRef.current = cameraPresetKey
  cameraDirectionRef.current = cameraDirection
  dimensionRef.current = dimension
  trailsVisibleRef.current = trailsVisible
  darkThemeRef.current = darkTheme
  timeOfDayRef.current = timeOfDay

  useEffect(() => {
    syncAmbulanceRouteRef.current()
  }, [network, selectedTrackId, vehicles])

  // Retarget current vehicles between simulation snapshots for fluid movement.
  useEffect(() => {
    const now = performance.now()
    const currentTracks = tracksRef.current
    const nextIds = new Set<string>()
    for (const vehicle of vehicles) {
      const type = vehicleType(vehicle.vehicleType)
      if (!type) continue
      nextIds.add(vehicle.id)
      const previous = currentTracks.get(vehicle.id)
      const target = { longitude: vehicle.longitude, latitude: vehicle.latitude }
      const from = previous ? positionAt(previous, now) : target
      const dx = (target.longitude - from.longitude) * Math.cos(network.center.latitude * Math.PI / 180)
      const dz = target.latitude - from.latitude
      const yaw = Math.hypot(dx, dz) > 1e-7 ? Math.atan2(dx, -dz) : previous?.yaw ?? 0
      currentTracks.set(vehicle.id, {
        vehicle,
        from,
        target,
        startedAt: now,
        duration: previous ? 190 : 0,
        yaw,
        paint: previous?.paint ?? vehiclePaintColor(vehicle.id, type),
      })
    }
    for (const id of currentTracks.keys()) if (!nextIds.has(id)) currentTracks.delete(id)
  }, [network.center.latitude, vehicles])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    let renderer: THREE.WebGLRenderer | null = null
    let frame = 0
    let statsTime = 0
    let frameCount = 0
    let buildingCount = 0
    let disposed = false
    let contextWasLost = false
    let stableContextTimer = 0
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(darkTheme ? 0x0b1419 : 0xcbd5d1)
    scene.fog = new THREE.FogExp2(darkTheme ? 0x0b1419 : 0xcbd5d1, 0.00042)
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5_000)
    const cameraTarget = new THREE.Vector3()
    const desiredCameraTarget = new THREE.Vector3()
    const desiredCameraPosition = new THREE.Vector3()
    const cameraLookTarget = new THREE.Vector3()
    const desiredCameraLookTarget = new THREE.Vector3()
    const targetBackgroundColor = new THREE.Color()
    let lastEnvironmentKey = ''
    const roadMaterials: Array<{ name: string; material: THREE.MeshBasicMaterial | THREE.MeshStandardMaterial; target: THREE.Color }> = []
    const object = new THREE.Object3D()
    const up = new THREE.Vector3(0, 1, 0)
    const partOffset = new THREE.Vector3()
    const vehicleYaw = new THREE.Quaternion()
    const instanceColor = new THREE.Color()
    const modelMeshes = new Map<string, THREE.InstancedMesh>()
    const modelGroups = new Map<VehicleType, THREE.InstancedMesh[]>()
    const partTransforms = new Map<string, { offset: THREE.Vector3; rotation?: THREE.Quaternion }>()
    const trackIdByType = new Map<VehicleType, number[]>()
    const signalBulbs: SignalBulb[] = []
    const intersectionPickTargets: Array<{ mesh: THREE.Mesh; signalId: string }> = []
    const disposableGeometries = new Set<THREE.BufferGeometry>()
    const disposableMaterials = new Set<THREE.Material>()
    const disposeSceneResources = () => {
      scene.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return
        disposableGeometries.add(child.geometry)
        const materials = Array.isArray(child.material) ? child.material : [child.material]
        materials.forEach((material) => disposableMaterials.add(material))
      })
      for (const geometry of disposableGeometries) geometry.dispose()
      for (const material of disposableMaterials) material.dispose()
      scene.clear()
    }
    const trailPositions = new Float32Array(MAX_VEHICLES * TRAIL_LIMIT * 6)
    const trailColors = new Float32Array(MAX_VEHICLES * TRAIL_LIMIT * 6)
    const trailGeometry = new THREE.BufferGeometry()
    const trailMaterial = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false })
    const selectedRingGeometry = new THREE.RingGeometry(3.5, 4.2, 32).rotateX(-Math.PI / 2)
    const selectedRingMaterial = new THREE.MeshBasicMaterial({ color: 0x2aa7ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
    const selectedRing = new THREE.Mesh(selectedRingGeometry, selectedRingMaterial)
    selectedRing.visible = false
    selectedRing.frustumCulled = false
    scene.add(selectedRing)
    disposableGeometries.add(trailGeometry)
    disposableGeometries.add(selectedRingGeometry)
    disposableMaterials.add(trailMaterial)
    disposableMaterials.add(selectedRingMaterial)

    const ambulanceRouteMaterial = new THREE.LineBasicMaterial({
      color: darkTheme ? 0x52edc0 : 0x087f72,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      toneMapped: false,
    })
    const ambulanceRouteLine = new THREE.Line(new THREE.BufferGeometry(), ambulanceRouteMaterial)
    ambulanceRouteLine.name = 'simulated-ambulance-route'
    ambulanceRouteLine.frustumCulled = false
    ambulanceRouteLine.visible = false
    scene.add(ambulanceRouteLine)
    disposableMaterials.add(ambulanceRouteMaterial)
    ambulanceRouteLineRef.current = ambulanceRouteLine

    const syncAmbulanceRoute = () => {
      const ambulance = vehiclesRef.current.find((vehicle) => vehicle.isEmergency)
      if (!ambulance) {
        ambulanceRouteLine.visible = false
        return
      }
      const signature = ambulance.id + ':' + (ambulance.routeRoadIds ?? []).join('|') + ':' + (ambulance.routeNodeIds ?? []).join('|')
      if (ambulanceRouteLine.userData.signature !== signature) {
        ambulanceRouteLine.geometry.dispose()
        const routePoints = ambulanceRoutePoints(network, ambulance)
        ambulanceRouteLine.geometry = new THREE.BufferGeometry().setFromPoints(routePoints)
        ambulanceRouteLine.userData.signature = signature
      }
      ambulanceRouteLine.visible = ambulance.state !== 'ARRIVED' || selectedTrackRef.current === ambulance.trackId
    }
    syncAmbulanceRouteRef.current = syncAmbulanceRoute

    const ambient = new THREE.AmbientLight(0xd9e4e7, 1.25)
    const hemisphere = new THREE.HemisphereLight(0xabc4d0, 0x24342d, 0.52)
    const sun = new THREE.DirectionalLight(0xe9f4f2, 2.1)
    sun.position.set(-0.4, 1.8, 0.8)
    const fill = new THREE.DirectionalLight(0x8bb8ff, 0.75)
    fill.position.set(0.8, 0.7, -0.6)
    scene.add(ambient, hemisphere, sun, fill)

    const projector = (point: GeoPoint, elevation = 0) => {
      const local = localPoint(point, network.center)
      return new THREE.Vector3(local.longitude, elevation, local.latitude)
    }
    const roadScene = createRoadScene(network, projector, darkTheme)
    const roadMeshes = [roadScene.getObjectByName('simulation-asphalt')].filter((item): item is THREE.Object3D => Boolean(item))
    roadScene.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.name.startsWith('simulation-')) return
      const materials = Array.isArray(child.material) ? child.material : [child.material]
      for (const material of materials) {
        if (material instanceof THREE.MeshBasicMaterial || material instanceof THREE.MeshStandardMaterial) {
          roadMaterials.push({ name: child.name, material, target: new THREE.Color() })
        }
      }
    })
    scene.add(roadScene)
    const urbanEnvironment = createUrbanEnvironment(network, projector, darkTheme)
    const visualCounts = urbanEnvironment.userData.visualCounts as Record<string, number> | undefined
    buildingCount = Object.values(visualCounts ?? {}).reduce((total, count) => total + count, 0)
    scene.add(urbanEnvironment)
    scene.add(createHospitalModel(network, darkTheme))
    const windowLayer = urbanEnvironment.getObjectByName('urban-window-light-instances')
    const windowMaterial = windowLayer instanceof THREE.InstancedMesh && windowLayer.material instanceof THREE.MeshStandardMaterial
      ? windowLayer.material
      : null
    const streetlightLayer = urbanEnvironment.getObjectByName('urban-streetlight-fixtures')
    const streetlightMaterial = streetlightLayer instanceof THREE.InstancedMesh && streetlightLayer.material instanceof THREE.MeshStandardMaterial
      ? streetlightLayer.material
      : null

    // Each approach gets a compact pole, housing and three real signal bulbs.
    const poleGeometry = new THREE.CylinderGeometry(0.2, 0.24, 4.7, 8)
    const poleMaterial = new THREE.MeshStandardMaterial({ color: 0x899694, roughness: 0.7, metalness: 0.2 })
    const signalArmGeometry = new THREE.BoxGeometry(0.16, 0.16, 1.8)
    const housingGeometry = new THREE.BoxGeometry(1.04, 2.12, 0.64)
    const backplateGeometry = new THREE.BoxGeometry(1.2, 2.3, 0.14)
    const visorGeometry = new THREE.BoxGeometry(0.88, 0.12, 0.46)
    const pedestrianSignalGeometry = new THREE.BoxGeometry(0.5, 0.82, 0.34)
    const pedestrianDisplayGeometry = new THREE.BoxGeometry(0.28, 0.42, 0.05)
    const housingMaterial = new THREE.MeshStandardMaterial({ color: 0x111b20, roughness: 0.45, metalness: 0.15 })
    const backplateMaterial = new THREE.MeshStandardMaterial({ color: 0x29383d, roughness: 0.55, metalness: 0.26 })
    const pedestrianDisplayMaterial = new THREE.MeshBasicMaterial({ color: 0x27363a })
    const bulbGeometry = new THREE.SphereGeometry(0.36, 16, 12)
    const glowGeometry = new THREE.SphereGeometry(0.68, 12, 8)
    const lensBezelGeometry = new THREE.TorusGeometry(0.37, 0.055, 6, 18)
    const lensBezelMaterial = new THREE.MeshStandardMaterial({ color: 0x070c0f, roughness: 0.3, metalness: 0.18 })
    const intersectionPickGeometry = new THREE.CircleGeometry(13, 24)
    const intersectionPickMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    disposableGeometries.add(poleGeometry)
    disposableGeometries.add(signalArmGeometry)
    disposableGeometries.add(housingGeometry)
    disposableGeometries.add(backplateGeometry)
    disposableGeometries.add(visorGeometry)
    disposableGeometries.add(pedestrianSignalGeometry)
    disposableGeometries.add(pedestrianDisplayGeometry)
    disposableGeometries.add(bulbGeometry)
    disposableGeometries.add(glowGeometry)
    disposableGeometries.add(lensBezelGeometry)
    disposableGeometries.add(intersectionPickGeometry)
    disposableMaterials.add(poleMaterial)
    disposableMaterials.add(housingMaterial)
    disposableMaterials.add(backplateMaterial)
    disposableMaterials.add(pedestrianDisplayMaterial)
    disposableMaterials.add(lensBezelMaterial)
    disposableMaterials.add(intersectionPickMaterial)
    // Use the stable network geometry instead of the first engine snapshot:
    // React can mount this renderer before the simulation publishes signals.
    for (const [intersectionIndex, intersection] of network.intersections.entries()) {
      const signalId = `INTERSECTION ${String(intersectionIndex + 1).padStart(2, '0')}`
      const pickTarget = new THREE.Mesh(intersectionPickGeometry, intersectionPickMaterial)
      pickTarget.rotation.x = -Math.PI / 2
      pickTarget.position.set(projector(intersection.point).x, 0.22, projector(intersection.point).z)
      scene.add(pickTarget)
      intersectionPickTargets.push({ mesh: pickTarget, signalId })
      for (const side of SIDES) {
        const base = signalPoint(intersection.point, side, network.center, 5.7)
        const facing = SIGNAL_FACING[side]
        const yaw = Math.atan2(facing.x, facing.z)
        const pole = new THREE.Mesh(poleGeometry, poleMaterial)
        pole.position.set(base.x, 2.35, base.z)
        scene.add(pole)
        const pedestrianUnit = new THREE.Group()
        pedestrianUnit.position.set(base.x + facing.x * 0.35, 3.18, base.z + facing.z * 0.35)
        pedestrianUnit.rotation.y = yaw
        const pedestrianHousing = new THREE.Mesh(pedestrianSignalGeometry, housingMaterial)
        pedestrianUnit.add(pedestrianHousing)
        const pedestrianDisplay = new THREE.Mesh(pedestrianDisplayGeometry, pedestrianDisplayMaterial)
        pedestrianDisplay.position.set(0, 0, 0.2)
        pedestrianUnit.add(pedestrianDisplay)
        scene.add(pedestrianUnit)
        const supportArm = new THREE.Mesh(signalArmGeometry, poleMaterial)
        supportArm.position.set(base.x + facing.x * 0.55, 4.25, base.z + facing.z * 0.55)
        supportArm.rotation.y = yaw
        scene.add(supportArm)
        const head = new THREE.Group()
        head.position.set(base.x + facing.x * 1.15, 4.82, base.z + facing.z * 1.15)
        head.rotation.y = yaw
        const backplate = new THREE.Mesh(backplateGeometry, backplateMaterial)
        backplate.position.z = -0.37
        head.add(backplate)
        const housing = new THREE.Mesh(housingGeometry, housingMaterial)
        head.add(housing)
        LIGHTS.forEach((light, index) => {
          const initialState = signals[intersectionIndex]?.approaches[side] ?? 'RED'
          const initialColor = colorForLight(initialState, light, false)
          const material = new THREE.MeshBasicMaterial({ color: initialColor, toneMapped: false })
          disposableMaterials.add(material)
          const bulb = new THREE.Mesh(bulbGeometry, material)
          const bulbY = 0.62 - index * 0.62
          bulb.position.set(0, bulbY, 0.36)
          head.add(bulb)
          const glowMaterial = new THREE.MeshBasicMaterial({
            color: initialColor,
            transparent: true,
            opacity: 0.18,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          })
          disposableMaterials.add(glowMaterial)
          const glow = new THREE.Mesh(glowGeometry, glowMaterial)
          glow.position.copy(bulb.position)
          glow.visible = isActiveSignalLight(initialState, light, false)
          head.add(glow)
          const bezel = new THREE.Mesh(lensBezelGeometry, lensBezelMaterial)
          bezel.position.set(0, bulbY, 0.39)
          head.add(bezel)
          const visor = new THREE.Mesh(visorGeometry, housingMaterial)
          visor.position.set(0, bulbY + 0.4, 0.45)
          head.add(visor)
          signalBulbs.push({ mesh: bulb, glow, intersectionIndex, signalId, side, light })
        })
        scene.add(head)
      }
    }

    trailGeometry.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3).setUsage(THREE.DynamicDrawUsage))
    trailGeometry.setAttribute('color', new THREE.BufferAttribute(trailColors, 3).setUsage(THREE.DynamicDrawUsage))
    const trails = new THREE.LineSegments(trailGeometry, trailMaterial)
    trails.frustumCulled = false
    scene.add(trails)

    const geometryCache = new Map<string, THREE.BufferGeometry>()
    const materialCache = new Map<string, THREE.Material>()
    for (const part of VEHICLE_PARTS) {
      partTransforms.set(part.name, {
        offset: new THREE.Vector3(...part.offset),
        rotation: part.rotation ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...part.rotation)) : undefined,
      })
      const geometryKey = `${part.geometry === 'wheel-arches' ? part.type : ''}:${part.geometry}:${part.dimensions.join(',')}:${part.topWidth ?? ''}:${part.topLength ?? ''}`
      let geometry = geometryCache.get(geometryKey)
      if (!geometry) {
        geometry = createVehicleGeometry(part)
        geometryCache.set(geometryKey, geometry)
        disposableGeometries.add(geometry)
      }
      const basic = part.name.includes('headlight') || part.name.includes('rear-light') || part.name.includes('beacon')
      const baseColor = part.paint ? 0xffffff : part.color
      const materialKey = `${basic ? 'basic' : 'standard'}:${baseColor}:${part.roughness}:${part.metalness}:${part.geometry === 'glass'}`
      let material = materialCache.get(materialKey)
      if (!material) {
        material = basic
          ? new THREE.MeshBasicMaterial({ color: baseColor, toneMapped: false })
          : new THREE.MeshStandardMaterial({ color: baseColor, roughness: part.roughness, metalness: part.metalness, side: part.geometry === 'glass' ? THREE.DoubleSide : THREE.FrontSide })
        materialCache.set(materialKey, material)
        disposableMaterials.add(material)
      }
      const mesh = new THREE.InstancedMesh(geometry, material, MAX_VEHICLES)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      scene.add(mesh)
      modelMeshes.set(part.name, mesh)
      const group = modelGroups.get(part.type) ?? []
      group.push(mesh)
      modelGroups.set(part.type, group)
    }

    // Opt-in diagnostic only. Production/default scene never includes the cube.
    const debugCubeEnabled = debugCubeIsEnabled()
    if (debugCubeEnabled) {
      const cubeGeometry = new THREE.BoxGeometry(8, 8, 8)
      const cubeMaterial = new THREE.MeshStandardMaterial({ color: 0x00ff88, emissive: 0x064528, roughness: 0.32, metalness: 0.05 })
      const cube = new THREE.Mesh(cubeGeometry, cubeMaterial)
      cube.position.set(0, 4, 0)
      cube.name = 'debug-cube'
      scene.add(cube)
      disposableGeometries.add(cubeGeometry)
      disposableMaterials.add(cubeMaterial)
    }

    const networkCoordinates = network.roads.flatMap((road) => road.coordinates.map((point) => localPoint(point, network.center)))
    const minX = networkCoordinates.length ? Math.min(...networkCoordinates.map((point) => point.longitude)) : -210
    const maxX = networkCoordinates.length ? Math.max(...networkCoordinates.map((point) => point.longitude)) : 210
    const minZ = networkCoordinates.length ? Math.min(...networkCoordinates.map((point) => point.latitude)) : -190
    const maxZ = networkCoordinates.length ? Math.max(...networkCoordinates.map((point) => point.latitude)) : 190
    const networkSpan = Math.max(maxX - minX, maxZ - minZ)
    const initialDistance = Math.max(220, networkSpan * 1.04, overview ? 370 : 250)
    camera.far = Math.max(5_000, initialDistance * 5)
    camera.updateProjectionMatrix()
    const resize = () => {
      const width = container.clientWidth
      const height = container.clientHeight
      if (width <= 0 || height <= 0 || !renderer) return
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
      setStatus('ready')
      const context = renderer.getContext()
      setStats((current) => ({
        ...current,
        width: canvas.width,
        height: canvas.height,
        clientWidth: canvas.clientWidth,
        clientHeight: canvas.clientHeight,
        drawingBufferWidth: context.drawingBufferWidth,
        drawingBufferHeight: context.drawingBufferHeight,
        rendererCanvasMatches: renderer?.domElement === canvas,
      }))
    }

    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
      renderer.setClearColor(darkTheme ? 0x0b1419 : 0xcbd5d1, 1)
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.shadowMap.enabled = false
      resize()
      canvas.dataset.threeRenderer = 'THREE.WebGLRenderer'
      canvas.dataset.rendererCanvasMatches = String(renderer.domElement === canvas)
      const webglContext = renderer.getContext()
      console.info(`[ThreeDebug] Canvas: ${canvas.width} x ${canvas.height}; client: ${canvas.clientWidth} x ${canvas.clientHeight}; drawing buffer: ${webglContext.drawingBufferWidth} x ${webglContext.drawingBufferHeight}; WebGL: ${webglContext.isContextLost() ? 'FAILED' : 'OK'}; Renderer: THREE.WebGLRenderer; Context lost: ${webglContext.isContextLost() ? 'YES' : 'NO'}`)
      stableContextTimer = window.setTimeout(() => {
        if (!disposed && !contextWasLost && !webglContext.isContextLost()) console.info('[ThreeDebug] CONTEXT STABLE')
      }, 2_000)
      if (container.clientWidth <= 0 || container.clientHeight <= 0) {
        setStatus('recovering')
      } else {
        setStatus('ready')
      }
    } catch (error) {
      console.error('[Three.js] Dedicated renderer initialization failed.', error)
      setStatus('unavailable')
      return () => {
        disposed = true
        disposeSceneResources()
      }
    }

    const onContextLost = (event: Event) => {
      event.preventDefault()
      contextWasLost = true
      console.error('[Three.js] DEDICATED CONTEXT LOST')
      setStats((current) => ({ ...current, context: 'LOST' }))
      setStatus('unavailable')
    }
    const onContextRestored = () => {
      contextWasLost = false
      console.warn('[Three.js] DEDICATED CONTEXT RESTORED')
      renderer?.resetState()
      setStats((current) => ({ ...current, context: 'OK' }))
      setStatus('ready')
    }
    canvas.addEventListener('webglcontextlost', onContextLost, false)
    canvas.addEventListener('webglcontextrestored', onContextRestored, false)

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const cameraController = new TrafficCameraController(initialDistance)
    cameraController.applyPreset(cameraPresetRef.current, initialDistance, cameraDirectionRef.current)
    let activePresetKey = cameraPresetKeyRef.current
    let drag: { x: number; y: number; moved: boolean; mode: 'rotate' | 'pan'; button: number } | null = null
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
      drag = {
        x: event.clientX,
        y: event.clientY,
        moved: false,
        mode: event.button !== 0 || event.shiftKey ? 'pan' : 'rotate',
        button: event.button,
      }
      if (event.button !== 0) event.preventDefault()
      canvas.setPointerCapture(event.pointerId)
    }
    const onPointerMove = (event: PointerEvent) => {
      if (!drag) {
        const bounds = canvas.getBoundingClientRect()
        pointer.set(((event.clientX - bounds.left) / bounds.width) * 2 - 1, -((event.clientY - bounds.top) / bounds.height) * 2 + 1)
        raycaster.setFromCamera(pointer, camera)
        const signalHits = raycaster.intersectObjects(signalBulbs.map((bulb) => bulb.mesh), false)
        const intersectionHits = raycaster.intersectObjects(intersectionPickTargets.map((target) => target.mesh), false)
        const vehicleHits = raycaster.intersectObjects([...modelGroups.values()].flat(), false)
        const roadHit = raycaster.intersectObjects(roadMeshes, false)[0]
        const signalHit = signalHits[0]
        const intersectionHit = intersectionHits[0]
        const vehicleHit = vehicleHits.find((item) => item.instanceId !== undefined)
        const road = roadHit ? closestRoadAt(roadHit.point, network.roads, network.center) : null
        const overSignal = Boolean(signalHit
          && (!vehicleHit || signalHit.distance < vehicleHit.distance)
          && (!roadHit || signalHit.distance <= roadHit.distance))
        const overIntersection = Boolean(intersectionHit
          && (!vehicleHit || intersectionHit.distance < vehicleHit.distance)
          && (!roadHit || intersectionHit.distance <= roadHit.distance)
          && (!signalHit || intersectionHit.distance < signalHit.distance))
        const overVehicle = Boolean(vehicleHit
          && (!roadHit || vehicleHit.distance <= roadHit.distance)
          && (!signalHit || vehicleHit.distance < signalHit.distance))
        const overRoad = Boolean(road && roadHit && !overSignal && !overVehicle)
        canvas.style.cursor = overSignal || overIntersection || overVehicle || overRoad ? 'pointer' : 'grab'
        const bulb = overSignal ? signalBulbs.find((item) => item.mesh === signalHit?.object) : null
        const pickTarget = overIntersection ? intersectionPickTargets.find((item) => item.mesh === intersectionHit?.object) : null
        const hoverSignalId = bulb?.signalId ?? pickTarget?.signalId
        const visual = hoverSignalId ? signalsRef.current.find((item) => item.id === hoverSignalId) : null
        canvas.title = visual
          ? `${visual.id} · ${visual.stage} · ${visual.countdown}s · ${visual.signalMode} · queue ${visual.queue}`
          : overRoad && road ? `ROAD ${road.roadId} · click to inspect traffic` : ''
        return
      }
      const dx = event.clientX - drag.x
      const dy = event.clientY - drag.y
      drag.moved ||= Math.abs(dx) + Math.abs(dy) > 3
      drag.x = event.clientX
      drag.y = event.clientY
      if (drag.mode === 'pan') cameraController.pan(dx, dy, canvas.clientHeight)
      else {
        cameraController.rotate(dx, dy)
        onCameraZoomChangeRef.current?.(cameraController.zoomRatio(initialDistance))
      }
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      cameraController.zoom(event.deltaY)
      onCameraZoomChangeRef.current?.(cameraController.zoomRatio(initialDistance))
    }
    const onContextMenu = (event: MouseEvent) => event.preventDefault()
    const onPointerUp = (event: PointerEvent) => {
      if (!drag) return
      const wasDrag = drag.moved
      const dragButton = drag.button
      drag = null
      if (wasDrag || dragButton !== 0 || !renderer) return
      const bounds = canvas.getBoundingClientRect()
      pointer.set(((event.clientX - bounds.left) / bounds.width) * 2 - 1, -((event.clientY - bounds.top) / bounds.height) * 2 + 1)
      raycaster.setFromCamera(pointer, camera)
      const signalMeshes = signalBulbs.map((bulb) => bulb.mesh)
      const hits = raycaster.intersectObjects([...modelGroups.values()].flat(), false)
      const signalHits = raycaster.intersectObjects(signalMeshes, false)
      const intersectionHits = raycaster.intersectObjects(intersectionPickTargets.map((target) => target.mesh), false)
      const roadHits = raycaster.intersectObjects(roadMeshes, false)
      const vehicleHit = hits.find((item) => item.instanceId !== undefined)
      const signalHit = signalHits[0]
      const intersectionHit = intersectionHits[0]
      const roadHit = roadHits[0]
      const signalBulb = signalHit ? signalBulbs.find((item) => item.mesh === signalHit.object) : null
      const pickedIntersection = intersectionHit ? intersectionPickTargets.find((item) => item.mesh === intersectionHit.object) : null
      const signalDistance = signalHit ? signalHit.distance : Number.POSITIVE_INFINITY
      const intersectionDistance = intersectionHit ? intersectionHit.distance : Number.POSITIVE_INFINITY
      const nearestSignalDistance = Math.min(signalDistance, intersectionDistance)
      if (nearestSignalDistance < Number.POSITIVE_INFINITY
        && (!vehicleHit || nearestSignalDistance < vehicleHit.distance)
        && (!roadHit || nearestSignalDistance <= roadHit.distance)) {
        if (signalBulb) {
          onSelectSignalRef.current(signalBulb.signalId)
          return
        }
        if (pickedIntersection) {
          onSelectSignalRef.current(pickedIntersection.signalId)
          return
        }
      }
      if (vehicleHit && (!roadHit || vehicleHit.distance <= roadHit.distance)) {
        const mesh = vehicleHit.object as THREE.InstancedMesh
        const entry = [...modelGroups.entries()].find(([, meshes]) => meshes.includes(mesh))
        if (!entry) return
        const trackId = trackIdByType.get(entry[0])?.[vehicleHit.instanceId!]
        if (trackId !== undefined) onSelectTrackRef.current(trackId)
        return
      }
      if (roadHit) {
        const road = closestRoadAt(roadHit.point, network.roads, network.center)
        if (road) onSelectRoadRef.current?.(road.roadId)
      }
    }
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('contextmenu', onContextMenu)

    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()
    const animate = (time: number) => {
      if (disposed) return
      frame = window.requestAnimationFrame(animate)
      if (!renderer || !visible) {
        onFpsChangeRef.current?.(null)
        return
      }
      syncAmbulanceRouteRef.current()
      frameCount += 1
      if (time - statsTime >= 1_000) {
        const context = renderer.getContext()
        const fps = Math.round(frameCount * 1_000 / Math.max(1, time - statsTime))
        setStats({
          width: canvas.width,
          height: canvas.height,
          clientWidth: canvas.clientWidth,
          clientHeight: canvas.clientHeight,
          drawingBufferWidth: renderer.getContext().drawingBufferWidth,
          drawingBufferHeight: renderer.getContext().drawingBufferHeight,
          rendererCanvasMatches: renderer.domElement === canvas,
          objectCount: scene.children.length + vehiclesRef.current.length + buildingCount,
          fps,
          context: context.isContextLost() ? 'LOST' : 'OK',
        })
        onFpsChangeRef.current?.(fps)
        frameCount = 0
        statsTime = time
      }

      const environment = timeOfDayRef.current
      const night = environment === 'NIGHT'
      const warm = environment === 'DAWN' || environment === 'EVENING'
      const environmentKey = `${environment}:${darkThemeRef.current}`
      if (environmentKey !== lastEnvironmentKey) {
        lastEnvironmentKey = environmentKey
        targetBackgroundColor.setHex(night ? 0x101a27 : warm ? 0x362820 : darkThemeRef.current ? 0x111d23 : 0xcbd5d1)
        const dark = darkThemeRef.current
        const ground = dark ? night ? 0x142126 : 0x17252a : 0xc2ccc7
        const roadPalette: Record<string, number> = {
          'simulation-ground': ground,
          'simulation-sidewalks': dark ? 0x4b585b : 0xaebbb7,
          'simulation-asphalt': dark ? 0x273236 : 0x40484c,
          'simulation-road-edges': dark ? 0xa5b1ae : 0xf7f6ef,
          'simulation-turn-arrows': dark ? 0xdfe6e1 : 0xffffff,
          'simulation-junctions': dark ? 0x2b373b : 0x465054,
          'simulation-curbs': dark ? 0x899697 : 0xe3e7e5,
          'simulation-lane-markings': dark ? 0xe5ebe8 : 0xf4f5f0,
          'simulation-center-lines': dark ? 0xe4bc5a : 0xd9aa45,
          'simulation-crosswalks': dark ? 0xe6e8e2 : 0xf8faf5,
          'simulation-stop-lines': 0xffffff,
        }
        for (const entry of roadMaterials) entry.target.setHex(roadPalette[entry.name] ?? 0xffffff)
        if (windowMaterial) windowMaterial.emissiveIntensity = night ? 0.34 : warm ? 0.12 : 0.02
        if (streetlightMaterial) streetlightMaterial.emissiveIntensity = night ? 0.62 : warm ? 0.2 : 0.025
        for (const [name, mesh] of modelMeshes) {
          if (!name.includes('headlight')) continue
          const material = mesh.material
          if (material instanceof THREE.MeshBasicMaterial) material.color.setHex(night ? 0xfff1c6 : warm ? 0xd8c7a1 : 0x8c9692)
        }
      }
      const darkPalette = darkThemeRef.current
      const ambientIntensity = night ? 0.62 : environment === 'NOON' ? darkPalette ? 1.55 : 1.05 : darkPalette ? 1.18 : 0.92
      ambient.intensity += (ambientIntensity - ambient.intensity) * 0.035
      hemisphere.intensity += ((night ? 0.66 : warm ? 0.62 : 0.52) - hemisphere.intensity) * 0.035
      sun.intensity += ((night ? 0.3 : warm ? 1.45 : environment === 'NOON' ? darkPalette ? 2.5 : 1.9 : darkPalette ? 2.0 : 1.6) - sun.intensity) * 0.035
      fill.intensity += ((night ? 0.9 : darkPalette ? 0.75 : 0.48) - fill.intensity) * 0.035
      sun.color.set(night ? 0x91a8cf : warm ? 0xffc27b : 0xe9f4f2)
      const beaconOn = Math.floor(time / 260) % 2 === 0
      for (const [name, mesh] of modelMeshes) {
        if (!name.includes('beacon')) continue
        const material = mesh.material
        if (material instanceof THREE.MeshBasicMaterial) {
          const isBlue = name.includes('blue')
          material.color.setHex(beaconOn ? isBlue ? 0x3a8cff : 0xff263e : 0x26333d)
        }
      }
      if (scene.background instanceof THREE.Color) {
        scene.background.lerp(targetBackgroundColor, 0.035)
        if (scene.fog instanceof THREE.FogExp2) scene.fog.color.copy(scene.background)
      }
      for (const { material, target } of roadMaterials) material.color.lerp(target, 0.055)
      if (cameraPresetKeyRef.current !== activePresetKey) {
        activePresetKey = cameraPresetKeyRef.current
        cameraController.applyPreset(cameraPresetRef.current, initialDistance, cameraDirectionRef.current)
        onCameraZoomChangeRef.current?.(cameraController.zoomRatio(initialDistance))
      }
      const point = focusPointRef.current ? projector(focusPointRef.current) : new THREE.Vector3(0, 0, 0)
      const pose = cameraController.update()
      desiredCameraTarget.set(point.x + pose.panX, point.y, point.z + pose.panZ)
      cameraTarget.lerp(desiredCameraTarget, 0.1)
      const distance = pose.distance
      const roadDirection = cameraPresetRef.current === 'ROAD_LEVEL'
        ? ROAD_CAMERA_DIRECTIONS[cameraDirectionRef.current?.toLowerCase() ?? '']
        : undefined
      if (roadDirection) {
        // Keep the low road-level camera above the drivable road, trailing the
        // selected vehicle and looking ahead along its current direction.
        const cameraHeight = Math.max(4, Math.min(10, distance * Math.sin(pose.pitch) * 0.32))
        desiredCameraPosition.set(
          cameraTarget.x + Math.sin(pose.yaw) * distance,
          cameraTarget.y + cameraHeight,
          cameraTarget.z + Math.cos(pose.yaw) * distance,
        )
        desiredCameraLookTarget.set(
          cameraTarget.x + roadDirection.x * 32,
          cameraTarget.y + 1.5,
          cameraTarget.z + roadDirection.z * 32,
        )
      } else {
        const pitch = dimensionRef.current === '2d' ? 1.53 : pose.pitch
        const horizontal = Math.cos(pitch) * distance
        desiredCameraPosition.set(
          cameraTarget.x + Math.sin(pose.yaw) * horizontal,
          cameraTarget.y + Math.sin(pitch) * distance,
          cameraTarget.z + Math.cos(pose.yaw) * horizontal,
        )
        desiredCameraLookTarget.copy(cameraTarget)
      }
      cameraLookTarget.lerp(desiredCameraLookTarget, 0.12)
      camera.position.lerp(desiredCameraPosition, 0.075)
      camera.lookAt(cameraLookTarget)

      const counts: Record<VehicleType, number> = { car: 0, suv: 0, bus: 0, truck: 0, motorcycle: 0, auto_rickshaw: 0, ambulance: 0, police: 0 }
      const trackIds: Record<VehicleType, number[]> = { car: [], suv: [], bus: [], truck: [], motorcycle: [], auto_rickshaw: [], ambulance: [], police: [] }
      let trailOffset = 0
      const now = performance.now()
      for (const track of tracksRef.current.values()) {
        const type = vehicleType(track.vehicle.vehicleType)
        if (!type || counts[type] >= MAX_VEHICLES) continue
        const geo = positionAt(track, now)
        const local = localPoint(geo, network.center)
        const positionX = local.longitude
        const positionZ = local.latitude
        const index = counts[type]++
        trackIds[type][index] = track.vehicle.trackId
        vehicleYaw.setFromAxisAngle(up, track.yaw)
        for (const part of VEHICLE_PARTS) {
          if (part.type !== type) continue
          const mesh = modelMeshes.get(part.name)
          if (!mesh) continue
          const transform = partTransforms.get(part.name)
          if (!transform) continue
          partOffset.copy(transform.offset).applyAxisAngle(up, track.yaw)
          object.position.set(positionX + partOffset.x, 0.1 + partOffset.y, positionZ + partOffset.z)
          object.quaternion.copy(vehicleYaw)
          if (transform.rotation) object.quaternion.multiply(transform.rotation)
          object.scale.setScalar(1)
          object.updateMatrix()
          mesh.setMatrixAt(index, object.matrix)
          if (part.name.includes('rear-light')) {
            const braking = track.vehicle.braking === true
              || ['STOPPED', 'QUEUED'].includes(track.vehicle.state?.toUpperCase() ?? '')
            instanceColor.setHex(braking ? 0xffffff : 0x666666)
          } else instanceColor.copy(part.paint ? track.paint : instanceColor.set(0xffffff))
          mesh.setColorAt(index, instanceColor)
        }
        if (trailsVisibleRef.current) {
          const trail = track.vehicle.trail.slice(-TRAIL_LIMIT)
          for (let trailIndex = 1; trailIndex < trail.length; trailIndex += 1) {
            if (trailOffset + 6 > trailPositions.length) break
            const from = localPoint(trail[trailIndex - 1], network.center)
            const to = localPoint(trail[trailIndex], network.center)
            trailPositions[trailOffset] = from.longitude
            trailPositions[trailOffset + 1] = 0.18
            trailPositions[trailOffset + 2] = from.latitude
            trailPositions[trailOffset + 3] = to.longitude
            trailPositions[trailOffset + 4] = 0.18
            trailPositions[trailOffset + 5] = to.latitude
            const fade = trailIndex / Math.max(1, trail.length - 1)
            trailColors.fill(0.03 * fade, trailOffset, trailOffset + 1)
            trailColors.fill(0.9 * fade, trailOffset + 1, trailOffset + 2)
            trailColors.fill(0.62 * fade, trailOffset + 2, trailOffset + 3)
            trailColors.fill(0.03 * fade, trailOffset + 3, trailOffset + 4)
            trailColors.fill(0.9 * fade, trailOffset + 4, trailOffset + 5)
            trailColors.fill(0.62 * fade, trailOffset + 5, trailOffset + 6)
            trailOffset += 6
          }
        }
      }
      for (const [type, meshes] of modelGroups) {
        for (const mesh of meshes) {
          mesh.count = counts[type]
          mesh.instanceMatrix.needsUpdate = true
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
        }
      }
      for (const [type, ids] of Object.entries(trackIds) as Array<[VehicleType, number[]]>) trackIdByType.set(type, ids)
      const positions = trailGeometry.getAttribute('position') as THREE.BufferAttribute
      positions.needsUpdate = true
      const colors = trailGeometry.getAttribute('color') as THREE.BufferAttribute
      colors.needsUpdate = true
      trailGeometry.setDrawRange(0, trailOffset / 3)

      const currentSignals = signalsRef.current
      const pulse = Math.floor(time / 260) % 2 === 0
      for (const bulb of signalBulbs) {
        const state = currentSignals[bulb.intersectionIndex]?.approaches[bulb.side] ?? 'RED'
        const color = colorForLight(state, bulb.light, pulse)
        const active = isActiveSignalLight(state, bulb.light, pulse)
        bulb.mesh.material.color.setHex(color)
        bulb.glow.material.color.setHex(color)
        bulb.glow.visible = active
      }
      const selectedSignal = signalsRef.current.find((signal) => signal.id === selectedSignalRef.current)
      if (selectedSignal) {
        const ringPoint = projector(selectedSignal.point, 0.2)
        selectedRing.position.set(ringPoint.x, ringPoint.y, ringPoint.z)
        selectedRing.visible = true
      } else {
        selectedRing.visible = false
      }
      const selectedTrack = [...tracksRef.current.values()].find((track) => track.vehicle.trackId === selectedTrackRef.current)
      if (selectedTrack) {
        const selectedPoint = projector(positionAt(selectedTrack, now), 0.2)
        selectedRing.position.set(selectedPoint.x, selectedPoint.y, selectedPoint.z)
        selectedRing.visible = true
      }
      renderer.render(scene, camera)
    }
    statsTime = performance.now()
    frame = window.requestAnimationFrame(animate)

    return () => {
      disposed = true
      onFpsChangeRef.current?.(null)
      window.cancelAnimationFrame(frame)
      window.clearTimeout(stableContextTimer)
      observer.disconnect()
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('contextmenu', onContextMenu)
      disposeSceneResources()
      renderer?.dispose()
      renderer = null
      ambulanceRouteLineRef.current = null
      syncAmbulanceRouteRef.current = () => {}
      tracksRef.current.clear()
    }
  }, [network, visible])

  // The map camera and its WebGL context never enter this renderer. The canvas
  // is sized only from its own container and owns one perspective camera.
  return (
    <div ref={containerRef} className="absolute inset-0 z-[1] h-full w-full" aria-label="Independent Three.js traffic simulation">
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full touch-none" style={{ pointerEvents: 'auto' }} aria-label="Interactive 3D traffic scene" />
      {status !== 'ready' && <div role="status" className="pointer-events-none absolute right-3 top-3 z-[5] rounded-lg border border-amber-300/30 bg-[#10191b]/90 px-3 py-2 text-[9px] font-bold tracking-wide text-amber-100">
        {status === 'recovering' ? 'THREE.JS RENDERER STARTING' : 'THREE.JS CONTEXT UNAVAILABLE'}
      </div>}
      {import.meta.env.DEV && showDebug && <div className="pointer-events-none absolute bottom-3 right-3 z-[5] rounded-lg border border-white/15 bg-[#081018]/90 px-3 py-2 text-[8px] leading-4 text-slate-100 shadow-xl">
        <p className="font-bold tracking-[.12em] text-emerald-300">THREE DEBUG</p>
        <p>Canvas: {stats.width} × {stats.height}</p>
        <p>Client: {stats.clientWidth} × {stats.clientHeight}</p>
        <p>Drawing buffer: {stats.drawingBufferWidth} × {stats.drawingBufferHeight}</p>
        <p>Renderer: THREE.WebGLRenderer · canvas match {stats.rendererCanvasMatches ? 'YES' : 'NO'}</p>
        <p>WebGL context: {stats.context}</p>
        <p>Objects: {stats.objectCount}</p>
         <p>FPS: {stats.fps > 0 ? stats.fps : '—'}</p>
        <p>Debug cube: {debugCubeIsEnabled() ? 'VISIBLE' : 'OFF'}</p>
      </div>}
    </div>
  )
}
