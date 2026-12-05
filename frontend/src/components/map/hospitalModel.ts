import * as THREE from 'three'
import type { DemoNetwork } from '../../demo/demoNetwork'
import type { GeoPoint } from './types'

function localPoint(point: GeoPoint, center: GeoPoint): THREE.Vector3 {
  return new THREE.Vector3(
    (point.longitude - center.longitude) * 111_320 * Math.cos(center.latitude * Math.PI / 180),
    0,
    -(point.latitude - center.latitude) * 110_540,
  )
}

function box(
  group: THREE.Group,
  geometry: THREE.BoxGeometry,
  material: THREE.Material,
  position: THREE.Vector3,
  rotationY = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.copy(position)
  mesh.rotation.y = rotationY
  mesh.castShadow = true
  mesh.receiveShadow = true
  group.add(mesh)
  return mesh
}

/** A small fictional hospital whose emergency entrance sits at a connected road terminal. */
export function createHospitalModel(network: DemoNetwork, dark = true): THREE.Group {
  const hospital = network.hospital
  const group = new THREE.Group()
  group.name = 'city-general-hospital'

  const road = network.roads.find((candidate) => candidate.roadId === hospital.roadId)
  const roadCoordinates = road?.coordinates ?? [hospital.position, hospital.position]
  const endpointIsLast = road?.toNode === hospital.nodeId
  const adjacent = endpointIsLast
    ? roadCoordinates[Math.max(0, roadCoordinates.length - 2)]
    : roadCoordinates[Math.min(1, roadCoordinates.length - 1)]
  const entrance = localPoint(hospital.position, network.center)
  const previous = localPoint(adjacent, network.center)
  const outward = new THREE.Vector3(entrance.x - previous.x, 0, entrance.z - previous.z)
  if (outward.lengthSq() < 0.001) outward.set(0, 0, 1)
  outward.normalize()
  const fromCenter = new THREE.Vector3(entrance.x, 0, entrance.z)
  if (outward.dot(fromCenter) < 0) outward.negate()
  const yaw = Math.atan2(outward.x, outward.z)
  const anchor = new THREE.Group()
  anchor.position.copy(entrance)
  anchor.rotation.y = yaw
  group.add(anchor)

  const pavement = new THREE.MeshStandardMaterial({ color: dark ? 0x59615b : 0xcacbc1, roughness: 0.92 })
  const wall = new THREE.MeshStandardMaterial({ color: dark ? 0xd9ddd6 : 0xf1f2ed, roughness: 0.78 })
  const roofMaterial = new THREE.MeshStandardMaterial({ color: dark ? 0x88938d : 0xaab4af, roughness: 0.84 })
  const glass = new THREE.MeshStandardMaterial({ color: dark ? 0x4f7c83 : 0x7da9ad, roughness: 0.26, metalness: 0.16, emissive: dark ? 0x0b282d : 0x000000, emissiveIntensity: 0.28 })
  const red = new THREE.MeshStandardMaterial({ color: 0xd7474d, roughness: 0.52, emissive: dark ? 0x391014 : 0x000000, emissiveIntensity: 0.22 })
  const bayMarking = new THREE.MeshStandardMaterial({ color: dark ? 0xf2cf6b : 0xb88722, roughness: 0.8 })
  const darkGlass = new THREE.MeshStandardMaterial({ color: dark ? 0x223c41 : 0x466267, roughness: 0.3, metalness: 0.16 })

  // A paved access forecourt visually joins the road-side entrance and the building.
  box(anchor, new THREE.BoxGeometry(15, 0.12, 17), pavement, new THREE.Vector3(0, 0.06, 8.5))
  box(anchor, new THREE.BoxGeometry(7.8, 0.06, 10), bayMarking, new THREE.Vector3(0, 0.14, 1.6))
  for (const x of [-3.1, 3.1]) {
    box(anchor, new THREE.BoxGeometry(0.12, 0.045, 8.5), wall, new THREE.Vector3(x, 0.18, 1.6))
  }
  // The building's main axis follows the short road connection.
  box(anchor, new THREE.BoxGeometry(31, 0.25, 25), pavement, new THREE.Vector3(0, 0.02, 27))
  box(anchor, new THREE.BoxGeometry(26, 11.5, 20), wall, new THREE.Vector3(0, 5.9, 29))
  box(anchor, new THREE.BoxGeometry(26.8, 0.8, 20.8), roofMaterial, new THREE.Vector3(0, 11.9, 29))
  box(anchor, new THREE.BoxGeometry(27, 0.42, 0.45), red, new THREE.Vector3(0, 10.8, 18.8))

  // Glazed entrance and a restrained emergency canopy make the destination legible in the 3D view.
  box(anchor, new THREE.BoxGeometry(10.5, 3.4, 0.42), darkGlass, new THREE.Vector3(0, 2.1, 18.72))
  box(anchor, new THREE.BoxGeometry(12.5, 0.28, 3.7), red, new THREE.Vector3(0, 4.05, 16.8))
  box(anchor, new THREE.BoxGeometry(0.2, 3.2, 0.2), roofMaterial, new THREE.Vector3(-5.8, 2.4, 17.1))
  box(anchor, new THREE.BoxGeometry(0.2, 3.2, 0.2), roofMaterial, new THREE.Vector3(5.8, 2.4, 17.1))
  for (const y of [6.5, 8.9]) {
    for (const x of [-9, -4.5, 4.5, 9]) {
      box(anchor, new THREE.BoxGeometry(3.1, 1.25, 0.18), glass, new THREE.Vector3(x, y, 18.78))
    }
  }

  // A roof-mounted red cross is a recognizable, fictional hospital sign.
  box(anchor, new THREE.BoxGeometry(5.2, 1.45, 0.7), red, new THREE.Vector3(0, 14.3, 23.5))
  box(anchor, new THREE.BoxGeometry(1.45, 5.2, 0.7), red, new THREE.Vector3(0, 14.3, 23.5))
  box(anchor, new THREE.BoxGeometry(10, 0.24, 0.35), roofMaterial, new THREE.Vector3(0, 12.7, 18.8))

  // Mark an ambulance bay beside the entrance without adding any extra simulation vehicles.
  box(anchor, new THREE.BoxGeometry(0.16, 0.035, 5.6), bayMarking, new THREE.Vector3(-4.3, 0.22, 2))
  box(anchor, new THREE.BoxGeometry(0.16, 0.035, 5.6), bayMarking, new THREE.Vector3(4.3, 0.22, 2))
  box(anchor, new THREE.BoxGeometry(8.8, 0.035, 0.16), bayMarking, new THREE.Vector3(0, 0.22, -0.8))

  return group
}
