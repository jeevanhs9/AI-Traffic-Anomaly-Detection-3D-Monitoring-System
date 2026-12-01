import * as THREE from 'three'

export type VehicleType = 'car' | 'suv' | 'bus' | 'truck' | 'motorcycle' | 'auto_rickshaw' | 'ambulance' | 'police'
export type VehicleGeometry = 'box' | 'rounded-box' | 'cab' | 'wheel' | 'hub' | 'glass' | 'wheel-arches'
export const VEHICLE_DIMENSIONS: Record<VehicleType, { width: number; length: number }> = {
  car: { width: 1.8, length: 4.3 },
  suv: { width: 1.98, length: 4.85 },
  bus: { width: 2.45, length: 11 },
  truck: { width: 2.4, length: 7.6 },
  motorcycle: { width: 0.84, length: 2.1 },
  auto_rickshaw: { width: 1.42, length: 2.8 },
  ambulance: { width: 2, length: 5.45 },
  police: { width: 1.8, length: 4.3 },
}

export interface VehiclePartSpecification {
  name: string
  type: VehicleType
  geometry: VehicleGeometry
  dimensions: [number, number, number]
  offset: [number, number, number]
  color: number
  roughness: number
  metalness: number
  paint?: boolean
  rotation?: [number, number, number]
  topWidth?: number
  topLength?: number
}

const tire = 0x15191e
const glass = 0x172832
const chrome = 0x9cacb5
const wheelArchLayouts: Partial<Record<VehicleType, Array<{ x: number; y: number; z: number; radius: number }>>> = {
  car: [-1, 1].flatMap((side) => [1.36, -1.36].map((z) => ({ x: side * 1.0, y: 0.32, z, radius: 0.34 }))),
  suv: [-1, 1].flatMap((side) => [1.52, -1.52].map((z) => ({ x: side * 1.1, y: 0.39, z, radius: 0.41 }))),
  bus: [-1, 1].flatMap((side) => [3.95, 0.05, -3.95].map((z) => ({ x: side * 1.3, y: 0.42, z, radius: 0.44 }))),
  truck: [-1, 1].flatMap((side) => [2.68, -0.55, -2.55].map((z) => ({ x: side * 1.2, y: 0.39, z, radius: 0.41 }))),
  ambulance: [-1, 1].flatMap((side) => [1.68, -1.68].map((z) => ({ x: side * 1.08, y: 0.34, z, radius: 0.36 }))),
}

const part = (
  name: string,
  type: VehicleType,
  dimensions: [number, number, number],
  offset: [number, number, number],
  color: number,
  geometry: VehicleGeometry = 'box',
  extras: Partial<Pick<VehiclePartSpecification, 'paint' | 'rotation' | 'topWidth' | 'topLength'>> = {},
): VehiclePartSpecification => ({ name, type, geometry, dimensions, offset, color, roughness: 0.42, metalness: 0.16, ...extras })

function roadWheels(type: VehicleType, x: number, y: number, z: number, radius: number, width: number, axle: string): VehiclePartSpecification[] {
  const result: VehiclePartSpecification[] = []
  for (const side of [-1, 1] as const) {
    const sideName = side < 0 ? 'left' : 'right'
    const centerX = side * x
    result.push(part(`${type}-wheel-${axle}-${sideName}`, type, [width, radius * 2, radius * 2], [centerX, y, z], tire, 'wheel'))
    result.push(part(`${type}-hub-${axle}-${sideName}`, type, [0.045, radius * 0.84, radius * 0.84], [centerX + side * (width / 2 + 0.012), y, z], chrome, 'hub'))
  }
  return result
}

function sideWindows(type: VehicleType, x: number, y: number, zValues: number[], size: [number, number, number]): VehiclePartSpecification[] {
  return [-1, 1].flatMap((side) => zValues.map((z, index) => part(
    `${type}-side-window-${side < 0 ? 'left' : 'right'}-${index + 1}`,
    type,
    size,
    [side * x, y, z],
    glass,
    'rounded-box',
  )))
}

