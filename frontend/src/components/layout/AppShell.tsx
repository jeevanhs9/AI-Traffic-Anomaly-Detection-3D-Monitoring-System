import { useCallback, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useTraffic } from '../../context/TrafficContext'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'

export function AppShell() {
  const { systemStatus, theme } = useTraffic()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('traffic-ops-sidebar') === 'collapsed')
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()
  const isMap = location.pathname === '/map'
  const isSimulation = location.pathname === '/simulation' || location.pathname === '/demo'
  const isCanvasPage = isMap || isSimulation
  const toggleSidebar = useCallback(() => setCollapsed((value) => {
    const next = !value
    localStorage.setItem('traffic-ops-sidebar', next ? 'collapsed' : 'expanded')
    return next
  }), [])
  const closeMobileSidebar = useCallback(() => setMobileOpen(false), [])

  return <div
    data-theme={theme}
    data-sidebar-collapsed={collapsed}
    className={`app-shell ${isMap ? 'app-shell--map' : ''} ${isSimulation ? 'app-shell--simulation' : ''} min-h-screen bg-app-canvas text-app-text ${theme === 'light' ? 'app-shell--light' : ''}`}
  >
    <Sidebar collapsed={collapsed} mobileOpen={mobileOpen} systemStatus={systemStatus} onToggle={toggleSidebar} onCloseMobile={closeMobileSidebar} />
    <div className="app-shell__content">
      <div className={isCanvasPage ? 'app-shell__canvas-topbar' : ''}><TopBar onOpenMenu={() => setMobileOpen(true)} /></div>
      <main className={`app-shell__main min-w-0 flex-1 ${isSimulation ? 'app-shell__main--simulation' : isMap ? 'app-shell__main--map p-2 sm:p-3' : 'p-4 sm:p-6 xl:p-7'}`}>
        <div key={location.pathname} className="app-page-transition"><Outlet /></div>
      </main>
    </div>
  </div>
}
