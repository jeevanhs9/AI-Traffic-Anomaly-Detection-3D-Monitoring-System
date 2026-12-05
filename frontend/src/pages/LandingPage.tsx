import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, Camera, Command, Moon, RadioTower, ScanLine, Sun } from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import { HeroCityScene } from '../components/landing/HeroCityScene'
import { useTraffic } from '../context/TrafficContext'

const STORY_SCENES = 9
const CAMERA_MARKERS = [
  { top: 5, shot: 0 },
  { top: 15, shot: 1 },
  { top: 25, shot: 2 },
  { top: 29, shot: 3 },
  { top: 35, shot: 4 },
  { top: 45, shot: 5 },
  { top: 55, shot: 6 },
  { top: 65, shot: 7 },
  { top: 75, shot: 8 },
  { top: 85, shot: 9 },
]

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}

function sectionStart(scene: number) {
  return scene / STORY_SCENES
}

export function LandingPage() {
  const progress = useRef(0)
  const cameraShot = useRef(0)
  const storyRef = useRef<HTMLElement | null>(null)
  const heroCopyRef = useRef<HTMLDivElement | null>(null)
  const cameraHudRef = useRef<HTMLElement | null>(null)
  const chapterRefs = useRef<Array<HTMLElement | null>>([])
  const queueValueRef = useRef<HTMLSpanElement | null>(null)
  const adaptiveQueueRef = useRef<HTMLSpanElement | null>(null)
  const emergencyStatusRef = useRef<HTMLDivElement | null>(null)
  const corridorStatusRef = useRef<HTMLDivElement | null>(null)
  const [activeScene, setActiveScene] = useState(0)
  const [activeShot, setActiveShot] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const { theme, setTheme } = useTraffic()

  useEffect(() => {
    let frame = 0
    const update = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const story = storyRef.current
        if (!story) return
        const storyTop = story.getBoundingClientRect().top + window.scrollY
        const scrollRange = Math.max(1, story.offsetHeight - window.innerHeight)
        const value = clamp01((window.scrollY - storyTop) / scrollRange)
        progress.current = value

        // Derive the selected chapter from scroll position so reverse scrolling
        // updates the copy and camera together. The renderer still eases camera
        // movement in its existing animation loop.
        const selectedMarker = CAMERA_MARKERS.reduce((selected, marker) => {
          const markerY = story.offsetHeight * (marker.top / 100)
          const trigger = clamp01((markerY - window.innerHeight / 2) / scrollRange - 0.001)
          return value >= trigger ? marker : selected
        }, CAMERA_MARKERS[0])
        if (cameraShot.current !== selectedMarker.shot) {
          cameraShot.current = selectedMarker.shot
          setActiveShot(selectedMarker.shot)
        }
        const selectedScene = Math.min(STORY_SCENES - 1, Math.floor(value * STORY_SCENES + 0.001))
        setActiveScene((current) => current === selectedScene ? current : selectedScene)

        const heroOpacity = 1 - clamp01((value - 0.065) / 0.035)
        if (heroCopyRef.current) {
          heroCopyRef.current.style.opacity = String(heroOpacity)
          heroCopyRef.current.style.visibility = heroOpacity > 0.01 ? 'visible' : 'hidden'
          heroCopyRef.current.style.pointerEvents = heroOpacity > 0.05 ? 'auto' : 'none'
        }

        const activeChapter = Math.max(0, Math.min(chapterRefs.current.length - 1, Math.floor(value * STORY_SCENES) - 1))
        chapterRefs.current.forEach((chapter, index) => {
          if (!chapter) return
          const start = Number(chapter.dataset.start)
          const fadeIn = clamp01((value - (start - 0.006)) / 0.012)
          const opacity = index === activeChapter ? fadeIn : 0
          chapter.style.opacity = String(opacity)
          chapter.style.visibility = opacity > 0.01 ? 'visible' : 'hidden'
          chapter.style.pointerEvents = opacity > 0.05 ? 'auto' : 'none'
          chapter.style.transform = 'translate3d(0,' + (1 - opacity) * 10 + 'px,0)'
        })

        if (queueValueRef.current) {
          queueValueRef.current.textContent = value < 0.36 ? '12' : value < 0.40 ? '22' : '34'
        }
        if (adaptiveQueueRef.current) {
          adaptiveQueueRef.current.textContent = value < sectionStart(5) + 0.025 ? '32' : value < sectionStart(5) + 0.075 ? '18' : '9'
        }
        if (emergencyStatusRef.current) {
          emergencyStatusRef.current.textContent = value >= 0.74
            ? 'SIGNALS PREPARED · SIMULATED'
            : value >= 0.70 ? 'ROUTE CALCULATED · SIMULATED' : 'EMERGENCY DETECTED · SIMULATED'
        }
        if (corridorStatusRef.current) {
          corridorStatusRef.current.textContent = value >= 0.87
            ? 'AMBULANCE PASSING · SIMULATED'
            : 'GREEN CORRIDOR ACTIVE · SIMULATED'
        }
        if (cameraHudRef.current) {
          const fadeIn = clamp01((value - 0.235) / 0.025)
          const fadeOut = 1 - clamp01((value - 0.49) / 0.025)
          const opacity = fadeIn * fadeOut
          cameraHudRef.current.style.opacity = String(opacity)
          cameraHudRef.current.style.visibility = opacity > 0.01 ? 'visible' : 'hidden'
        }
      })
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update, { passive: true })
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  const navigationClass = 'landing-nav__links ' + (menuOpen ? '!fixed !inset-x-3 !top-[68px] !z-40 !flex !flex-col !items-stretch !gap-0 rounded-xl border border-app-line bg-app-panel p-2 shadow-panel' : '')
  const chapterRef = (index: number) => (node: HTMLElement | null) => { chapterRefs.current[index] = node }
  const goToStory = () => window.scrollTo({ top: window.innerHeight, behavior: 'smooth' })

  return (
    <main className="landing-page">
      <HeroCityScene progress={progress} cameraShot={cameraShot} />
      <header className="landing-nav">
        <Link to="/" className="landing-nav__brand" aria-label="Traffic Ops home">
          <span className="grid h-9 w-9 place-items-center rounded-xl border border-accent/30 bg-accent/10 text-accent"><Command size={17} /></span>
          <strong className="landing-nav__wordmark">TRAFFIC OPS</strong>
        </Link>
        <nav className={navigationClass} aria-label="Product navigation">
          <NavLink to="/dashboard" onClick={() => setMenuOpen(false)}>Overview</NavLink>
          <NavLink to="/map" onClick={() => setMenuOpen(false)}>Live Map</NavLink>
          <NavLink to="/demo" onClick={() => setMenuOpen(false)}>Simulation</NavLink>
          <NavLink to="/vehicles" onClick={() => setMenuOpen(false)}>Vehicles</NavLink>
          <NavLink to="/signals" onClick={() => setMenuOpen(false)}>Signals</NavLink>
          <NavLink to="/anomalies" onClick={() => setMenuOpen(false)}>Anomalies</NavLink>
        </nav>
        <div className="landing-nav__actions">
          <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} className="grid h-9 w-9 place-items-center rounded-full border border-app-line bg-app-panel/80 text-app-text transition hover:border-accent/50" title="Toggle theme">
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <button type="button" onClick={() => setMenuOpen((value) => !value)} aria-expanded={menuOpen} aria-label={menuOpen ? 'Close product navigation' : 'Open product navigation'} className="grid h-9 w-9 place-items-center rounded-full border border-app-line bg-app-panel/80 text-app-text md:hidden">
            <RadioTower size={15} />
          </button>
          <Link to="/demo" className="landing-primary landing-nav__launch hidden items-center gap-2 rounded-full px-4 py-2.5 text-[10px] font-bold transition hover:-translate-y-0.5 sm:inline-flex">Open live system <ArrowRight size={13} /></Link>
        </div>
      </header>

      <section id="landing-story" ref={storyRef} className="landing-story" aria-label="Nine-scene traffic intelligence story">
        <div className="landing-story__viewport">
          <div ref={heroCopyRef} className="landing-hero-copy" data-story-scene="0">
            <span className="landing-story-badge"><i />01 · SIMULATED CITY INTELLIGENCE</span>
            <h1>TRAFFIC<br /><em>NEVER STOPS.</em></h1>
            <p>Every road tells a story. See how traffic intelligence turns movement into a coordinated response.</p>
            <button type="button" onClick={goToStory} className="landing-primary inline-flex min-h-12 items-center gap-3 rounded-full px-6 text-[11px] font-bold transition hover:-translate-y-0.5">
              EXPLORE THE SYSTEM <ArrowDown size={15} />
            </button>
          </div>

          <div className={'landing-story-chapters' + (activeScene === 3 ? ' landing-story-chapters--anomaly' : '')} aria-label="Traffic intelligence story">
            <article ref={chapterRef(0)} className="landing-story-chapter" data-start={sectionStart(1)} data-end={sectionStart(2)}>
              <span className="landing-story-badge"><i />02 · CCTV NETWORK</span>
              <h2>THE CITY<br />SEES.</h2>
              <p>Traffic cameras continuously observe the road network and send each view into the monitoring system.</p>
              <div className="landing-story-camera-callout"><Camera size={15} /><span><strong>CAMERA 07</strong><small>Intersection monitoring · simulated</small></span></div>
            </article>

            <article ref={chapterRef(1)} className={'landing-story-chapter' + (activeShot === 3 ? ' landing-story-chapter--vision' : '')} data-start={sectionStart(2)} data-end={sectionStart(3)}>
              <span className="landing-story-badge"><i /><ScanLine size={12} />03 · CAMERA VISION</span>
              <h2>EVERY VEHICLE,<br />TRACKED.</h2>
              <p>Detections stay attached to the same moving vehicle as it travels through the camera view.</p>
              <div className="landing-story-tracking-summary"><span>DETECT</span><i /><span>TRACK</span><i /><span>MEASURE</span></div>
              <small className="landing-story-disclaimer">Illustrative camera view · simulated detections and metrics</small>
            </article>

            <article ref={chapterRef(2)} className={'landing-story-chapter' + (activeScene === 3 ? ' landing-story-chapter--anomaly' : '')} data-start={sectionStart(3)} data-end={sectionStart(4)}>
              <span className="landing-story-badge landing-story-badge--warning"><i />04 · TRAFFIC ANOMALY · SIMULATION</span>
              <h2>WHEN FLOW<br />CHANGES.</h2>
              <p>One vehicle slows suddenly. A queue begins to form and traffic density rises.</p>
              <div className="landing-story-queue"><span>QUEUE BUILDUP · SIMULATED</span><strong ref={queueValueRef}>12</strong><small>vehicles at the approach</small></div>
              <div className="landing-story-alert"><strong>POSSIBLE INCIDENT</strong><span>SUDDEN STOP · HIGH DENSITY</span><small>An abnormal traffic pattern for operator review</small></div>
            </article>

            <article ref={chapterRef(3)} className="landing-story-chapter" data-start={sectionStart(4)} data-end={sectionStart(5)}>
              <span className="landing-story-badge"><i />05 · TRAFFIC NETWORK</span>
              <h2>ONE VIEW.<br />WIDER CONTEXT.</h2>
              <p>Camera observations combine with vehicle tracks and traffic metrics across connected intersections.</p>
              <div className="landing-story-layers">
                <div><strong>CAMERAS</strong><span>Observe roads and approaches</span></div>
                <div><strong>AI + TRACKING</strong><span>Follow vehicles and measure flow</span></div>
                <div><strong>ANALYTICS</strong><span>Surface changes for operators</span></div>
              </div>
              <div className="landing-story-network-response">CAMERAS <i>→</i> AI <i>→</i> TRAFFIC NETWORK</div>
            </article>

            <article ref={chapterRef(4)} className="landing-story-chapter" data-start={sectionStart(5)} data-end={sectionStart(6)}>
              <span className="landing-story-badge"><i />06 · ADAPTIVE CONTROL · SIMULATION</span>
              <h2>THE CITY<br />ADAPTS.</h2>
              <p>Signals respond to changing traffic demand.</p>
              <div className="landing-story-signal"><span className="is-red">RED</span><i /><span className="is-green">GREEN</span></div>
              <div className="landing-story-decision">ADAPTIVE SIGNAL CONTROL <strong>SIMULATED</strong></div>
              <div className="landing-story-queue landing-story-queue--relief"><span>QUEUE AFTER SIGNAL CHANGE · SIMULATED</span><strong ref={adaptiveQueueRef}>32</strong><small>vehicles clear as flow resumes</small></div>
            </article>

            <article ref={chapterRef(5)} className="landing-story-chapter" data-start={sectionStart(6)} data-end={sectionStart(7)}>
              <span className="landing-story-badge landing-story-badge--warning"><i />07 · PRIORITY RESPONSE · SIMULATION</span>
              <h2>WHEN EVERY<br />SECOND MATTERS.</h2>
              <p>Emergency priority is coordinated across the connected signal corridor.</p>
              <div className="landing-story-response-steps"><span><i />EMERGENCY DETECTED</span><span><i />ROUTE CALCULATED</span><span><i />SIGNALS PREPARED</span></div>
              <div ref={emergencyStatusRef} className="landing-story-status">EMERGENCY DETECTED · SIMULATED</div>
            </article>

            <article ref={chapterRef(6)} className="landing-story-chapter" data-start={sectionStart(7)} data-end={sectionStart(8)}>
              <span className="landing-story-badge"><i />08 · GREEN CORRIDOR · SIMULATION</span>
              <h2>GREEN<br />CORRIDOR.</h2>
              <p>The ambulance passes through three intersections as signal priority advances along the route.</p>
              <div className="landing-story-corridor">
                <strong>AMBULANCE ROUTE</strong>
                <div><i /><span /><i /><span /><i /><span /><i /></div>
                <small>Intersection 01 → 02 → 03</small>
              </div>
              <div ref={corridorStatusRef} className="landing-story-status">GREEN CORRIDOR ACTIVE · SIMULATED</div>
            </article>

            <article ref={chapterRef(7)} className="landing-story-chapter landing-story-chapter--final" data-start={sectionStart(8)} data-end="1.02">
              <span className="landing-story-badge"><i />09 · TRAFFIC OPS</span>
              <h2>FROM DETECTION<br />TO DECISION.</h2>
              <p>AI-powered traffic anomaly detection and adaptive traffic monitoring in one connected view.</p>
              <Link to="/demo" className="landing-primary inline-flex min-h-12 items-center gap-3 rounded-full px-6 text-[11px] font-bold transition hover:-translate-y-0.5">EXPLORE THE LIVE SYSTEM <ArrowRight size={15} /></Link>
            </article>
          </div>
          <aside ref={cameraHudRef} className="landing-camera-hud" aria-label="Illustrative camera vision with simulated vehicle tracking">
            <div className="landing-camera-hud__heading"><span><Camera size={14} /> CAMERA 07</span><b><i /> LIVE TRAFFIC</b></div>
            <strong className="landing-camera-hud__subheading">INTERSECTION MONITORING</strong>
            <div className="landing-camera-hud__vehicles">
              <div><i className="landing-camera-hud__box" /><span><strong>CAR · ID 218</strong><small>97% · 48 KM/H · TRACKING</small></span></div>
              <div><i className="landing-camera-hud__box landing-camera-hud__box--amber" /><span><strong>CAR · ID 241</strong><small>96% · 12 KM/H · TRACKING</small></span></div>
              <div><i className="landing-camera-hud__box" /><span><strong>BUS · ID 263</strong><small>95% · TRACKING</small></span></div>
            </div>
            <small className="landing-camera-hud__note">ILLUSTRATIVE CAMERA VIEW · SIMULATED DATA</small>
          </aside>
        </div>
      </section>

      <div className="landing-story-progress" aria-label="Story progress">
        <span>{String(activeScene + 1).padStart(2, '0')}</span>
        <div role="progressbar" aria-label="Traffic story progress" aria-valuemin={1} aria-valuemax={STORY_SCENES} aria-valuenow={activeScene + 1}>
          <i style={{ transform: `scaleY(${(activeScene + 1) / STORY_SCENES})` }} />
        </div>
        <span>09</span>
      </div>

      <footer className="landing-footer">
        <span>TRAFFIC OPS</span><span>City, detection, and emergency visuals on this page are simulations; operational data is shown in the live system.</span>
      </footer>
    </main>
  )
}
