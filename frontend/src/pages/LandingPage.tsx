import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Command, Moon, RadioTower, Sun } from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import { HeroCityScene } from '../components/landing/HeroCityScene'
import { useTraffic } from '../context/TrafficContext'

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}

export function LandingPage() {
  const progress = useRef(0)
  const storyRef = useRef<HTMLElement | null>(null)
  const heroCopyRef = useRef<HTMLDivElement | null>(null)
  const chapterRefs = useRef<Array<HTMLElement | null>>([])
  const queueValueRef = useRef<HTMLSpanElement | null>(null)
  const adaptiveQueueRef = useRef<HTMLSpanElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const { theme, setTheme } = useTraffic()

  useEffect(() => {
    let frame = 0
    const update = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        const story = storyRef.current
        if (!story) return
        const storyTop = story.getBoundingClientRect().top + window.scrollY
        const scrollRange = Math.max(1, story.offsetHeight - window.innerHeight)
        const value = clamp01((window.scrollY - storyTop) / scrollRange)
        progress.current = value

        // Keep scroll work off React state: scene motion and copy fades only write refs/styles.
        const heroOpacity = 1 - clamp01((value - 0.06) / 0.05)
        if (heroCopyRef.current) {
          heroCopyRef.current.style.opacity = String(heroOpacity)
          heroCopyRef.current.style.visibility = heroOpacity > 0.01 ? 'visible' : 'hidden'
          heroCopyRef.current.style.pointerEvents = heroOpacity > 0.05 ? 'auto' : 'none'
        }

        chapterRefs.current.forEach((chapter) => {
          if (!chapter) return
          const start = Number(chapter.dataset.start)
          const end = Number(chapter.dataset.end)
          const fadeIn = clamp01((value - (start - 0.01)) / 0.02)
          const fadeOut = 1 - clamp01((value - (end - 0.02)) / 0.02)
          const opacity = Math.min(fadeIn, fadeOut)
          chapter.style.opacity = String(opacity)
          chapter.style.visibility = opacity > 0.01 ? 'visible' : 'hidden'
          chapter.style.pointerEvents = opacity > 0.05 ? 'auto' : 'none'
          chapter.style.transform = 'translate3d(0,' + (1 - opacity) * 12 + 'px,0)'
        })

        if (queueValueRef.current) {
          queueValueRef.current.textContent = value < 0.2 ? '18' : value < 0.25 ? '32' : '47'
        }
        if (adaptiveQueueRef.current) {
          adaptiveQueueRef.current.textContent = value < 0.61 ? '32' : value < 0.66 ? '18' : '9'
        }
      })
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  const navigationClass = 'landing-nav__links ' + (menuOpen ? '!fixed !inset-x-3 !top-[68px] !z-40 !flex !flex-col !items-stretch !gap-0 rounded-xl border border-app-line bg-app-panel p-2 shadow-panel' : '')
  const chapterRef = (index: number) => (node: HTMLElement | null) => { chapterRefs.current[index] = node }

  return (
    <main className="landing-page">
      <HeroCityScene progress={progress} />
      <header className="landing-nav">
        <Link to="/" className="landing-nav__brand" aria-label="Traffic Ops home">
          <span className="grid h-9 w-9 place-items-center rounded-xl border border-accent/30 bg-accent/10 text-accent"><Command size={17} /></span>
          <strong className="landing-nav__wordmark">TRAFFIC OPS</strong>
        </Link>
        <nav className={navigationClass} aria-label="Product navigation">
          <NavLink to="/dashboard" onClick={() => setMenuOpen(false)}>Overview</NavLink>
          <NavLink to="/map" onClick={() => setMenuOpen(false)}>Live Map</NavLink>
          <NavLink to="/simulation" onClick={() => setMenuOpen(false)}>Simulation</NavLink>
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
          <Link to="/dashboard" className="landing-primary landing-nav__launch hidden items-center gap-2 rounded-full px-4 py-2.5 text-[10px] font-bold transition hover:-translate-y-0.5 sm:inline-flex">Launch command center <ArrowRight size={13} /></Link>
        </div>
      </header>

      <section ref={storyRef} className="landing-story" aria-label="Scroll-driven traffic intelligence story">
        <div className="landing-story__viewport">
          <div ref={heroCopyRef} className="landing-hero-copy">
            <span className="landing-story-badge"><i />SIMULATED EXPERIENCE</span>
            <h1>TRAFFIC IS<br /><em>NOT STATIC.</em></h1>
            <p>Congestion builds when traffic demand changes faster than fixed signal timing can respond.</p>
            <Link to="/dashboard" className="landing-primary inline-flex min-h-12 items-center gap-3 rounded-full px-6 text-[11px] font-bold transition hover:-translate-y-0.5">ENTER TRAFFIC OPS <ArrowRight size={15} /></Link>
          </div>

          <div className="landing-story-chapters" aria-label="Traffic intelligence story">
            <article ref={chapterRef(0)} className="landing-story-chapter" data-start="0.10" data-end="0.18">
              <span className="landing-story-badge"><i />TRAFFIC PROBLEM · SIMULATION</span>
              <h2>TRAFFIC DOESN'T<br />WAIT FOR A PLAN.</h2>
              <p>Congestion builds when demand changes faster than fixed signal timing can respond.</p>
            </article>

            <article ref={chapterRef(1)} className="landing-story-chapter" data-start="0.18" data-end="0.30">
              <span className="landing-story-badge"><i />SIMULATION · QUEUE BUILDUP</span>
              <h2>WHEN TRAFFIC CHANGES,<br />FIXED TIMING BREAKS.</h2>
              <p>A fixed signal cycle cannot tell which approach needs more green time.</p>
              <div className="landing-story-queue"><span>QUEUE</span><strong ref={queueValueRef}>18</strong><small>vehicles · simulated</small></div>
            </article>

            <article ref={chapterRef(2)} className="landing-story-chapter" data-start="0.30" data-end="0.44">
              <span className="landing-story-badge"><i />SIMULATION · COMPUTER VISION</span>
              <h2>THE ROAD<br />BECOMES DATA.</h2>
              <p>Vehicle detection and tracking turn movement into a live traffic picture.</p>
              <span className="landing-story-overline">AI TRAFFIC ANALYSIS</span>
              <div className="landing-story-metrics">
                <div><span>Vehicles</span><strong>47</strong></div>
                <div><span>Density</span><strong className="is-warn">HIGH</strong></div>
                <div><span>Avg speed</span><strong>18 <small>km/h</small></strong></div>
                <div><span>Queue</span><strong>32</strong></div>
                <div><span>Wait</span><strong>41 <small>sec</small></strong></div>
              </div>
            </article>

            <article ref={chapterRef(3)} className="landing-story-chapter" data-start="0.44" data-end="0.57">
              <span className="landing-story-badge landing-story-badge--warning"><i />SIMULATION · POSSIBLE ANOMALY</span>
              <h2>WHEN SOMETHING CHANGES,<br />WE NOTICE.</h2>
              <p>A sudden speed drop stands out from the traffic stream.</p>
              <div className="landing-story-alert">
                <strong>ANOMALY DETECTED</strong>
                <span>POSSIBLE SUDDEN STOP</span>
                <small>CAR #27 <b>·</b> 4 km/h</small>
                <small>Intersection 01 · simulated event</small>
              </div>
            </article>

            <article ref={chapterRef(4)} className="landing-story-chapter" data-start="0.57" data-end="0.73">
              <span className="landing-story-badge"><i />SIMULATION · ADAPTIVE CONTROL</span>
              <h2>SIGNALS<br />SHOULD ADAPT.</h2>
              <p>Green time follows queue length and waiting demand, instead of a fixed cycle.</p>
              <div className="landing-story-directions">
                <span>N <b>7</b></span><span>S <b>3</b></span><span className="is-selected">E <b>21</b></span><span>W <b>5</b></span>
              </div>
              <div className="landing-story-decision">EAST GREEN EXTENDED <strong>+14 SEC</strong></div>
              <div className="landing-story-queue landing-story-queue--relief"><span>QUEUE</span><strong ref={adaptiveQueueRef}>32</strong><small>32 → 18 → 9 · simulated</small></div>
              <div className="landing-story-compare"><span>Fixed wait <b>41 sec</b></span><span>Adaptive wait <b>24 sec</b></span></div>
            </article>

            <article ref={chapterRef(5)} className="landing-story-chapter" data-start="0.73" data-end="0.90">
              <span className="landing-story-badge"><i />SIMULATION · EMERGENCY PRIORITY</span>
              <h2>EVERY SECOND<br />MATTERS.</h2>
              <p>An ambulance triggers a coordinated green corridor across three intersections.</p>
              <div className="landing-story-corridor">
                <strong>AMBULANCE DETECTED</strong>
                <div><i /><span /><i /><span /><i /></div>
                <small>Priority route calculated · simulated</small>
              </div>
              <div className="landing-story-status">GREEN CORRIDOR ACTIVE</div>
              <div className="landing-story-network-response">ONE CITY. ONE COORDINATED RESPONSE.</div>
            </article>

            <article ref={chapterRef(6)} className="landing-story-chapter" data-start="0.90" data-end="1.02">
              <span className="landing-story-badge"><i />CITY NETWORK · SIMULATION</span>
              <h2>FROM ONE SIGNAL<br />TO THE WHOLE NETWORK.</h2>
              <p>Individual traffic events become one city-level operational picture.</p>
              <div className="landing-story-layers">
                <div><strong>SEE</strong><span>Detection · Tracking · Video</span></div>
                <div><strong>UNDERSTAND</strong><span>Density · Speed · Queues · Anomalies</span></div>
                <div><strong>RESPOND</strong><span>Adaptive signals · Emergency priority</span></div>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="landing-end" aria-labelledby="landing-end-title">
        <div className="landing-end__content">
          <h2 id="landing-end-title">TRAFFIC OPS<br /><em>SEE. UNDERSTAND. RESPOND.</em></h2>
          <p>AI-powered urban traffic intelligence for safer, faster, more responsive roads.</p>
          <div className="landing-end__actions">
            <Link to="/dashboard" className="landing-primary inline-flex min-h-12 items-center gap-3 rounded-full px-6 text-[11px] font-bold transition hover:-translate-y-0.5">ENTER TRAFFIC OPS <ArrowRight size={15} /></Link>
            <Link to="/map" className="landing-secondary inline-flex min-h-12 items-center gap-3 rounded-full px-6 text-[11px] font-semibold transition">EXPLORE LIVE MAP <ArrowRight size={15} /></Link>
          </div>
        </div>
      </section>
      <footer className="landing-footer">
        <span>TRAFFIC OPS</span><span>Scroll visuals are simulated; operational data in the app is backend-sourced.</span>
      </footer>
    </main>
  )
}