const carParts: VehiclePartSpecification[] = [
  part('car-body', 'car', [1.8, 0.5, 4.3], [0, 0.56, 0], 0xffffff, 'rounded-box', { paint: true }),
  part('car-cabin', 'car', [1.48, 0.68, 2.42], [0, 0.82, -0.08], 0xffffff, 'cab', { paint: true, topWidth: 1.28, topLength: 1.85 }),
  part('car-windshield', 'car', [1.22, 0.54, 0.04], [0, 1.17, 0.94], 0x8eb7c5, 'glass', { rotation: [-0.62, 0, 0] }),
  part('car-rear-window', 'car', [1.16, 0.48, 0.04], [0, 1.16, -1.06], 0x7395a4, 'glass', { rotation: [0.58, 0, 0] }),
  ...sideWindows('car', 0.715, 1.12, [-0.48, 0.38], [0.035, 0.34, 0.66]),
  part('car-front-bumper', 'car', [1.68, 0.16, 0.16], [0, 0.34, 2.13], 0x242a2f, 'rounded-box'),
  part('car-rear-bumper', 'car', [1.68, 0.16, 0.16], [0, 0.34, -2.13], 0x242a2f, 'rounded-box'),
  ...roadWheels('car', 0.86, 0.32, 1.36, 0.32, 0.22, 'front'),
  ...roadWheels('car', 0.86, 0.32, -1.36, 0.32, 0.22, 'rear'),
  part('car-wheel-arches', 'car', [0.08, 0.76, 0.76], [0, 0, 0], 0xffffff, 'wheel-arches', { paint: true }),
  part('car-headlight-left', 'car', [0.38, 0.15, 0.11], [-0.57, 0.61, 2.12], 0xfff1c6),
  part('car-headlight-right', 'car', [0.38, 0.15, 0.11], [0.57, 0.61, 2.12], 0xfff1c6),
  part('car-rear-light-left', 'car', [0.38, 0.18, 0.11], [-0.57, 0.62, -2.12], 0xff383d),
  part('car-rear-light-right', 'car', [0.38, 0.18, 0.11], [0.57, 0.62, -2.12], 0xff383d),
  ...([-1, 1] as const).flatMap((side) => [
    part('car-mirror-stalk-' + side, 'car', [0.08, 0.12, 0.24], [side * 0.84, 1.04, 1.03], 0x65747a, 'rounded-box'),
    part('car-mirror-shell-' + side, 'car', [0.22, 0.16, 0.31], [side * 0.97, 1.12, 1.08], 0xffffff, 'rounded-box', { paint: true }),
  ]),
]

const suvParts: VehiclePartSpecification[] = [
  part('suv-body', 'suv', [1.98, 0.68, 4.85], [0, 0.72, 0], 0xffffff, 'rounded-box', { paint: true }),
  part('suv-cabin', 'suv', [1.78, 0.9, 2.85], [0, 1.04, -0.12], 0xffffff, 'cab', { paint: true, topWidth: 1.58, topLength: 2.5 }),
  part('suv-windshield', 'suv', [1.48, 0.62, 0.04], [0, 1.57, 1.07], 0x8eb7c5, 'glass', { rotation: [-0.62, 0, 0] }),
  part('suv-rear-window', 'suv', [1.42, 0.55, 0.04], [0, 1.58, -1.42], 0x7395a4, 'glass', { rotation: [0.58, 0, 0] }),
  ...sideWindows('suv', 0.86, 1.53, [-0.92, 0, 0.88], [0.04, 0.43, 0.68]),
  part('suv-front-bumper', 'suv', [1.84, 0.2, 0.18], [0, 0.4, 2.42], 0x232930, 'rounded-box'),
  ...roadWheels('suv', 0.96, 0.39, 1.52, 0.39, 0.25, 'front'),
  ...roadWheels('suv', 0.96, 0.39, -1.52, 0.39, 0.25, 'rear'),
  part('suv-wheel-arches', 'suv', [0.08, 0.9, 0.9], [0, 0, 0], 0xffffff, 'wheel-arches', { paint: true }),
  part('suv-headlights', 'suv', [1.28, 0.16, 0.12], [0, 0.82, 2.42], 0xfff1c6),
  part('suv-rear-light-left', 'suv', [0.34, 0.22, 0.12], [-0.59, 0.82, -2.42], 0xff383d),
  part('suv-rear-light-right', 'suv', [0.34, 0.22, 0.12], [0.59, 0.82, -2.42], 0xff383d),
  ...([-1, 1] as const).flatMap((side) => [
    part('suv-mirror-stalk-' + side, 'suv', [0.08, 0.13, 0.26], [side * 0.96, 1.46, 1.13], 0x65747a, 'rounded-box'),
    part('suv-mirror-shell-' + side, 'suv', [0.25, 0.19, 0.34], [side * 1.08, 1.55, 1.18], 0xffffff, 'rounded-box', { paint: true }),
  ]),
]

