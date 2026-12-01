import type { MapVehicle, GeoPoint } from './types'
import type { DemoNetwork } from '../../demo/demoNetwork'
import type { SignalVisual } from '../../demo/simulationEngine'

interface SimulationMiniMapProps {
  network: DemoNetwork | null
  vehicles: MapVehicle[]
  signals: SignalVisual[]
  selectedTrackId: number | null
  selectedIntersection: number
  onSelectIntersection: (index: number) => void
  onNavigate: (point: GeoPoint) => void
}

export function SimulationMiniMap({
  network,
  vehicles,
  signals,
  selectedTrackId,
  selectedIntersection,
  onSelectIntersection,
  onNavigate,
}: SimulationMiniMapProps) {
  if (!network?.roads.length) return null
  const points = network.roads.flatMap((road) => road.coordinates)
  const minLongitude = Math.min(...points.map((point) => point.longitude))
  const maxLongitude = Math.max(...points.map((point) => point.longitude))
  const minLatitude = Math.min(...points.map((point) => point.latitude))
  const maxLatitude = Math.max(...points.map((point) => point.latitude))
  const longitudeSpan = Math.max(1e-7, maxLongitude - minLongitude)
  const latitudeSpan = Math.max(1e-7, maxLatitude - minLatitude)
  const visibleVehicles = [
    ...vehicles.filter((vehicle) => vehicle.isEmergency || vehicle.trackId === selectedTrackId),
    ...vehicles.filter((vehicle) => !vehicle.isEmergency && vehicle.trackId !== selectedTrackId),
  ].slice(0, 240)
  const project = (point: GeoPoint) => ({
    x: 8 + ((point.longitude - minLongitude) / longitudeSpan) * 184,
    y: 132 - ((point.latitude - minLatitude) / latitudeSpan) * 124,
  })

  return <svg
    viewBox="0 0 200 140"
    preserveAspectRatio="none"
    role="img"
    aria-label="Minimap of the current traffic simulation"
    className="block h-[112px] w-[180px] cursor-crosshair rounded-md border border-white/10 bg-[#0a1418]"
    onClick={(event) => {
      const bounds = event.currentTarget.getBoundingClientRect()
      const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
      const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height))
      onNavigate({
        longitude: minLongitude + x * longitudeSpan,
        latitude: maxLatitude - y * latitudeSpan,
      })
    }}
  >
    <rect width="200" height="140" fill="#0a1418" />
    {network.roads.map((road) => <polyline
      key={road.id}
      points={road.coordinates.map((point) => { const pixel = project(point); return `${pixel.x},${pixel.y}` }).join(' ')}
      fill="none"
      stroke="#61716e"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
    />)}
    {signals.map((signal, index) => {
      const pixel = project(signal.point)
      const color = signal.stage === 'GREEN' ? '#45e5a5' : signal.stage === 'YELLOW' ? '#ffc95c' : '#f16c72'
      return <g
        key={signal.id}
        role="button"
        tabIndex={0}
        aria-label={`Inspect ${signal.id}, ${signal.stage}, queue ${signal.queue}`}
        onClick={(event) => { event.stopPropagation(); onSelectIntersection(index) }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            onSelectIntersection(index)
          }
        }}
        className="cursor-pointer"
      >
        <circle cx={pixel.x} cy={pixel.y} r={index === selectedIntersection ? 5.2 : 4} fill={color} stroke="#071013" strokeWidth="1.5" />
        {index === selectedIntersection && <circle cx={pixel.x} cy={pixel.y} r="7" fill="none" stroke="#eaf8f4" strokeWidth="1.1" />}
      </g>
    })}
    {visibleVehicles.map((vehicle) => {
      const pixel = project(vehicle)
      const active = vehicle.trackId === selectedTrackId
      const emergency = Boolean(vehicle.isEmergency)
      return <circle
        key={vehicle.id}
        cx={pixel.x}
        cy={pixel.y}
        r={active ? 3.2 : emergency ? 2.8 : 1.8}
        fill={emergency ? '#ff6470' : active ? '#ffffff' : '#67d9c1'}
        stroke={active ? '#72b7ff' : '#071013'}
        strokeWidth={active ? 1.4 : 0.8}
        pointerEvents="none"
      />
    })}
    <text x="8" y="12" fill="#c8d8d1" fontSize="6" fontWeight="700" letterSpacing=".8">SIMULATION NETWORK</text>
  </svg>
}
