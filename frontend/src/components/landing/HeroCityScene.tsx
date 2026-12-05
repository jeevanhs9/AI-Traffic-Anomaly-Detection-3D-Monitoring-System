import { useEffect, useRef, useState, type RefObject } from 'react'
import * as THREE from 'three'
import { useTraffic } from '../../context/TrafficContext'
import { createVehicleGeometry, VEHICLE_PARTS, type VehicleType } from '../map/vehicleModels'

interface HeroCitySceneProps {
  progress: RefObject<number>
  /** A section-selected camera target; this stays unchanged between story beats. */
  cameraShot: RefObject<number>
}

type CameraPresetId =
  | 'CITY_AERIAL'
  | 'INTERSECTION'
  | 'CCTV_APPROACH'
  | 'CAMERA_VISION'
  | 'AI_TRACKING'
  | 'NETWORK_OVERVIEW'
  | 'SIGNAL_CLOSEUP'
  | 'EMERGENCY'
  | 'AMBULANCE_FOLLOW'
  | 'FINAL_PULLBACK'

interface CameraShot {
  id: CameraPresetId
  position: THREE.Vector3
  target: THREE.Vector3
  fov: number
}

type SignalState = 'red' | 'amber' | 'green'
type Axis = 'east-west' | 'north-south'

interface SignalHead {
  lenses: Array<{ mesh: THREE.Mesh; glow: THREE.Mesh; light: THREE.PointLight; state: SignalState }>
}

interface MovingVehicle {
  root: THREE.Group
  route: THREE.CatmullRomCurve3
  seedProgress: number
  progress: number
  signalStopProgress: number
  velocity: number
  cruiseSpeed: number
  lengthMeters: number
  axis: Axis
  turn: boolean
  vehicleId: number
  revealAt: number
  anomaly: boolean
  emergency: boolean
  emergencyDispatched: boolean
  arrived: boolean
  label?: THREE.Sprite
  detectionBox?: THREE.LineSegments
  anomalyRing?: THREE.Mesh
  sirenLights?: THREE.PointLight[]
}

interface VehicleSpec {
  id: number
  type: VehicleType
  paint: number
  curve: THREE.CatmullRomCurve3
  progress: number
  speed: number
  stop: number
  axis: Axis
  revealAt: number
  anomaly?: boolean
  emergency?: boolean
  turn?: boolean
}

interface CameraView {
  lensPosition: THREE.Vector3
  direction: THREE.Vector3
}

const TRACKING_STORY_LABELS = new Map<number, { id: number; confidence: string; speed: number }>([
  [21, { id: 218, confidence: '97%', speed: 48 }],
  [23, { id: 263, confidence: '95%', speed: 29 }],
  [27, { id: 241, confidence: '96%', speed: 12 }],
])

interface FlowParticle {
  route: THREE.CatmullRomCurve3
  progress: number
  speed: number
  axis: Axis
}

function createMaterial(color: number, roughness = 0.7, metalness = 0.12) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness })
}

function seededRandom(seed: number) {
  let value = seed >>> 0
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0
    return value / 4294967296
  }
}

function makeEnvironment(dark: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const context = canvas.getContext('2d')
  if (!context) return null

  const gradient = context.createLinearGradient(0, 0, 0, canvas.height)
  if (dark) {
    gradient.addColorStop(0, '#203141')
    gradient.addColorStop(0.42, '#34424a')
    gradient.addColorStop(0.58, '#c27950')
    gradient.addColorStop(0.68, '#705347')
    gradient.addColorStop(1, '#151a1c')
  } else {
    gradient.addColorStop(0, '#8fb9cd')
    gradient.addColorStop(0.44, '#c6d4d3')
    gradient.addColorStop(0.58, '#d7cbb6')
    gradient.addColorStop(0.7, '#9ca49a')
    gradient.addColorStop(1, '#6f7e75')
  }
  context.fillStyle = gradient
  context.fillRect(0, 0, canvas.width, canvas.height)
  const sun = context.createRadialGradient(760, 300, 8, 760, 300, 180)
  sun.addColorStop(0, dark ? 'rgba(255, 189, 125, .7)' : 'rgba(255, 239, 207, .58)')
  sun.addColorStop(0.28, dark ? 'rgba(238, 160, 103, .2)' : 'rgba(234, 225, 204, .18)')
  sun.addColorStop(1, 'rgba(255, 220, 180, 0)')
  context.fillStyle = sun
  context.fillRect(560, 120, 400, 360)

  const texture = new THREE.CanvasTexture(canvas)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  return texture
}

function makeAsphaltTexture(dark: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 512
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = dark ? '#292c29' : '#4b4d49'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const random = seededRandom(dark ? 1729 : 2718)
  for (let index = 0; index < 10_000; index += 1) {
    const lightness = Math.floor(random() * 34)
    const alpha = 0.07 + random() * 0.12
    context.fillStyle = 'rgba(' + lightness + ',' + (lightness + 3) + ',' + (lightness + 2) + ',' + alpha + ')'
    const size = random() > 0.96 ? 2 : 1
    context.fillRect(random() * canvas.width, random() * canvas.height, size, size)
  }
  for (let index = 0; index < 34; index += 1) {
    context.strokeStyle = dark ? 'rgba(219, 200, 167, .025)' : 'rgba(233, 230, 219, .04)'
    context.lineWidth = 1
    const x = random() * canvas.width
    const y = random() * canvas.height
    context.beginPath()
    context.moveTo(x, y)
    context.lineTo(x + random() * 24 - 12, y + random() * 20 - 10)
    context.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(7, 1)
  texture.anisotropy = 4
  return texture
}

function makeGroundTexture(dark: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = dark ? '#454a40' : '#7d8978'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const random = seededRandom(dark ? 4756 : 6547)
  for (let index = 0; index < 280; index += 1) {
    const tone = random() > 0.5 ? 'rgba(18,25,21,.055)' : 'rgba(219,224,201,.06)'
    context.fillStyle = tone
    context.beginPath()
    context.ellipse(random() * 256, random() * 256, 1 + random() * 5, 1 + random() * 3, random() * Math.PI, 0, Math.PI * 2)
    context.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(3, 3)
  texture.anisotropy = 4
  return texture
}

function addSky(scene: THREE.Scene, dark: boolean) {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(420, 32, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        horizon: { value: new THREE.Color(dark ? 0x8b6857 : 0xd7d7ca) },
        upperSky: { value: new THREE.Color(dark ? 0x26394a : 0x9fc4d4) },
        zenith: { value: new THREE.Color(dark ? 0x111c27 : 0x7ba9c0) },
        sunGlow: { value: new THREE.Color(dark ? 0xe3a06c : 0xffe8c4) },
      },
      vertexShader: 'varying float vSkyHeight; varying vec3 vSkyDirection; void main(){ vec3 p=normalize(position); vSkyHeight=p.y; vSkyDirection=p; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 horizon; uniform vec3 upperSky; uniform vec3 zenith; uniform vec3 sunGlow; varying float vSkyHeight; varying vec3 vSkyDirection; void main(){ float h=smoothstep(-0.2,0.72,vSkyHeight); vec3 c=mix(horizon,upperSky,h); c=mix(c,zenith,smoothstep(0.4,1.0,vSkyHeight)); float sun=exp(-length(vSkyDirection-vec3(0.48,0.22,0.0))*8.0); c=mix(c,sunGlow,sun*0.38); gl_FragColor=vec4(c,1.0); }',
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = -20
  scene.add(sky)
}

function setInstance(
  mesh: THREE.InstancedMesh,
  index: number,
  position: THREE.Vector3,
  scale: THREE.Vector3,
  rotation?: THREE.Euler,
  color?: THREE.Color,
) {
  const object = new THREE.Object3D()
  object.position.copy(position)
  object.scale.copy(scale)
  if (rotation) object.rotation.copy(rotation)
  object.updateMatrix()
  mesh.setMatrixAt(index, object.matrix)
  if (color) mesh.setColorAt(index, color)
}

function addRoad(scene: THREE.Scene, dark: boolean, asphalt: THREE.CanvasTexture | null) {
  const groundTexture = makeGroundTexture(dark)
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(380, 380),
    new THREE.MeshStandardMaterial({ color: dark ? 0x414840 : 0x7d8978, map: groundTexture ?? undefined, roughness: 0.94 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.15
  ground.receiveShadow = true
  scene.add(ground)

  const roadMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: asphalt ?? undefined,
    roughness: 0.86,
    metalness: 0.05,
    clearcoat: 0.12,
    clearcoatRoughness: 0.7,
  })
  const roadEastWest = new THREE.Mesh(new THREE.PlaneGeometry(280, 22), roadMaterial)
  roadEastWest.rotation.x = -Math.PI / 2
  roadEastWest.position.y = -0.035
  roadEastWest.receiveShadow = true
  const roadNorthSouth = new THREE.Mesh(new THREE.PlaneGeometry(22, 280), roadMaterial)
  roadNorthSouth.rotation.x = -Math.PI / 2
  roadNorthSouth.position.y = -0.032
  roadNorthSouth.receiveShadow = true
  // Three linked crossings let the later emergency corridor read as a network.
  const connectedRoads = [-72, 72].map((x) => {
    const connectedRoad = new THREE.Mesh(new THREE.PlaneGeometry(22, 280), roadMaterial)
    connectedRoad.rotation.x = -Math.PI / 2
    connectedRoad.position.set(x, -0.031, 0)
    connectedRoad.receiveShadow = true
    return connectedRoad
  })
  scene.add(roadEastWest, roadNorthSouth, ...connectedRoads)

  const paving = new THREE.MeshStandardMaterial({ color: dark ? 0x77766c : 0xb3b5aa, roughness: 0.9 })
  const curb = new THREE.MeshStandardMaterial({ color: dark ? 0xa49b87 : 0xc6c8bc, roughness: 0.82 })
  for (const side of [-1, 1]) {
    const eastWestWalk = new THREE.Mesh(new THREE.BoxGeometry(280, 0.2, 4.2), paving)
    eastWestWalk.position.set(0, -0.02, side * 13.1)
    eastWestWalk.receiveShadow = true
    const eastWestCurb = new THREE.Mesh(new THREE.BoxGeometry(280, 0.25, 0.3), curb)
    eastWestCurb.position.set(0, 0.02, side * 11.15)
    const northSouthWalk = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.2, 280), paving)
    northSouthWalk.position.set(side * 13.1, -0.02, 0)
    northSouthWalk.receiveShadow = true
    const northSouthCurb = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.25, 280), curb)
    northSouthCurb.position.set(side * 11.15, 0.02, 0)
    scene.add(eastWestWalk, eastWestCurb, northSouthWalk, northSouthCurb)
  }

  const lineWhite = new THREE.MeshStandardMaterial({ color: dark ? 0xd6d3c8 : 0xf5f1e7, roughness: 0.8 })
  const lineYellow = new THREE.MeshStandardMaterial({ color: dark ? 0xd4aa55 : 0xe4b641, roughness: 0.8 })
  const dashes: THREE.Mesh[] = []
  for (let x = -124; x <= 124; x += 12) {
    for (const z of [-7.25, -3.55, 3.55, 7.25]) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.028, 0.12), lineWhite)
      dash.position.set(x, 0.015, z)
      dashes.push(dash)
    }
  }
  for (let z = -124; z <= 124; z += 12) {
    for (const x of [-7.25, -3.55, 3.55, 7.25]) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.028, 5.2), lineWhite)
      dash.position.set(x, 0.016, z)
      dashes.push(dash)
    }
  }
  scene.add(...dashes)

  const centerLines: THREE.Mesh[] = []
  for (const z of [-0.35, 0.35]) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(280, 0.03, 0.13), lineYellow)
    line.position.set(0, 0.02, z)
    centerLines.push(line)
  }
  for (const x of [-0.35, 0.35]) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.03, 280), lineYellow)
    line.position.set(x, 0.021, 0)
    centerLines.push(line)
  }
  scene.add(...centerLines)

  const stopLines: THREE.Mesh[] = []
  for (const centerX of [-72, 0, 72]) {
    for (const x of [centerX - 11.5, centerX + 11.5]) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 18.3), lineWhite)
      line.position.set(x, 0.025, 0)
      stopLines.push(line)
    }
    for (const z of [-11.5, 11.5]) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(18.3, 0.035, 0.32), lineWhite)
      line.position.set(centerX, 0.026, z)
      stopLines.push(line)
    }
  }
  scene.add(...stopLines)

  const crosswalk: THREE.Mesh[] = []
  for (const centerX of [-72, 0, 72]) {
    for (const side of [-1, 1]) {
      for (let index = 0; index < 7; index += 1) {
        const offset = -8.8 + index * 2.8
        const across = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.035, 0.72), lineWhite)
        across.position.set(centerX + offset, 0.03, side * 15.2)
        const along = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.035, 1.5), lineWhite)
        along.position.set(centerX + side * 15.2, 0.031, offset)
        crosswalk.push(across, along)
      }
    }
  }
  scene.add(...crosswalk)

  const arrowShape = new THREE.Shape()
  arrowShape.moveTo(0, 3.2)
  arrowShape.lineTo(1.2, 0.6)
  arrowShape.lineTo(0.45, 0.6)
  arrowShape.lineTo(0.45, -2.6)
  arrowShape.lineTo(-0.45, -2.6)
  arrowShape.lineTo(-0.45, 0.6)
  arrowShape.lineTo(-1.2, 0.6)
  arrowShape.closePath()
  const arrowGeometry = new THREE.ShapeGeometry(arrowShape)
  arrowGeometry.rotateX(-Math.PI / 2)
  const arrowMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0xc9c9be : 0xf0eee4, roughness: 0.78, side: THREE.DoubleSide })
  const turningArrows: THREE.Mesh[] = []
  for (const centerX of [-72, 0, 72]) {
    for (const [x, z, rotationY] of [
      [centerX - 18, -5.4, -Math.PI / 2],
      [centerX + 18, 5.4, Math.PI / 2],
      [centerX - 5.4, -27, 0],
      [centerX + 5.4, 27, Math.PI],
    ] as Array<[number, number, number]>) {
      const arrow = new THREE.Mesh(arrowGeometry, arrowMaterial)
      arrow.position.set(x, 0.035, z)
      arrow.rotation.y = rotationY
      turningArrows.push(arrow)
    }
  }
  scene.add(...turningArrows)

  // A small set of grounded route lights makes vehicle movement legible without turning the road into a neon grid.
  const laneGlowMaterial = new THREE.MeshBasicMaterial({
    color: dark ? 0x00d5a0 : 0x008f72,
    transparent: true,
    opacity: dark ? 0.13 : 0.08,
    depthWrite: false,
    toneMapped: false,
  })
  for (const z of [-5.4, 5.4]) {
    const laneGlow = new THREE.Mesh(new THREE.BoxGeometry(220, 0.018, 0.055), laneGlowMaterial)
    laneGlow.position.set(0, 0.006, z)
    scene.add(laneGlow)
  }
  for (const x of [-5.4, 5.4]) {
    const laneGlow = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.018, 220), laneGlowMaterial)
    laneGlow.position.set(x, 0.007, 0)
    scene.add(laneGlow)
  }
  return groundTexture
}

