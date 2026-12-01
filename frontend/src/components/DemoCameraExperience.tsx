import { Activity, AlertTriangle, Camera, Gauge, Radio, Truck, Video, Waypoints } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

type DemoVehicle = {
  id: number
  kind: 'CAR' | 'BUS' | 'TRUCK' | 'MOTORCYCLE' | 'AMBULANCE'
  lane: number
  phase: number
  rate: number
  confidence: number
  speedKmh: number
}

// These tracks are explanatory UI examples tied to the generated local clip.
// They are deliberately labeled as demo output and never sent to the backend.
const DEMO_VEHICLES: DemoVehicle[] = [
  { id: 17, kind: 'CAR', lane: 0.20, phase: 0.88, rate: 0.075, confidence: 0.94, speedKmh: 72 },
  { id: 18, kind: 'CAR', lane: 0.31, phase: 0.55, rate: 0.068, confidence: 0.91, speedKmh: 34 },
  { id: 8, kind: 'BUS', lane: 0.42, phase: 0.78, rate: 0.052, confidence: 0.96, speedKmh: 29 },
  { id: 21, kind: 'CAR', lane: 0.52, phase: 0.42, rate: 0.071, confidence: 0.93, speedKmh: 36 },
  { id: 22, kind: 'TRUCK', lane: 0.62, phase: 0.68, rate: 0.048, confidence: 0.90, speedKmh: 31 },
  { id: 31, kind: 'MOTORCYCLE', lane: 0.73, phase: 0.35, rate: 0.083, confidence: 0.88, speedKmh: 38 },
  { id: 44, kind: 'AMBULANCE', lane: 0.82, phase: 0.92, rate: 0.064, confidence: 0.97, speedKmh: 42 },
]

const VIDEO_WIDTH = 960
const VIDEO_HEIGHT = 540
const VANISHING_X = 480
const ROAD_TOP = 145
const ROAD_BOTTOM = 540
const BOX_COLORS: Record<DemoVehicle['kind'], string> = {
  CAR: '#45e4b1', BUS: '#64c8ff', TRUCK: '#ffc15d', MOTORCYCLE: '#d3a2ff', AMBULANCE: '#ff6574',
}

function poseAt(vehicle: DemoVehicle, seconds: number) {
  const depth = ((vehicle.phase - seconds * vehicle.rate) % 1 + 1) % 1
  const scale = 0.3 + depth * 0.7
  const laneX = vehicle.lane * VIDEO_WIDTH
  const centerX = VANISHING_X + (laneX - VANISHING_X) * depth
  const centerY = ROAD_TOP + depth * (ROAD_BOTTOM - ROAD_TOP)
  const typeScale = vehicle.kind === 'BUS' ? 1.55 : vehicle.kind === 'TRUCK' ? 1.38 : vehicle.kind === 'MOTORCYCLE' ? 0.62 : 1
  const width = (18 + 42 * scale) * typeScale
  const height = (19 + 42 * scale) * typeScale
  return {
    centerY,
    left: ((centerX - width / 2) / VIDEO_WIDTH) * 100,
    top: ((centerY - height / 2) / VIDEO_HEIGHT) * 100,
    width: (width / VIDEO_WIDTH) * 100,
    height: (height / VIDEO_HEIGHT) * 100,
  }
}