const busParts: VehiclePartSpecification[] = [
  part('bus-body', 'bus', [2.45, 2.85, 11], [0, 1.54, 0], 0xffffff, 'rounded-box', { paint: true }),
  part('bus-roof', 'bus', [2.25, 0.1, 10.5], [0, 3.02, 0], 0xf2f3e9, 'rounded-box'),
  ...[-4.25, -2.85, -1.45, -0.05, 1.35, 2.75, 4.15].flatMap((z, index) => sideWindows('bus', 1.235, 2.22, [z], [0.045, 0.92, 1.12]).map((windowPart) => ({ ...windowPart, name: `bus-side-window-${index + 1}-${windowPart.name.split('-')[3]}` }))),
  ...[1, 2, 3, 4, 5, 6].flatMap((index) => {
    const x = -0.91 + index * 0.3
    return [part(`bus-front-windshield-${index}`, 'bus', [0.26, 1.18, 0.04], [x, 2.16, 5.51], 0x9dc7d4, 'rounded-box')]
  }),
  part('bus-rear-window', 'bus', [1.55, 0.72, 0.05], [0, 2.35, -5.51], 0x7395a4, 'rounded-box'),
  ...roadWheels('bus', 1.13, 0.42, 3.95, 0.42, 0.3, 'front'),
  ...roadWheels('bus', 1.13, 0.42, 0.05, 0.42, 0.3, 'middle'),
  ...roadWheels('bus', 1.13, 0.42, -3.95, 0.42, 0.3, 'rear'),
  part('bus-wheel-arches', 'bus', [0.08, 0.96, 0.96], [0, 0, 0], 0xffffff, 'wheel-arches', { paint: true }),
  part('bus-front-bumper', 'bus', [2.18, 0.24, 0.2], [0, 0.38, 5.55], 0xe6e8e1, 'rounded-box'),
  ...([-1, 1] as const).flatMap((side) => [
    part('bus-mirror-stalk-' + side, 'bus', [0.09, 0.16, 0.42], [side * 1.31, 2.62, 5.05], 0x65747a, 'rounded-box'),
    part('bus-mirror-shell-' + side, 'bus', [0.22, 0.38, 0.16], [side * 1.42, 2.78, 5.2], 0xffffff, 'rounded-box', { paint: true }),
  ]),
  part('bus-rear-light-left', 'bus', [0.32, 0.42, 0.11], [-0.84, 0.62, -5.51], 0xff383d),
  part('bus-rear-light-right', 'bus', [0.32, 0.42, 0.11], [0.84, 0.62, -5.51], 0xff383d),
]