function addLandingStreetFurniture(scene: THREE.Scene, dark: boolean) {
  const concrete = new THREE.MeshStandardMaterial({ color: dark ? 0x777f79 : 0xaeb8b1, roughness: 0.92 })
  const metal = new THREE.MeshStandardMaterial({ color: dark ? 0x495354 : 0x65716f, metalness: 0.72, roughness: 0.38 })
  const glass = new THREE.MeshPhysicalMaterial({ color: dark ? 0x73979a : 0x88aeb2, roughness: 0.22, metalness: 0.12, transparent: true, opacity: 0.42 })
  const whitePaint = new THREE.MeshStandardMaterial({ color: 0xe4e3d9, roughness: 0.82 })
  const signRed = new THREE.MeshStandardMaterial({ color: 0xb84b43, roughness: 0.72 })
  const addBox = (name: string, size: [number, number, number], position: [number, number, number], material: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material)
    mesh.name = name
    mesh.position.set(...position)
    mesh.castShadow = true
    mesh.receiveShadow = true
    scene.add(mesh)
    return mesh
  }

  // A compact bus shelter and platform make the road edges read as pedestrian space.
  addBox('landing-bus-stop-platform', [12, 0.14, 5], [-39, 0.02, 18], concrete)
  addBox('landing-bus-stop-roof', [11, 0.28, 3.6], [-39, 3.4, 18.2], metal)
  for (const x of [-44, -34]) addBox('landing-bus-stop-post', [0.16, 3.25, 0.16], [x, 1.65, 18.2], metal)
  addBox('landing-bus-stop-glass', [8.8, 2.25, 0.08], [-39, 1.95, 19.8], glass)
  addBox('landing-bus-stop-bench', [4.2, 0.18, 0.48], [-39, 0.68, 18.9], metal)
  for (const x of [-40.6, -37.4]) addBox('landing-bus-stop-bench-leg', [0.12, 0.65, 0.12], [x, 0.34, 18.9], metal)
  addBox('landing-bus-stop-sign', [0.95, 1.25, 0.12], [-45.2, 4.1, 15.6], signRed)

  // A marked curbside parking pocket uses muted concrete and paint, with vehicles added from the shared model cache.
  addBox('landing-parking-pad', [36, 0.12, 14], [41, -0.015, 23], concrete)
  addBox('landing-parking-drive', [7, 0.09, 9], [28, 0.015, 16.7], concrete)
  for (const x of [25, 33, 41, 49, 57]) addBox('landing-parking-bay-line', [0.12, 0.035, 9], [x, 0.06, 23], whitePaint)
  addBox('landing-parking-back-line', [34, 0.035, 0.12], [41, 0.06, 28], whitePaint)

  // Short guard rails protect the outer intersection sidewalk without crossing the ambulance path.
  for (const x of [92, 102]) {
    addBox('landing-road-barrier-rail', [0.16, 0.8, 6.5], [x, 0.48, -16.5], signRed)
    for (const z of [-19, -16, -13]) addBox('landing-road-barrier-post', [0.25, 1.05, 0.25], [x, 0.5, z], metal)
  }
}