export function DemoCameraExperience() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [time, setTime] = useState(0)
  const [videoAvailable, setVideoAvailable] = useState(true)
  const [videoError, setVideoError] = useState<string | null>(null)

  useEffect(() => {
    let timer = 0
    const update = () => setTime(videoRef.current?.currentTime ?? 0)
    timer = window.setInterval(update, 100)
    return () => window.clearInterval(timer)
  }, [])

  const positions = useMemo(() => DEMO_VEHICLES.map((vehicle) => ({ vehicle, ...poseAt(vehicle, time) })), [time])
  const roiCount = positions.filter((vehicle) => vehicle.centerY >= 255 && vehicle.centerY <= 430).length
  const meanSpeed = DEMO_VEHICLES.reduce((sum, vehicle) => sum + vehicle.speedKmh, 0) / DEMO_VEHICLES.length
  const flowPerMinute = Math.round(DEMO_VEHICLES.reduce((sum, vehicle) => sum + vehicle.rate, 0) * 60)
  const anomalyActive = time % 12 >= 5.2 && time % 12 < 8.4

  return (
    <section className="overflow-hidden rounded-xl border border-app-line bg-app-panel shadow-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-app-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#1a2631] text-slate-300"><Camera size={15} /></div>
          <div className="min-w-0">
            <h2 className="truncate text-xs font-semibold text-app-text">Offline traffic camera demo</h2>
            <p className="mt-0.5 truncate text-[10px] text-app-muted">Local generated clip · fixed camera view</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/25 bg-amber-300/10 px-2 py-1 text-[9px] font-bold tracking-[0.12em] text-amber-200"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300" />DEMO CAMERA</span>
          <span className="rounded-full border border-slate-500/30 bg-slate-500/10 px-2 py-1 text-[9px] font-bold tracking-[0.12em] text-slate-300">SIMULATED TRAFFIC VIDEO</span>
        </div>
      </div>

      <div className="relative aspect-video min-h-[230px] overflow-hidden bg-[#080d10]">
        {videoAvailable ? <video
          ref={videoRef}
          src="/demo/traffic-demo.mp4"
          poster="/demo/traffic-poster.jpg"
          autoPlay
          muted
          loop
          playsInline
          controls
          preload="auto"
          onTimeUpdate={() => setTime(videoRef.current?.currentTime ?? 0)}
          onError={(event) => {
            setVideoAvailable(false)
            const mediaError = event.currentTarget.error
            const messages: Record<number, string> = {
              1: 'Playback was aborted.',
              2: 'The browser could not load the video resource.',
              3: 'The browser could not decode this video.',
              4: 'The video URL or codec is not supported.',
            }
            setVideoError(mediaError?.message?.trim() || messages[mediaError?.code ?? 0] || 'Unknown media error.')
          }}
          className="absolute inset-0 h-full w-full object-cover"
          aria-label="Synthetic animated traffic demonstration"
        /> : <div className="absolute inset-0 grid place-items-center bg-[#10171b] p-6 text-center text-slate-300">
          <img src="/demo/traffic-poster.jpg" alt="Still image from the synthetic traffic demonstration" className="absolute inset-0 h-full w-full object-cover opacity-35" />
          <div className="relative rounded-lg border border-white/10 bg-black/75 p-4"><Video size={28} className="mx-auto text-amber-300" /><p className="mt-3 text-xs font-semibold">Demo clip could not be played</p><p className="mt-1 text-[10px] text-slate-400">{import.meta.env.DEV ? `VIDEO ERROR: ${videoError ?? 'No media error details were provided.'} · SOURCE: /demo/traffic-demo.mp4` : 'The local preview image is shown. Check that the bundled MP4 can be decoded by this browser.'}</p></div>
        </div>}
        {videoAvailable && positions.map(({ vehicle, ...position }) => (
          <div
            key={vehicle.id}
            aria-label={`Demo detection: ${vehicle.kind} track ${vehicle.id}`}
            className="pointer-events-none absolute border-[1.5px] transition-[left,top,width,height] duration-75"
            style={{
              left: `${position.left}%`, top: `${position.top}%`, width: `${position.width}%`, height: `${position.height}%`,
              borderColor: BOX_COLORS[vehicle.kind], boxShadow: `0 0 10px ${BOX_COLORS[vehicle.kind]}55`,
            }}
          >
            <span className="absolute -top-[17px] left-[-1.5px] whitespace-nowrap rounded-sm px-1 py-0.5 text-[8px] font-bold leading-none text-[#07110f]" style={{ background: BOX_COLORS[vehicle.kind] }}>
              {vehicle.kind} #{vehicle.id} · {Math.round(vehicle.confidence * 100)}%
            </span>
          </div>
        ))}

        <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-1.5">
          <span className="rounded border border-emerald-300/30 bg-black/70 px-2 py-1 text-[9px] font-bold tracking-wide text-emerald-200">DEMO DETECTION</span>
          <span className="rounded border border-white/15 bg-black/65 px-2 py-1 text-[9px] font-bold tracking-wide text-white">YOLO + BYTE TRACK · ILLUSTRATIVE OVERLAY</span>
        </div>
        {anomalyActive && <div className="absolute right-3 top-3 max-w-[min(280px,calc(100%-24px))] rounded-lg border border-rose-300/45 bg-[#210f13]/90 px-3 py-2 shadow-lg backdrop-blur-sm">
          <div className="flex items-center gap-1.5 text-[9px] font-bold tracking-wide text-rose-200"><AlertTriangle size={12} />DEMO ANOMALY · SPEED ANOMALY</div>
          <p className="mt-1 text-[10px] font-semibold text-white">Vehicle #17 · 72 km/h</p>
          <p className="text-[9px] text-rose-100/70">Illustrative event · expected range 25–45 km/h</p>
        </div>}
        <div className="pointer-events-none absolute bottom-3 left-3 rounded border border-white/15 bg-black/70 px-2 py-1 text-[9px] font-semibold text-white">LOCAL ASSET · NOT A LIVE CAMERA</div>
      </div>

      <div className="grid grid-cols-2 gap-px border-t border-app-line bg-app-line sm:grid-cols-3 xl:grid-cols-6">
        <DemoMetric icon={<Truck size={13} />} label="Vehicles" value={String(DEMO_VEHICLES.length)} />
        <DemoMetric icon={<Gauge size={13} />} label="Average speed" value={`${meanSpeed.toFixed(0)} km/h`} />
        <DemoMetric icon={<Activity size={13} />} label="Traffic density" value={`${Math.round(roiCount / 10 * 100)}%`} />
        <DemoMetric icon={<Waypoints size={13} />} label="Flow rate" value={`${flowPerMinute}/min`} />
        <DemoMetric icon={<Radio size={13} />} label="Active tracks" value={String(DEMO_VEHICLES.length)} />
        <DemoMetric icon={<AlertTriangle size={13} />} label="Anomalies" value={anomalyActive ? '1 demo' : '0'} />
      </div>
      <div className="border-t border-app-line px-4 py-2 text-[9px] leading-4 text-app-muted sm:px-5">
        Synthetic clip, tracks, metrics, and anomaly timing are local demonstration data. No backend inference or real traffic measurement is represented.
      </div>
    </section>
  )
}

function DemoMetric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="min-w-0 bg-app-panel px-3 py-2.5">
    <div className="flex items-center gap-1.5 text-app-muted">{icon}<span className="truncate text-[9px] font-semibold uppercase tracking-wide">{label}</span></div>
    <p className="mt-1 truncate text-sm font-semibold tabular-nums text-app-text">{value}</p>
  </div>
}
