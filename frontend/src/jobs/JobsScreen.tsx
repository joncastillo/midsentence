import { useEffect, useRef, useState } from 'react'
import { coachModel, practiceApi } from '../practice/practiceApi'
import { RESEARCH_PROMPT } from '../profile/ProfileScreen'
import { DEFAULT_SETTINGS, jobsApi, toJobRow, words, type Application, type ApplicationFull, type Company, type Job, type ScanState, type Settings } from './jobsApi'

/**
 * Jobs (user, 2026-12-15): scan job sites and employers' own careers sites on your companion, keep the matches, write a
 * cover letter or another document for one, and mark it applied. An applied job keeps its own job description, and
 * Bespoke Questions and Progress follow the job chosen to practise for.
 */
type View = 'matches' | 'applied' | 'companies'
const STATUS: [Job['status'] | 'all', string][] = [['new', 'New'], ['interested', 'Interested'], ['applied', 'Applied'], ['not_interested', 'Not interested'], ['all', 'All']]
const APP_STATUS: Application['status'][] = ['applied', 'interviewing', 'offer', 'rejected', 'withdrawn']
const fmt = (d: string) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '')

export function JobsScreen({ onPractise }: { onPractise: () => void }) {
  const [view, setView] = useState<View>('matches')
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [apps, setApps] = useState<Application[]>([])
  const [active, setActive] = useState(0)
  const [companies, setCompanies] = useState<Company[]>([])
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const load = async () => {
    try {
      const [j, a, c, s] = await Promise.all([jobsApi.jobs(), jobsApi.applications(), jobsApi.companies(), jobsApi.settings()])
      setJobs(j.jobs); setApps(a.applications); setActive(a.active); setCompanies(c.companies)
      if (s.settings) setSettings({ ...DEFAULT_SETTINGS, ...s.settings, sources: { ...DEFAULT_SETTINGS.sources, ...(s.settings.sources ?? {}) } })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  if (!jobs) return <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error ?? 'Loading your job search...'}</p>
  return (
    <div className="jobs-page">
      <ScanPanel settings={settings} setSettings={setSettings} companies={companies} jobs={jobs} onDone={(m) => (setNote(m), void load())} />
      {note && <p className="notice" role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="pane-tabs" role="tablist" aria-label="Job search">
        {([['matches', `Matches (${jobs.filter((j) => j.status === 'new' || j.status === 'interested').length})`], ['applied', `Applied (${apps.length})`], ['companies', `Companies (${companies.length})`]] as [View, string][]).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'pane-tab on' : 'pane-tab'} onClick={() => setView(v)}>{label}</button>
        ))}
      </div>
      {view === 'matches' && <Matches jobs={jobs} setJobs={setJobs} onApplied={() => void load()} onError={setError} />}
      {view === 'applied' && <Applied apps={apps} active={active} setApps={setApps} setActive={setActive} onPractise={onPractise} onError={setError} />}
      {view === 'companies' && <Companies companies={companies} onChange={() => void load()} onError={setError} />}
    </div>
  )
}