const truckParts: VehiclePartSpecification[] = [
  part('truck-cargo', 'truck', [2.36, 2.55, 4.75], [0, 1.48, -0.95], 0xffffff, 'rounded-box', { paint: true }),
  ...[0.72, 1.42, 2.12].map((y, index) => part(`truck-cargo-rib-${index}`, 'truck', [2.4, 0.075, 4.46], [0, y, -0.95], 0xb5c0c3, 'rounded-box')),
  part('truck-cab', 'truck', [2.12, 1.5, 2.35], [0, 1.1, 2.55], 0xffffff, 'rounded-box', { paint: true }),
  part('truck-cab-roof', 'truck', [1.92, 0.13, 1.62], [0, 1.96, 2.45], 0xd9e0e0, 'rounded-box'),
  part('truck-windshield', 'truck', [1.62, 0.68, 0.04], [0, 1.52, 3.76], 0x8eb7c5, 'glass', { rotation: [-0.38, 0, 0] }),
  ...sideWindows('truck', 1.075, 1.58, [2.15, 2.87], [0.04, 0.58, 0.52]),
  part('truck-rear-doors', 'truck', [1.86, 1.92, 0.08], [0, 1.58, -3.36], 0xd2dadd, 'rounded-box'),
  part('truck-rear-door-split', 'truck', [0.055, 1.85, 0.1], [0, 1.58, -3.42], 0x46545a),
  ...roadWheels('truck', 1.04, 0.39, 2.68, 0.39, 0.28, 'front'),
  ...roadWheels('truck', 1.04, 0.39, -0.55, 0.39, 0.28, 'middle'),
  ...roadWheels('truck', 1.04, 0.39, -2.55, 0.39, 0.28, 'rear'),
  part('truck-wheel-arches', 'truck', [0.08, 0.9, 0.9], [0, 0, 0], 0xffffff, 'wheel-arches', { paint: true }),
  part('truck-headlights', 'truck', [1.6, 0.17, 0.11], [0, 0.62, 3.77], 0xfff1c6),
  part('truck-rear-light-left', 'truck', [0.28, 0.42, 0.12], [-0.88, 0.55, -3.39], 0xff383d),
  part('truck-rear-light-right', 'truck', [0.28, 0.42, 0.12], [0.88, 0.55, -3.39], 0xff383d),
  ...([-1, 1] as const).flatMap((side) => [
    part('truck-mirror-stalk-' + side, 'truck', [0.08, 0.16, 0.42], [side * 1.12, 1.6, 3.2], 0x65747a, 'rounded-box'),
    part('truck-mirror-shell-' + side, 'truck', [0.23, 0.38, 0.16], [side * 1.24, 1.72, 3.3], 0xffffff, 'rounded-box', { paint: true }),
  ]),
]

const motorcycleParts: VehiclePartSpecification[] = [
  part('motorcycle-frame', 'motorcycle', [0.5, 0.42, 0.92], [0, 0.72, 0], 0xffffff, 'rounded-box', { paint: true }),
  part('motorcycle-fuel-tank', 'motorcycle', [0.5, 0.32, 0.68], [0, 0.98, 0.18], 0xffffff, 'rounded-box', { paint: true }),
  part('motorcycle-seat', 'motorcycle', [0.42, 0.16, 0.72], [0, 1.08, -0.4], 0x222b31, 'rounded-box'),
  part('motorcycle-front-fork', 'motorcycle', [0.09, 0.76, 0.12], [0, 0.68, 0.77], chrome, 'rounded-box', { rotation: [-0.24, 0, 0] }),
  part('motorcycle-handlebar', 'motorcycle', [0.84, 0.08, 0.12], [0, 1.14, 0.8], 0x252b30, 'rounded-box'),
  part('motorcycle-headlight', 'motorcycle', [0.3, 0.28, 0.16], [0, 0.97, 0.98], 0xffeab0, 'rounded-box'),
  part('motorcycle-rear-light', 'motorcycle', [0.2, 0.12, 0.12], [0, 0.82, -0.97], 0xff383d, 'rounded-box'),
  ...(['front', 'rear'] as const).flatMap((axle) => {
    const z = axle === 'front' ? 0.78 : -0.78
    return [
      part(`motorcycle-wheel-${axle}`, 'motorcycle', [0.14, 0.64, 0.64], [0, 0.32, z], tire, 'wheel'),
      part(`motorcycle-hub-${axle}-left`, 'motorcycle', [0.035, 0.23, 0.23], [-0.08, 0.32, z], chrome, 'hub'),
      part(`motorcycle-hub-${axle}-right`, 'motorcycle', [0.035, 0.23, 0.23], [0.08, 0.32, z], chrome, 'hub'),
    ]
  }),
  ...([-1, 1] as const).flatMap((side) => [
    part('motorcycle-mirror-stalk-' + side, 'motorcycle', [0.045, 0.42, 0.055], [side * 0.31, 1.38, 0.63], 0x65747a, 'rounded-box'),
    part('motorcycle-mirror-shell-' + side, 'motorcycle', [0.15, 0.21, 0.08], [side * 0.34, 1.59, 0.65], 0x8b9da2, 'rounded-box'),
  ]),
]