function addCity(scene: THREE.Scene, dark: boolean) {
  const blockPositions: Array<[number, number]> = []
  for (const x of [-112, -88, -66, 66, 88, 112]) {
    for (const z of [-112, -88, -66, 66, 88, 112]) {
      // Leave the hero intersection and its close camera corridor open; the city starts in the midground.
      if (Math.abs(x) < 60 || Math.abs(z) < 60) continue
      // The opening orbit looks into the southwest quadrant, so keep its skyline beyond the camera rather than between it and the signal.
      if (x < 0 && z < 0) continue
      blockPositions.push([x, z])
    }
  }
  const random = seededRandom(98431)
  const bodyMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.08, clearcoat: 0.18, clearcoatRoughness: 0.74 })
  const bodyMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bodyMaterial, blockPositions.length)
  const facadeMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.12 })
  const fascia = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), facadeMaterial, 1200)
  const balconyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.12 })
  const balconies = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), balconyMaterial, 380)
  const windowMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: dark ? 0.26 : 0.2,
    metalness: dark ? 0.35 : 0.22,
    emissive: dark ? 0xffbd73 : 0x000000,
    emissiveIntensity: dark ? 0.42 : 0,
    clearcoat: 0.8,
    clearcoatRoughness: 0.18,
  })
  const windows = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), windowMaterial, 5200)
  const roofMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.08 })
  const roofUnits = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), roofMaterial, 140)
  let fasciaIndex = 0
  let balconyIndex = 0
  let windowIndex = 0
  let roofIndex = 0

  const wallColorsDark = [0x4b5552, 0x59605a, 0x42514f, 0x665d51, 0x394a50, 0x73685a]
  const wallColorsDay = [0xa8aaa1, 0xc1b9a8, 0x9aa7a4, 0xa98770, 0x879b98, 0xbebbad]
  const trimColorsDark = [0x303c3b, 0x394441, 0x45504a]
  const trimColorsDay = [0x817d70, 0x9a9687, 0x6d807d]

  blockPositions.forEach(([x, z], index) => {
    const width = 13 + random() * 9
    const depth = 13 + random() * 10
    const style = index % 4
    const height = style === 0 ? 40 + random() * 28 : style === 1 ? 25 + random() * 22 : 14 + random() * 19
    const floors = Math.max(3, Math.floor(height / (style === 2 ? 3.4 : 4.1)))
    const base = style === 2 ? 0.35 : 0
    const wallColor = new THREE.Color((dark ? wallColorsDark : wallColorsDay)[index % (dark ? wallColorsDark : wallColorsDay).length])
    setInstance(bodyMesh, index, new THREE.Vector3(x, height / 2 + base, z), new THREE.Vector3(width, height, depth), undefined, wallColor)

    const trimColor = new THREE.Color((dark ? trimColorsDark : trimColorsDay)[index % 3])
    const floorHeight = height / floors
    for (let floor = 0; floor <= floors; floor += 1) {
      const y = base + floor * floorHeight + 0.08
      if (fasciaIndex + 2 < fascia.count) {
        setInstance(fascia, fasciaIndex++, new THREE.Vector3(x, y, z + depth / 2 + 0.025), new THREE.Vector3(width + 0.12, 0.12, 0.12), undefined, trimColor)
        setInstance(fascia, fasciaIndex++, new THREE.Vector3(x + width / 2 + 0.025, y, z), new THREE.Vector3(0.12, 0.12, depth), undefined, trimColor)
      }
      if (style === 1 && floor > 0 && floor % 2 === 0 && balconyIndex < balconies.count) {
        setInstance(balconies, balconyIndex++, new THREE.Vector3(x, y - 0.2, z + depth / 2 + 0.5), new THREE.Vector3(width * 0.84, 0.11, 0.92), undefined, trimColor)
      }
      if (floor >= floors) continue
      const columns = Math.max(2, Math.floor(width / 2.15))
      for (let column = 0; column < columns; column += 1) {
        if (windowIndex + 2 >= windows.count) break
        const windowX = x - width / 2 + (column + 0.5) * width / columns
        const windowY = base + floor * floorHeight + floorHeight * 0.53
        const lit = dark && random() > 0.57
        const color = dark
          ? new THREE.Color(lit ? (random() > 0.5 ? 0xffd18e : 0xffb873) : 0x17272d)
          : new THREE.Color(index % 3 === 0 ? 0x7595a0 : 0x96adb0)
        const windowWidth = Math.min(1.18, width / columns * 0.53)
        const windowHeight = Math.min(1.42, floorHeight * 0.48)
        setInstance(windows, windowIndex++, new THREE.Vector3(windowX, windowY, z + depth / 2 + 0.075), new THREE.Vector3(windowWidth, windowHeight, 0.06), undefined, color)
        setInstance(windows, windowIndex++, new THREE.Vector3(x + width / 2 + 0.075, windowY, z - depth / 2 + (column + 0.5) * depth / columns), new THREE.Vector3(0.06, windowHeight, Math.min(1.1, depth / columns * 0.48)), undefined, color)
      }
    }

    if (roofIndex + 2 < roofUnits.count) {
      for (let unit = 0; unit < 1 + Math.floor(random() * 2); unit += 1) {
        if (roofIndex >= roofUnits.count) break
        const unitWidth = 2 + random() * 2.8
        const unitDepth = 2 + random() * 2.5
        setInstance(
          roofUnits,
          roofIndex++,
          new THREE.Vector3(x + (random() - 0.5) * width * 0.52, height + base + 0.9, z + (random() - 0.5) * depth * 0.48),
          new THREE.Vector3(unitWidth, 1.8 + random() * 1.8, unitDepth),
          undefined,
          trimColor,
        )
      }
    }
  })

  bodyMesh.count = blockPositions.length
  fascia.count = fasciaIndex
  balconies.count = balconyIndex
  windows.count = windowIndex
  roofUnits.count = roofIndex
  for (const mesh of [bodyMesh, fascia, balconies, windows, roofUnits]) {
    mesh.castShadow = mesh === bodyMesh || mesh === roofUnits
    mesh.receiveShadow = mesh === bodyMesh
    mesh.frustumCulled = false
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }
  scene.add(bodyMesh, fascia, balconies, windows, roofUnits)

  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.34, 4.2, 7), createMaterial(dark ? 0x4a4439 : 0x705e4b, 0.9), 32)
  const canopyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 })
  const canopies = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), canopyMaterial, 32)
  let treeIndex = 0
  const treePositions: Array<[number, number]> = [
    [-25, -26], [25, -26], [-26, 26], [26, 26], [-38, -65], [39, 63], [-65, 39], [64, -42], [-85, 20], [84, -22], [-19, 80], [20, -82],
    [-48, -43], [-48, 43], [48, -43], [48, 43], [-34, -48], [34, -48], [-34, 48], [34, 48],
    [-96, -42], [-96, 43], [96, 42], [96, -43], [-43, 96], [42, 96], [43, -96], [-42, -96],
  ]
  for (const [x, z] of treePositions) {
    const scale = 2.2 + random() * 1.6
    setInstance(trunk, treeIndex, new THREE.Vector3(x, 2.05, z), new THREE.Vector3(1, 1, 1))
    setInstance(canopies, treeIndex, new THREE.Vector3(x, 5.4 + scale * 0.34, z), new THREE.Vector3(scale * 1.1, scale * 1.28, scale), undefined, new THREE.Color(dark ? [0x526454, 0x465d50, 0x596752][treeIndex % 3] : [0x71845e, 0x88926a, 0x617b60][treeIndex % 3]))
    treeIndex += 1
  }
  trunk.count = treeIndex
  canopies.count = treeIndex
  trunk.instanceMatrix.needsUpdate = true
  canopies.instanceMatrix.needsUpdate = true
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true
  trunk.castShadow = true
  canopies.castShadow = true
  scene.add(trunk, canopies)
}

function addStreetLighting(scene: THREE.Scene, dark: boolean) {
  const poleMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0x4c5656 : 0x5d6762, metalness: 0.72, roughness: 0.34 })
  const poleGeometry = new THREE.CylinderGeometry(0.07, 0.11, 8.5, 10)
  const armGeometry = new THREE.CylinderGeometry(0.055, 0.07, 3.4, 8)
  const lampMaterial = new THREE.MeshStandardMaterial({
    color: 0xffe4ba,
    emissive: 0xffc47a,
    emissiveIntensity: dark ? 2.3 : 0.12,
    roughness: 0.24,
    toneMapped: false,
  })
  const fixtures = [[-19, -20], [19, -20], [-20, 19], [20, 19], [-53, 30], [59, -33], [-75, -22], [74, 22]]
  for (const [x, z] of fixtures) {
    const pole = new THREE.Mesh(poleGeometry, poleMaterial)
    pole.position.set(x, 4.15, z)
    pole.castShadow = true
    const arm = new THREE.Mesh(armGeometry, poleMaterial)
    arm.rotation.z = Math.PI / 2
    arm.position.set(x + (x < 0 ? 1.25 : -1.25), 8.25, z)
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.13, 0.36), lampMaterial)
    lamp.position.set(x + (x < 0 ? 2.8 : -2.8), 8.2, z)
    scene.add(pole, arm, lamp)
    const light = new THREE.PointLight(0xffc487, dark ? 1.6 : 0.2, 18, 2)
    light.position.copy(lamp.position).add(new THREE.Vector3(0, -0.5, 0))
    scene.add(light)
  }
}

function addSurveillanceCameras(scene: THREE.Scene, dark: boolean): CameraView {
  const poleMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0x374447 : 0x525d5a, metalness: 0.72, roughness: 0.38 })
  const housingMaterial = new THREE.MeshPhysicalMaterial({ color: dark ? 0x202c30 : 0x384448, metalness: 0.38, roughness: 0.42, clearcoat: 0.55 })
  const hoodMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0x151e22 : 0x293438, metalness: 0.24, roughness: 0.48 })
  const lensMaterial = new THREE.MeshPhysicalMaterial({ color: 0x17272d, emissive: 0x07151a, roughness: 0.12, metalness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 })
  const statusMaterial = new THREE.MeshBasicMaterial({ color: 0x62eac1, toneMapped: false })
  const poleGeometry = new THREE.CylinderGeometry(0.12, 0.2, 7.4, 12)
  const poleFootGeometry = new THREE.CylinderGeometry(0.35, 0.42, 0.24, 16)
  const armGeometry = new THREE.BoxGeometry(0.78, 0.09, 0.1)
  const mountGeometry = new THREE.BoxGeometry(0.16, 0.48, 0.34)
  const housingGeometry = new THREE.BoxGeometry(0.94, 0.3, 0.42)
  const hoodGeometry = new THREE.BoxGeometry(0.98, 0.08, 0.48)
  const lensGeometry = new THREE.CylinderGeometry(0.12, 0.14, 0.1, 20)
  const statusGeometry = new THREE.SphereGeometry(0.035, 8, 6)
  const rigs = [
    { name: 'CAMERA 07', x: -29, z: 18, targetX: 0, targetZ: 0, mountY: 7.4, freePole: true },
    { name: 'CAMERA 08', x: 11.5, z: 0, targetX: -12, targetZ: -12, mountY: 8.65, freePole: false },
    { name: 'CAMERA 09', x: -65.33, z: 0, targetX: -72, targetZ: 2, mountY: 5.05, freePole: false },
    { name: 'CAMERA 10', x: 78.67, z: 0, targetX: 72, targetZ: -2, mountY: 5.05, freePole: false },
  ]
  let cameraSeven: CameraView | undefined

  for (const specification of rigs) {
    const direction = new THREE.Vector3(specification.targetX - specification.x, 0, specification.targetZ - specification.z).normalize()
    const yaw = Math.atan2(direction.x, direction.z)
    const rig = new THREE.Group()
    rig.name = 'roadside-surveillance-' + specification.name.toLowerCase().replaceAll(' ', '-')
    rig.position.set(specification.x, 0, specification.z)
    rig.rotation.y = yaw

    if (specification.freePole) {
      const pole = new THREE.Mesh(poleGeometry, poleMaterial)
      pole.position.y = 3.7
      pole.castShadow = true
      pole.receiveShadow = true
      const foot = new THREE.Mesh(poleFootGeometry, poleMaterial)
      foot.position.y = 0.12
      foot.castShadow = true
      rig.add(pole, foot)
    }

    const arm = new THREE.Mesh(armGeometry, poleMaterial)
    arm.position.set(0.37, specification.mountY - 0.07, 0)
    arm.castShadow = true
    const mount = new THREE.Mesh(mountGeometry, poleMaterial)
    mount.position.set(0.68, specification.mountY + 0.08, 0)
    const housing = new THREE.Mesh(housingGeometry, housingMaterial)
    housing.position.set(0.82, specification.mountY + 0.2, 0)
    housing.castShadow = true
    const hood = new THREE.Mesh(hoodGeometry, hoodMaterial)
    hood.position.set(0.82, specification.mountY + 0.34, 0.035)
    hood.castShadow = true
    const lens = new THREE.Mesh(lensGeometry, lensMaterial)
    lens.rotation.x = Math.PI / 2
    lens.position.set(0.82, specification.mountY + 0.2, 0.245)
    const status = new THREE.Mesh(statusGeometry, statusMaterial)
    status.position.set(1.18, specification.mountY + 0.2, 0.225)
    rig.add(arm, mount, housing, hood, lens, status)
    scene.add(rig)

    if (specification.name === 'CAMERA 07') {
      const offset = new THREE.Vector3(0.82, specification.mountY + 0.2, 0.3).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
      cameraSeven = {
        lensPosition: new THREE.Vector3(specification.x, 0, specification.z).add(offset),
        direction,
      }
    }
  }

  return cameraSeven ?? { lensPosition: new THREE.Vector3(-28, 7.6, 18), direction: new THREE.Vector3(1, 0, -0.62).normalize() }
}