function ScanPanel({ settings, setSettings, companies, jobs, onDone }: { settings: Settings; setSettings: (s: Settings) => void; companies: Company[]; jobs: Job[]; onDone: (m: string) => void }) {
  const [profiles, setProfiles] = useState<string[] | null>(null)
  const [missing, setMissing] = useState<string | null>(null)
  const [why, setWhy] = useState<string | null>(null)
  const [scan, setScan] = useState<ScanState | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => {
    jobsApi.profiles().then((p) => (setProfiles(p.profiles), setMissing(p.missing))).catch((e: Error) => setWhy(e.message))
    return () => void (timer.current && clearTimeout(timer.current))
  }, [])
  const save = (s: Settings) => (setSettings(s), void jobsApi.saveSettings(s).catch(() => null))
  const finish = async (st: ScanState) => {
    const r = st.result
    if (!r) return
    for (let i = 0; i < r.jobs.length; i += 200) await jobsApi.saveJobs(r.jobs.slice(i, i + 200).map(toJobRow))
    for (let i = 0; i < r.companies.length; i += 500) await jobsApi.saveCompanies(r.companies.slice(i, i + 500))
    onDone(`Scan finished in ${Math.round(st.seconds / 60)} min: ${r.jobs.length} new matches kept. ${st.log.slice(-1)[0] ?? ''}`)
  }
  const poll = (id: string) => {
    timer.current = window.setTimeout(async () => {
      try {
        const st = await jobsApi.scanState(id)
        setScan(st)
        if (st.status === 'running') return poll(id)
        setBusy(false)
        if (st.status === 'done') await finish(st)
      } catch (e) {
        setBusy(false)
        setWhy((e as Error).message)
      }
    }, 3000)
  }
  const start = async () => {
    setBusy(true); setWhy(null)
    try {
      const course = await practiceApi.course()
      const st = await jobsApi.scan({
        ...settings, search: { places: settings.places, country: settings.country, remote_ok: settings.remote_ok, exclude: settings.exclude, exclude_employers: settings.exclude_employers, days: settings.days },
        companies, resume: course.profile.resume, known: jobs.map((j) => j.key), model: coachModel(),
      })
      setScan(st)
      poll(st.id)
    } catch (e) {
      setBusy(false)
      setWhy((e as Error).message)
    }
  }
  const addProfile = async () => {
    const name = window.prompt('Name for a new Chrome profile (letters, digits, spaces)')?.trim()
    if (!name) return
    try {
      const p = await jobsApi.addProfile(name)
      setProfiles(p.profiles)
      save({ ...settings, profile: name })
    } catch (e) {
      setWhy((e as Error).message)
    }
  }
  const signIn = async () => {
    try {
      setWhy((await jobsApi.signIn(settings.profile)).detail)
    } catch (e) {
      setWhy((e as Error).message)
    }
  }
  const list = (k: 'keywords' | 'places' | 'country' | 'exclude' | 'exclude_employers', label: string, hint: string) => (
    <label className="jobs-field">
      <span>{label}</span>
      <input defaultValue={settings[k].join(', ')} onBlur={(e) => save({ ...settings, [k]: words(e.target.value) })} placeholder={hint} />
    </label>
  )
  const num = (k: 'days' | 'sites_per_scan' | 'min_fit' | 'max_ai', label: string, min: number, max: number) => (
    <label className="jobs-field small">
      <span>{label}</span>
      <input type="number" min={min} max={max} defaultValue={settings[k]} onBlur={(e) => save({ ...settings, [k]: Math.max(min, Math.min(max, Number(e.target.value) || settings[k])) })} />
    </label>
  )
  return (
    <section className="panel jobs-scan" aria-label="Scan job sites">
      <div className="jobs-scan-row">
        <label className="jobs-field">
          <span>Chrome profile</span>
          <select value={settings.profile} onChange={(e) => save({ ...settings, profile: e.target.value })} disabled={!profiles}>
            {[...new Set([settings.profile, ...(profiles ?? [])])].map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <button onClick={() => void addProfile()} disabled={!profiles}>New profile</button>
        <button onClick={() => void signIn()} disabled={!profiles} title="Opens this profile in Chrome on your computer, with LinkedIn, SEEK and Google, to sign in once">Sign in</button>
        <button className="primary" onClick={() => void start()} disabled={busy}>{busy ? 'Scanning...' : 'Scan now'}</button>
        <button onClick={() => setOpen(!open)} aria-expanded={open}>Search settings</button>
      </div>
      {missing && <p className="notice">{missing}</p>}
      {why && <p className="muted" role="status">{why}</p>}
      {scan && (scan.status === 'running' || scan.status === 'failed') && (
        <div className="jobs-progress" role="status" aria-live="polite">
          {scan.status === 'running' && <span className="spinner" aria-hidden="true" />}
          <strong>{scan.status === 'failed' ? `Scan failed: ${scan.error}` : scan.step || 'Working'}</strong>
          <span className="muted">{Math.floor(scan.seconds / 60)}:{String(scan.seconds % 60).padStart(2, '0')}</span>
          {scan.log.length > 0 && <ul>{scan.log.slice(-6).map((l, i) => <li key={i}>{l}</li>)}</ul>}
        </div>
      )}
      {open && (
        <div className="jobs-settings">
          {list('keywords', 'Search words', 'software engineer, c++ developer')}
          {list('places', 'Where you work on site', 'sydney, nsw')}
          {list('country', 'Remote roles open to', 'australia, apac')}
          {list('exclude', 'Leave out titles with', 'devops, frontend')}
          {list('exclude_employers', 'Leave out employers', 'acme')}
          <label className="jobs-field"><span>SEEK area</span><input defaultValue={settings.seek_where} onBlur={(e) => save({ ...settings, seek_where: e.target.value })} /></label>
          <label className="jobs-field"><span>LinkedIn location</span><input defaultValue={settings.linkedin_where} onBlur={(e) => save({ ...settings, linkedin_where: e.target.value })} /></label>
          {num('days', 'Posted in the last (days)', 1, 30)}
          {num('sites_per_scan', 'Careers sites per scan', 0, 200)}
          {num('min_fit', 'Keep fit of at least', 0, 100)}
          {num('max_ai', 'Roles the model scores per scan', 0, 100)}
          <fieldset className="jobs-sources">
            <legend>Look in</legend>
            {([['feeds', 'Employers’ job feeds'], ['sites', 'Employers’ careers sites'], ['seek', 'SEEK'], ['linkedin', 'LinkedIn'], ['iworkfornsw', 'I Work for NSW'], ['apsjobs', 'APSJobs']] as [keyof Settings['sources'], string][]).map(([k, label]) => (
              <label key={k}><input type="checkbox" checked={settings.sources[k]} onChange={(e) => save({ ...settings, sources: { ...settings.sources, [k]: e.target.checked } })} /> {label}</label>
            ))}
            <label><input type="checkbox" checked={settings.remote_ok} onChange={(e) => save({ ...settings, remote_ok: e.target.checked })} /> Remote roles</label>
            <label><input type="checkbox" checked={!settings.headless} onChange={(e) => save({ ...settings, headless: !e.target.checked })} /> Show Chrome while scanning</label>
          </fieldset>
        </div>
      )}
    </section>
  )
}

