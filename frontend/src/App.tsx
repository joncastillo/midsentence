import { SavedScreen } from './progress/SavedScreen'
import { AssistScreen } from './assist/AssistScreen'
import { useEffect, useState, useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import './App.css'
import { api, type AppConfig, type Health, type RentalStatus } from './api'
import { authApi, SignIn, type User } from './auth/SignIn'
import { CompanionGuide } from './CompanionGuide'
import { CompanionBox } from './CompanionBox'
import { DEVICE_BUSY, GPU_BUSY, GPU_DRAWING, gpuBusyRented, useCompanion } from './interview/companion'
import { Icon, Logo, type IconName } from './Icons'
import { InterviewScreen } from './interview/InterviewScreen'
import { InterviewerScreen } from './interviewer/InterviewerScreen'
import { HostedRentalBox, OrphanCheck, PcRentalBox, RentalHud } from './RentalHud'
import { Settings } from './Settings'
import { currentTheme, toggleTheme } from './theme'
import { ModelsScreen } from './models/ModelsScreen'
import {LiveInterviews} from './practice/technical/Launch'
import { PracticeScreen } from './practice/PracticeScreen'
import { GENERIC_SECTIONS, onPractise } from './practice/practiseAgain'
import { SplatNeeds } from './splat/SplatNeeds'
import { ProfileScreen } from './profile/ProfileScreen'
import { JobsScreen } from './jobs/JobsScreen'
import { PracticeFor } from './jobs/PracticeFor'

const SCREENS = ['Profile', 'Jobs', 'Shortlisted', 'Interviewer', 'Practice', 'Custom', 'Live', 'Mock interview', 'Assist', 'Progress', 'Models', 'Settings'] as const
type Screen = (typeof SCREENS)[number]

// Short labels so five tabs fit a 320 px screen.
const TAB: Record<Screen, { label: string; short?: string; icon: IconName }> = {
  Practice: { label: 'Generic Questions', short: 'Generic', icon: 'practice' },
  Live: {label:'Live Interviews', short:'Live', icon:'interview'},
  Custom: { label: 'Bespoke Questions', short: 'Bespoke', icon: 'practice' },
  'Mock interview': { label: 'Interview', icon: 'interview' },
  Assist: { label: 'Assist', icon: 'captions' }, // listens to a live conversation, writes an answer to each question, keeps the transcript (user, 2026-12-14)
  Profile: { label: 'Profile', icon: 'profile' },
  Jobs: { label: 'Job Search', short:'Search', icon: 'spark' },
  Shortlisted: {label:'Shortlisted', short:'Shortlist', icon:'bookmark'}, // scan job sites and careers sites, applied jobs, each with its own job description (user, 2026-12-15)
  Progress: { label: 'Progress', icon: 'progress' },
  Interviewer: { label: 'Interviewer', short: 'Face', icon: 'profile' },
  Models: { label: 'Models', icon: 'models' },
  Settings: { label: 'Settings', icon: 'settings' },
}

export default function App() {
  const [practiceKey, setPracticeKey] = useState(0) // bumped when the job practised for changes: the screens below reload
  const [screen, setScreen] = useState<Screen>('Custom') // the app opens on Customized questions (user, 2026-12-12)
  // Practise this question (Progress): to the tab the question belongs to, which opens and starts it (practiseAgain.ts).
  useEffect(() => onPractise((w) => setScreen(GENERIC_SECTIONS.has(w.section) ? 'Practice' : 'Custom')), [])
  // Cards and panels arrive one after another on every tab (user, 2026-12-11): whatever is added to the page together is
  // given its turn in page order, before the browser starts the animations (App.css, `arrive`).
  useEffect(() => {
    const ONE = '.panel, .section-card, .home-title, .regen-wrap, .graph-row, .question, .saved-item, .pane-tabs, .pane-select, .face-pick, .project, .doc-field, .her-stage, .interview-actions, .saved-split, .saved-totals'
    const watch = new MutationObserver((changes) => {
      const fresh = new Set<HTMLElement>()
      for (const c of changes)
        for (const n of c.addedNodes)
          if (n instanceof HTMLElement && n.closest('main')) {
            if (n.matches(ONE)) fresh.add(n)
            n.querySelectorAll<HTMLElement>(ONE).forEach((e) => fresh.add(e))
          }
      if (fresh.size < 2) return
      // In page order; the progress panel keeps its place at the end.
      const inOrder = [...fresh]
        .filter((e) => !e.closest('.modal') && !e.matches('.home-progress'))
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      inOrder.forEach((e, i) => e.style.setProperty('--arrive', `${60 + Math.min(i, 12) * 110}ms`))
    })
    watch.observe(document.body, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [])
  // Each tab has its own picture behind it (index.css reads data-screen).
  useLayoutEffect(() => {
    document.documentElement.dataset.screen = screen
  }, [screen])
  const [health, setHealth] = useState<Health | null>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [status, setStatus] = useState<RentalStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [user, setUser] = useState<User | null | undefined>(undefined) // undefined = not checked yet
  const [theme, setTheme] = useState(currentTheme)
  const companion = useCompanion()

  // The hosted address has no settings or rental screens yet.
  const admin = !!user?.is_admin && !(health as { hosted?: boolean } | null)?.hosted
  // Interviewer (her face and voice) is the administrator's, on the site as well as on the PC.
  const screens = SCREENS.filter((s) => {
    if (s === 'Live') return !!(health as {hosted?:boolean}|null)?.hosted
    if (s === 'Assist') return !!user?.can_assist
    if (s === 'Interviewer') return !!user?.is_admin
    return admin || (s !== 'Models' && s !== 'Settings')
  })

  useEffect(() => {
    authApi
      .me()
      .then(setUser)
      .catch(() => setUser(null))
  }, [])

  // Settings and rentals belong to the administrator; nobody else asks for them.
  useEffect(() => {
    if (!admin) return
    let alive = true
    api
      .config()
      .then((c) => alive && setConfig(c))
      .catch(() => {})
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
    const poll = () =>
      api
        .status()
        .then((s) => alive && setStatus(s))
        .catch(() => {})
    poll()
    const t = setInterval(poll, live ? 1000 : 4000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [live, admin])

  if (user === undefined) return null
  if (user === null) return <SignIn onUser={setUser} />

  /** Changes the screen; the old one cross-fades into the new where the browser supports view transitions. */
  const go = (next: Screen) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
    if (next === screen) return
    if (doc.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(() => flushSync(() => setScreen(next)))
    else setScreen(next)
  }

  return (
    <>
      {(screen==='Jobs' || theme==='dark') && <SceneBackground scene={screen==='Jobs'?'fern-jobs':darkScenes[screen] ?? 'forest'}/>}
      <a className="skip"  href="#main">
        Skip to content
      </a>
      {/* The bar spans the window; its contents line up with the page below. */}
      <div className="topbar">
        <header className="app-header">
          <div className="brand">
            <Logo />
            <h1 className="wordmark"><span>MidSentence</span> <span className="current-page">Ã¢â‚¬â€œ {TAB[screen].label}</span></h1>
          </div>
          {/* The companions are a panel of their own, apart from the theme, the name and Sign out (user, 2026-12-13). */}
          <div className="account companion-bar">
            {/* One caption over everything in the panel, a GPU still setting up included (user, 2026-12-13). */}
            <span className="bar-caption-row">
              <span className="chip-caption bar-caption" aria-hidden="true">Companions / model servers</span>
              <CompanionGuide />
            </span>
            <div className="companion-row">
              {user?.is_admin && <SplatNeeds open={() => go('Interviewer')} />}
              {(health as { hosted?: boolean } | null)?.hosted ? <CompanionBox gpu={<HostedRentalBox canDestroy={!!user?.is_admin} />} /> : admin && <PcRentalBox status={status} onStatus={setStatus} />}
            </div>
          </div>
          <div className="account">
            {!health && (
              <span className="status-pill" role="status">
                Offline
              </span>
            )}
            <span className="account-name">{user.name}</span>
            <button className="link signout" aria-label="Sign out" title="Sign out" onClick={() => void authApi.logout().then(() => (setUser(null), setScreen('Custom')))}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l4-4-4-4M14 12H4" />
              </svg>
              <span>Sign out</span>
            </button>
            <button
              className="theme-switch"
              aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
              onClick={() => setTheme(toggleTheme())}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {theme === 'dark' ? (
                  <>
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                  </>
                ) : (
                  <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
                )}
              </svg>
            </button>
          </div>
        </header>
      </div>
      <div className="shell">
        {admin && <RentalHud status={status} onStatus={setStatus} />}

        <main id="main" tabIndex={-1}>
          {companion.face && companion.slow && (
            <p className="notice gpu-busy" role="alert">
              {companion.slowHere ? DEVICE_BUSY : companion.where === 'vast' ? gpuBusyRented(!!companion.duplex && companion.duplex.chosen !== 'none' && !companion.duplex.running && !/^failed/.test(companion.duplex.stage ?? ''), !!companion.duplex?.running) : companion.drawing ? GPU_DRAWING : GPU_BUSY}
            </p>
          )}
          {error && (
            <p className="error" role="alert" title={error}>
              We can't reach your coach right now. Check that MidSentence is running; this page keeps trying.
            </p>
          )}
          {admin && screen === 'Settings' && <Settings config={config} onSaved={setConfig} />}
          {(screen === 'Practice' || screen === 'Live' || screen === 'Custom' || screen === 'Progress' || screen === 'Mock interview') && <PracticeFor key={`pf-${screen}`} onChanged={() => setPracticeKey((k) => k + 1)} onJobs={() => setScreen('Shortlisted')} />}
          {screen === 'Practice' && <PracticeScreen key={`fixed-${practiceKey}`} kind="fixed" onProfile={() => setScreen('Profile')} />}
          {screen === 'Live' && <LiveInterviews key={practiceKey} jobs={()=>setScreen('Shortlisted')} />}
          {screen === 'Custom' && <PracticeScreen key={`generated-${practiceKey}`} kind="generated" onProfile={() => setScreen('Shortlisted')} />}
          {screen === 'Profile' && <ProfileScreen hosted={health ? !!(health as { hosted?: boolean }).hosted : undefined} />}
          {(screen === 'Jobs' || screen === 'Shortlisted') && <JobsScreen savedPage={screen==='Shortlisted'} openSaved={()=>setScreen('Shortlisted')} username={user.name} />}
          {screen === 'Assist' && user?.can_assist && <AssistScreen />}
          {screen === 'Progress' && <SavedScreen key={`saved-${practiceKey}`} />}
          {screen === 'Interviewer' && user?.is_admin && <InterviewerScreen />}
          {screen === 'Mock interview' && <InterviewScreen key={`iv-${practiceKey}`} />}
          {admin && screen === 'Models' && <ModelsScreen config={config} onConfig={setConfig} status={status} onStatus={setStatus} />}
        </main>

        {admin && health && <OrphanCheck activeId={status?.rental?.instance_id ?? null} />}
      </div>
      {/* The main tabs are a footer of their own, apart from the header (user, 2026-12-13); a bar at the foot on phones as before. */}
      <footer className="app-footer">
        <nav className="tabs" aria-label="Screens">
          {screens.map((s) => (
            <button key={s} className={s === screen ? 'tab active' : 'tab'} aria-current={s === screen ? 'page' : undefined} aria-label={TAB[s].label} onClick={() => go(s)}>
              <Icon name={TAB[s].icon} />
              <span className="tab-label">
                <span className="tab-long">{TAB[s].label}</span>
                <span className="tab-short">{TAB[s].short ?? TAB[s].label}</span>
              </span>
            </button>
          ))}
        </nav>
      </footer>
    </>
  )
}

const darkScenes:Partial<Record<Screen,string>>={
  Profile:'bg_profile_dark', Interviewer:'bg_interviewer_dark', Custom:'bg_custom_dark', Live:'bg_interview_dark',
  'Mock interview':'bg_interview_dark', Progress:'bg_progress_dark'
}

function SceneBackground({scene}:{scene:string}) {
  const poster='/art/'+scene+'.jpg'
  const [play,setPlay]=useState(false)
  useEffect(()=>{
    const motion=matchMedia('(prefers-reduced-motion: reduce)')
    const update=()=>setPlay(!motion.matches && !document.hidden)
    update()
    motion.addEventListener('change',update)
    document.addEventListener('visibilitychange',update)
    return ()=>{
      motion.removeEventListener('change',update)
      document.removeEventListener('visibilitychange',update)
    }
  },[])
  return <div className={scene==='fern-jobs'?'jobs-background':'forest-background'} aria-hidden="true"
    style={{backgroundImage:'url('+poster+')'}}>
    {play && <video key={scene} src={'/art/'+scene+'.mp4'} poster={poster} autoPlay muted loop playsInline disablePictureInPicture />}
  </div>
}