function createVehicle(
  type: VehicleType,
  paint: number,
  geometryCache: Map<string, THREE.BufferGeometry>,
  materialCache: Map<string, THREE.Material>,
  shadowTexture: THREE.Texture,
) {
  const group = new THREE.Group()
  for (const specification of VEHICLE_PARTS.filter((part) => part.type === type)) {
    let geometry = geometryCache.get(specification.name)
    if (!geometry) {
      geometry = createVehicleGeometry(specification)
      geometryCache.set(specification.name, geometry)
    }
    const paintColor = specification.paint ? paint : specification.color
    const key = specification.name.includes('headlight') ? 'light-front'
      : specification.name.includes('rear-light') ? 'light-rear'
        : specification.name.includes('beacon') ? 'beacon'
          : (specification.paint ? 'paint-' : 'trim-') + paintColor
    let material = materialCache.get(key)
    if (!material) {
      if (key === 'light-front') material = new THREE.MeshStandardMaterial({ color: 0xfff1c6, emissive: 0xffedc4, emissiveIntensity: 2.2, roughness: 0.2, toneMapped: false })
      else if (key === 'light-rear') material = new THREE.MeshStandardMaterial({ color: 0xff4654, emissive: 0xff2638, emissiveIntensity: 1.5, roughness: 0.26, toneMapped: false })
      else if (key === 'beacon') material = new THREE.MeshStandardMaterial({ color: 0xff3548, emissive: 0xff2438, emissiveIntensity: 2.8, roughness: 0.2, toneMapped: false })
      else material = new THREE.MeshPhysicalMaterial({
        color: paintColor,
        roughness: specification.geometry === 'glass' ? 0.14 : specification.paint ? 0.25 : specification.roughness,
        metalness: specification.geometry === 'glass' ? 0.3 : specification.paint ? 0.66 : specification.metalness,
        clearcoat: specification.paint ? 0.88 : 0.3,
        clearcoatRoughness: 0.16,
        side: specification.geometry === 'glass' ? THREE.DoubleSide : THREE.FrontSide,
      })
      materialCache.set(key, material)
    }
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(...specification.offset)
    if (specification.rotation) mesh.rotation.set(...specification.rotation)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }

  // Small paired mirrors fill the side silhouette; wheels and metal hubs come from the shared vehicle model library.
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(type === 'bus' || type === 'truck' ? 3.4 : 2.8, type === 'bus' ? 12.8 : type === 'truck' ? 9.5 : type === 'motorcycle' ? 3.3 : 6.7),
    new THREE.MeshBasicMaterial({ map: shadowTexture, color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.018
  shadow.renderOrder = 1
  group.add(shadow)
  return group
}

function addLandingParkedVehicles(
  scene: THREE.Scene,
  geometryCache: Map<string, THREE.BufferGeometry>,
  materialCache: Map<string, THREE.Material>,
  shadowTexture: THREE.Texture,
) {
  const parkedVehicles: Array<{ type: VehicleType; paint: number; x: number }> = [
    { type: 'car', paint: 0x526d7d, x: 29 },
    { type: 'motorcycle', paint: 0x9e493a, x: 37 },
    { type: 'suv', paint: 0xc7c7bd, x: 45 },
    { type: 'car', paint: 0x3e5148, x: 53 },
  ]
  for (const vehicle of parkedVehicles) {
    const model = createVehicle(vehicle.type, vehicle.paint, geometryCache, materialCache, shadowTexture)
    model.position.set(vehicle.x, 0.035, 23)
    model.rotation.y = Math.PI / 2
    model.scale.setScalar(vehicle.type === 'motorcycle' ? 0.95 : 0.88)
    model.name = 'landing-static-parked-' + vehicle.type
    scene.add(model)
  }
}

function route(points: Array<[number, number, number]>) {
  return new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(point[0], point[1], point[2])), false, 'centripetal', 0.25)
}

function createRoutes() {
  // Each curve is one lane centerline. Parallel curves keep same-direction
  // traffic separated while opposing traffic remains on its own side.
  return {
    east: route([[-132, 0, -5.4], [-55, 0, -5.4], [-19, 0, -5.4], [18, 0, -5.4], [132, 0, -5.4]]),
    eastOuter: route([[-132, 0, -8.5], [-55, 0, -8.5], [-19, 0, -8.5], [18, 0, -8.5], [132, 0, -8.5]]),
    eastEmergency: route([[-132, 0, -2.2], [-92, 0, -2.2], [-72, 0, -2.2], [-20, 0, -2.2], [0, 0, -2.2], [20, 0, -2.2], [72, 0, -2.2], [108, 0, -2.2], [132, 0, -2.2]]),
    west: route([[132, 0, 5.4], [55, 0, 5.4], [19, 0, 5.4], [-18, 0, 5.4], [-132, 0, 5.4]]),
    westOuter: route([[132, 0, 8.5], [55, 0, 8.5], [19, 0, 8.5], [-18, 0, 8.5], [-132, 0, 8.5]]),
    north: route([[5.4, 0, -132], [5.4, 0, -55], [5.4, 0, -19], [5.4, 0, 18], [5.4, 0, 132]]),
    northAnomaly: route([[8.5, 0, -132], [8.5, 0, -55], [8.5, 0, -19], [8.5, 0, 18], [8.5, 0, 132]]),
    south: route([[-5.4, 0, 132], [-5.4, 0, 55], [-5.4, 0, 19], [-5.4, 0, -18], [-5.4, 0, -132]]),
    southOuter: route([[-8.5, 0, 132], [-8.5, 0, 55], [-8.5, 0, 19], [-8.5, 0, -18], [-8.5, 0, -132]]),
    turn: route([[-132, 0, -7.2], [-48, 0, -7.2], [-18, 0, -7.2], [-9, 0, -7.2], [-5.2, 0, -5.4], [-5.2, 0, 22], [-5.2, 0, 132]]),
  }
}

function makeSignalSpillTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const context = canvas.getContext('2d')
  if (!context) return null
  const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62)
  gradient.addColorStop(0, 'rgba(255,255,255,.34)')
  gradient.addColorStop(0.34, 'rgba(255,255,255,.15)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 128, 128)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function addTrafficSignal(scene: THREE.Scene, dark: boolean, offsetX = 0, scale = 1): {
  update: (progress: number, deltaSeconds: number, forcedState?: SignalState) => SignalState
  dispose: () => void
} {
  const signalGroup = new THREE.Group()
  signalGroup.position.x = offsetX
  signalGroup.scale.setScalar(scale)
  scene.add(signalGroup)
  const poleMaterial = new THREE.MeshPhysicalMaterial({ color: dark ? 0x4d585b : 0x384746, roughness: 0.34, metalness: 0.8, clearcoat: 0.3 })
  const housingMaterial = new THREE.MeshPhysicalMaterial({ color: dark ? 0x101719 : 0x172122, roughness: 0.44, metalness: 0.62, clearcoat: 0.2 })
  const trimMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0x354044 : 0x61706d, roughness: 0.32, metalness: 0.78 })
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.31, 10, 20), poleMaterial)
  pole.position.set(11.5, 5, 0)
  pole.castShadow = true
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.02, 0.44, 24), poleMaterial)
  base.position.set(11.5, 0.22, 0)
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 5, 16), poleMaterial)
  arm.rotation.z = Math.PI / 2
  arm.position.set(10.2, 9.3, 0)
  arm.castShadow = true
  const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.6, 0.34), trimMaterial)
  bracket.position.set(10.2, 8.2, 0)
  signalGroup.add(pole, base, arm, bracket)

  const states: SignalState[] = ['red', 'amber', 'green']
  const colors: Record<SignalState, number> = { red: 0xff243b, amber: 0xffb020, green: 0x20f28a }
  // The landing hero intentionally has one pole, one arm, and one three-lens housing.
  const head = new THREE.Group()
  head.position.set(8.9, 7.4, 0.2)
  signalGroup.add(head)
  const shell = new THREE.Mesh(new THREE.BoxGeometry(1.48, 4.72, 1.22), housingMaterial)
  shell.castShadow = true
  head.add(shell)
  const cap = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.26, 1.3), trimMaterial)
  cap.position.y = 2.34
  head.add(cap)
  const visorMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0x252d2d : 0x343a35, roughness: 0.48, metalness: 0.54 })
  const lenses: SignalHead['lenses'] = []
  states.forEach((state, index) => {
    const y = 1.4 - index * 1.4
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.53, 0.57, 0.22, 24), visorMaterial)
    visor.rotation.x = Math.PI / 2
    visor.position.set(0, y, 0.7)
    head.add(visor)
    const gasket = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.085, 10, 32), trimMaterial)
    gasket.position.set(0, y, 0.82)
    head.add(gasket)
    const lensMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x151a1c,
      emissive: colors[state],
      emissiveIntensity: 0.006,
      roughness: 0.12,
      metalness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      toneMapped: false,
    })
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.36, 24, 18), lensMaterial)
    lens.scale.set(0.94, 1, 0.32)
    lens.position.set(0, y, 0.86)
    head.add(lens)
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(0.62, 32),
      new THREE.MeshBasicMaterial({ color: colors[state], transparent: true, opacity: 0.004, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    )
    halo.position.set(0, y, 0.99)
    head.add(halo)
    const light = new THREE.PointLight(colors[state], 0.002, 5.5, 2)
    light.position.set(0, y, 1.2)
    head.add(light)
    for (const side of [-1, 1]) {
      const bolt = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), trimMaterial)
      bolt.position.set(side * 0.56, y, 0.84)
      head.add(bolt)
    }
    lenses.push({ mesh: lens, glow: halo, light, state })
  })

  const spillTexture = makeSignalSpillTexture()
  const spillMaterial = new THREE.MeshBasicMaterial({
    map: spillTexture ?? undefined,
    color: colors.red,
    transparent: true,
    opacity: 0.01,
    depthWrite: false,
    toneMapped: false,
  })
  const spill = new THREE.Mesh(new THREE.PlaneGeometry(16, 13), spillMaterial)
  spill.rotation.x = -Math.PI / 2
  spill.position.set(8.9, 0.014, 0)
  spill.renderOrder = 2
  signalGroup.add(spill)

  const weightsFor = (progress: number): Record<SignalState, number> => {
    if (progress >= 0.66) return { red: 0, amber: 0, green: 1 }
    const ramp = (value: number, from: number, to: number) => THREE.MathUtils.clamp((value - from) / (to - from), 0, 1)
    const red = progress < 0.41 ? 1 : progress < 0.44 ? 1 - ramp(progress, 0.41, 0.44) : 0
    const amber = progress < 0.445 ? 0 : progress < 0.48 ? ramp(progress, 0.445, 0.48) : progress < 0.51 ? 1 : progress < 0.54 ? 1 - ramp(progress, 0.51, 0.54) : 0
    const green = progress < 0.54 ? 0 : progress < 0.59 ? ramp(progress, 0.54, 0.59) : 1
    return { red, amber, green }
  }
  return {
    update(progress: number, deltaSeconds: number, forcedState?: SignalState) {
      const weights = forcedState
        ? { red: forcedState === 'red' ? 1 : 0, amber: forcedState === 'amber' ? 1 : 0, green: forcedState === 'green' ? 1 : 0 }
        : weightsFor(progress)
      for (const item of lenses) {
        const weight = weights[item.state]
        const material = item.mesh.material as THREE.MeshPhysicalMaterial
        const glowMaterial = item.glow.material as THREE.MeshBasicMaterial
        if (weight === 0) {
          // A fast scroll across phases should not leave the previous lens glowing beside the new one.
          material.emissiveIntensity = 0.006
          glowMaterial.opacity = 0.004
          item.light.intensity = 0.002
        } else {
          material.emissiveIntensity = THREE.MathUtils.damp(material.emissiveIntensity, 0.006 + weight * 2.5, 8, deltaSeconds)
          glowMaterial.opacity = THREE.MathUtils.damp(glowMaterial.opacity, 0.004 + weight * 0.34, 8, deltaSeconds)
          item.light.intensity = THREE.MathUtils.damp(item.light.intensity, 0.002 + weight * 0.38, 8, deltaSeconds)
        }
        // The local fill stays restrained so an active lamp does not make adjacent lenses look switched on.
      }
      const strongest = (Object.entries(weights) as Array<[SignalState, number]>).sort((a, b) => b[1] - a[1])[0]
      const activeState: SignalState = forcedState ?? (progress >= 0.66 ? 'green' : progress < 0.445 ? 'red' : progress < 0.54 ? 'amber' : 'green')
      spillMaterial.color.setHex(colors[activeState])
      spillMaterial.opacity = THREE.MathUtils.damp(spillMaterial.opacity, 0.01 + weights[activeState] * 0.16, 8, deltaSeconds)
      return strongest[1] > 0.05 ? strongest[0] : activeState
    },
    dispose() {
      spillTexture?.dispose()
    },
  }
}

function createShadowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const context = canvas.getContext('2d')
  if (!context) return new THREE.Texture()
  const gradient = context.createRadialGradient(64, 128, 14, 64, 128, 124)
  gradient.addColorStop(0, 'rgba(0,0,0,.56)')
  gradient.addColorStop(0.4, 'rgba(0,0,0,.24)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 128, 256)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function createVehicleLabel(id: number, type: VehicleType, details?: { confidence: string; speed: number }) {
  const canvas = document.createElement('canvas')
  canvas.width = 440
  canvas.height = 120
  const context = canvas.getContext('2d')
  if (!context) return undefined
  context.fillStyle = 'rgba(5, 17, 22, .86)'
  context.beginPath()
  context.roundRect(3, 3, 434, 114, 20)
  context.fill()
  context.strokeStyle = details ? 'rgba(79, 238, 192, .86)' : 'rgba(79, 238, 192, .78)'
  context.lineWidth = 3
  context.stroke()
  context.fillStyle = '#5ff0c6'
  context.font = '700 34px Inter, Segoe UI, sans-serif'
  context.textBaseline = 'middle'
  context.fillText(`${type.toUpperCase()} · ID ${id}`, 20, details ? 38 : 60)
  if (details) {
    context.fillStyle = '#d6e5e3'
    context.font = '600 22px Inter, Segoe UI, sans-serif'
    context.fillText(`${details.confidence} · ${details.speed} KM/H · TRACKING`, 20, 82)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, toneMapped: false }))
  label.scale.set(details ? 5.5 : 4.8, details ? 1.5 : 1.2, 1)
  label.position.set(0, details ? 3.7 : 3.2, 0)
  label.renderOrder = 5
  return label
}

function createDetectionBox(type: VehicleType, color: number) {
  const width = type === 'bus' ? 2.8 : 2.25
  const height = type === 'bus' ? 3.4 : 2.15
  const length = type === 'bus' ? 12.8 : type === 'suv' ? 6.5 : 6
  const geometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(width, height, length))
  const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, depthTest: false, toneMapped: false })
  const box = new THREE.LineSegments(geometry, material)
  box.position.y = height / 2 + 0.14
  box.renderOrder = 4
  return box
}

function createVehicleSpecs(): VehicleSpec[] {
  const routes = createRoutes()
  return [
    { id: 21, type: 'car', paint: 0xe5e8e2, curve: routes.north, progress: 0.443, speed: 17, stop: 0.455, axis: 'north-south', revealAt: 0 },
    { id: 22, type: 'suv', paint: 0x304a5b, curve: routes.northAnomaly, progress: 0.423, speed: 15, stop: 0.435, axis: 'north-south', revealAt: 0 },
    { id: 23, type: 'bus', paint: 0xd4aa4f, curve: routes.north, progress: 0.403, speed: 11, stop: 0.415, axis: 'north-south', revealAt: 0 },
    { id: 24, type: 'motorcycle', paint: 0xb6413f, curve: routes.northAnomaly, progress: 0.383, speed: 18, stop: 0.395, axis: 'north-south', revealAt: 0 },
    { id: 25, type: 'car', paint: 0x536c77, curve: routes.north, progress: 0.363, speed: 15.5, stop: 0.375, axis: 'north-south', revealAt: 0.08 },
    { id: 26, type: 'truck', paint: 0x838987, curve: routes.northAnomaly, progress: 0.343, speed: 12, stop: 0.355, axis: 'north-south', revealAt: 0.14 },
    { id: 27, type: 'car', paint: 0xf0e3d4, curve: routes.northAnomaly, progress: 0.423, speed: 16, stop: 0.435, axis: 'north-south', revealAt: 0.2, anomaly: true },
    { id: 28, type: 'car', paint: 0x56674e, curve: routes.north, progress: 0.303, speed: 14, stop: 0.315, axis: 'north-south', revealAt: 0.24 },
    { id: 29, type: 'suv', paint: 0x485e80, curve: routes.northAnomaly, progress: 0.283, speed: 15.5, stop: 0.295, axis: 'north-south', revealAt: 0.27 },
    { id: 30, type: 'car', paint: 0xc6b7a4, curve: routes.north, progress: 0.263, speed: 15, stop: 0.275, axis: 'north-south', revealAt: 0.3 },
    { id: 31, type: 'bus', paint: 0x927c58, curve: routes.east, progress: 0.443, speed: 11, stop: 0.455, axis: 'east-west', revealAt: 0.12 },
    { id: 32, type: 'motorcycle', paint: 0x3c7e77, curve: routes.west, progress: 0.39, speed: 18, stop: 0.455, axis: 'east-west', revealAt: 0.16 },
    { id: 33, type: 'truck', paint: 0x7c8583, curve: routes.south, progress: 0.39, speed: 12, stop: 0.455, axis: 'north-south', revealAt: 0.21 },
    { id: 44, type: 'ambulance', paint: 0xf0eee4, curve: routes.eastEmergency, progress: 0.13, speed: 21, stop: 0.995, axis: 'east-west', revealAt: 0.667, emergency: true },
  ]
}

const VEHICLE_LENGTH_METERS: Record<VehicleType, number> = {
  car: 4.7, suv: 4.9, bus: 12.0, truck: 9.5, motorcycle: 2.4, auto_rickshaw: 2.8, ambulance: 5.5, police: 4.7,
}

