import { AlertCircle, Camera, Maximize2, Video } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Camera as CameraRecord, TrafficMetric } from '../types'
import { api } from '../services/api'
import { formatClock } from '../utils/format'
import { DemoCameraExperience } from './DemoCameraExperience'

interface VideoPanelProps {
  camera: CameraRecord | null
  metric: TrafficMetric | null
  streamConnected: boolean
  onStreamChange: (connected: boolean) => void
  demoFallbackEnabled?: boolean
}

export function VideoPanel({ camera, metric, streamConnected, onStreamChange, demoFallbackEnabled = false }: VideoPanelProps) {
  const [expanded, setExpanded] = useState(false)
  const metricIsFresh = metric ? Date.now() - Date.parse(metric.timestamp) < 30_000 : false
  const isSimulation = camera?.source_type === 'SIMULATION'
  const isLive = Boolean(!isSimulation && camera && camera.status === 'ACTIVE' && metricIsFresh && streamConnected)

  useEffect(() => {
    onStreamChange(false)
  }, [camera?.id, onStreamChange])

  // Probe a configured stream in the background. If it is missing or offline,
  // the demo is explicitly labeled and never presented as real camera output.
  if (demoFallbackEnabled && (isSimulation || !camera || !streamConnected)) {
    return <>
      {camera && !isSimulation && camera.status === 'ACTIVE' && <img
        key={camera.id}
        src={api.videoStreamUrl(camera.id)}
        alt=""
        aria-hidden="true"
        onLoad={() => onStreamChange(true)}
        onError={() => onStreamChange(false)}
        className="fixed -left-[10000px] top-0 h-px w-px opacity-0"
      />}
      <DemoCameraExperience />
    </>
  }

  return (
    <section className={`overflow-hidden rounded-xl border border-line bg-panel shadow-panel ${expanded ? 'fixed inset-3 z-50 flex flex-col' : ''}`}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#1a2631] text-slate-300"><Camera size={15} /></div>
          <div className="min-w-0">
            <h2 className="truncate text-xs font-semibold text-slate-100">{camera?.name ?? 'Camera feed'}</h2>
            <p className="mt-0.5 truncate text-[10px] text-muted">{camera?.location || (camera ? `Camera ${camera.id}` : 'No camera selected')}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[9px] font-bold tracking-[0.12em] ${isLive ? 'border-accent/30 bg-accent/10 text-accent' : 'border-slate-600/60 bg-slate-800/60 text-slate-400'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${isLive ? 'animate-pulse bg-accent' : 'bg-slate-500'}`} />
            {isSimulation ? 'SIMULATED' : isLive ? 'LIVE' : camera?.status === 'ACTIVE' ? 'WAITING' : 'OFFLINE'}
          </span>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-label={expanded ? 'Exit expanded video' : 'Expand video'}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white/5 hover:text-white"
          ><Maximize2 size={15} /></button>
        </div>
      </div>

      <div className={`relative aspect-video min-h-[230px] overflow-hidden bg-[#060a0e] ${expanded ? 'min-h-0 flex-1' : ''}`}>
        {camera && !isSimulation && (
          <img
            key={camera.id}
            src={api.videoStreamUrl(camera.id)}
            alt={`Annotated live traffic from ${camera.name}`}
            onLoad={() => onStreamChange(true)}
            onError={() => onStreamChange(false)}
            className="absolute inset-0 h-full w-full object-contain"
          />
        )}
        {(isSimulation || !streamConnected) && (
          <div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(ellipse_at_center,_rgba(30,47,60,0.32),_rgba(6,10,14,0.94)_68%)] p-6 text-center">
            <div className="max-w-sm">
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-slate-700 bg-[#111b24] text-slate-400"><Video size={21} /></div>
              <h3 className="mt-4 text-sm font-semibold text-slate-200">{isSimulation ? 'SUMO telemetry has no video feed' : camera ? 'Waiting for annotated video' : 'No camera available'}</h3>
              <p className="mt-1.5 text-xs leading-5 text-slate-500">
                {isSimulation
                  ? 'This panel contains no generated footage. View simulated vehicles and live metrics on the 3D map and analytics panels.'
                  : camera
                  ? 'Start the detector with backend publishing enabled. The live feed appears here when frames arrive.'
                  : 'Register a camera through the backend before starting a video pipeline.'}
              </p>
              {camera && <p className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[10px] text-slate-500"><AlertCircle size={12} /> {isSimulation ? 'SIMULATED DATA · no video is fabricated' : 'No placeholder video is shown'}</p>}
            </div>
          </div>
        )}
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2 rounded-md border border-white/10 bg-black/65 px-2.5 py-1.5 text-[10px] font-medium text-slate-200 backdrop-blur-sm">
          <span className={`h-1.5 w-1.5 rounded-full ${isLive ? 'bg-accent' : 'bg-slate-500'}`} />
          {metric?.timestamp ? `Frame activity · ${formatClock(metric.timestamp)}` : 'Waiting for frame activity'}
        </div>
        {metric?.frame_number !== undefined && (
          <div className="pointer-events-none absolute bottom-3 right-3 rounded-md border border-white/10 bg-black/65 px-2.5 py-1.5 text-[10px] tabular-nums text-slate-300 backdrop-blur-sm">
            FRAME {metric.frame_number.toLocaleString()}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-[10px] text-muted sm:px-5">
        <span>{isSimulation ? 'SUMO · TraCI · simulated telemetry' : 'YOLO · ByteTrack · Annotated output'}</span>
        <span className="tabular-nums">Last metric: {formatClock(metric?.timestamp)}</span>
      </div>
    </section>
  )
}