const ambulanceParts: VehiclePartSpecification[] = [
  part('ambulance-body', 'ambulance', [1.98, 1.62, 5.45], [0, 0.98, 0], 0xffffff, 'rounded-box', { paint: true }),
  part('ambulance-cabin', 'ambulance', [1.86, 0.88, 2.72], [0, 1.62, 0.96], 0xffffff, 'cab', { paint: true, topWidth: 1.68, topLength: 2.42 }),
  part('ambulance-windshield', 'ambulance', [1.54, 0.58, 0.04], [0, 2.09, 2.06], 0x92b9c7, 'glass', { rotation: [-0.6, 0, 0] }),
  ...sideWindows('ambulance', 0.95, 2.1, [0.72, 1.45], [0.035, 0.38, 0.57]),
  part('ambulance-rear-window-left', 'ambulance', [0.7, 0.62, 0.06], [-0.4, 1.86, -2.75], 0x7395a4, 'rounded-box'),
  part('ambulance-rear-window-right', 'ambulance', [0.7, 0.62, 0.06], [0.4, 1.86, -2.75], 0x7395a4, 'rounded-box'),
  part('ambulance-red-stripe-left', 'ambulance', [0.065, 0.16, 4.45], [-1.01, 1.1, -0.18], 0xd82e3b, 'rounded-box'),
  part('ambulance-red-stripe-right', 'ambulance', [0.065, 0.16, 4.45], [1.01, 1.1, -0.18], 0xd82e3b, 'rounded-box'),
  ...([-1, 1] as const).flatMap((side) => [
    part(`ambulance-cross-vertical-${side}`, 'ambulance', [0.075, 0.56, 0.15], [side * 1.025, 1.55, -0.62], 0xd82e3b, 'rounded-box'),
    part(`ambulance-cross-horizontal-${side}`, 'ambulance', [0.075, 0.16, 0.56], [side * 1.025, 1.55, -0.62], 0xd82e3b, 'rounded-box'),
  ]),
  ...roadWheels('ambulance', 0.94, 0.34, 1.68, 0.34, 0.23, 'front'),
  ...roadWheels('ambulance', 0.94, 0.34, -1.68, 0.34, 0.23, 'rear'),
  part('ambulance-wheel-arches', 'ambulance', [0.08, 0.8, 0.8], [0, 0, 0], 0xffffff, 'wheel-arches', { paint: true }),
  part('ambulance-red-beacon', 'ambulance', [0.4, 0.15, 0.2], [-0.24, 2.54, 0.98], 0xff263e, 'rounded-box'),
  part('ambulance-blue-beacon', 'ambulance', [0.4, 0.15, 0.2], [0.24, 2.54, 0.98], 0x3a8cff, 'rounded-box'),
  part('ambulance-headlight-left', 'ambulance', [0.34, 0.16, 0.12], [-0.66, 0.82, 2.74], 0xfff1c6),
  part('ambulance-headlight-right', 'ambulance', [0.34, 0.16, 0.12], [0.66, 0.82, 2.74], 0xfff1c6),
  part('ambulance-rear-light-left', 'ambulance', [0.28, 0.52, 0.12], [-0.67, 1.11, -2.74], 0xff383d),
  part('ambulance-rear-light-right', 'ambulance', [0.28, 0.52, 0.12], [0.67, 1.11, -2.74], 0xff383d),
  ...([-1, 1] as const).flatMap((side) => [
    part('ambulance-mirror-stalk-' + side, 'ambulance', [0.08, 0.14, 0.31], [side * 0.99, 1.98, 2.04], 0x65747a, 'rounded-box'),
    part('ambulance-mirror-shell-' + side, 'ambulance', [0.23, 0.17, 0.31], [side * 1.11, 2.08, 2.13], 0xffffff, 'rounded-box', { paint: true }),
  ]),
]