export function HeroCityScene({ progress, cameraShot }: HeroCitySceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [rendererStatus, setRendererStatus] = useState<'ready' | 'recovering' | 'unavailable'>('ready')
  const { theme } = useTraffic()

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
    } catch {
      setRendererStatus('unavailable')
      return
    }
    setRendererStatus('ready')

    const dark = theme === 'dark'
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(43, 1, 0.1, 900)
    scene.fog = new THREE.FogExp2(dark ? 0x26333a : 0xcbd6d2, dark ? 0.0032 : 0.0018)
    addSky(scene, dark)
    const environment = makeEnvironment(dark)
    if (environment) {
      scene.environment = environment
      scene.environmentIntensity = dark ? 0.48 : 0.4
    }

    const hemisphere = new THREE.HemisphereLight(dark ? 0xc6d8e0 : 0xeaf6ff, dark ? 0x50473e : 0x756c5c, dark ? 1.0 : 0.95)
    scene.add(hemisphere)
    const sunlight = new THREE.DirectionalLight(dark ? 0xffc18a : 0xffefd8, dark ? 3.25 : 2.25)
    sunlight.position.set(-48, 74, 24)
    sunlight.castShadow = true
    sunlight.shadow.mapSize.set(1024, 1024)
    sunlight.shadow.camera.left = -145
    sunlight.shadow.camera.right = 145
    sunlight.shadow.camera.top = 140
    sunlight.shadow.camera.bottom = -140
    sunlight.shadow.camera.near = 1
    sunlight.shadow.camera.far = 260
    sunlight.shadow.bias = -0.00028
    sunlight.shadow.normalBias = 0.035
    sunlight.shadow.radius = 4
    scene.add(sunlight)
    const coolFill = new THREE.DirectionalLight(dark ? 0x83a8b8 : 0xffffff, dark ? 0.7 : 0.88)
    coolFill.position.set(62, 35, -66)
    scene.add(coolFill)

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.45))
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = dark ? 1.1 : 0.96
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    container.replaceChildren(renderer.domElement)
    let contextLost = false
    let recoveryTimer: number | undefined

    const asphalt = makeAsphaltTexture(dark)
    const shadowTexture = createShadowTexture()
    const groundTexture = addRoad(scene, dark, asphalt)
    addCity(scene, dark)
    addLandingStreetFurniture(scene, dark)
    addStreetLighting(scene, dark)
    const signal = addTrafficSignal(scene, dark)

    const geometryCache = new Map<string, THREE.BufferGeometry>()
    const materialCache = new Map<string, THREE.Material>()
    addLandingParkedVehicles(scene, geometryCache, materialCache, shadowTexture)
    const vehicleSpecs = createVehicleSpecs()
    const vehicles: MovingVehicle[] = vehicleSpecs.map((specification) => {
      const root = createVehicle(specification.type, specification.paint, geometryCache, materialCache, shadowTexture)
      root.scale.setScalar(specification.type === 'bus' || specification.type === 'truck' ? 0.94 : specification.type === 'motorcycle' ? 1.1 : 1.02)
      root.visible = specification.revealAt <= 0
      const trackingDetails = TRACKING_STORY_LABELS.get(specification.id)
      const label = trackingDetails
        ? createVehicleLabel(trackingDetails.id, specification.type, trackingDetails)
        : specification.emergency ? createVehicleLabel(specification.id, specification.type) : undefined
      const detectionBox = trackingDetails
        ? createDetectionBox(specification.type, specification.anomaly ? 0xffb248 : 0x57ecc2)
        : undefined
      if (label) root.add(label)
      if (detectionBox) root.add(detectionBox)
      let anomalyRing: THREE.Mesh | undefined
      if (specification.anomaly) {
        anomalyRing = new THREE.Mesh(
          new THREE.RingGeometry(1.75, 2.18, 48),
          new THREE.MeshBasicMaterial({ color: 0xff573f, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
        )
        anomalyRing.rotation.x = -Math.PI / 2
        anomalyRing.position.y = 0.075
        root.add(anomalyRing)
      }
      const sirenLights: THREE.PointLight[] = []
      if (specification.emergency) {
        const redSiren = new THREE.PointLight(0xff304e, 0, 8, 2)
        const blueSiren = new THREE.PointLight(0x3b8fff, 0, 8, 2)
        redSiren.position.set(-0.3, 2.9, 0.98)
        blueSiren.position.set(0.3, 2.9, 0.98)
        root.add(redSiren, blueSiren)
        sirenLights.push(redSiren, blueSiren)
      }
      scene.add(root)
      return {
        root,
        route: specification.curve,
        seedProgress: specification.progress,
        progress: specification.progress,
        velocity: 0,
        cruiseSpeed: specification.speed,
        signalStopProgress: 0,
        lengthMeters: VEHICLE_LENGTH_METERS[specification.type],
        axis: specification.axis,
        turn: Boolean(specification.turn),
        vehicleId: specification.id,
        revealAt: specification.revealAt,
        anomaly: Boolean(specification.anomaly),
        emergency: Boolean(specification.emergency),
        emergencyDispatched: false,
        arrived: false,
        label,
        detectionBox,
        anomalyRing,
        sirenLights,
      }
    })

    // Place each lane's vehicles at realistic queue headways, with the lead
    // vehicle closest to the stop line and longer vehicles given more room.
    const laneGroups = new Map<THREE.CatmullRomCurve3, MovingVehicle[]>()
    for (const vehicle of vehicles) {
      const group = laneGroups.get(vehicle.route) ?? []
      group.push(vehicle)
      laneGroups.set(vehicle.route, group)
    }
    for (const [lane, group] of laneGroups) {
      group.sort((left, right) => right.seedProgress - left.seedProgress || left.vehicleId - right.vehicleId)
      const routeLength = lane.getLength()
      const stopLineDistance = routeLength * 0.455
      let queueDistance = 0
      group.forEach((vehicle, index) => {
        vehicle.signalStopProgress = (stopLineDistance - vehicle.lengthMeters / 2 - 2.5) / routeLength
        vehicle.progress = (stopLineDistance - vehicle.lengthMeters / 2 - 2.5 - queueDistance) / routeLength
        const next = group[index + 1]
        if (next) queueDistance += vehicle.lengthMeters / 2 + next.lengthMeters / 2 + 7 + Math.max(vehicle.cruiseSpeed, next.cruiseSpeed) * 0.38
      })
    }

    // A soft heat patch makes the queue and density increase legible without turning the hero into a dashboard.
    const densityTexture = makeSignalSpillTexture()
    const densityMaterial = new THREE.MeshBasicMaterial({ map: densityTexture ?? undefined, color: 0xf35d42, transparent: true, opacity: 0, depthWrite: false, toneMapped: false })
    const densityPatch = new THREE.Mesh(new THREE.PlaneGeometry(28, 72), densityMaterial)
    densityPatch.rotation.x = -Math.PI / 2
    densityPatch.position.set(5.4, 0.025, -34)
    densityPatch.renderOrder = 2
    scene.add(densityPatch)

    // Tracking trails are limited to the highlighted sample vehicles and reuse a fixed-size buffer.
    const trackedVehicles = new Set([21, 22, 23, 27])
    const trails = new Map<number, THREE.Line>()
    for (const vehicle of vehicles) {
      if (!trackedVehicles.has(vehicle.vehicleId)) continue
      const trailGeometry = new THREE.BufferGeometry()
      const positions = new Float32Array(18 * 3)
      trailGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage))
      trailGeometry.setDrawRange(0, 0)
      const trail = new THREE.Line(trailGeometry, new THREE.LineBasicMaterial({ color: 0x53efc0, transparent: true, opacity: 0.68, depthWrite: false, toneMapped: false }))
      trail.frustumCulled = false
      trail.renderOrder = 3
      scene.add(trail)
      trails.set(vehicle.vehicleId, trail)
    }

    // The corridor draws forward with the ambulance, then lights the three linked crossings in sequence.
    const emergencyRoute = vehicles.find((vehicle) => vehicle.emergency)?.route ?? createRoutes().east
    const corridorCrossings = [-72, 0, 72].map((x) => {
      let bestProgress = 0
      let bestDistance = Number.POSITIVE_INFINITY
      for (let index = 0; index <= 128; index += 1) {
        const progressAtSample = index / 128
        const point = emergencyRoute.getPointAt(progressAtSample)
        const distance = Math.hypot(point.x - x, point.z + 2.2)
        if (distance < bestDistance) {
          bestDistance = distance
          bestProgress = progressAtSample
        }
      }
      return bestProgress
    })
    const corridorSignals = [-72, 72].map((x, index) => ({
      signal: addTrafficSignal(scene, dark, x, 0.58),
      crossingProgress: corridorCrossings[index === 0 ? 0 : 2],
    }))
    const surveillanceCamera = addSurveillanceCameras(scene, dark)
    const corridorPoints = Array.from({ length: 65 }, (_, index) => {
      const point = emergencyRoute.getPointAt(index / 64)
      return new THREE.Vector3(point.x, 0.12, point.z)
    })
    const corridorGeometry = new THREE.BufferGeometry().setFromPoints(corridorPoints)
    corridorGeometry.setDrawRange(0, 0)
    const corridorMaterial = new THREE.LineBasicMaterial({ color: 0x45f6a7, transparent: true, opacity: 0, depthWrite: false, toneMapped: false })
    const corridorLine = new THREE.Line(corridorGeometry, corridorMaterial)
    corridorLine.frustumCulled = false
    corridorLine.renderOrder = 4
    scene.add(corridorLine)
    const corridorNodes = [-72, 0, 72].map((x) => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(3.5, 3.95, 48),
        new THREE.MeshBasicMaterial({ color: 0x4affad, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.set(x, 0.16, -5.4)
      ring.renderOrder = 5
      scene.add(ring)
      return ring
    })

    const particleGeometry = new THREE.SphereGeometry(0.23, 9, 7)
    const particleMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
    const particleMesh = new THREE.InstancedMesh(particleGeometry, particleMaterial, 20)
    particleMesh.frustumCulled = false
    const routes = createRoutes()
    const particleSpecs: FlowParticle[] = []
    for (const [axis, curve] of [
      ['east-west', routes.east], ['east-west', routes.west], ['north-south', routes.north], ['north-south', routes.south],
    ] as Array<[Axis, THREE.CatmullRomCurve3]>) {
      for (let index = 0; index < 5; index += 1) particleSpecs.push({ route: curve, progress: index * 0.19, speed: 8 + index * 0.8, axis })
    }
    const flowDummy = new THREE.Object3D()
    const particleColors = {
      stopped: new THREE.Color(dark ? 0x617068 : 0x71837a),
      amber: new THREE.Color(0xffb43d),
      moving: new THREE.Color(dark ? 0x35deb3 : 0x008f72),
    }
    particleSpecs.forEach((_, index) => {
      particleMesh.setColorAt(index, new THREE.Color(dark ? 0x31dbb1 : 0x008f72))
    })
    particleMesh.instanceMatrix.needsUpdate = true
    if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true
    scene.add(particleMesh)

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const desktopCameraShots: CameraShot[] = [
      { id: 'CITY_AERIAL', position: new THREE.Vector3(150, 126, 178), target: new THREE.Vector3(0, 0, 0), fov: 48 },
      { id: 'INTERSECTION', position: new THREE.Vector3(55, 40, 58), target: new THREE.Vector3(0, 3, 0), fov: 46 },
      { id: 'CCTV_APPROACH', position: new THREE.Vector3(-16, 10, 23), target: new THREE.Vector3(-28, 7.6, 18), fov: 47 },
      { id: 'CAMERA_VISION', position: new THREE.Vector3(-28, 7.6, 18), target: new THREE.Vector3(4, 0, -10), fov: 58 },
      { id: 'AI_TRACKING', position: new THREE.Vector3(-16, 8, 25), target: new THREE.Vector3(4, 1.5, 0), fov: 50 },
      { id: 'NETWORK_OVERVIEW', position: new THREE.Vector3(10, 112, 140), target: new THREE.Vector3(0, 0, 0), fov: 48 },
      { id: 'SIGNAL_CLOSEUP', position: new THREE.Vector3(27, 13, 22), target: new THREE.Vector3(8.9, 7.2, 0.2), fov: 44 },
      { id: 'EMERGENCY', position: new THREE.Vector3(-40, 34, 44), target: new THREE.Vector3(-5, 1, 0), fov: 47 },
      { id: 'AMBULANCE_FOLLOW', position: new THREE.Vector3(-30, 8, 8), target: new THREE.Vector3(-12, 2, -2), fov: 49 },
      { id: 'FINAL_PULLBACK', position: new THREE.Vector3(248, 192, 262), target: new THREE.Vector3(18, 0, 12), fov: 48 },
    ]
    const mobileCameraShots = desktopCameraShots.map((shot) => ({
      ...shot,
      position: shot.target.clone().addScaledVector(shot.position.clone().sub(shot.target), 1.16),
      target: shot.target.clone(),
      fov: Math.min(58, shot.fov + 5),
    }))
    const currentPosition = desktopCameraShots[0].position.clone()
    const currentTarget = desktopCameraShots[0].target.clone()
    const desiredPosition = currentPosition.clone()
    const desiredTarget = currentTarget.clone()
    camera.position.copy(currentPosition)
    camera.fov = desktopCameraShots[0].fov
    camera.lookAt(currentTarget)
    camera.updateProjectionMatrix()
    let lastTime = 0
    let elapsed = 0
    let frame = 0
    const resize = () => {
      const width = container.clientWidth || window.innerWidth
      const height = container.clientHeight || window.innerHeight
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 720 ? 1.05 : 1.35))
      renderer.setSize(width, height)
      camera.aspect = width / Math.max(1, height)
      camera.updateProjectionMatrix()
    }
    const animate = (now: number) => {
      if (contextLost) return
      const dt = lastTime ? Math.min(0.045, (now - lastTime) / 1000) : 0
      lastTime = now
      const scrollProgress = Math.max(0, Math.min(1, progress.current ?? 0))
      elapsed += reducedMotion.matches ? 0 : dt

      const cameraShots = camera.aspect < 0.82 ? mobileCameraShots : desktopCameraShots
      const shotIndex = Math.max(0, Math.min(cameraShots.length - 1, cameraShot.current ?? 0))
      const shot = cameraShots[shotIndex]
      const previousFov = camera.fov
      desiredPosition.copy(shot.position)
      desiredTarget.copy(shot.target)
      let desiredFov = shot.fov

      if (shot.id === 'AI_TRACKING') {
        const tracked = vehicles.find((vehicle) => vehicle.anomaly) ?? vehicles.find((vehicle) => vehicle.vehicleId === 21)
        if (tracked) {
          const focus = tracked.root.position
          // Lift above the mid-rise blocks so the tracked car and its queue stay
          // in view instead of letting a foreground roof hide the camera feed.
          desiredPosition.set(focus.x - 8, focus.y + 92, focus.z + 12)
          desiredTarget.set(focus.x, focus.y + 1.3, focus.z)
        }
      } else if (shot.id === 'CCTV_APPROACH') {
        desiredTarget.copy(surveillanceCamera.lensPosition).add(new THREE.Vector3(0, 0.08, 0))
        desiredPosition.copy(surveillanceCamera.lensPosition).addScaledVector(surveillanceCamera.direction, 4.3).add(new THREE.Vector3(0, 0.55, 0))
      } else if (shot.id === 'CAMERA_VISION') {
        desiredPosition.copy(surveillanceCamera.lensPosition).addScaledVector(surveillanceCamera.direction, 0.08)
        desiredTarget.copy(surveillanceCamera.lensPosition).addScaledVector(surveillanceCamera.direction, 42).add(new THREE.Vector3(0, -11, 0))
      } else if (shot.id === 'AMBULANCE_FOLLOW') {
        const emergencyVehicle = vehicles.find((vehicle) => vehicle.emergency)
        if (emergencyVehicle) {
          const tangent = emergencyVehicle.route.getTangentAt(THREE.MathUtils.clamp(emergencyVehicle.progress, 0, 1)).normalize()
          const position = emergencyVehicle.root.position
          const side = new THREE.Vector3(-tangent.z, 0, tangent.x)
          desiredPosition.copy(position).addScaledVector(tangent, -20).addScaledVector(side, 6).add(new THREE.Vector3(0, 6.5, 0))
          desiredTarget.copy(position).addScaledVector(tangent, 13).add(new THREE.Vector3(0, 1.5, 0))
        }
      }
      if (reducedMotion.matches) {
        camera.position.copy(desiredPosition)
        currentTarget.copy(desiredTarget)
        camera.fov = desiredFov
      } else {
        const cameraDamping = 1 - Math.exp(-dt * 5.2)
        camera.position.lerp(desiredPosition, cameraDamping)
        currentTarget.lerp(desiredTarget, cameraDamping)
        camera.fov = THREE.MathUtils.damp(camera.fov, desiredFov, 4.2, dt)
      }
      camera.lookAt(currentTarget)
      if (Math.abs(camera.fov - previousFov) > 0.005) {
        camera.updateProjectionMatrix()
      }

      const primary = signal.update(scrollProgress, dt)
      const emergencyVehicle = vehicles.find((vehicle) => vehicle.emergency)
      corridorSignals.forEach(({ signal: corridorSignal, crossingProgress }) => {
        const corridorReady = scrollProgress >= 0.667
        const ambulanceNear = emergencyVehicle && emergencyVehicle.progress >= crossingProgress - 0.14
        corridorSignal.update(scrollProgress, dt, corridorReady && ambulanceNear ? 'green' : primary)
      })
      // Keep the crossing protected by separate north/south and east/west phases.
      // The emergency chapter transfers green to the ambulance approach.
      const phaseFor = (axis: Axis): SignalState => {
        if (scrollProgress >= 0.667) return axis === 'east-west' ? 'green' : 'red'
        if (axis === 'north-south') return primary
        return primary === 'red' ? 'green' : 'red'
      }

      const movementOrder = [...vehicles].sort((left, right) => left.route === right.route
        ? right.progress - left.progress
        : left.vehicleId - right.vehicleId)
      for (const vehicle of movementOrder) {
        const visible = scrollProgress >= vehicle.revealAt
        vehicle.root.visible = visible && (!vehicle.arrived || vehicle.emergency)
        const trail = trails.get(vehicle.vehicleId)
        if (!visible) {
          if (trail) trail.geometry.setDrawRange(0, 0)
          continue
        }

        const length = vehicle.route.getLength()
        if (vehicle.emergency && scrollProgress >= vehicle.revealAt) vehicle.emergencyDispatched = true
        if (vehicle.emergency && vehicle.emergencyDispatched) {
          const responseProgress = THREE.MathUtils.clamp((scrollProgress - 0.667) / 0.223, 0, 1)
          vehicle.progress = THREE.MathUtils.lerp(0.13, 0.995, THREE.MathUtils.smoothstep(responseProgress, 0, 1))
          vehicle.arrived = responseProgress >= 1
          vehicle.velocity = vehicle.arrived ? 0 : vehicle.cruiseSpeed
        }
        if (!vehicle.arrived && (!vehicle.emergency || vehicle.emergencyDispatched) && !vehicle.emergency) {
          const light = phaseFor(vehicle.axis)
          const hasPassedSignal = vehicle.progress > vehicle.signalStopProgress + 0.012
          let targetSpeed = vehicle.cruiseSpeed
          if (!hasPassedSignal && light !== 'green') {
            const stopDistance = Math.max(0, (vehicle.signalStopProgress - vehicle.progress) * length - 0.8)
            targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * 7.5 * stopDistance))
          }

          // Use the nearest vehicle on this lane as the leader and keep a
          // length-aware following distance while acceleration stays smooth.
          const leader = vehicles
            .filter((candidate) => candidate !== vehicle && candidate.route === vehicle.route
              && !candidate.arrived && candidate.progress > vehicle.progress)
            .sort((left, right) => left.progress - right.progress)[0]
          if (leader) {
            const centerGap = (leader.progress - vehicle.progress) * length
            const requiredGap = (leader.lengthMeters + vehicle.lengthMeters) / 2 + 6 + vehicle.cruiseSpeed * 0.45
            targetSpeed = Math.min(targetSpeed, Math.max(0, leader.velocity + (centerGap - requiredGap) * 0.9))
          }

          const acceleration = targetSpeed < vehicle.velocity ? 7.5 : 3.2
          vehicle.velocity += THREE.MathUtils.clamp(targetSpeed - vehicle.velocity, -acceleration * dt, acceleration * dt)
          let nextProgress = vehicle.progress + vehicle.velocity * dt / length
          if (!hasPassedSignal && light !== 'green') nextProgress = Math.min(nextProgress, vehicle.signalStopProgress)
          if (leader) {
            const requiredGap = (leader.lengthMeters + vehicle.lengthMeters) / 2 + 6 + vehicle.cruiseSpeed * 0.45
            nextProgress = Math.min(nextProgress, Math.max(vehicle.progress, leader.progress - requiredGap / length))
          }

          const destination = vehicle.emergency ? 0.985 : 0.995
          if (nextProgress >= destination) {
            vehicle.progress = destination
            vehicle.velocity = 0
            vehicle.arrived = true
          } else {
            vehicle.progress = Math.max(vehicle.progress, nextProgress)
          }
        }

        if (vehicle.emergency) {
          const pulse = (Math.sin(elapsed * 13) + 1) * 0.5
          if (vehicle.sirenLights) {
            const responseVisible = vehicle.emergencyDispatched && scrollProgress < 0.91
            vehicle.sirenLights[0].intensity = responseVisible ? 1.4 * pulse : 0
            vehicle.sirenLights[1].intensity = responseVisible ? 1.4 * (1 - pulse) : 0
          }
        }
        const point = vehicle.route.getPointAt(vehicle.progress)
        const tangent = vehicle.route.getTangentAt(vehicle.progress)
        vehicle.root.position.set(point.x, 0.035, point.z)
        vehicle.root.rotation.y = Math.atan2(tangent.x, tangent.z)

        const trackingOpacity = THREE.MathUtils.clamp((scrollProgress - 0.22) / 0.035, 0, 1)
          * (1 - THREE.MathUtils.clamp((scrollProgress - 0.48) / 0.04, 0, 1))
        if (vehicle.label) {
          const tagOpacity = vehicle.emergency
            ? THREE.MathUtils.clamp((scrollProgress - 0.667) / 0.03, 0, 1) * (1 - THREE.MathUtils.clamp((scrollProgress - 0.9) / 0.03, 0, 1))
            : trackingOpacity
          ;(vehicle.label.material as THREE.SpriteMaterial).opacity = tagOpacity
          vehicle.label.visible = tagOpacity > 0.01
        }
        if (vehicle.detectionBox) {
          const boxMaterial = vehicle.detectionBox.material as THREE.LineBasicMaterial
          boxMaterial.opacity = trackingOpacity * (vehicle.anomaly ? 0.92 : 0.72)
          vehicle.detectionBox.visible = boxMaterial.opacity > 0.01
        }
        if (vehicle.anomalyRing) {
          const warning = THREE.MathUtils.clamp((scrollProgress - 0.333) / 0.02, 0, 1) * (1 - THREE.MathUtils.clamp((scrollProgress - 0.48) / 0.035, 0, 1))
          const pulse = (Math.sin(elapsed * 7) + 1) * 0.5
          const ringMaterial = vehicle.anomalyRing.material as THREE.MeshBasicMaterial
          ringMaterial.opacity = warning * (0.34 + pulse * 0.32)
          vehicle.anomalyRing.scale.setScalar(1 + pulse * 0.12)
        }
        if (trail) {
          const trailVisible = THREE.MathUtils.clamp((scrollProgress - 0.235) / 0.04, 0, 1) * (1 - THREE.MathUtils.clamp((scrollProgress - 0.74) / 0.04, 0, 1))
          trail.visible = trailVisible > 0.01
          ;(trail.material as THREE.LineBasicMaterial).opacity = trailVisible * 0.72
          const attribute = trail.geometry.getAttribute('position') as THREE.BufferAttribute
          for (let index = 0; index < 18; index += 1) {
            const historicalProgress = Math.max(0.002, vehicle.progress - (17 - index) * 0.0035)
            const trailPoint = vehicle.route.getPointAt(historicalProgress)
            attribute.setXYZ(index, trailPoint.x, 0.28, trailPoint.z)
          }
          attribute.needsUpdate = true
          trail.geometry.setDrawRange(0, trailVisible > 0.01 ? 18 : 0)
        }
      }

      const densityIn = THREE.MathUtils.clamp((scrollProgress - 0.18) / 0.16, 0, 1)
      const densityOut = 1 - THREE.MathUtils.clamp((scrollProgress - 0.6) / 0.14, 0, 1)
      densityMaterial.opacity = THREE.MathUtils.damp(densityMaterial.opacity, densityIn * densityOut * 0.3, 5, dt)
      corridorMaterial.opacity = THREE.MathUtils.damp(corridorMaterial.opacity, THREE.MathUtils.clamp((scrollProgress - 0.667) / 0.06, 0, 1) * 0.9, 4, dt)
      corridorGeometry.setDrawRange(0, Math.max(0, Math.floor((emergencyVehicle?.progress ?? 0.19) * 64)))
      corridorNodes.forEach((node, index) => {
        const material = node.material as THREE.MeshBasicMaterial
        const nodeProgress = corridorCrossings[index] ?? 1
        const nodeOpacity = scrollProgress >= 0.667 && (emergencyVehicle?.progress ?? 0) >= nodeProgress - 0.14 ? 0.84 : 0
        material.opacity = THREE.MathUtils.damp(material.opacity, nodeOpacity, 5, dt)
        const pulse = 1 + 0.08 * (Math.sin(elapsed * 4 + index) + 1) * 0.5
        node.scale.setScalar(pulse)
      })

      particleSpecs.forEach((particle, index) => {
        const state = phaseFor(particle.axis)
        const length = particle.route.getLength()
        const particleRate = state === 'amber' ? 0.35 : 1
        let pathProgress = (particle.progress + elapsed * particle.speed * particleRate / length) % 1
        if (state !== 'green' && particle.progress <= 0.455 && pathProgress > 0.455) pathProgress = 0.455
        const point = particle.route.getPointAt(pathProgress)
        const tangent = particle.route.getTangentAt(pathProgress)
        flowDummy.position.set(point.x, 0.18, point.z)
        flowDummy.scale.set(0.62, 0.42, 1.5)
        flowDummy.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0)
        flowDummy.updateMatrix()
        particleMesh.setMatrixAt(index, flowDummy.matrix)
        particleMesh.setColorAt(index, state === 'red' ? particleColors.stopped : state === 'amber' ? particleColors.amber : particleColors.moving)
      })
      particleMesh.instanceMatrix.needsUpdate = true
      if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true
      renderer.render(scene, camera)
      frame = window.requestAnimationFrame(animate)
    }

    const onContextLost = (event: Event) => {
      // Allow the browser to restore the existing context instead of replacing
      // the renderer repeatedly while the GPU is under pressure.
      event.preventDefault()
      contextLost = true
      window.cancelAnimationFrame(frame)
      setRendererStatus('recovering')
      if (recoveryTimer !== undefined) window.clearTimeout(recoveryTimer)
      recoveryTimer = window.setTimeout(() => setRendererStatus('unavailable'), 8_000)
    }
    const onContextRestored = () => {
      contextLost = false
      if (recoveryTimer !== undefined) window.clearTimeout(recoveryTimer)
      recoveryTimer = undefined
      setRendererStatus('ready')
      lastTime = 0
      frame = window.requestAnimationFrame(animate)
    }
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false)
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false)

    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()
    frame = window.requestAnimationFrame(animate)
    const onVisibilityChange = () => {
      if (document.hidden) window.cancelAnimationFrame(frame)
      else {
        lastTime = 0
        frame = window.requestAnimationFrame(animate)
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.cancelAnimationFrame(frame)
      if (recoveryTimer !== undefined) window.clearTimeout(recoveryTimer)
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost)
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      observer.disconnect()
      renderer.dispose()
      environment?.dispose()
      groundTexture?.dispose()
      signal.dispose()
      corridorSignals.forEach(({ signal: corridorSignal }) => corridorSignal.dispose())
      const disposedGeometry = new Set<THREE.BufferGeometry>()
      const disposedMaterial = new Set<THREE.Material>()
      const disposedTexture = new Set<THREE.Texture>()
      scene.traverse((object) => {
        if ('geometry' in object) {
          const geometry = (object as THREE.Mesh | THREE.Line).geometry
          if (!disposedGeometry.has(geometry)) {
            disposedGeometry.add(geometry)
            geometry.dispose()
          }
        }
        if (!('material' in object)) return
        const renderable = object as THREE.Mesh | THREE.Line | THREE.Sprite
        const materials = Array.isArray(renderable.material) ? renderable.material : [renderable.material]
        materials.forEach((material) => {
          if (!disposedMaterial.has(material)) {
            disposedMaterial.add(material)
            const texture = (material as THREE.MeshBasicMaterial).map
            if (texture && !disposedTexture.has(texture)) {
              disposedTexture.add(texture)
              texture.dispose()
            }
            material.dispose()
          }
        })
      })
      asphalt?.dispose()
      shadowTexture.dispose()
      renderer.domElement.remove()
    }
  }, [progress, theme])

  return <div ref={containerRef} className="landing-scene" aria-hidden="true">
    <div className="landing-scene__wash" />
    {rendererStatus !== 'ready' && <div className="absolute bottom-5 right-5 rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-[9px] font-bold tracking-[.12em] text-slate-200">
      {rendererStatus === 'recovering' ? '3D RENDERER RECOVERING' : '3D SCENE UNAVAILABLE'}
    </div>}
  </div>
}
