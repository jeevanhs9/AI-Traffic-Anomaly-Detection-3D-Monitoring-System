import { AlertTriangle, Box, CarFront, Expand, Layers3, Map as MapIcon, Radio, Route, ScanLine, Video } from 'lucide-react'
import type { SourceMode } from '../../types'
import type { TrafficDataMode } from './types'

export type MapDimension = '2d' | '3d'

interface MapControlsProps {
  dimension: MapDimension
  trafficVisible: boolean
  vehiclesVisible: boolean
  densityVisible: boolean
  flowVisible: boolean
  trailsVisible: boolean
  buildingsVisible: boolean
  anomaliesVisible: boolean
  dataMode: TrafficDataMode
  sourceMode: SourceMode
  canUseDemo: boolean
  onDimensionChange: (dimension: MapDimension) => void
  onTrafficChange: (visible: boolean) => void
  onVehiclesChange: (visible: boolean) => void
  onDensityChange: (visible: boolean) => void
  onFlowChange: (visible: boolean) => void
  onTrailsChange: (visible: boolean) => void
  onBuildingsChange: (visible: boolean) => void
  onAnomaliesChange: (visible: boolean) => void
  onDataModeChange: (mode: TrafficDataMode) => void
  onFullscreen: () => void
}

const controlBase = 'inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-[9px] font-semibold transition sm:px-2.5'

function MapToggle({ active, icon: Icon, label, onClick }: { active: boolean; icon: typeof Layers3; label: string; onClick: () => void }) {
  return <button type="button" aria-pressed={active} onClick={onClick}
    className={`${controlBase} ${active ? 'border-accent/30 bg-accent/10 text-accent' : 'border-line bg-[#101821] text-slate-400 hover:border-slate-500 hover:text-slate-200'}`}>
    <Icon size={12} />{label}
  </button>
}

export function MapControls(props: MapControlsProps) {
  const simulationLocked = props.sourceMode === 'SIMULATION'
  return (
    <div className="absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b1118]/92 p-1.5 shadow-xl backdrop-blur-md sm:left-4 sm:right-4 sm:gap-2 sm:p-2">
      <div className="flex rounded-md border border-line bg-[#080d12] p-0.5">
        <button type="button" onClick={() => props.onDimensionChange('3d')} aria-pressed={props.dimension === '3d'}
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[9px] font-bold ${props.dimension === '3d' ? 'bg-slate-700 text-white' : 'text-slate-500 hover:text-slate-200'}`}><Box size={11} />3D</button>
        <button type="button" onClick={() => props.onDimensionChange('2d')} aria-pressed={props.dimension === '2d'}
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[9px] font-bold ${props.dimension === '2d' ? 'bg-slate-700 text-white' : 'text-slate-500 hover:text-slate-200'}`}><MapIcon size={11} />2D</button>
      </div>
      <MapToggle active={props.trafficVisible} icon={Layers3} label="Traffic" onClick={() => props.onTrafficChange(!props.trafficVisible)} />
      <MapToggle active={props.vehiclesVisible} icon={CarFront} label="Vehicles" onClick={() => props.onVehiclesChange(!props.vehiclesVisible)} />
      <MapToggle active={props.densityVisible} icon={ScanLine} label="Density" onClick={() => props.onDensityChange(!props.densityVisible)} />
      <MapToggle active={props.flowVisible} icon={Route} label="Flow" onClick={() => props.onFlowChange(!props.flowVisible)} />
      <MapToggle active={props.trailsVisible} icon={Radio} label="Trails" onClick={() => props.onTrailsChange(!props.trailsVisible)} />
      <MapToggle active={props.buildingsVisible} icon={Box} label="Buildings" onClick={() => props.onBuildingsChange(!props.buildingsVisible)} />
      <MapToggle active={props.anomaliesVisible} icon={AlertTriangle} label="Anomalies" onClick={() => props.onAnomaliesChange(!props.anomaliesVisible)} />
      <span className="hidden h-5 w-px bg-line lg:block" />
      <button type="button" disabled={!props.canUseDemo || simulationLocked}
        onClick={() => props.onDataModeChange(props.dataMode === 'DEMO' ? 'LIVE' : 'DEMO')}
        aria-label={simulationLocked ? 'SUMO simulation source is selected' : props.dataMode === 'DEMO' ? 'Switch to live backend data' : 'Switch to development demo data'}
        className={`${controlBase} ${props.dataMode === 'DEMO' ? 'border-amber-300/35 bg-amber-300/10 text-amber-200' : 'border-line bg-[#101821] text-slate-300'} disabled:cursor-not-allowed disabled:opacity-50`}>
        {simulationLocked ? <Radio size={12} /> : props.dataMode === 'DEMO' ? <Radio size={12} /> : <Video size={12} />}
        {simulationLocked ? 'SUMO' : props.dataMode === 'DEMO' ? 'DEMO' : 'LIVE'}
      </button>
      <button type="button" onClick={props.onFullscreen} aria-label="Toggle map fullscreen" title="Fullscreen map"
        className={`${controlBase} border-line bg-[#101821] text-slate-300 hover:border-slate-500 hover:text-white`}><Expand size={12} /><span className="sr-only sm:not-sr-only">Full</span></button>
    </div>
  )
}