function Matches({ jobs, setJobs, onApplied, onError }: { jobs: Job[]; setJobs: (j: Job[]) => void; onApplied: () => void; onError: (e: string) => void }) {
  const [status, setStatus] = useState<Job['status'] | 'all'>('new')
  const [openId, setOpenId] = useState<number | null>(null)
  const [writing, setWriting] = useState<number | null>(null)
  const shown = jobs.filter((j) => status === 'all' || j.status === status).sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1) || b.found.localeCompare(a.found))
  const change = async (j: Job, c: Partial<Pick<Job, 'status' | 'notes' | 'cover_letter'>>) => {
    try {
      const { job } = await jobsApi.setJob(j.id, c)
      setJobs(jobs.map((x) => (x.id === j.id ? job : x)))
    } catch (e) {
      onError((e as Error).message)
    }
  }
  const letter = async (j: Job) => {
    setWriting(j.id)
    try {
      const r = await jobsApi.write('jobs', j.id, 'cover_letter', '', coachModel())
      setJobs(jobs.map((x) => (x.id === j.id ? { ...x, cover_letter: r.text, cover_letter_at: new Date().toISOString() } : x)))
      setOpenId(j.id)
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setWriting(null)
    }
  }
  const apply = async (j: Job) => {
    try {
      await jobsApi.apply({ job_id: j.id })
      onApplied()
    } catch (e) {
      onError((e as Error).message)
    }
  }
  return (
    <div className="jobs-list">
      <div className="controls">
        {STATUS.map(([k, label]) => <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(k)}>{label}</button>)}
      </div>
      {!shown.length && <p className="empty muted">{jobs.length ? 'No roles with this status.' : 'No matches yet. Press Scan now: your companion reads the job sites and careers sites, and keeps the roles that fit your resume.'}</p>}
      {shown.map((j) => (
        <article key={j.id} className={`job-card st-${j.status}`}>
          <div className={`job-fit ${j.fit === null ? 'none' : j.fit >= 80 ? 'hi' : j.fit >= 65 ? 'mid' : 'lo'}`} title={j.fit === null ? `Not scored by a model (pre-score ${j.pre_score ?? '?'})` : 'Fit to your resume'}>
            {j.fit ?? '–'}<small>{j.fit === null ? 'not scored' : 'fit'}</small>
          </div>
          <div className="job-main">
            <h3>{j.url ? <a href={j.url} target="_blank" rel="noopener noreferrer">{j.title}</a> : j.title}</h3>
            <div className="job-meta">
              <strong>{j.company}</strong>
              {j.location && <span>{j.location}</span>}
              {j.employment_type === 'contract' && <span className="job-tag warn">Contract</span>}
              {j.direct ? <span className="job-tag" title="Found on the employer's own careers site or job feed, not a job board">Direct from employer</span> : null}
              {j.posted ? <span>Posted {fmt(j.posted)}</span> : <span className="job-tag warn" title="The site does not say when it was posted">Posting date unknown</span>}
              {j.salary && <span>{j.salary}</span>}
              <span className="muted">via {j.source}</span>
            </div>
            {j.fit_reason && <p className="job-why">{j.fit_reason}</p>}
            {openId === j.id && (
              <div className="job-more">
                {j.description && <details><summary>Job description</summary><p>{j.description}</p></details>}
                <label className="jobs-field"><span>Notes</span><textarea defaultValue={j.notes} rows={2} onBlur={(e) => e.target.value !== j.notes && void change(j, { notes: e.target.value })} /></label>
                {j.cover_letter && (
                  <div className="job-letter">
                    <pre>{j.cover_letter}</pre>
                    <button onClick={() => void navigator.clipboard.writeText(j.cover_letter).catch(() => null)}>Copy</button>
                    <span className="muted"> Draft only: check it before you send.</span>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="job-side">
            <button onClick={() => setOpenId(openId === j.id ? null : j.id)} aria-expanded={openId === j.id}>{openId === j.id ? 'Less' : 'More'}</button>
            <button onClick={() => void letter(j)} disabled={writing !== null}>{writing === j.id ? 'Writing...' : j.cover_letter ? 'New cover letter' : 'Cover letter'}</button>
            {j.status !== 'applied' && <button className="primary" onClick={() => void apply(j)}>I've applied</button>}
            {j.status === 'new' && <button onClick={() => void change(j, { status: 'interested' })}>Interested</button>}
            {j.status !== 'not_interested' && j.status !== 'applied' && <button onClick={() => void change(j, { status: 'not_interested' })}>Not interested</button>}
          </div>
        </article>
      ))}
    </div>
  )
}

function Applied({ apps, active, setApps, setActive, onPractise, onError }: { apps: Application[]; active: number; setApps: (a: Application[]) => void; setActive: (n: number) => void; onPractise: () => void; onError: (e: string) => void }) {
  const [openId, setOpenId] = useState<number | null>(null)
  const [full, setFull] = useState<ApplicationFull | null>(null)
  const [ask, setAsk] = useState('')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    if (openId === null) return setFull(null)
    jobsApi.application(openId).then((r) => setFull(r.application)).catch((e: Error) => onError(e.message))
  }, [openId])
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    try {
      await f()
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const practise = (id: number) => run(async () => {
    const r = await jobsApi.practise(id)
    setActive(r.active); setApps(r.applications)
    onPractise()
  })
  const reload = async (id: number) => setFull((await jobsApi.application(id)).application)
  const add = (form: HTMLFormElement) => run(async () => {
    const d = new FormData(form)
    const r = await jobsApi.apply({ company: String(d.get('company') ?? ''), title: String(d.get('title') ?? ''), url: String(d.get('url') ?? ''), job_description: String(d.get('jd') ?? '') })
    setApps(r.applications); setAdding(false); setOpenId(r.id)
  })
  return (
    <div className="jobs-list">
      <p className="muted">Each job keeps its own job description and additional context (the research on its interview). <strong>Practise for this job</strong> makes Bespoke Questions, Progress, the coach and the interviewer follow it; your resume, stories and projects are shared by every job.</p>
      <div className="controls">
        <button onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : 'Add a job by hand'}</button>
        {active !== 0 && <button onClick={() => void practise(0)} disabled={busy}>Practise for my earlier job description</button>}
      </div>
      {adding && (
        <form className="panel jobs-settings" onSubmit={(e) => (e.preventDefault(), void add(e.currentTarget))}>
          <label className="jobs-field"><span>Company</span><input name="company" required /></label>
          <label className="jobs-field"><span>Role</span><input name="title" required /></label>
          <label className="jobs-field"><span>Link</span><input name="url" type="url" /></label>
          <label className="jobs-field wide"><span>Job description</span><textarea name="jd" rows={6} /></label>
          <button className="primary" disabled={busy}>Add</button>
        </form>
      )}
      {!apps.length && !adding && <p className="empty muted">Nothing applied for yet. Press I've applied on a match, or add a job by hand.</p>}
      {apps.map((a) => (
        <article key={a.id} className={`job-card${a.id === active ? ' practising' : ''}`}>
          <div className="job-main">
            <h3>{a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer">{a.title}</a> : a.title}</h3>
            <div className="job-meta">
              <strong>{a.company}</strong>
              <span>Applied {fmt(a.applied_at)}</span>
              {a.id === active && <span className="job-tag">Practising for this job</span>}
              {!a.jd_chars && <span className="job-tag warn">No job description yet</span>}
              {a.context_chars ? <span className="job-tag">Research added</span> : <span className="job-tag warn">No research yet</span>}
            </div>
            {openId === a.id && full && (
              <div className="job-more">
                <label className="jobs-field wide"><span>Job description</span><textarea rows={8} defaultValue={full.job_description} key={full.job_description.length} onBlur={(e) => e.target.value !== full.job_description && void run(async () => { setApps((await jobsApi.setApplication(a.id, { job_description: e.target.value })).applications); await reload(a.id) })} /></label>
                <Research a={a} full={full} busy={busy} run={run} reload={() => reload(a.id)} setApps={setApps} />
                <label className="jobs-field wide"><span>Notes</span><textarea rows={2} defaultValue={a.notes} onBlur={(e) => e.target.value !== a.notes && void run(async () => setApps((await jobsApi.setApplication(a.id, { notes: e.target.value })).applications))} /></label>
                {full.cover_letter && <div className="job-letter"><strong>Cover letter</strong><pre>{full.cover_letter}</pre><button onClick={() => void navigator.clipboard.writeText(full.cover_letter).catch(() => null)}>Copy</button></div>}
                {(JSON.parse(full.documents_json || '[]') as { name: string; text: string }[]).map((d, i) => (
                  <div key={i} className="job-letter"><strong>{d.name}</strong><pre>{d.text}</pre><button onClick={() => void navigator.clipboard.writeText(d.text).catch(() => null)}>Copy</button></div>
                ))}
                <div className="controls">
                  <button onClick={() => void run(async () => (await jobsApi.write('applications', a.id, 'cover_letter', '', coachModel()), await reload(a.id)))} disabled={busy}>{full.cover_letter ? 'New cover letter' : 'Cover letter'}</button>
                  <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Other document, e.g. answers to the selection criteria" aria-label="Which document to write" />
                  <button onClick={() => void run(async () => (await jobsApi.write('applications', a.id, 'document', ask, coachModel()), setAsk(''), await reload(a.id)))} disabled={busy || !ask.trim()}>Write it</button>
                </div>
              </div>
            )}
          </div>
          <div className="job-side">
            <button onClick={() => setOpenId(openId === a.id ? null : a.id)} aria-expanded={openId === a.id}>{openId === a.id ? 'Less' : 'Open'}</button>
            {a.id !== active && <button className="primary" onClick={() => void practise(a.id)} disabled={busy}>Practise for this job</button>}
            <select value={a.status} onChange={(e) => void run(async () => setApps((await jobsApi.setApplication(a.id, { status: e.target.value })).applications))} aria-label="Where it is">
              {APP_STATUS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>
            <button className="danger" onClick={() => window.confirm(`Remove ${a.title} at ${a.company}? Its questions and practice answers stay in your history but this job goes.`) && void run(async () => { const r = await jobsApi.removeApplication(a.id); setApps(r.applications); setActive(r.active) })}>Remove</button>
          </div>
        </article>
      ))}
    </div>
  )
}

/** The job's additional context: research on its interview (process, questions candidates report, advice), made with AI
 *  from Glassdoor, Reddit and the like (the request below, run in Claude with a signed-in browser), uploaded as a PDF that
 *  stays here for download, or typed. */
function Research({ a, full, busy, run, reload, setApps }: { a: Application; full: ApplicationFull; busy: boolean; run: (f: () => Promise<void>) => Promise<void>; reload: () => Promise<void>; setApps: (x: Application[]) => void }) {
  const ask = RESEARCH_PROMPT.replace('[COMPANY]', a.company).replace('[JOB TITLE]', a.title).replace(' in [COUNTRY OR CITY]', '')
  const upload = (kind: 'context' | 'job_description', f: File | undefined) => f && void run(async () => (await jobsApi.upload(a.id, kind, f), await reload()))
  return (
    <div className="job-research">
      <div className="controls">
        <label className="upload-button">Upload job description<input className="visually-hidden" type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => (upload('job_description', e.target.files?.[0]), (e.target.value = ''))} disabled={busy} /></label>
        <label className="upload-button">Upload research PDF<input className="visually-hidden" type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => (upload('context', e.target.files?.[0]), (e.target.value = ''))} disabled={busy} /></label>
        {a.context_file && <a href={jobsApi.fileUrl(a.id, 'context')} download>Download {a.context_file}</a>}
      </div>
      <details>
        <summary>How to make the research PDF</summary>
        <p className="muted">Paste this into Claude (desktop app, with your browser signed in to Glassdoor and Reddit), then upload the PDF it saves.</p>
        <pre className="context-prompt">{ask}</pre>
        <button onClick={() => void navigator.clipboard.writeText(ask).catch(() => null)}>Copy the request</button>
      </details>
      <label className="jobs-field wide"><span>Additional context (research on this interview)</span>
        <textarea rows={8} defaultValue={full.context} key={full.context.length} onBlur={(e) => e.target.value !== full.context && void run(async () => { setApps((await jobsApi.setApplication(a.id, { context: e.target.value })).applications); await reload() })}
          placeholder="Interview stages, questions candidates were asked, what interviewers value, facts about the company" />
      </label>
    </div>
  )
}

function Companies({ companies, onChange, onError }: { companies: Company[]; onChange: () => void; onError: (e: string) => void }) {
  const [q, setQ] = useState('')
  const [text, setText] = useState('')
  const add = async () => {
    const rows = text.split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((r) => r[0])
    try {
      await jobsApi.saveCompanies(rows.map(([name, url]) => ({ name, careers_url: url ?? '' })))
      setText('')
      onChange()
    } catch (e) {
      onError((e as Error).message)
    }
  }
  const shown = companies.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase())).slice(0, 300)
  return (
    <div className="jobs-list">
      <section className="panel jobs-settings">
        <label className="jobs-field wide">
          <span>Add employers, one a line: name, careers page address. The scan finds their job feed, or learns their careers site once.</span>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Atlassian, https://www.atlassian.com/company/careers/all-jobs\nTransport for NSW, https://jobs.transport.nsw.gov.au/'} />
        </label>
        <button className="primary" onClick={() => void add()} disabled={!text.trim()}>Add</button>
      </section>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your companies" aria-label="Search your companies" />
      {!companies.length && <p className="empty muted">No companies yet. Add the employers you want watched; job boards are scanned either way.</p>}
      <ul className="jobs-companies">
        {shown.map((c) => (
          <li key={c.id}>
            <strong>{c.name}</strong>
            <span className="muted">{c.ats ? `job feed: ${c.ats}` : c.site_how ? 'careers site recipe' : c.careers_url ? 'careers site' : 'no careers page yet'}</span>
            <span className="muted">{c.last_checked || c.site_checked ? `checked ${fmt(c.last_checked > c.site_checked ? c.last_checked : c.site_checked)}` : 'not checked yet'}</span>
            {c.careers_url && <a href={c.careers_url} target="_blank" rel="noopener noreferrer">Careers</a>}
            <button className="danger" onClick={() => void jobsApi.removeCompany(c.id).then(onChange, (e: Error) => onError(e.message))}>Remove</button>
          </li>
        ))}
      </ul>
    </div>
  )
}
