import { useEffect, useState } from 'react'
import './App.css'
import { api, type AppConfig, type Health, type RentalStatus } from './api'
import { authApi, SignIn, type User } from './auth/SignIn'
import { CompanionBox } from './CompanionBox'
import { Icon, Logo, type IconName } from './Icons'
import { InterviewScreen } from './interview/InterviewScreen'
import { InterviewerScreen } from './interviewer/InterviewerScreen'
import { HostedRentalBox, OrphanCheck, PcRentalBox, RentalHud } from './RentalHud'
import { Settings } from './Settings'
import { ModelsScreen } from './models/ModelsScreen'
import { PracticeScreen } from './practice/PracticeScreen'
import { ProfileScreen } from './profile/ProfileScreen'

const SCREENS = ['Profile', 'Practice', 'Mock interview', 'Progress', 'Interviewer', 'Models', 'Settings'] as const
type Screen = (typeof SCREENS)[number]

const PHASE: Partial<Record<Screen, string>> = {
  Progress: 'Your scores over time, skill by skill, will appear here soon. For now, each practice section shows how many answers you have passed.',
}

// A playful second half for each page title, set in wonky italic.
const TAIL: Partial<Record<Screen, string>> = { Profile: 'the story of you', Practice: 'out loud', 'Mock interview': 'the real thing, almost', Progress: 'one step at a time', Interviewer: 'who is asking' }

// The staged photograph that sits behind each page's title.
const ART: Partial<Record<Screen, string>> = { Profile: 'bg_profile', Practice: 'bg_practice', 'Mock interview': 'bg_interview' }

// Short labels so five tabs fit a 320 px screen.
const TAB: Record<Screen, { label: string; icon: IconName }> = {
  Practice: { label: 'Practice', icon: 'practice' },
  'Mock interview': { label: 'Interview', icon: 'interview' },
  Profile: { label: 'Profile', icon: 'profile' },
  Progress: { label: 'Progress', icon: 'progress' },
  Interviewer: { label: 'Interviewer', icon: 'profile' },
  Models: { label: 'Models', icon: 'models' },
  Settings: { label: 'Settings', icon: 'settings' },
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('Practice')
  const [health, setHealth] = useState<Health | null>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [status, setStatus] = useState<RentalStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [user, setUser] = useState<User | null | undefined>(undefined) // undefined = not checked yet

  // The hosted address has no settings or rental screens yet.
  const admin = !!user?.is_admin && !(health as { hosted?: boolean } | null)?.hosted
  // Interviewer (her face and voice) is the administrator's, on the site as well as on the PC.
  const screens = SCREENS.filter((s) => (s === 'Interviewer' ? !!user?.is_admin : admin || (s !== 'Models' && s !== 'Settings')))

  useEffect(() => {
    authApi.me().then(setUser).catch(() => setUser(null))
  }, [])

  // Settings and rentals belong to the administrator; nobody else asks for them.
  useEffect(() => {
    if (!admin) return
    let alive = true
    api.config().then((c) => alive && setConfig(c)).catch(() => {})
    return () => {
      alive = false
    }
  }, [admin])

  useEffect(() => {
    let alive = true
    const poll = () =>
      api
        .health()
        .then((h) => alive && (setHealth(h), setError(null)))
        .catch((e: Error) => alive && (setHealth(null), setError(e.message)))
    poll()
    const t = setInterval(poll, 5000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [user])

  // The HUD ticks once a second while anything is rented or starting, and relaxes otherwise.
  const live = !!status && (status.rental !== null || !['idle', 'done', 'failed', 'preempted'].includes(status.phase))
  useEffect(() => {
    if (!admin) return
    let alive = true
    const poll = () => api.status().then((s) => alive && setStatus(s)).catch(() => {})
    poll()
    const t = setInterval(poll, live ? 1000 : 4000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [live, admin])

  if (user === undefined) return null
  if (user === null) return <SignIn onUser={setUser} />

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div className="brand">
          <Logo />
          <h1 className="wordmark">MidSentence</h1>
        </div>
        <nav className="tabs" aria-label="Screens">
          {screens.map((s) => (
            <button
              key={s}
              className={s === screen ? 'tab active' : 'tab'}
              aria-current={s === screen ? 'page' : undefined}
              aria-label={s}
              onClick={() => setScreen(s)}
            >
              <Icon name={TAB[s].icon} />
              <span className="tab-label">{TAB[s].label}</span>
            </button>
          ))}
        </nav>
        <div className="account">
          {(health as { hosted?: boolean } | null)?.hosted && <CompanionBox />}
          {(health as { hosted?: boolean } | null)?.hosted ? <HostedRentalBox canDestroy={!!user?.is_admin} /> : admin && <PcRentalBox status={status} onStatus={setStatus} />}
          {!health && <span className="status-pill" role="status">Offline</span>}
          <span className="account-name">{user.name}</span>
          <button className="link" onClick={() => void authApi.logout().then(() => (setUser(null), setScreen('Practice')))}>
            Sign out
          </button>
        </div>
      </header>

      {admin && <RentalHud status={status} onStatus={setStatus} />}

      <main id="main" tabIndex={-1}>
        {ART[screen] && <img className="page-art" src={`/art/${ART[screen]}.jpg`} alt="" width={1344} height={576} onError={(e) => (e.currentTarget.hidden = true)} />}
        <h2 className="page-title">
          {screen}
          {TAIL[screen] && <em>{TAIL[screen]}</em>}
        </h2>
        {error && (
          <p className="error" role="alert" title={error}>
            We can't reach your coach right now. Check that MidSentence is running; this page keeps trying.
          </p>
        )}
        {admin && screen === 'Settings' && <Settings config={config} onSaved={setConfig} />}
        {screen === 'Practice' && <PracticeScreen onProfile={() => setScreen('Profile')} />}
        {screen === 'Profile' && <ProfileScreen />}
        {screen === 'Interviewer' && user?.is_admin && <InterviewerScreen />}
        {screen === 'Mock interview' && <InterviewScreen />}
        {admin && screen === 'Models' && <ModelsScreen config={config} onConfig={setConfig} status={status} onStatus={setStatus} />}
        {PHASE[screen] && (
          <div className="art-note">
            <img src="/art/progress.jpg" alt="" width={1024} height={768} />
            <p>{PHASE[screen]}</p>
          </div>
        )}
      </main>

      {admin && health && <OrphanCheck activeId={status?.rental?.instance_id ?? null} />}
    </div>
  )
}