const autoRickshawParts: VehiclePartSpecification[] = [
  part('auto-rickshaw-lower-body', 'auto_rickshaw', [1.42, 0.82, 2.8], [0, 0.62, 0], 0xffffff, 'rounded-box', { paint: true }),
  part('auto-rickshaw-cabin', 'auto_rickshaw', [1.3, 1.05, 1.72], [0, 1.24, -0.12], 0xffffff, 'rounded-box', { paint: true }),
  part('auto-rickshaw-canopy', 'auto_rickshaw', [1.46, 0.18, 1.86], [0, 1.82, -0.1], 0x222b25, 'rounded-box'),
  part('auto-rickshaw-windshield', 'auto_rickshaw', [1.05, 0.74, 0.05], [0, 1.28, 0.82], 0x89b6c1, 'rounded-box'),
  ...[-1, 1].map((side) => part(`auto-rickshaw-side-window-${side}`, 'auto_rickshaw', [0.04, 0.58, 0.74], [side * 0.66, 1.35, -0.18], 0x7395a4, 'rounded-box')),
  part('auto-rickshaw-front-wheel', 'auto_rickshaw', [0.22, 0.58, 0.58], [0, 0.31, 1.0], tire, 'wheel'),
  ...roadWheels('auto_rickshaw', 0.61, 0.31, -0.82, 0.31, 0.2, 'rear'),
  part('auto-rickshaw-headlight', 'auto_rickshaw', [0.34, 0.2, 0.12], [0, 0.82, 1.42], 0xfff1c6, 'rounded-box'),
  part('auto-rickshaw-rear-light', 'auto_rickshaw', [0.55, 0.18, 0.1], [0, 0.72, -1.42], 0xff383d, 'rounded-box'),
]

const policeParts: VehiclePartSpecification[] = [
  ...carParts.map((item) => ({ ...item, type: 'police' as const, name: item.name.replace(/^car-/, 'police-') })),
  part('police-red-beacon', 'police', [0.34, 0.14, 0.2], [-0.22, 1.42, 0.96], 0xff263e, 'rounded-box'),
  part('police-blue-beacon', 'police', [0.34, 0.14, 0.2], [0.22, 1.42, 0.96], 0x3a8cff, 'rounded-box'),
]

export const VEHICLE_PARTS: VehiclePartSpecification[] = [
  ...carParts,
  ...suvParts,
  ...busParts,
  ...truckParts,
  ...motorcycleParts,
  ...autoRickshawParts,
  ...ambulanceParts,
  ...policeParts,
]

const PAINTS: Record<VehicleType, number[]> = {
  car: [0xf3f4ef, 0x4f9dc6, 0xcf514d, 0x263e54, 0xe0b24d, 0x4c7b67, 0xaaaeb2, 0x34393c],
  suv: [0x526f8f, 0xb85d4f, 0x555e5c, 0xb59e72, 0x243b48, 0xddd6c5],
  bus: [0x287da4, 0x408b74, 0xd7a84c, 0xc7d2d3, 0x9b514a],
  truck: [0xb9c1c1, 0xd49a48, 0x4f7185, 0x66866d, 0x8e6b54],
  motorcycle: [0xe0a832, 0xc53f38, 0x2f687c, 0x3c7c57, 0x333943],
  auto_rickshaw: [0xc2a52f, 0x3d7450, 0xd1ad32, 0xb39a30],
  ambulance: [0xf3f4ef],
  police: [0xf2f2ec, 0x263542, 0x34414a],
}

