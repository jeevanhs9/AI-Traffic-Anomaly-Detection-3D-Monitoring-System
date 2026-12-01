import { lazy, Suspense, useEffect } from 'react'
import { ArrowUpRight, MapPin, RadioTower, RefreshCw } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Badge, buttonClass } from '../components/common/TrafficUi'
import { PageContainer } from '../components/layout/PageContainer'
import { useTraffic } from '../context/TrafficContext'
import type { Anomaly } from '../types'

const TrafficMap3D = lazy(() => import('../components/map/TrafficMap3D').then((module) => ({ default: module.TrafficMap3D })))

export function LiveMap() {
  const { data, sourceMode, backendConnected, systemStatus, setSourceMode } = useTraffic()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const anomalyId = searchParams.get('anomaly')
  const vehicleId = searchParams.get('vehicle')
  const placingMapPin = searchParams.get('placeMarker') === '1'

  useEffect(() => {
    const requestedId = Number(searchParams.get('camera'))
    if (Number.isInteger(requestedId) && requestedId > 0 && data.cameras.some((camera) => camera.id === requestedId)) {
      if (data.selectedCameraId !== requestedId) data.setSelectedCameraId(requestedId)
    }
  }, [data.cameras, data.selectedCameraId, data.setSelectedCameraId, searchParams])

  const viewIncident = (event: Anomaly) => {
    data.setSelectedCameraId(event.camera_id)
    navigate('/monitor?camera=' + event.camera_id + '&anomaly=' + encodeURIComponent(String(event.id)))
  }

  return (
    <PageContainer
      className="live-map-page space-y-3"
      eyebrow="Traffic operations · Bengaluru"
      title="Live traffic map"
      description="Geographic vehicle positions and incidents from the selected traffic source."
      actions={
        <>
          <Badge tone={sourceMode === 'SIMULATION' ? 'simulation' : backendConnected ? 'good' : 'warn'}>
            {sourceMode === 'SIMULATION' ? 'Simulation source' : !systemStatus ? 'Checking backend' : backendConnected ? 'Live API connected' : 'BACKEND OFFLINE'}
          </Badge>
          <Link className={buttonClass} to="/dashboard"><ArrowUpRight size={13} />Command center</Link>
        </>
      }
    >
      {data.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-signal-yellow/30 bg-signal-yellow/10 px-4 py-2.5 text-[10px] text-app-text">
          <span><strong className="mr-2">LIVE DATA UNAVAILABLE</strong>{data.error}</span>
          <div className="flex gap-2"><button className={buttonClass} onClick={data.refresh}><RefreshCw size={12} />Retry</button><button className={buttonClass} onClick={() => setSourceMode('SIMULATION')}>Switch to Simulation</button></div>
        </div>
      )}
      {systemStatus && !backendConnected && !data.error && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300/20 bg-rose-300/[0.06] px-4 py-2.5 text-[10px] text-rose-100"><span>BACKEND OFFLINE · Live map observations are unavailable.</span><button className={buttonClass} onClick={() => setSourceMode('SIMULATION')}>Switch to Simulation</button></div>}

      <section className="live-map-frame overflow-hidden rounded-2xl border border-app-line bg-app-panel shadow-panel" aria-label="Interactive traffic map">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-app-line px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><MapPin size={16} /></span>
            <div className="min-w-0">
              <h2 className="truncate text-[11px] font-semibold text-app-text">{data.selectedCamera?.name ?? 'Traffic network'}</h2>
              <p className="mt-1 truncate text-[9px] text-app-muted">{data.selectedCamera?.location ?? 'Select a registered camera to view its calibrated traffic location.'}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data.cameras.length > 0 && (
              <label className="flex h-9 items-center gap-2 rounded-lg border border-app-line bg-app-canvas px-3 text-[9px] font-semibold text-app-muted">
                <RadioTower size={12} />
                <span className="sr-only">Select camera</span>
                <select
                  aria-label="Select camera"
                  className="max-w-[190px] bg-transparent text-app-text outline-none"
                  value={data.selectedCameraId ?? ''}
                  onChange={(event) => {
                    const cameraId = Number(event.target.value)
                    if (Number.isInteger(cameraId) && cameraId > 0) data.setSelectedCameraId(cameraId)
                  }}
                >
                  <option value="">Choose camera</option>
                  {data.cameras.map((camera) => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
                </select>
              </label>
            )}
            <span className="inline-flex h-9 items-center gap-2 rounded-lg border border-app-line px-3 text-[9px] font-bold uppercase tracking-wider text-app-muted">
              <span className={'h-1.5 w-1.5 rounded-full ' + (data.trafficSocketState === 'connected' ? 'bg-signal-green' : 'bg-signal-yellow')} />
              {data.trafficSocketState === 'connected' ? 'Stream connected' : 'Waiting for stream'}
            </span>
          </div>
        </div>

        <div className="live-map-viewport relative">
          {placingMapPin && <div role="status" className="pointer-events-none absolute left-3 top-3 z-10 max-w-[min(360px,calc(100%-24px))] rounded-lg border border-cyan-300/35 bg-app-panel/95 px-3 py-2 text-[9px] font-semibold text-app-text shadow-panel backdrop-blur-xl">Click the map to place a temporary visual pin. It is local to this view and is not a traffic record.</div>}
          <Suspense fallback={<div className="grid h-full min-h-[520px] place-items-center text-xs text-app-muted">Preparing interactive map…</div>}>
            <TrafficMap3D
              cameras={data.cameras}
              selectedCameraId={data.selectedCameraId}
              initialAnomalies={data.anomalies}
              anomaliesLoading={data.anomaliesLoading}
              currentMetric={data.currentMetric}
              focusedAnomalyId={anomalyId}
              latestLiveAnomaly={data.latestLiveAnomaly}
              onViewIncident={viewIncident}
              sourceMode={sourceMode}
              initialVehicleId={vehicleId}
            />
          </Suspense>
          {sourceMode === 'SIMULATION' && <span className="pointer-events-none absolute bottom-4 left-4 rounded-full border border-signal-yellow/30 bg-app-panel/95 px-3 py-1.5 text-[9px] font-bold tracking-wider text-app-text">SIMULATED DATA · NOT A REAL-WORLD MEASUREMENT</span>}
        </div>
      </section>

      <p className="px-1 text-[9px] leading-5 text-app-muted">
        Map vehicle markers require backend latitude and longitude. Camera image coordinates are not converted to geographic positions without calibration.
      </p>
    </PageContainer>
  )
}
