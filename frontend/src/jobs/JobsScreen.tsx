import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useCompanion } from '../interview/companion'
import { coachModel, practiceApi } from '../practice/practiceApi'
import { RESEARCH_PROMPT } from '../profile/ProfileScreen'
import { DEFAULT_SETTINGS, jobsApi, NO_FILTERS, salaryCeiling, toJobRow, words, type MatchFilters, type Application, type ApplicationFull, type Company, type Job, type ScanState, type Settings } from './jobsApi'

/**
 * Jobs (user, 2026-12-15): scan job sites and employers' own careers sites on your companion, keep the matches, write a
 * cover letter or another document for one, and mark it applied. An applied job keeps its own job description, and
 * Bespoke Questions and Progress follow the job chosen to practise for.
 */
/** The places a role may be on site in come from the one search area (user, 2026-12-15: one place to type). */
const placesOf = (s: Settings) => {
  const w = (s.area ?? '').toLowerCase().split(/[\s,]+/).filter((x) => x && x !== 'all')
  return w.length ? [...new Set([...w, ...(w.includes('nsw') ? ['new south wales'] : [])])] : s.places
}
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
      <div className="jobs-stats">
        {([['New matches', jobs.filter((j) => j.status === 'new').length], ['Interested', jobs.filter((j) => j.status === 'interested').length], ['Applied', apps.length], ['Best fit', Math.max(0, ...jobs.filter((j) => j.status === 'new' || j.status === 'interested').map((j) => j.fit ?? 0)) || '–'], ['Employers watched', companies.length]] as [string, number | string][]).map(([k, v]) => (
          <div key={k} className="jobs-stat"><strong>{v}</strong><span>{k}</span></div>
        ))}
      </div>
      {note && <p className="notice" role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="pane-tabs" role="tablist" aria-label="Job search">
        {([['matches', `Matches (${jobs.filter((j) => j.status === 'new' || j.status === 'interested').length})`], ['applied', `Applied (${apps.length})`], ['companies', `Companies (${companies.length})`]] as [View, string][]).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'pane-tab on' : 'pane-tab'} onClick={() => setView(v)}>{label}</button>
        ))}
      </div>
      {view === 'matches' && <Matches jobs={jobs} setJobs={setJobs} onApplied={() => void load()} onError={setError} />}
      {view === 'applied' && <Applied apps={apps} active={active} setApps={setApps} setActive={setActive} onPractise={onPractise} onError={setError} />}
      {view === 'companies' && <Companies companies={companies} jobs={jobs} onChange={() => void load()} onError={setError} />}
    </div>
  )
}

