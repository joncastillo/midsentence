import { useEffect, useState } from 'react'
import './App.css'
import { api, type AppConfig, type Health, type RentalStatus } from './api'
import { InterviewScreen } from './interview/InterviewScreen'
import { OrphanCheck, RentalHud } from './RentalHud'
import { Settings } from './Settings'
import { VastScreen } from './vast/VastScreen'

const SCREENS = ['Prepare', 'Vast', 'Interview', 'Review', 'Progress', 'Settings'] as const
type Screen = (typeof SCREENS)[number]

const PHASE: Partial<Record<Screen, string>> = {
  Prepare: 'Resume, job description and interview brief. Arrives in phase 4.',
  Review: 'Synced playback, transcript and feedback. Arrives in phase 8.',
  Progress: 'Skill trends across sessions. Arrives in phase 5.',
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('Vast')
  const [health, setHealth] = useState<Health | null>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [status, setStatus] = useState<RentalStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const poll = () =>
      api
        .health()
        .then((h) => alive && (setHealth(h), setError(null)))
        .catch((e: Error) => alive && (setHealth(null), setError(e.message)))
    poll()
    const t = setInterval(poll, 5000)
    api.config().then((c) => alive && setConfig(c)).catch(() => {})
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  // The HUD ticks once a second while anything is rented or starting, and relaxes otherwise.
  const live = !!status && (status.rental !== null || !['idle', 'done', 'failed', 'preempted'].includes(status.phase))
  useEffect(() => {
    let alive = true
    const poll = () => api.status().then((s) => alive && setStatus(s)).catch(() => {})
    poll()
    const t = setInterval(poll, live ? 1000 : 4000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [live])

  return (
    <div className="shell">
      <header>
        <h1>Midsentence</h1>
        <nav aria-label="Screens">
          {SCREENS.map((s) => (
            <button key={s} className={s === screen ? 'active' : ''} aria-current={s === screen} onClick={() => setScreen(s)}>
              {s}
            </button>
          ))}
        </nav>
        <div className={`status ${health ? 'ok' : 'down'}`} role="status">
          {health ? `Backend v${health.version}${health.vast_dry_run ? ' · dry run' : ''}` : 'Backend unreachable'}
        </div>
      </header>

      <RentalHud status={status} onStatus={setStatus} />

      <main>
        <h2>{screen === 'Vast' ? 'Vast rental' : screen}</h2>
        {error && <p className="error">{error}</p>}
        {screen === 'Settings' && <Settings config={config} onSaved={setConfig} />}
        {screen === 'Interview' && <InterviewScreen />}
        {screen === 'Vast' && <VastScreen status={status} onStatus={setStatus} />}
        {PHASE[screen] && <p className="muted">{PHASE[screen]}</p>}
      </main>

      {health && <OrphanCheck activeId={status?.rental?.instance_id ?? null} />}
    </div>
  )
}
