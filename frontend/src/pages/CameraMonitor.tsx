import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, MapPin, Video, WifiOff } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnomalyPanel } from '../components/AnomalyPanel'
import { AnomalyTimeline } from '../components/AnomalyTimeline'
import { HistoryChart } from '../components/HistoryChart'
import { TrafficVideoWorkspace } from '../components/TrafficVideoWorkspace'
import { Badge, buttonClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import type { SourceMode } from '../types'

export function CameraMonitor() {
  const { data, sourceMode, setSourceMode, backendConnected } = useTraffic()
  const [params, setParams] = useSearchParams()
  const [streamConnected, setStreamConnected] = useState(false)
  const cameraParam = params.get('camera')
  const anomalyId = params.get('anomaly')
  const incident = data.anomalies.find((event) => String(event.id) === anomalyId) ?? null
  const cameras = data.cameras.filter((camera) => camera.source_type === 'LIVE_VIDEO')
  useEffect(() => {
    if (!cameraParam) return
    const camera = data.cameras.find((item) => String(item.id) === cameraParam && item.source_type === 'LIVE_VIDEO')
    if (camera) { setSourceMode(camera.source_type); data.setSelectedCameraId(camera.id) }
  }, [cameraParam, data.cameras, data.setSelectedCameraId, setSourceMode])

  const onCameraCreated = useCallback((camera: NonNullable<typeof data.selectedCamera>) => {
    setSourceMode('LIVE_VIDEO')
    data.setSelectedCameraId(camera.id)
    data.refresh()
    const next = new URLSearchParams(params)
    next.set('camera', String(camera.id))
    setParams(next, { replace: true })
  }, [data.refresh, data.setSelectedCameraId, params, setParams, setSourceMode])
  const selectCamera = (cameraId: string) => {
    const id = Number(cameraId)
    const camera = data.cameras.find((item) => item.id === id)
    if (!camera) return
    setSourceMode(camera.source_type as SourceMode)
    data.setSelectedCameraId(id)
    const next = new URLSearchParams(params)
    next.set('camera', String(id))
    setParams(next, { replace: true })
  }

  return <PageContainer eyebrow="Traffic operations" title="Live Traffic Monitor" description="Upload traffic footage, start the browser webcam, or view a backend stream to detect, track and analyze vehicles."
    actions={<><Badge tone={backendConnected ? 'good' : 'warn'}>{backendConnected ? 'Backend API online · AI checked on start' : 'Backend API offline'}</Badge><Link to="/map" className={buttonClass}>Open 3D map <ArrowRight size={12} /></Link></>}>
    {sourceMode === 'SIMULATION' && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-[9px] text-amber-100"><span className="flex items-center gap-2"><WifiOff size={13} />SIMULATION DATA · The local engine has no camera video stream. Live annotations are available from the LIVE VIDEO source.</span><button className={buttonClass} onClick={() => setSourceMode('LIVE_VIDEO')}>Switch to Live Video</button></div>}
    {sourceMode === 'LIVE_VIDEO' && <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-app-line bg-app-panel p-4">
      <div><p className="text-[10px] font-semibold text-app-text">Camera source</p><p className="mt-1 text-[9px] text-app-muted">The selected source is shared across all views.</p></div>
      <select value={data.selectedCameraId === null ? '' : String(data.selectedCameraId)} onChange={(event) => selectCamera(event.target.value)} className="h-9 min-w-[220px] rounded-lg border border-app-line bg-app-canvas px-3 text-[10px] text-app-text">
        <option value="">Select a camera</option>{cameras.map((camera) => <option key={camera.id} value={camera.id}>{camera.name}{camera.location ? ` · ${camera.location}` : ''}</option>)}
      </select>
    </div>}
    {sourceMode === 'LIVE_VIDEO' && incident && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-orange-300/20 bg-orange-300/[0.06] px-4 py-3">
      <div className="flex items-start gap-2.5"><Video size={14} className="mt-0.5 text-orange-200" /><div><p className="text-[10px] font-semibold text-orange-100">Incident context · {incident.type.replaceAll('_', ' ')} · {incident.severity}</p><p className="mt-1 text-[9px] text-orange-100/70">This shows the selected camera's current stream. Archived event-time video is not available.</p></div></div>
      <div className="flex gap-2"><Link to={`/map?anomaly=${encodeURIComponent(String(incident.id))}`} className={buttonClass}><MapPin size={11} />View map</Link><button onClick={() => { const next = new URLSearchParams(params); next.delete('anomaly'); setParams(next, { replace: true }) }} className={buttonClass}>Close</button></div>
    </div>}
    {sourceMode === 'LIVE_VIDEO' && data.error && <div role="alert" className="rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-4 py-3 text-[10px] text-amber-100">Backend data unavailable · {data.error}<button onClick={data.refresh} className="ml-3 font-bold underline">Retry</button></div>}
    {sourceMode === 'LIVE_VIDEO' ? <TrafficVideoWorkspace
      camera={data.selectedCamera}
      setSourceMode={setSourceMode}
      metric={data.currentMetric}
      activeTracks={data.trackedVehicles}
      backendConnected={backendConnected}
      streamConnected={streamConnected}
      onStreamChange={setStreamConnected}
      onCameraCreated={onCameraCreated}
    /> : <div className="grid min-h-[320px] place-items-center rounded-xl border border-app-line bg-app-panel p-6 text-center"><div><Video size={24} className="mx-auto text-app-muted" /><p className="mt-3 text-[11px] font-semibold text-app-text">No video in local simulation mode</p><p className="mt-1 max-w-md text-[9px] leading-5 text-app-muted">The simulation feeds synthetic vehicles, signals and metrics to the other pages. It does not generate or imitate a camera stream.</p><Link className={`${buttonClass} mt-3`} to="/simulation">Open simulation</Link></div></div>}
    {sourceMode === 'LIVE_VIDEO' ? <><AnomalyPanel anomalies={data.anomalies} onSelect={(event) => { const next = new URLSearchParams(params); next.set('anomaly', String(event.id)); setParams(next) }} /><div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,.8fr)]"><HistoryChart history={data.history} /><AnomalyTimeline anomalies={data.anomalies} onSelect={(event) => { const next = new URLSearchParams(params); next.set('anomaly', String(event.id)); setParams(next) }} /></div></> : <div className="rounded-lg border border-app-line bg-app-panel px-4 py-3 text-[9px] text-app-muted">Video metrics and AI anomaly events are only displayed for the backend live video source.</div>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-app-line pt-3 text-[9px] text-app-muted"><span>{sourceMode === 'SIMULATION' ? 'The selected source is a local traffic simulation without video.' : 'Local files remain in this browser. Frames are sent to backend AI only after detection is started.'}</span><span>Traffic WS {data.trafficSocketState} · Anomaly WS {data.anomalySocketState}</span></div>
  </PageContainer>
}
