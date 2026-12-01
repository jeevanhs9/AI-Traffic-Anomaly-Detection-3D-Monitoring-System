import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/layout/AppShell'
import { TrafficProvider, useTraffic } from './context/TrafficContext'
import { LandingPage } from './pages/LandingPage'

const Dashboard = lazy(() => import('./pages/Dashboard').then((module) => ({ default: module.Dashboard })))
const LiveMap = lazy(() => import('./pages/LiveMap').then((module) => ({ default: module.LiveMap })))
const Signals = lazy(() => import('./pages/Signals').then((module) => ({ default: module.Signals })))
const Anomalies = lazy(() => import('./pages/Anomalies').then((module) => ({ default: module.Anomalies })))
const Vehicles = lazy(() => import('./pages/Vehicles').then((module) => ({ default: module.Vehicles })))
const Emergency = lazy(() => import('./pages/Emergency').then((module) => ({ default: module.Emergency })))
const Analytics = lazy(() => import('./pages/Analytics').then((module) => ({ default: module.Analytics })))
const Settings = lazy(() => import('./pages/Settings').then((module) => ({ default: module.Settings })))
const CameraMonitor = lazy(() => import('./pages/CameraMonitor').then((module) => ({ default: module.CameraMonitor })))
const DemoSimulationPage = lazy(() => import('./demo/DemoSimulationPage').then((module) => ({ default: module.DemoSimulationPage })))

function LoadingPage() {
  return <div className="grid min-h-[40vh] place-items-center"><div className="flex items-center gap-2 text-[10px] font-semibold tracking-wide text-app-muted"><span className="h-3 w-3 animate-spin rounded-full border border-accent border-t-transparent" />Loading traffic operations…</div></div>
}

function MapRoute() {
  const { sourceMode } = useTraffic()
  return sourceMode === 'SIMULATION' ? <DemoSimulationPage /> : <LiveMap />
}

const demoEnabled = import.meta.env.VITE_SIMULATION_DEMO === 'true'
  || (import.meta.env.DEV && import.meta.env.VITE_SIMULATION_DEMO !== 'false')

function App() {
  return <BrowserRouter>
    <TrafficProvider>
      <Suspense fallback={<LoadingPage />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/map" element={<MapRoute />} />
            <Route path="/live" element={<CameraMonitor />} />
            <Route path="/simulation" element={demoEnabled ? <DemoSimulationPage /> : <Navigate to="/dashboard" replace />} />
            <Route path="/demo" element={demoEnabled ? <DemoSimulationPage /> : <Navigate to="/dashboard" replace />} />
            <Route path="/signals" element={<Signals />} />
            <Route path="/anomalies" element={<Anomalies />} />
            <Route path="/vehicles" element={<Vehicles />} />
            <Route path="/emergency" element={<Emergency />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/monitor" element={<CameraMonitor />} />
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </TrafficProvider>
  </BrowserRouter>
}

export default App
