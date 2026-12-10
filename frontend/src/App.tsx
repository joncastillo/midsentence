import { useEffect, useState } from 'react'
import './App.css'
import { api, type AppConfig, type Health } from './api'

const SCREENS = ['Prepare', 'Vast', 'Interview', 'Review', 'Progress', 'Settings'] as const
type Screen = (typeof SCREENS)[number]

const PHASE: Record<Screen, string> = {
  Prepare: 'Resume, job description and interview brief. Arrives in phase 4.',
  Vast: 'Offer graph, rental status and cost controls. Arrives in phase 2.',
  Interview: 'The live call with the interviewer. Arrives in phases 3, 4 and 7.',
  Review: 'Synced playback, transcript and feedback. Arrives in phase 8.',
  Progress: 'Skill trends across sessions. Arrives in phase 5.',
  Settings: '',
}

function Settings({ config }: { config: AppConfig | null }) {
  if (!config) return <p className="muted">Loading configuration…</p>
  return (
    <div className="settings">
      <p className="muted">
        Read-only for now. Values come from <code>config/default.yaml</code> merged with{' '}
        <code>config/local.yaml</code>.
      </p>
      {Object.entries(config).map(([section, values]) => (
        <section key={section} className="panel">
          <h3>{section}</h3>
          <dl>
            {Object.entries(values).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{Array.isArray(v) ? v.join(', ') || '—' : String(v)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('Prepare')
  const [health, setHealth] = useState<Health | null>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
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
          {health ? `Backend v${health.version} · schema ${health.schema_version}` : 'Backend unreachable'}
        </div>
      </header>

      <main>
        <h2>{screen}</h2>
        {error && <p className="error">{error}</p>}
        {health && !health.secrets_present.vast_api_key && (
          <p className="notice">
            No Vast API key found. Copy <code>.env.example</code> to <code>.env</code> and set <code>VAST_API_KEY</code> before
            phase 2.
          </p>
        )}
        {screen === 'Settings' ? <Settings config={config} /> : <p className="muted">{PHASE[screen]}</p>}
      </main>
    </div>
  )
}