function ScanPanel({ settings, setSettings, companies, jobs, onDone }: { settings: Settings; setSettings: (s: Settings) => void; companies: Company[]; jobs: Job[]; onDone: (m: string) => void }) {
  const [profiles, setProfiles] = useState<string[] | null>(null)
  const [mine, setMine] = useState<{ dir: string; name: string; email: string; claude?: boolean }[]>([])
  const [missing, setMissing] = useState<string | null>(null)
  const [why, setWhy] = useState<string | null>(null)
  const [scan, setScan] = useState<ScanState | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | null>(null)
  const link = useCompanion()
  const ready = link.found && link.where !== 'vast'
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  useEffect(() => {
    // Asked again whenever a companion becomes available: a list asked for before it was connected stayed empty
    if (!ready) return
    jobsApi.profiles().then((p) => (setProfiles(p.profiles), setMissing(p.missing), setMine(p.chrome_profiles ?? []), setWhy(null))).catch((e: Error) => setWhy(e.message))
    // The scan runs on the companion whether or not this page is open: pick it up again (or store what it found while away)
    jobsApi.latestScan().then(async ({ scan: st }) => {
      if (!st) return
      if (st.status === 'running') {
        setBusy(true); setScan(st); poll(st.id)
      } else if (st.status === 'done' && localStorage.getItem('ms.scan.stored') !== st.id) {
        localStorage.setItem('ms.scan.stored', st.id)
        await finish(st)
      }
    }).catch(() => null)
  }, [ready])
  const save = (s: Settings) => (setSettings(s), void jobsApi.saveSettings(s).catch(() => null))
  const finish = async (st: ScanState) => {
    const r = st.result
    if (!r) return
    for (let i = 0; i < r.jobs.length; i += 200) await jobsApi.saveJobs(r.jobs.slice(i, i + 200).map(toJobRow))
    for (let i = 0; i < r.companies.length; i += 500) await jobsApi.saveCompanies(r.companies.slice(i, i + 500))
    const pr = r.progress
    if (pr) await jobsApi.saveProgress(pr.done, pr.read).catch(() => null)
    const lately = pr && pr.skipped > 0 ? ` ${pr.skipped} searches were left alone: read in the last ${settings.reread_days ?? 3} days.` : ''
    const paused = pr && pr.remaining > 0 ? ` Paused with ${pr.remaining} of ${pr.total} searches and sites still to read: press Scan now to carry on.` : pr && pr.total > 0 ? ' Every search and site has been read: the next scan starts a new round.' : ''
    onDone(`Scan finished in ${Math.round(st.seconds / 60)} min: ${r.jobs.length} new matches kept.${lately}${paused}`)
  }
  const poll = (id: string, misses = 0) => {
    timer.current = window.setTimeout(async () => {
      try {
        const st = await jobsApi.scanState(id)
        setScan(st)
        if (st.status === 'running') return poll(id)
        setBusy(false)
        if (st.status === 'done' && localStorage.getItem('ms.scan.stored') !== st.id) {
          localStorage.setItem('ms.scan.stored', st.id)
          await finish(st)
        }
      } catch (e) {
        // One missed answer (a busy tunnel) does not end the watching: the scan goes on in the companion
        if (misses < 20) return poll(id, misses + 1)
        setBusy(false)
        setWhy((e as Error).message)
      }
    }, 3000)
  }
  const start = async () => {
    setBusy(true); setWhy(null)
    try {
      const course = await practiceApi.course()
      const prog = await jobsApi.progress().catch(() => ({ done: [] as string[], read: {} as Record<string, string> }))
      const st = await jobsApi.scan({
        ...settings, done: prog.done, read: prog.read, reread_days: settings.reread_days ?? 3, companies_per_scan: settings.companies_per_scan ?? 150, feed_days: settings.feed_days ?? 30, pause_items: settings.pause_items ?? 12, pause_minutes: settings.pause_minutes ?? 20, search: { places: placesOf(settings), country: settings.country, remote_ok: settings.remote_ok, exclude: settings.exclude, exclude_employers: settings.exclude_employers, days: settings.days },
        companies, resume: course.profile.resume, known: jobs.map((j) => j.key), model: coachModel(),
      })
      setScan(st)
      poll(st.id)
    } catch (e) {
      setBusy(false)
      setWhy((e as Error).message)
    }
  }
  const stopScan = async () => {
    if (!scan) return
    try {
      setScan(await jobsApi.stopScan(scan.id))
    } catch (e) {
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
  const dflt: Partial<Record<string, number>> = { pause_items: 12, pause_minutes: 20, keep_days: 14, reread_days: 3, companies_per_scan: 150, feed_days: 30 }
  const num = (k: 'days' | 'sites_per_scan' | 'min_fit' | 'max_ai' | 'keep_days' | 'pause_items' | 'pause_minutes' | 'reread_days' | 'companies_per_scan' | 'feed_days', label: string, min: number, max: number, hint = '') => (
    <label className="jobs-field small" title={hint || undefined}>
      <span>{label}</span>
      <input type="number" min={min} max={max} defaultValue={settings[k] ?? dflt[k] ?? 14} onBlur={(e) => save({ ...settings, [k]: Math.max(min, Math.min(max, e.target.value === '' ? (dflt[k] ?? 14) : Number(e.target.value))) })} />
    </label>
  )
  return (
    <section className="panel jobs-scan" aria-label="Scan job sites">
      <div className="jobs-scan-row">
        <label className="jobs-field">
          <span>Chrome profile</span>
          <select
            value={settings.my_chrome && settings.my_chrome_profile ? `chrome:${settings.my_chrome_profile}` : `own:${settings.profile}`}
            onChange={(e) => {
              const [kind, ...rest] = e.target.value.split(':')
              const name = rest.join(':')
              save(kind === 'chrome' ? { ...settings, my_chrome: true, my_chrome_profile: name } : { ...settings, profile: name, my_chrome_profile: '' })
            }}
            disabled={!profiles}
          >
            <optgroup label="MidSentence's own (Playwright)">
              {[...new Set([settings.profile, ...(profiles ?? [])])].map((p) => <option key={p} value={`own:${p}`}>{p}</option>)}
            </optgroup>
            <optgroup label="Your Chrome profiles (Claude in Chrome)">
              {mine.map((p) => <option key={p.dir} value={`chrome:${p.dir}`} disabled={p.claude === false}>{p.name}{p.email ? ` (${p.email})` : ''} · {p.dir}{p.claude === false ? ' · no Claude extension' : ''}</option>)}
              {!mine.length && <option disabled>{ready ? 'None found: restart your companion' : 'Connect your companion to list them'}</option>}
            </optgroup>
          </select>
        </label>
        <button onClick={() => void addProfile()} disabled={!profiles || !ready}>New profile</button>
        <button onClick={() => void signIn()} disabled={!profiles || !ready} title="Opens this profile in Chrome on your computer, with LinkedIn, SEEK and Google, to sign in once">Sign in</button>
        <button className="primary" onClick={() => void start()} disabled={busy || !ready}>{busy ? 'Scanning...' : 'Scan now'}</button>
        {busy && <button onClick={() => void stopScan()} disabled={scan?.step === 'Stopping'}>{scan?.step === 'Stopping' ? 'Stopping...' : 'Stop scanning'}</button>}
        <button onClick={() => setOpen(!open)} aria-expanded={open}>Search settings</button>
      </div>
      {!ready && <p className="notice" role="status">Scanning needs a companion running on your computer: it reads the job sites in Chrome there. Start it (<code>make companion</code>, or <code>make text</code> for Claude Code only), then press Connect companion in the header. {link.where === 'vast' ? 'The connected companion is a rented GPU, which never scans.' : ''}</p>}
      {missing && <p className="notice">{missing}</p>}
      {why && <p className="muted" role="status">{why}</p>}
      {scan && (scan.status === 'running' || scan.status === 'failed' || scan.status === 'stopped') && (
        <div className="jobs-progress" role="status" aria-live="polite">
          {scan.status === 'running' && <span className="spinner" aria-hidden="true" />}
          <strong>{scan.status === 'failed' ? `Scan failed: ${scan.error}` : scan.status === 'stopped' ? 'Scan stopped. Nothing from it was kept.' : scan.step || 'Working'}</strong>
          {scan.status === 'running' && scan.total ? (
            <span className="jobs-bar" title={`${scan.done ?? 0} of ${scan.total}`}>
              <progress value={scan.done ?? 0} max={scan.total} aria-label="Progress" />
              <span className="muted">{scan.done ?? 0} of {scan.total}</span>
            </span>
          ) : null}
          <span className="muted">{Math.floor(scan.seconds / 60)}:{String(scan.seconds % 60).padStart(2, '0')}</span>
          {scan.log.length > 0 && <ul>{scan.log.slice(-6).map((l, i) => <li key={i}>{l}</li>)}</ul>}
        </div>
      )}
      {open && (
        <div className="jobs-settings">
          {list('keywords', 'Search words', 'software engineer, c++ developer')}
          {list('country', 'Remote roles open to', 'australia, apac')}
          {list('exclude', 'Leave out titles with', 'devops, frontend')}
          {list('exclude_employers', 'Leave out employers', 'acme')}
          <label className="jobs-field" title="Where to search on SEEK and LinkedIn, for example Sydney, NSW or Melbourne, VIC"><span>Search area (SEEK and LinkedIn)</span><input defaultValue={settings.area ?? 'Sydney, NSW'} onBlur={(e) => save({ ...settings, area: e.target.value.trim() || 'Sydney, NSW' })} /></label>
          {num('days', 'Scan roles posted in the last (days)', 1, 30, 'Roles with no posting date (many government sites) are always included and shown as Posting date unknown.')}
          {num('keep_days', 'Remove roles older than (days)', 1, 365, 'Roles leave the list this many days after they were posted. A role with no posting date counts from the day it was found. Applied roles stay.')}
          {num('reread_days', 'Leave a search alone for (days)', 0, 30, 'A board search, government listing or careers page that was read within this many days is skipped by the next scan, since little is new. Employers\' job feeds are still read. 0: read everything every time.')}
          {num('pause_items', 'Pause after (searches or sites)', 0, 200, 'A scan reads this many searches and sites, then pauses. Scan now carries on with the next ones until a whole round is done. 0: no limit.')}
          {num('pause_minutes', 'Pause after (minutes)', 0, 240, 'A scan also pauses once it has run this long. 0: no limit.')}
          {num('min_fit', 'Keep fit of at least', 0, 100)}
          {num('max_ai', 'Roles the model scores per scan', 0, 100)}
          <label className="jobs-field wide" title="Added to the request every time a cover letter is written, and followed before the usual style rules.">
            <span>Instructions for your cover letters</span>
            <textarea rows={3} maxLength={1500} defaultValue={settings.cover_instructions ?? ''} placeholder="For example: do not describe my personal projects at length, a quick mention is fine. Keep it under 250 words." onBlur={(e) => e.target.value !== (settings.cover_instructions ?? '') && save({ ...settings, cover_instructions: e.target.value })} />
          </label>
          <fieldset className="jobs-sources">
            <legend>What to scan</legend>
            {(() => {
              const SITES: [keyof Settings['sources'], string][] = [['seek', 'SEEK'], ['linkedin', 'LinkedIn'], ['iworkfornsw', 'I Work for NSW'], ['apsjobs', 'APSJobs']]
              const COMPANIES: [keyof Settings['sources'], string][] = [['feeds', 'Job feeds'], ['sites', 'Careers pages']]
              const group = (keys: [keyof Settings['sources'], string][], on: boolean) => save({ ...settings, sources: { ...settings.sources, ...Object.fromEntries(keys.map(([k]) => [k, on])) } })
              const any = (keys: [keyof Settings['sources'], string][]) => keys.some(([k]) => settings.sources[k])
              return (
                <>
                  <label title="Searches the boards for your keywords and area: SEEK, LinkedIn and the government job sites."><input type="checkbox" checked={any(SITES)} onChange={(e) => group(SITES, e.target.checked)} /> <strong>Scan job sites</strong></label>
                  {any(SITES) && SITES.map(([k, label]) => <label key={k} className="sub"><input type="checkbox" checked={settings.sources[k]} onChange={(e) => save({ ...settings, sources: { ...settings.sources, [k]: e.target.checked } })} /> {label}</label>)}
                  <label title="Reads each employer on your Companies list: its public job feed, or its careers page when it has no feed."><input type="checkbox" checked={any(COMPANIES)} onChange={(e) => group(COMPANIES, e.target.checked)} /> <strong>Scan individual companies</strong></label>
                  {any(COMPANIES) && (
                    <>
                      {COMPANIES.map(([k, label]) => <label key={k} className="sub"><input type="checkbox" checked={settings.sources[k]} onChange={(e) => save({ ...settings, sources: { ...settings.sources, [k]: e.target.checked } })} /> {label}</label>)}
                      {num('feed_days', 'Employer feeds: posted within (days)', 1, 180, 'An employer feed lists only roles still open, so it can reach further back than a job board. Roles older than this are left out (and removed from your list).')}
                      {num('companies_per_scan', 'Companies per search (max)', 0, 1500, 'A search reads at most this many companies from your list, the ones not looked at for longest first. Press Scan again to carry on with the next ones. 0: all of them (slow).')}
                    </>
                  )}
                </>
              )
            })()}
            <label title="Roles you marked Interested stay on the list even when they pass the age limit. Applied ones always stay."><input type="checkbox" checked={!!settings.keep_interested} onChange={(e) => save({ ...settings, keep_interested: e.target.checked })} /> Keep roles I marked Interested</label>
            <label><input type="checkbox" checked={settings.remote_ok} onChange={(e) => save({ ...settings, remote_ok: e.target.checked })} /> Remote roles</label>
            <label title="Claude Code drives your everyday Chrome through the Claude in Chrome extension, in its own coloured tab group. At a site that offers Sign in with Google it picks the Google account already signed in; it never types a password or code. Slower, and uses your Claude Code allowance."><input type="checkbox" checked={!!settings.my_chrome} onChange={(e) => save({ ...settings, my_chrome: e.target.checked })} /> Also read SEEK and LinkedIn in my own Chrome (Claude in Chrome)</label>
            {settings.my_chrome && (
              <label className="jobs-field" title="Which of your Chrome profiles to open for this. It needs the Claude in Chrome extension installed in that profile.">
                <span>Your Chrome profile</span>
                <select value={settings.my_chrome_profile ?? ''} onChange={(e) => save({ ...settings, my_chrome_profile: e.target.value })}>
                  <option value="">The Chrome that is already open</option>
                  {mine.map((p) => <option key={p.dir} value={p.dir}>{p.name}{p.email ? ` (${p.email})` : ''} · {p.dir}</option>)}
                </select>
                {!mine.length && <small className="muted">{ready ? 'Your companion sent no Chrome profiles: restart it so it has the new code.' : 'Connect your companion to list your Chrome profiles.'}</small>}
              </label>
            )}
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
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'fit' | 'new' | 'company'>('fit')
  const [writing, setWriting] = useState<number | null>(null)
  const [f, setF] = useState<MatchFilters>(() => {
    try {
      return { ...NO_FILTERS, ...(JSON.parse(localStorage.getItem('ms.jobs.filters') ?? '{}') as Partial<MatchFilters>) }
    } catch {
      return NO_FILTERS
    }
  })
  const setFilter = (c: Partial<MatchFilters>) => {
    const next = { ...f, ...c }
    setF(next)
    localStorage.setItem('ms.jobs.filters', JSON.stringify(next))
  }
  const filtering = JSON.stringify(f) !== JSON.stringify(NO_FILTERS) || query.trim() !== ''
  const today = Date.now()
  const passes = (j: Job) =>
    (!f.mode || (f.mode === 'unstated' ? !j.work_mode : j.work_mode === f.mode)) &&
    (f.minFit <= 0 || (j.fit ?? -1) >= f.minFit) &&
    (!f.salary || !!j.salary) &&
    (f.minSalary <= 0 || salaryCeiling(j.salary) >= f.minSalary) &&
    (!f.type || j.employment_type === f.type) &&
    (!f.direct || !!j.direct) &&
    (f.days <= 0 || (j.posted ? (today - Date.parse(j.posted)) / 864e5 <= f.days : true))
  const q = query.trim().toLowerCase()
  const counts = (k: Job['status'] | 'all') => jobs.filter((j) => k === 'all' || j.status === k).length
  const shown = jobs
    .filter((j) => (status === 'all' || j.status === status) && (!q || `${j.title} ${j.company} ${j.location} ${j.source} ${j.salary} ${j.fit_reason} ${j.description}`.toLowerCase().includes(q)) && passes(j))
    .sort((a, b) => (sort === 'company' ? a.company.localeCompare(b.company) || (b.fit ?? -1) - (a.fit ?? -1) : sort === 'new' ? b.found.localeCompare(a.found) : (b.fit ?? -1) - (a.fit ?? -1) || b.found.localeCompare(a.found)))
  const sel = shown.find((j) => j.id === openId) ?? null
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
  const unapply = async (j: Job) => {
    try {
      const r = await jobsApi.unapplyJob(j.id)
      setJobs(r.jobs)
      onApplied()
    } catch (e) {
      onError((e as Error).message)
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
  const ageDays = (d: string) => (d ? Math.floor((Date.now() - Date.parse(d)) / 864e5) : -1)
  const ageText = (n: number) => (n < 14 ? `${n} days ago` : n < 60 ? `${Math.round(n / 7)} weeks ago` : `${Math.round(n / 30)} months ago`)
  const MODE: Record<string, string> = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' }
  const fitClass = (j: Job) => (j.fit === null ? 'none' : j.fit >= 80 ? 'hi' : j.fit >= 65 ? 'mid' : 'lo')
  const ring = (j: Job) => (
    <div className={`job-ring ${fitClass(j)}`} style={{ '--p': `${j.fit ?? 0}%` } as CSSProperties} title={j.fit === null ? `Not scored by a model (pre-score ${j.pre_score ?? '?'})` : 'Fit to your resume'}>
      <span>{j.fit ?? '–'}</span>
    </div>
  )
  return (
    <div className="jobs-split" data-open={sel ? '1' : '0'}>
      <div className="jobs-listcol">
        <div className="jobs-tools">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Keyword: title, company, place, description" aria-label="Search matches" />
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort matches">
            <option value="fit">Best fit first</option><option value="new">Newest found</option><option value="company">Company A to Z</option>
          </select>
        </div>
        <details className="job-filters" open={filtering}>
          <summary>Filters{filtering ? ` · ${shown.length} of ${jobs.length}` : ''}</summary>
          <div className="job-filter-grid">
            <label className="jobs-field small"><span>Work mode</span>
              <select value={f.mode} onChange={(e) => setFilter({ mode: e.target.value })}>
                <option value="">Any</option><option value="remote">Remote</option><option value="hybrid">Hybrid</option><option value="onsite">On-site</option><option value="unstated">Not stated</option>
              </select>
            </label>
            <label className="jobs-field small" title="Roles the model has not scored are hidden while this is above 0"><span>Minimum match: {f.minFit}</span>
              <input type="range" min={0} max={100} step={5} value={f.minFit} onChange={(e) => setFilter({ minFit: Number(e.target.value) })} />
            </label>
            <label className="jobs-field small" title="Compares with the top of the stated range, a year (hourly and daily rates are scaled)"><span>Salary at least ($ a year)</span>
              <input type="number" min={0} step={10000} value={f.minSalary || ''} placeholder="Any" onChange={(e) => setFilter({ minSalary: Number(e.target.value) || 0 })} />
            </label>
            <label className="jobs-field small"><span>Type</span>
              <select value={f.type} onChange={(e) => setFilter({ type: e.target.value })}>
                <option value="">Any</option><option value="perm">Permanent</option><option value="contract">Contract</option>
              </select>
            </label>
            <label className="jobs-field small"><span>Posted within</span>
              <select value={f.days} onChange={(e) => setFilter({ days: Number(e.target.value) })}>
                <option value={0}>Any time</option><option value={1}>1 day</option><option value={3}>3 days</option><option value={7}>7 days</option><option value={14}>14 days</option>
              </select>
            </label>
            <label><input type="checkbox" checked={f.salary} onChange={(e) => setFilter({ salary: e.target.checked })} /> Salary stated</label>
            <label><input type="checkbox" checked={f.direct} onChange={(e) => setFilter({ direct: e.target.checked })} /> Direct from employer</label>
            <button onClick={() => { setF(NO_FILTERS); localStorage.removeItem('ms.jobs.filters'); setQuery('') }} disabled={!filtering}>Clear filters</button>
          </div>
        </details>
        <div className="controls">
          {STATUS.map(([k, label]) => <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(k)}>{label} <span className="chip-n">{counts(k)}</span></button>)}
        </div>
        {!shown.length && <p className="empty muted">{jobs.length ? 'No roles match.' : 'No matches yet. Press Scan now: your companion reads the job sites and careers sites, and keeps the roles that fit your resume.'}</p>}
        <ul className="job-rows">
          {shown.map((j) => (
            <li key={j.id}>
              <button className={`job-row st-${j.status}${j.id === openId ? ' on' : ''}`} onClick={() => setOpenId(j.id)} aria-current={j.id === openId}>
                <span className="job-mono" aria-hidden="true">{(j.company.trim()[0] ?? '?').toUpperCase()}</span>
                <span className="job-row-main">
                  <strong>{j.title}</strong>
                  <span className="job-row-sub">{j.company}{j.location ? ` · ${j.location}` : ''}</span>
                  <span className="job-row-tags">
                    {j.direct ? <span className="job-tag">Direct</span> : null}
                    {j.employment_type === 'contract' && <span className="job-tag warn">Contract</span>}
                    {MODE[j.work_mode] && <span className="job-tag" title="How the listing says the role is worked">{MODE[j.work_mode]}</span>}
                    {j.salary && <span className="job-tag" title="As the listing states it">{j.salary}</span>}
                    {j.status === 'interested' && <span className="job-tag">Interested</span>}
                    {j.status === 'applied' && <span className="job-tag">Applied</span>}
                    {ageDays(j.posted) >= 21 ? <span className="job-tag warn" title="Still on the employer's list, but posted a while ago">Posted {ageText(ageDays(j.posted))}</span> : <span className="muted">{j.posted ? fmt(j.posted) : 'date unknown'}</span>}
                  </span>
                </span>
                {ring(j)}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <section className="jobs-detail panel" aria-label="Role details">
        {!sel ? <p className="empty muted">Pick a role on the left to read it, write a cover letter or mark it applied.</p> : (
          <>
            <button className="link-button jobs-back" onClick={() => setOpenId(null)}>All matches</button>
            <header className="job-head">
              <span className="job-mono big" aria-hidden="true">{(sel.company.trim()[0] ?? '?').toUpperCase()}</span>
              <div>
                <h3>{sel.url ? <a href={sel.url} target="_blank" rel="noopener noreferrer">{sel.title}</a> : sel.title}</h3>
                <div className="job-meta">
                  <strong>{sel.company}</strong>
                  {sel.location && <span>{sel.location}</span>}
                  {MODE[sel.work_mode] ? <span className="job-tag">{MODE[sel.work_mode]}</span> : <span className="muted" title="The listing does not say whether it is remote, hybrid or in the office">Work mode not stated</span>}
                  {sel.salary && <span>{sel.salary}</span>}
                  {sel.employment_type === 'contract' && <span className="job-tag warn">Contract</span>}
                  {sel.direct ? <span className="job-tag" title="Found on the employer's own careers site or job feed, not a job board">Direct from employer</span> : null}
                  {sel.posted ? <span>Posted {fmt(sel.posted)}</span> : <span className="job-tag warn" title="The site does not say when it was posted">Posting date unknown</span>}
                  <span className="muted">via {sel.source}</span>
                </div>
              </div>
              {ring(sel)}
            </header>
            {sel.fit_reason && <p className="job-why">{sel.fit_reason}</p>}
            <div className="job-actions">
              {sel.status !== 'applied' && <button className="primary" onClick={() => void apply(sel)}>I've applied</button>}
              {sel.status === 'applied' && <button onClick={() => void unapply(sel)} title="Takes the application away again and puts this role back on your list as Interested">Undo apply</button>}
              <button onClick={() => void letter(sel)} disabled={writing !== null} title="Follows the instructions for your cover letters in Search settings">{writing === sel.id ? 'Writing...' : sel.cover_letter ? 'New cover letter' : 'Cover letter'}</button>
              {sel.status === 'new' && <button onClick={() => void change(sel, { status: 'interested' })}>Interested</button>}
              {sel.status !== 'not_interested' && sel.status !== 'applied' && <button onClick={() => void change(sel, { status: 'not_interested' })}>Not interested</button>}
              {sel.url && <a className="button" href={sel.url} target="_blank" rel="noopener noreferrer">Open the posting</a>}
            </div>
            {sel.description && <details open><summary>Job description</summary><p className="job-desc">{sel.description}</p></details>}
            <label className="jobs-field"><span>Notes</span><textarea key={sel.id} defaultValue={sel.notes} rows={3} onBlur={(e) => e.target.value !== sel.notes && void change(sel, { notes: e.target.value })} /></label>
            {sel.cover_letter && (
              <div className="job-letter">
                <pre>{sel.cover_letter}</pre>
                <button onClick={() => void navigator.clipboard.writeText(sel.cover_letter).catch(() => null)}>Copy</button>
                <span className="muted"> Draft only: check it before you send.</span>
              </div>
            )}
          </>
        )}
      </section>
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
            {a.job_id !== null && (
              <button onClick={() => (a.context_chars > 0 || a.letter_chars > 0 || a.context_file ? window.confirm(`Undo applying to ${a.title} at ${a.company}? The research, cover letter and files kept with this application are removed; the role goes back on your list as Interested.`) : true) && void run(async () => { const r = await jobsApi.undoApplication(a.id); setApps(r.applications); setActive(r.active) })} disabled={busy} title="Takes the application away again and puts the role back on your list as Interested">Undo apply</button>
            )}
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

function Companies({ companies, jobs, onChange, onError }: { companies: Company[]; jobs: Job[]; onChange: () => void; onError: (e: string) => void }) {
  const link = useCompanion()
  const ready = link.found && link.where !== 'vast'
  const [find, setFind] = useState<ScanState | null>(null)
  const [finding, setFinding] = useState(false)
  const [found, setFound] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const lacking = companies.filter((c) => !c.ats && !c.careers_url)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const collect = async (st: ScanState) => {
    const r = st.result
    if (!r) return
    if (localStorage.getItem('ms.find.stored') === st.id) return
    localStorage.setItem('ms.find.stored', st.id)
    const cs = r.companies as Record<string, unknown>[]
    for (let i = 0; i < cs.length; i += 200) await jobsApi.saveCompanies(cs.slice(i, i + 200))
    const s = r.stats as { feeds: number; pages: number; nothing: number }
    setFound(`Looked up ${cs.length} companies: ${s.feeds} job feeds, ${s.pages} careers pages only, ${s.nothing} nothing found. ${Math.max(0, lacking.length - cs.length)} still to do: press Find again to carry on.`)
    onChange()
  }
  const watch = (id: string, misses = 0) => {
    timer.current = window.setTimeout(async () => {
      try {
        const st = await jobsApi.findState(id)
        setFind(st)
        if (st.status === 'running') return watch(id)
        setFinding(false)
        if (st.status === 'done') await collect(st)
      } catch (e) {
        if (misses < 20) return watch(id, misses + 1)
        setFinding(false)
        onError((e as Error).message)
      }
    }, 3000)
  }
  useEffect(() => {
    if (!ready) return
    jobsApi.latestFind().then(async ({ find: st }) => {
      if (!st) return
      if (st.status === 'running') {
        setFinding(true); setFind(st); watch(st.id)
      } else if (st.status === 'done') await collect(st)
    }).catch(() => null)
  }, [ready])
  const startFind = async () => {
    setFinding(true); setFound(null)
    try {
      const st = await jobsApi.findCompanies({ companies: lacking.map((c) => ({ slug: c.slug, name: c.name, sector: c.sector, size: c.size, sydney: c.sydney, remote: c.remote, site_checked: c.site_checked, notes: c.notes })), limit: 20, batch: 5, model: 'sonnet' })
      setFind(st)
      watch(st.id)
    } catch (e) {
      setFinding(false)
      onError((e as Error).message)
    }
  }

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
  const [seeding, setSeeding] = useState(false)
  const seed = async () => {
    setSeeding(true)
    try {
      const list = (await (await fetch('/companies_seed.json', { cache: 'no-store' })).json()) as Record<string, unknown>[]
      for (let i = 0; i < list.length; i += 500) await jobsApi.saveCompanies(list.slice(i, i + 500))
      onChange()
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setSeeding(false)
    }
  }
  const open = (c: Company) => jobs.filter((j) => j.company_slug === c.slug && j.status !== 'not_interested').length
  const shown = companies.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => open(b) - open(a) || a.name.localeCompare(b.name)).slice(0, 300)
  return (
    <div className="jobs-list">
      <section className="panel jobs-settings">
        <label className="jobs-field wide">
          <span>Add employers, one a line: name, careers page address. The scan finds their job feed, or learns their careers site once.</span>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Atlassian, https://www.atlassian.com/company/careers/all-jobs\nTransport for NSW, https://jobs.transport.nsw.gov.au/'} />
        </label>
        <button className="primary" onClick={() => void add()} disabled={!text.trim()}>Add</button>
      </section>
      <div className="controls">
        <span className="muted">{companies.length.toLocaleString()} employers: {companies.filter((c) => c.ats).length} with a job feed, {companies.filter((c) => !c.ats && c.careers_url).length} with a careers page</span>
        <button onClick={() => void startFind()} disabled={finding || !ready || !lacking.length} title="Claude Code looks up the careers page and job board of up to 20 companies that have neither, checks each answer, and saves what it finds. Press again to carry on with the next 20. Uses your Claude Code allowance.">{finding ? 'Looking up...' : `Find careers pages (${lacking.length.toLocaleString()} have none)`}</button>
        {finding && find && <button onClick={() => void jobsApi.stopFind(find.id).then(setFind, (e: Error) => onError(e.message))} disabled={find.step === 'Stopping'}>Stop</button>}
        <button onClick={() => void seed()} disabled={seeding} title="Adds about 1,400 employers (Australian and global tech, 450 with a public job feed) to your list. Ones you already have are updated, never removed.">{seeding ? 'Adding...' : 'Add the starter list'}</button>
      </div>
      {!ready && <p className="notice" role="status">Finding careers pages needs a companion running on your computer (it uses Claude Code). Start it, then press Connect companion.</p>}
      {find && (find.status === 'running' || find.status === 'failed' || find.status === 'stopped') && (
        <div className="jobs-progress" role="status">
          {find.status === 'running' && <span className="spinner" aria-hidden="true" />}
          <strong>{find.status === 'failed' ? `Lookup failed: ${find.error}` : find.status === 'stopped' ? 'Stopped. Nothing from it was kept.' : find.step || 'Working'}</strong>
          {find.status === 'running' && find.total ? (
            <span className="jobs-bar">
              <progress value={find.done ?? 0} max={find.total} aria-label="Progress" />
              <span className="muted">{find.done ?? 0} of {find.total}</span>
            </span>
          ) : null}
          {find.log.length > 0 && <ul>{find.log.slice(-4).map((l, i) => <li key={i}>{l}</li>)}</ul>}
        </div>
      )}
      {found && <p className="notice" role="status">{found}</p>}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your companies" aria-label="Search your companies" />
      {!companies.length && <p className="empty muted">No companies yet. Add the employers you want watched; job boards are scanned either way.</p>}
      <ul className="jobs-companies">
        {shown.map((c) => (
          <li key={c.id}>
            <strong>{c.name}</strong>
            {c.notes.startsWith('Found in a scan') && <span className="job-tag" title={c.notes}>Found by a scan</span>}
            {open(c) > 0 && <span className="job-tag">{open(c)} open {open(c) === 1 ? 'role' : 'roles'}</span>}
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