export function vehiclePaintColor(id: string, type: VehicleType): THREE.Color {
  // FNV-1a keeps each vehicle's paint stable across updates and refreshes.
  let hash = 0x811c9dc5
  for (let index = 0; index < id.length; index += 1) hash = Math.imul(hash ^ id.charCodeAt(index), 0x01000193)
  return new THREE.Color(PAINTS[type][(hash >>> 0) % PAINTS[type].length])
}

function roundedBox(dimensions: [number, number, number]): THREE.BufferGeometry {
  const [width, height, length] = dimensions
  const bevel = Math.min(0.09, width / 8, height / 5, length / 12)
  const shape = new THREE.Shape()
  shape.moveTo(-width / 2 + bevel, -height / 2 + bevel)
  shape.lineTo(width / 2 - bevel, -height / 2 + bevel)
  shape.lineTo(width / 2 - bevel, height / 2 - bevel)
  shape.lineTo(-width / 2 + bevel, height / 2 - bevel)
  shape.closePath()
  const depth = Math.max(0.08, length - bevel * 2)
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  })
  geometry.translate(0, 0, -depth / 2)
  geometry.computeVertexNormals()
  return geometry
}

function cabGeometry(part: VehiclePartSpecification): THREE.BufferGeometry {
  const [width, height, length] = part.dimensions
  const topWidth = part.topWidth ?? width * 0.88
  const topLength = part.topLength ?? length * 0.78
  const vertices = [
    [-width / 2, 0, -length / 2], [width / 2, 0, -length / 2], [width / 2, 0, length / 2], [-width / 2, 0, length / 2],
    [-topWidth / 2, height, -topLength / 2], [topWidth / 2, height, -topLength / 2], [topWidth / 2, height, topLength / 2], [-topWidth / 2, height, topLength / 2],
  ]
  const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]
  const positions: number[] = []
  for (const [a, b, c, d] of faces) positions.push(...vertices[a], ...vertices[b], ...vertices[c], ...vertices[a], ...vertices[c], ...vertices[d])
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  return geometry
}

export function createVehicleGeometry(part: VehiclePartSpecification): THREE.BufferGeometry {
  if (part.geometry === 'rounded-box') return roundedBox(part.dimensions)
  if (part.geometry === 'cab') return cabGeometry(part)
  if (part.geometry === 'wheel') return new THREE.CylinderGeometry(part.dimensions[1] / 2, part.dimensions[1] / 2, part.dimensions[0], 14).rotateZ(Math.PI / 2)
  if (part.geometry === 'hub') return new THREE.CylinderGeometry(part.dimensions[1] / 2, part.dimensions[1] / 2, part.dimensions[0], 12).rotateZ(Math.PI / 2)
  if (part.geometry === 'glass') return new THREE.PlaneGeometry(part.dimensions[0], part.dimensions[1])
  if (part.geometry === 'wheel-arches') {
    const positions: number[] = []
    for (const mount of wheelArchLayouts[part.type] ?? []) {
      const arch = new THREE.TorusGeometry(mount.radius, 0.035, 6, 16, Math.PI).rotateY(Math.PI / 2)
      arch.translate(mount.x, mount.y, mount.z)
      const position = arch.getAttribute('position')
      for (let index = 0; index < position.count; index += 1) positions.push(position.getX(index), position.getY(index), position.getZ(index))
      arch.dispose()
    }
    const merged = new THREE.BufferGeometry()
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    merged.computeVertexNormals()
    return merged
  }
  return new THREE.BoxGeometry(...part.dimensions)
}
