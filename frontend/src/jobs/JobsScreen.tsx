import { ResearchHistory } from './ResearchHistory'
import './shortlist.css'
import { ApplicationChat } from './ApplicationChat'
import { DescriptionCard, MatchDescription } from './DocumentPreview'
import { defaultLimits } from './letterLimits'
import { ApplicationFill } from './ApplicationFill'
import { flagged, needsLookup, scanQueue } from './queue'
import { ScanQueue } from './ScanQueue'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { modelOf, useWriters } from '../writers'
import { companionOff, useCompanion } from '../interview/companion'
import { coachModel, practiceApi } from '../practice/practiceApi'
import { RESEARCH_PROMPT } from '../profile/ProfileScreen'
import { JobModels, useJobModel } from './JobModels'
import { LetterHistory } from './LetterHistory'
import { researchPdf } from './documents'
import { ResearchPdf } from './ResearchPdf'
import { ResearchUpdates } from './ResearchUpdates'
import { isEmpty, updatesTitle, withUpdates } from './updates'
import { LeetCodeCollect } from './LeetCodeCollect'
import { collectLeetCode, useLeetCode } from './leetcode'
import { WriterPill } from '../WriterPill'
import { Icon, type IconName } from '../Icons'
import { Replacement } from './Replacement'
import { TailorDialog } from './TailorResume'
import { dropSearch, refreshRuns, resumeSearches, startSearch, useRunning } from './running'
import { DEFAULT_SETTINGS, fitParts, jobsApi, usageText, type ScanUsage, NO_FILTERS, salaryCeiling, toJobRow, words, type MatchFilters, type Application, type ApplicationFull, type Company, type Ignored, type Job, type ScanState, type Settings } from './jobsApi'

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
type View = 'shortlist' | 'queue' | 'matches' | 'companies' | 'ignored'
/** What a save of looked-up employers took off the list (three lookups with no careers page; user, 2026-12-19) */
const dropped = (n: string[]) => n.length ? ` Removed ${n.length} ${n.length === 1 ? 'employer' : 'employers'} from the list: three lookups found no careers page (${n.slice(0, 6).join(', ')}${n.length > 6 ? ', and more' : ''}).` : ''
const STATUS: [Job['status'] | 'all', string, IconName][] = [['new', 'New', 'inbox'], ['interested', 'Interested', 'bookmark'], ['not_interested', 'Not interested', 'ban'], ['all', 'All', 'list']]
const APP_STATUS: Application['status'][] = ['applied', 'interviewing', 'offer', 'rejected', 'withdrawn']
const fmt = (d: string) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '')

function useJobsConnection() {
  const link = useCompanion()
  const off = companionOff()
  const [info, setInfo] = useState<Awaited<ReturnType<typeof jobsApi.profiles>> | null>(null)
  const [problem, setProblem] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (off) { setInfo(null); return }
    let stopped = false
    let checking = false
    const probe = async () => {
      if (checking || document.hidden) return
      checking = true
      try {
        const result = await jobsApi.profiles()
        if (!stopped) { setInfo(result); setProblem('') }
      } catch (e) {
        if (!stopped) { setInfo(null); setProblem((e as Error).message) }
      } finally { checking = false }
    }
    void probe()
    const timer = window.setInterval(probe, info?.scan_queue ? 60000 : 10000)
    window.addEventListener('focus', probe)
    document.addEventListener('visibilitychange', probe)
    return () => {
      stopped = true
      window.clearInterval(timer)
      window.removeEventListener('focus', probe)
      document.removeEventListener('visibilitychange', probe)
    }
  }, [off, attempt, link.found, link.where, info?.scan_queue])
  return { info, off, problem, retry: () => retry(n => n + 1) }
}

export function JobsScreen({ username, savedPage, openSaved }: { savedPage:boolean; openSaved:()=>void; username:string }) {
  const connection = useJobsConnection()
  const [focus, setFocus] = useState<number | null>(null)
  const [searchView,setSearchView]=useState<View>('matches')
  const view = savedPage ? 'shortlist' : searchView
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [apps, setApps] = useState<Application[]>([])
  const [active, setActive] = useState(0)
  const [companies, setCompanies] = useState<Company[]>([])
  const [ignored, setIgnored] = useState<Ignored[]>([])
  const [clock, setClock] = useState(Date.now)
  const [history, setHistory] = useState<Record<string, string>>({})
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  const [lastBoardScan, setLastBoardScan] = useState(0)
  const [limits,setLimits] = useState(defaultLimits)
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const load = async () => {
    try {
      const [j, a, c, s, progress] = await Promise.all([jobsApi.jobs(), jobsApi.applications(), jobsApi.companies(), jobsApi.settings(), jobsApi.progress()])
      setHistory(progress.read); setClock(Date.now())
      setLimits(s.limits ?? defaultLimits)
      setJobs(j.jobs); setIgnored(j.ignored ?? []); setApps(a.applications); setActive(a.active); setCompanies(c.companies)
      setLastBoardScan(s.lastBoardScan ?? 0)
      if (s.settings) {
        const sources = { ...DEFAULT_SETTINGS.sources, ...s.settings.sources }
        if (s.settings.sources?.glassdoor == null && !sources.seek && !sources.linkedin && !sources.iworkfornsw && !sources.apsjobs) sources.glassdoor = false
        setSettings({ ...DEFAULT_SETTINGS, ...s.settings, sources })
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  // Ignored employers (user, 2026-12-23): their matches are hidden and scans leave them out until they are unignored
  const ignore = async (company: string, on: boolean) => {
    setError(null)
    try {
      await jobsApi.ignoreCompany(company, on)
      await load()
      setNote(on ? `Ignoring ${company}: its roles are hidden and scans leave it out. The Ignored tab can bring it back.` : `${company} is no longer ignored. Its saved matches are back, and scans include it again.`)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const plan = scanQueue(companies, settings, lastBoardScan, history, clock)
  const boardsDue = plan.boardDue
  if (!jobs) return <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error ?? 'Loading your job search...'}</p>
  const savedIds = new Set(apps.map(a => a.job_id))
  const matches = jobs.filter(j => j.status !== 'applied' && !savedIds.has(j.id) && !j.ignored)
  return (
    <JobModels initial={limits}><div className="jobs-page" data-mode={savedPage?'saved':'search'}>
      {view === "queue" && boardsDue > Date.now() && <p className="notice">Job boards are on hold until {new Date(boardsDue).toLocaleString()}. A scan checks enabled employer feeds and careers pages.</p>}
      <div hidden={savedPage} className="scan-strip"><ScanPanel connection={connection} lastBoard={lastBoardScan} lookups={companies.filter(c => needsLookup(c, clock)).length} next={plan.pending.length} boardsNext={plan.boardPending} waiting={plan.rows.filter(r => r.state === 'Pending' || r.state === 'Queued').length} settings={settings} setSettings={setSettings} jobs={jobs} onDone={(m) => (setNote(m), void load())} /></div>
      {!savedPage && note && <p className="notice" role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!savedPage && <div className="pane-tabs" role="tablist" aria-label="Job search">
        {([['matches', `Matches (${matches.filter((j) => j.status === 'new' || j.status === 'interested').length})`], ['queue', 'Scan queue (' + (plan.pending.length + Number(plan.boardPending)) + ')'], ['companies', `Companies (${companies.length})`], ['ignored', `Ignored (${ignored.length})`]] as [View, string][]).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'pane-tab on' : 'pane-tab'} onClick={() => { setFocus(null); setSearchView(v); void load() }}>{label}</button>
        ))}
      </div>}
      {view === 'queue' && <ScanQueue plan={plan} jobs={jobs} lastBoard={lastBoardScan} />}
      {view === 'matches' && <Matches jobs={matches} onIgnore={company => ignore(company, true)} onDelete={id => setJobs(current => current?.filter(j => j.id !== id) ?? null)} onSave={({ id, applications }) => { setApps(applications); setFocus(id); openSaved(); void load() }} onChange={job => setJobs(current => current?.map(j => j.id === job.id ? job : j) ?? null)} onError={setError} />}
      {savedPage && <Shortlisted username={username} focus={focus} apps={apps} active={active} setApps={setApps} setActive={setActive} setJobs={setJobs} onError={setError} />}
      {view === 'ignored' && <IgnoredCompanies ignored={ignored} onUnignore={company => ignore(company, false)} />}
      {view === 'companies' && <Companies onIgnore={ignore} ready={!!connection.info?.scan_queue && !connection.off} companies={companies} jobs={jobs} onChange={() => void load()} onError={setError} />}
    </div></JobModels>
  )
}

/** The ignore list: every company marked, with the way back. */
function IgnoredCompanies({ ignored, onUnignore }: { ignored: Ignored[]; onUnignore: (company: string) => Promise<void> }) {
  const [busy, setBusy] = useState('')
  return (
    <div className="jobs-list">
      <p className="muted">Roles from these companies are hidden from Matches and left out of scans. Shortlisted and applied jobs stay as they are.</p>
      {!ignored.length && <p className="empty muted">No ignored companies. Open a match and choose Ignore company to add one.</p>}
      <ul className="jobs-companies">
        {[...ignored].sort((a, b) => a.name.localeCompare(b.name)).map(i => (
          <li key={i.key}>
            <strong>{i.name}</strong>
            <span className="muted">ignored {fmt(i.at)}</span>
            <button disabled={!!busy} onClick={() => { setBusy(i.key); void onUnignore(i.name).finally(() => setBusy('')) }}>{busy === i.key ? 'Unignoring...' : 'Unignore'}</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ScanPanel({ connection, lastBoard, next, boardsNext, waiting, lookups, settings, setSettings, jobs, onDone }: { connection: ReturnType<typeof useJobsConnection>; lastBoard: number; next: number; boardsNext: boolean; waiting: number; lookups: number; settings: Settings; setSettings: (s: Settings) => void; jobs: Job[]; onDone: (m: string) => void }) {
  const writers = useWriters()
  const writer = writers?.order.find(p => (p === 'codex' || p === 'claude_code') && !writers.off.includes(p) && writers.providers[p].ready)
  const codex = writer === 'codex'
  const personalChrome = !!writer && !!settings.my_chrome
  const [profiles, setProfiles] = useState<string[] | null>(null)
  const [mine, setMine] = useState<{ dir: string; name: string; email: string }[]>([])
  const missingProfile = personalChrome && (settings.sources.seek || settings.sources.linkedin || settings.sources.glassdoor) && !mine.some(p => p.dir === settings.my_chrome_profile)
  const [missing, setMissing] = useState<string | null>(null)
  const [why, setWhy] = useState<string | null>(null)
  const [scan, setScanState] = useState<ScanState | null>(null)
  // The model a job runs with, kept by its id: the answer that starts a job names it, and an older companion's later
  // answers do not (user, 2026-12-19: a pill showing what model is running)
  const setScan = (st: ScanState | null) => {
    if (st?.by) localStorage.setItem('ms.scan.by', JSON.stringify({ id: st.id, by: st.by }))
    setScanState(st)
  }
  const runningBy = (() => {
    if (!scan) return ''
    if (scan.by) return scan.by
    try { const k = JSON.parse(localStorage.getItem('ms.scan.by') ?? '{}') as { id?: string; by?: string }; return k.id === scan.id ? k.by ?? '' : '' } catch { return '' }
  })()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | null>(null)
  // Continuous scanning (user, 2026-12-19): batch after batch until the scan queue is done. Kept on the device, so a
  // reload carries on; it needs this page open, since the page hands each batch to the companion.
  const continuous = useRef(localStorage.getItem('ms.scan.continuous') === '1')
  const [nonstop, setNonstop] = useState(continuous.current)
  const left = useRef(Infinity)
  const lackLeft = useRef(Infinity)
  const finding = useRef(false)   // the job shown is a careers page lookup, not a scan
  // One press of the scan button also looks up careers pages (user, 2026-12-19: "it should"): a batch, then one lookup
  // round ('scan'); with nothing to scan, a lookup round and then a scan of what it found ('lookup').
  const stage = useRef<'scan' | 'lookup' | null>(null)
  const lastNote = useRef('')
  const setContinuous = (on: boolean) => {
    continuous.current = on; setNonstop(on)
    if (on) { localStorage.setItem('ms.scan.continuous', '1'); localStorage.removeItem('ms.scan.tally') }
    else { localStorage.removeItem('ms.scan.continuous'); left.current = Infinity; lackLeft.current = Infinity }
  }
  // What the batches of one continuous run kept, so its last message can say (user, 2026-12-19: the closing message
  // replaced each batch's count and read as if nothing was found)
  const tally = (add?: number, pages = 0, used?: ScanUsage) => {
    let t = { batches: 0, kept: 0, pages: 0, calls: 0, tokens_in: 0, tokens_out: 0, usd: 0, estimated: false }
    try { t = { ...t, ...JSON.parse(localStorage.getItem('ms.scan.tally') ?? '{}') } } catch { /* start again */ }
    if (add != null || pages || used) localStorage.setItem('ms.scan.tally', JSON.stringify(t = { batches: t.batches + (add != null ? 1 : 0), kept: t.kept + (add ?? 0), pages: t.pages + pages,
      calls: t.calls + (used?.calls ?? 0), tokens_in: t.tokens_in + (used?.tokens_in ?? 0), tokens_out: t.tokens_out + (used?.tokens_out ?? 0), usd: t.usd + (used?.usd ?? 0), estimated: t.estimated || !!used?.estimated }))
    const cost = usageText(t)
    return `${t.batches} ${t.batches === 1 ? 'batch' : 'batches'}, ${t.kept} new ${t.kept === 1 ? 'match' : 'matches'} kept` + (t.pages ? `, ${t.pages} careers pages or job feeds found` : '') + (cost ? ` (${cost})` : '')
  }
  const { info, off, problem, retry } = connection
  const ready = !!info && !off
  useEffect(() => {
    setProfiles(info?.profiles ?? null)
    setMissing(info?.missing ?? null)
    setMine(info?.chrome_profiles ?? [])
  }, [info])
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  useEffect(() => {
    if (!ready) return
    // The scan runs on the companion whether or not this page is open: pick it up again (or store what it found while away)
    jobsApi.latestScan().then(async ({ scan: st }) => {
      // a careers page lookup still running is picked up too (it was only ever watched by the page that started it)
      if (st?.status !== 'running') {
        const look = (await jobsApi.latestFind().catch(() => ({ find: null }))).find
        if (look?.status === 'running') { finding.current = true; setBusy(true); setScan(look); return pollFind(look.id) }
      }
      if (!st) return
      if (st.status === 'running') {
        setBusy(true); setScan(st); poll(st.id)
      } else if (st.status === 'done' && localStorage.getItem('ms.scan.stored') !== st.id) {
        setBusy(true)
        try { await finish(st) } finally { setBusy(false) }
        if (continuous.current) void start(true)
      } else if (continuous.current) {
        if (st.status === 'done') void start(true)
        else setContinuous(false)
      }
    }).catch((e: Error) => setWhy(e.message))
  }, [ready])
  const save = (s: Settings) => (setSettings(s), void jobsApi.saveSettings(s).catch(() => null))
  const finish = async (st: ScanState, live = false) => {
    const r = st.result
    if (!r) return
    for (let i = 0; i < r.jobs.length; i += 200) await jobsApi.saveJobs(r.jobs.slice(i, i + 200).map(toJobRow))
    // Older feed scans record only a date. Use the scan finish time when committing a newly completed batch.
    if (!info?.scan_queue && live) {
      const end = Date.now()
      r.companies.forEach((c, i) => {
        if (typeof c.last_checked === 'string' && c.last_checked.length === 10)
          c.last_checked = new Date(end - r.companies.length + i).toISOString()
      })
    }
    for (let i = 0; i < r.companies.length; i += 500) await jobsApi.saveCompanies(r.companies.slice(i, i + 500))
    const pr = r.progress
    if (pr) await jobsApi.saveProgress(pr.done, pr.read)
    localStorage.setItem('ms.scan.stored', st.id)
    const lately = pr?.skipped ? ' ' + pr.skipped + ' sources are still waiting.' : ''
    const skipped = st.log.filter(l => /skipped|could not score|scan failed|blocked|access check|rate limit/i.test(l))
    if (skipped.length) setWhy(skipped.slice(-4).join(' '))
    const paused = pr?.remaining ? ' Check the Scan queue for the next batch.' : ''
    if (continuous.current) onDone(`Continuous scanning: ${tally(r.jobs.length, 0, st.usage)} so far. Sort Matches by Recently found to see them.`)
    else onDone(lastNote.current = `Scan finished in ${Math.round(st.seconds / 60)} min: ${r.jobs.length} new matches kept.${usageText(st.usage) ? ' Used ' + usageText(st.usage) + '.' : ''}${lately}${paused}`)
  }
  const gone = () => {
    finding.current = false; stage.current = null
    setContinuous(false); setBusy(false); setScan(null)
    setWhy('The companion was restarted while this was running, so it ended there and nothing from that run was kept. Start it again.')
  }
  const poll = (id: string, misses = 0) => {
    timer.current = window.setTimeout(async () => {
      try {
        const st = await jobsApi.scanState(id)
        setScan(st)
        if (st.status === 'running') return poll(id)
        if (st.status === 'done' && localStorage.getItem('ms.scan.stored') !== st.id) {
          await finish(st, true)
        }
        if (st.status === 'done' && continuous.current) return void start(true)
        setContinuous(false)
        if (st.status === 'done' && stage.current === 'scan') {
          stage.current = null
          if (await lookUp((await jobsApi.companies()).companies)) return
        }
        setBusy(false)
      } catch (e) {
        // The companion no longer knows this scan: it was restarted, and the scan died with it (user, 2026-12-19: a lookup
        // stood on its first step for an hour)
        if ((e as { status?: number }).status === 404) return gone()
        // One missed answer (a busy tunnel) does not end the watching: the scan goes on in the companion
        if (misses < 20) return poll(id, misses + 1)
        setContinuous(false)
        setBusy(false)
        setWhy((e as Error).message)
      }
    }, 3000)
  }
  // Continuous scanning also finds out where employers post their jobs (user, 2026-12-19: "ai should figure out how to
  // do it"): once the queue is empty the writer looks up 20 of the employers with neither a feed nor a careers page, what
  // it finds is saved, and the scan carries on with those. The same lookup as Companies' "Find careers pages".
  const lookUp = async (all: Company[]) => {
    const lacking = all.filter(c => needsLookup(c))
    if (!lacking.length) return false
    if (lacking.length >= lackLeft.current) {
      setBusy(false); setContinuous(false)
      setWhy('Continuous scanning stopped: the last careers page lookup got no answers. ' + lacking.length + ' employers still have no careers page.')
      return true
    }
    lackLeft.current = lacking.length
    let st = (await jobsApi.latestFind()).find
    if (st?.status !== 'running') st = await jobsApi.findCompanies({
      discover: false, limit: 20, batch: 5, model: writers && writer ? modelOf(writers, writer) || (codex ? 'codex' : 'sonnet') : coachModel(),
      companies: lacking.map(c => ({ slug: c.slug, name: c.name, sector: c.sector, size: c.size, sydney: c.sydney, remote: c.remote, site_checked: c.site_checked, notes: c.notes })),
    })
    finding.current = true
    setScan(st)
    pollFind(st.id)
    return true
  }
  const pollFind = (id: string, misses = 0) => {
    timer.current = window.setTimeout(async () => {
      try {
        const st = await jobsApi.findState(id)
        setScan(st)
        if (st.status === 'running') return pollFind(id)
        finding.current = false
        if (st.status === 'done' && st.result && localStorage.getItem('ms.find.stored') !== st.id) {
          const cs = st.result.companies
          const s = st.result.stats as { feeds?: number; pages?: number; discovered?: number }
          const out: string[] = []
          for (let i = 0; i < cs.length; i += 200) out.push(...((await jobsApi.saveCompanies(cs.slice(i, i + 200), s.discovered != null)).removed ?? []))
          localStorage.setItem('ms.find.stored', st.id)
          if (continuous.current) onDone(`Continuous scanning: ${tally(undefined, (s.feeds ?? 0) + (s.pages ?? 0), st.usage)} so far.${dropped(out)}`)
          else onDone(lastNote.current = `${lastNote.current} Looked up ${cs.length} employers with no careers page: ${s.feeds ?? 0} job feeds and ${s.pages ?? 0} careers pages found.${usageText(st.usage) ? ' Used ' + usageText(st.usage) + '.' : ''}${dropped(out)}`.trim())
        }
        if (st.status === 'done' && (continuous.current || stage.current === 'lookup')) { stage.current = null; left.current = Infinity; return void start(true) }
        setContinuous(false)
        setBusy(false)
      } catch (e) {
        if ((e as { status?: number }).status === 404) return gone()
        if (misses < 20) return pollFind(id, misses + 1)
        finding.current = false
        setContinuous(false)
        setBusy(false)
        setWhy((e as Error).message)
      }
    }, 3000)
  }
  const start = async (again = false) => {
    setBusy(true)
    if (!again) { setWhy(null); stage.current = null; lastNote.current = ''; if (!continuous.current) lackLeft.current = Infinity }
    try {
      const course = await practiceApi.course()
      const [prog, fresh, skip] = await Promise.all([jobsApi.progress(), jobsApi.companies(), jobsApi.ignoredCompanies()])
      const next = scanQueue(fresh.companies, settings, Math.max(lastBoard, Date.parse(prog.read.boards) || 0), prog.read, Date.now())
      if (!next.pending.length && !next.boardPending) {
        if (!again && !continuous.current) stage.current = 'lookup'
        if ((continuous.current || !again) && await lookUp(fresh.companies)) return
        stage.current = null
        const nonstopRun = continuous.current
        setBusy(false); setContinuous(false)
        if (again && nonstopRun) onDone(`Continuous scanning finished, the scan queue is done: ${tally()}. Sort Matches by Recently found to see them.`)
        else if (again) onDone(`${lastNote.current} Nothing new to scan.`.trim())
        else setWhy('No pending searches. Check the Scan queue for the next due time.')
        return
      }
      // A batch that leaves the queue as long as it was (a source that keeps failing) must not go round for ever
      const remaining = next.rows.filter(r => r.state === 'Pending' || r.state === 'Queued').length + Number(next.boardPending)
      if (again && continuous.current && remaining >= left.current) {
        setBusy(false); setContinuous(false)
        setWhy('Continuous scanning stopped: the last batch did not shorten the scan queue. ' + remaining + ' sources are still pending.')
        return
      }
      left.current = remaining
      if (!again && !continuous.current) stage.current = 'scan'
      const st = await jobsApi.scan({
        ...settings, employer_days: settings.employer_days ?? 3, legacy_queue: !info?.scan_queue, pending_employers: next.pending, done: prog.done, read: prog.read, reread_days: settings.reread_days ?? 3, companies_per_scan: settings.companies_per_scan ?? 150, feed_days: settings.feed_days ?? 30, pause_items: settings.pause_items ?? 12, pause_minutes: settings.pause_minutes ?? 20, search: { places: placesOf(settings), country: settings.country, remote_ok: settings.remote_ok, exclude: settings.exclude, exclude_employers: settings.exclude_employers, ignored: skip.ignored.map(i => i.name), days: settings.days },
        companies: fresh.companies, resume: course.profile.resume, known: jobs.map((j) => j.key),
        model: writers && writer ? modelOf(writers, writer) || (codex ? 'codex' : 'sonnet') : coachModel(),
        my_chrome: personalChrome, my_chrome_profile: personalChrome ? settings.my_chrome_profile : '',
      })
      setScan(st)
      poll(st.id)
    } catch (e) {
      setContinuous(false)
      setBusy(false)
      setWhy((e as Error).message)
    }
  }
  const stopScan = async () => {
    setContinuous(false)
    if (!scan) return
    try {
      const st = finding.current ? await jobsApi.stopFind(scan.id) : await jobsApi.stopScan(scan.id)
      if (st.status !== 'running') finding.current = false
      setScan(st)
      if (st.status !== 'running') {   // a companion from 2026-12-19 on stops at once; an older one says "Stopping" and is polled
        if (timer.current) clearTimeout(timer.current)
        setBusy(false)
      }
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
      save({ ...settings, profile: name, my_chrome: false, my_chrome_profile: "" })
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
  const dflt: Partial<Record<string, number>> = { pause_items: 12, pause_minutes: 20, employer_days: 3, keep_days: 14, reread_days: 3, companies_per_scan: 150, feed_days: 30, scan_threads: 4 }
  const num = (k: 'employer_days' | 'days' | 'sites_per_scan' | 'min_fit' | 'max_ai' | 'keep_days' | 'pause_items' | 'pause_minutes' | 'reread_days' | 'companies_per_scan' | 'feed_days' | 'scan_threads', label: string, min: number, max: number, hint = '') => (
    <label className="jobs-field small" title={hint || undefined}>
      <span>{label}</span>
      <input type="number" min={min} max={max} defaultValue={settings[k] ?? dflt[k] ?? 14} onBlur={(e) => save({ ...settings, [k]: Math.max(min, Math.min(max, e.target.value === '' ? (dflt[k] ?? 14) : Number(e.target.value))) })} />
    </label>
  )
  const scanLabel = !next && !boardsNext && lookups ? 'Look up next (' + Math.min(20, lookups) + ') careers pages' : !next && boardsNext ? 'Scan job boards' : 'Scan next (' + next + ') ' + (next === 1 ? 'company' : 'companies') + (boardsNext ? ' and job boards' : '')
  return (
    <section className="panel jobs-scan" aria-label="Scan job sites">
      <div className="jobs-scan-row">
        <label className="jobs-field">
          <span>Chrome profile</span>
          <select
            value={missingProfile ? '' : personalChrome && settings.my_chrome_profile ? `chrome:${settings.my_chrome_profile}` : `own:${settings.profile}`}
            onChange={(e) => {
              const [kind, ...rest] = e.target.value.split(':')
              const name = rest.join(':')
              save(kind === 'chrome' ? { ...settings, my_chrome: true, my_chrome_profile: name } : { ...settings, profile: name, my_chrome: false, my_chrome_profile: '' })
            }}
            disabled={!profiles}
          >
            {missingProfile && <option value="" disabled>Choose a Chrome profile</option>}
            <optgroup label="MidSentence's own (Playwright)">
              {[...new Set([settings.profile, ...(profiles ?? [])])].map((p) => <option key={p} value={`own:${p}`}>{p}</option>)}
            </optgroup>
            <optgroup disabled={!writer} label="Your signed-in Chrome profiles">
              {mine.map((p) => <option key={p.dir} value={`chrome:${p.dir}`}>{p.name}{p.email ? ` (${p.email})` : ''} · {p.dir}</option>)}
              {!mine.length && <option disabled>{ready ? 'None found: restart your companion' : 'Connect your companion to list them'}</option>}
            </optgroup>
          </select>
        </label>
        {open && <>        <button onClick={() => void addProfile()} disabled={!profiles || !ready}>New profile</button>
        {!personalChrome && <button onClick={() => void signIn()} disabled={!profiles || !ready} title="Opens this profile in Chrome on your computer, with LinkedIn, SEEK and Google, to sign in once">Sign in</button>}</>}
        <button className="primary" onClick={() => void start()} disabled={busy || !ready || !writer || missingProfile} title={(waiting > next ? waiting + ' companies are waiting in the scan queue; one batch reads ' + next + '. ' : '') + (lookups ? 'After the batch, the writer looks up where 20 of the ' + lookups.toLocaleString() + ' employers with no careers page post their jobs.' : '') || undefined}>{busy ? (nonstop ? 'Scanning continuously...' : 'Scanning...') : scanLabel}</button>
        {!nonstop && <button onClick={() => { setContinuous(true); if (!busy) void start() }} disabled={!ready || !writer || missingProfile || (!busy && !next && !boardsNext && !lookups)} title={'Scans batch after batch until the whole scan queue is done' + (lookups ? ', then looks up where the ' + lookups.toLocaleString() + ' employers with no careers page post their jobs, 20 at a time, and scans those too (this can take hours)' : '') + '. Keep this page open. Stop scanning ends it.'}>Continuous scanning</button>}
        {busy && <button onClick={() => void stopScan()} disabled={scan?.step === 'Stopping'}>{scan?.step === 'Stopping' ? 'Stopping...' : 'Stop scanning'}</button>}
        <button onClick={() => setOpen(!open)} aria-expanded={open}>Search settings</button>
      </div>
      {open && writer && <p className="muted">Choose your signed-in Chrome profile above for LinkedIn, SEEK and Glassdoor. In that profile, open <code>chrome://extensions</code>, turn on Developer mode and use Load unpacked to select the <code>chrome-jobs</code> folder in the MidSentence project once. Keep the Job Search tab open during scans. {codex ? 'Codex' : 'Claude Code'} scores the matches. Government and employer pages use a separate background browser.</p>}
      {ready && !info?.scan_queue && <p className="muted" role="status">PC companion connected. Scanning is available. Restart with <code>make companion</code> to enable company discovery. <button type="button" className="link" onClick={retry}>Check again</button></p>}
      {!ready && <p className="notice" role="status">
        {off ? 'This device is disconnected. Choose Connect companion in the header.' :
          problem || 'Checking the PC companion for job searches...'}
        {!off && <button type="button" className="link" onClick={retry}>Check again</button>}
      </p>}
      {missing && <p className="notice">{missing}</p>}
      {why && <p className="muted" role="status">{why}</p>}
      {scan && (scan.status === 'running' || scan.status === 'failed' || scan.status === 'stopped') && (
        <div className="jobs-progress" role="status" aria-live="polite">
          {scan.status === 'running' && <span className="spinner" aria-hidden="true" />}
          {scan.status === 'running' && runningBy && <span title="The model this scan or lookup is running with. A change in Companion settings is used from the next batch."><WriterPill by={runningBy} verb="Running on" /></span>}
          <strong>{scan.status === 'failed' ? `Scan failed: ${scan.error}` : scan.status === 'stopped' ? 'Scan stopped. Nothing from it was kept.' : scan.step || 'Working'}</strong>
          {scan.status === 'running' && scan.total ? (
            <span className="jobs-bar" title={`${scan.done ?? 0} of ${scan.total}`}>
              <progress value={scan.done ?? 0} max={scan.total} aria-label="Progress" />
              <span className="muted">{scan.done ?? 0} of {scan.total}</span>
            </span>
          ) : null}
          <span className="muted">{Math.floor(scan.seconds / 60)}:{String(scan.seconds % 60).padStart(2, '0')}</span>
          {usageText(scan.usage) && <span className="job-tag" title={'What the model calls of this scan or lookup have used so far. The cost is Claude Code\'s own figure at API list prices: an estimate of what the same work costs on the API, not a charge on a subscription.' + (scan.usage?.estimated ? ' Some calls gave no figures, so their tokens are counted at about four characters each, with no cost.' : '')}>{usageText(scan.usage)}</span>}
          {scan.log.length > 0 && <ul>{scan.log.slice(-6).map((l, i) => <li key={i}>{l}</li>)}</ul>}
          {/* the lines above are only the latest: with several sites read at once the earlier ones scroll away (user, 2026-12-19) */}
          {scan.log.length > 6 && <details className="scan-log"><summary>Whole log ({scan.log.length} lines)</summary><ul>{scan.log.map((l, i) => <li key={i}>{l}</li>)}</ul></details>}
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
          {num('employer_days', 'Days between employer scans', 0, 30, 'Each employer waits from its last scan. Set to 0 for no delay.')}
          {num('reread_days', 'Days between job board scans', 0, 30, 'All job boards share one waiting period across profiles and writers. Employers follow their own schedule. Set to 0 to check every time.')}
          {num('pause_items', 'Pause after (searches or sites)', 0, 200, 'A scan reads this many searches and sites, then pauses. The next scan carries on with the following ones until a whole round is done. 0: no limit.')}
          {num('pause_minutes', 'Pause after (minutes)', 0, 240, 'A scan also pauses once it has run this long. 0: no limit.')}
          {num('scan_threads', 'Careers sites read at once', 1, 8, 'How many careers sites a scan reads at the same time, each in a hidden Chrome of its own on the PC, each on a different employer. More is quicker and uses more memory; 1 reads them one after another.')}
          {num('min_fit', 'Keep fit of at least', 0, 100)}
          {num('max_ai', 'Roles the model scores per scan', 0, 100)}
          {(() => {
            // The model for the scan's own judging (user, 2026-12-19: an override so open-weight models can be used)
            const open = info?.open_models, chosen = settings.scan_model ?? ''
            const names = [...new Set([...(open ?? []), ...(chosen.startsWith('ollama:') ? [chosen.slice(7)] : [])])]
            return (
              <label className="jobs-field" title="Scores the roles and works out how each careers site lists its jobs. An open-weight model runs in Ollama on the companion's computer and reads only what the scan hands it. Careers page lookups and interview research need web search, so they stay with the writer chosen in Companion settings.">
                <span>Model for scanning</span>
                <select value={chosen} onChange={(e) => save({ ...settings, scan_model: e.target.value })}>
                  <option value="">The writer chosen in Companion settings</option>
                  <optgroup label="Open-weight models (Ollama on the PC)">
                    {names.map((n) => <option key={n} value={'ollama:' + n}>{n}{open && !open.includes(n) ? ' (not found now)' : ''}</option>)}
                    {!names.length && <option disabled>{open ? 'None found: start Ollama on the PC' : 'Restart the companion to list them'}</option>}
                  </optgroup>
                </select>
              </label>
            )
          })()}
          <label className="jobs-field wide" title="Added to the request every time a cover letter is written, and followed before the usual style rules.">
            <span>Instructions for your cover letters</span>
            <textarea rows={3} maxLength={1500} defaultValue={settings.cover_instructions ?? ''} placeholder="For example: do not describe my personal projects at length, a quick mention is fine. Keep it under 250 words." onBlur={(e) => e.target.value !== (settings.cover_instructions ?? '') && save({ ...settings, cover_instructions: e.target.value })} />
          </label>
          <fieldset className="jobs-sources">
            <legend>What to scan</legend>
            {(() => {
              const SITES: [keyof Settings['sources'], string][] = [['seek', 'SEEK'], ['linkedin', 'LinkedIn'], ['iworkfornsw', 'I Work for NSW'], ['apsjobs', 'APSJobs']]
              if (personalChrome) SITES.push(['glassdoor', 'Glassdoor'])
              const COMPANIES: [keyof Settings['sources'], string][] = [['feeds', 'Job feeds'], ['sites', 'Careers pages']]
              const group = (keys: [keyof Settings['sources'], string][], on: boolean) => save({ ...settings, sources: { ...settings.sources, ...Object.fromEntries(keys.map(([k]) => [k, on])) } })
              const any = (keys: [keyof Settings['sources'], string][]) => keys.some(([k]) => settings.sources[k])
              return (
                <>
                  <label title="Searches the boards for your keywords and area: SEEK, LinkedIn and the government job sites."><input type="checkbox" checked={any(SITES)} onChange={(e) => group(e.target.checked ? SITES : [...SITES, ['glassdoor', 'Glassdoor']], e.target.checked)} /> <strong>Scan job sites</strong></label>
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
            {!personalChrome && <label><input type="checkbox" checked={!settings.headless} onChange={(e) => save({ ...settings, headless: !e.target.checked })} /> Show Chrome while scanning</label>}
          </fieldset>
        </div>
      )}
    </section>
  )
}

function Matches({ jobs, onIgnore, onDelete, onSave, onChange, onError }: {
  jobs: Job[]
  onIgnore: (company: string) => Promise<void>
  onDelete: (id: number) => void
  onSave: (result: Awaited<ReturnType<typeof jobsApi.apply>>) => void
  onChange: (job: Job) => void
  onError: (e: string) => void
}) {
  const [status, setStatus] = useState<Job['status'] | 'all'>('new')
  const [openId, setOpenId] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  // The order chosen stays on the device (user, 2026-12-19: an order by posting date)
  type Order = 'fit' | 'best' | 'posted' | 'new' | 'company'
  const [sort, setSortState] = useState<Order>(() => { const s = localStorage.getItem('ms.jobs.sort'); return s === 'best' || s === 'posted' || s === 'new' || s === 'company' ? s : 'fit' })
  const setSort = (s: Order) => { setSortState(s); localStorage.setItem('ms.jobs.sort', s) }
  // The widths of the list and the role, dragged at the bars between the panels and kept on the device (user, 2026-12-19)
  // The filters fold shut even while a filter is set (user, 2026-12-19: it was held open then); the choice stays on the device
  const [filtersOpen, setFiltersOpen] = useState(() => localStorage.getItem('ms.jobs.filters') === '1')
  const [panes, setPanes] = useState<[number, number]>(() => {
    try { const p = JSON.parse(localStorage.getItem('ms.jobs.panes') ?? ''); if (Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && n > 0)) return [p[0], p[1]] } catch { /* never set */ }
    return [0, 0]
  })
  const setPane = (i: 0 | 1, w: number) => setPanes(p => {
    const next: [number, number] = i === 0 ? [w, p[1]] : [p[0], w]
    localStorage.setItem('ms.jobs.panes', JSON.stringify(next))
    return next
  })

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
    // A role that states no pay (or none that can be read) always stays (user, 2026-12-19): only stated pay is compared
    (f.minSalary <= 0 || !salaryCeiling(j.salary) || salaryCeiling(j.salary) >= f.minSalary) &&
    (!f.type || j.employment_type === f.type) &&
    (!f.direct || !!j.direct) &&
    (f.days <= 0 || (j.posted ? (today - Date.parse(j.posted)) / 864e5 <= f.days : true))
  const q = query.trim().toLowerCase()
  const counts = (k: Job['status'] | 'all') => jobs.filter((j) => k === 'all' || j.status === k).length
  // The day of the latest finds, while it is today or yesterday: older finds are no longer news
  // (user, 2026-12-19: with only the day known, a day's finds fell back to best match and the same roles stayed on top:
  // now the time a role was first kept decides, the roles of one save sharing it)
  const at = (j: Job) => j.found_at || j.found
  const since = new Date(Date.now() - 864e5).toISOString()
  const fresh = (j: Job) => at(j) >= since
  const shown = jobs
    .filter((j) => (status === 'all' || j.status === status) && (!q || `${j.title} ${j.company} ${j.location} ${j.source} ${j.salary} ${j.fit_reason} ${j.description}`.toLowerCase().includes(q)) && passes(j))
    .sort((a, b) => (sort === 'best' ? (b.fit ?? -1) - (a.fit ?? -1) || at(b).localeCompare(at(a)) : sort === 'company' ? a.company.localeCompare(b.company) || (b.fit ?? -1) - (a.fit ?? -1) : sort === 'new' ? at(b).localeCompare(at(a)) || (b.fit ?? -1) - (a.fit ?? -1) :
      // a role with no posting date goes after the dated ones
      sort === 'posted' ? (b.posted || '0').localeCompare(a.posted || '0') || (b.fit ?? -1) - (a.fit ?? -1) :
      // Best match first, with the newest finds on top (user, 2026-12-19: "most recently found should get bumped to the top"):
      // what was kept in the last day leads, the latest save first (best match first within one save), then everything else
      Number(fresh(b)) - Number(fresh(a)) || (fresh(a) && fresh(b) ? at(b).localeCompare(at(a)) : 0) || (b.fit ?? -1) - (a.fit ?? -1) || at(b).localeCompare(at(a))))
  const [wide,setWide]=useState(()=>matchMedia('(min-width:901px)').matches)
  useEffect(()=>{
    const mq=matchMedia('(min-width:901px)')
    const update=()=>setWide(mq.matches)
    mq.addEventListener('change',update)
    return ()=>mq.removeEventListener('change',update)
  },[])
  const sel = shown.find(j=>j.id===openId) ?? (wide?shown[0]:null)
  // The description read again from the posting (user, 2026-12-19: a role had been kept with only its title)
  const [rereading, setRereading] = useState(0)
  const reread = async (j: Job) => {
    setRereading(j.id)
    try {
      onChange((await jobsApi.rereadJob(j.id)).job)
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setRereading(0)
    }
  }
  const change = async (j: Job, c: Partial<Pick<Job, 'status' | 'notes' | 'cover_letter'>>) => {
    try {
      const { job } = await jobsApi.setJob(j.id, c)
      onChange(job)
    } catch (e) {
      onError((e as Error).message)
    }
  }
  const [saving, setSaving] = useState(false)
  const shortlistJob = async (j: Job) => {
    if (saving) return
    setSaving(true)
    try {
      const r = await jobsApi.apply({ job_id: j.id, shortlist:true })
      onSave(r)
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const ageDays = (d: string) => (d ? Math.floor((Date.now() - Date.parse(d)) / 864e5) : -1)
  const ageText = (n: number) => (n < 14 ? `${n} days ago` : n < 60 ? `${Math.round(n / 7)} weeks ago` : `${Math.round(n / 30)} months ago`)
  const MODE: Record<string, string> = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' }
  return (
    <div className="jobs-split three" data-open={sel ? '1' : '0'} style={{ ...(panes[0] ? { '--pane-list': `${panes[0]}px` } : {}), ...(panes[1] ? { '--pane-role': `${panes[1]}px` } : {}) } as CSSProperties}>
      <div className="jobs-listcol panel">
        <div className="jobs-tools">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search roles or companies" aria-label="Search matches" />
          <select value={sort} onChange={(e) => setSort(e.target.value as Order)} aria-label="Sort matches">
            <option value="best">Best match</option><option value="fit">Newest finds, then best match</option><option value="posted">Recently posted</option><option value="new">Recently found</option><option value="company">Company A to Z</option>
          </select>
        </div>
        <details className="job-filters" open={filtersOpen} onToggle={(e) => { const on = e.currentTarget.open; if (on !== filtersOpen) { setFiltersOpen(on); localStorage.setItem('ms.jobs.filters', on ? '1' : '0') } }}>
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
            <label className="jobs-field small" title="Compares with the top of the stated range, a year (hourly and daily rates are scaled). Roles that state no salary are always shown."><span>Minimum salary ($ a year)</span>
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
        <div className="controls match-status">
          {STATUS.map(([k, label, icon]) => <button key={k} className="chip" title={label} aria-label={`${label}: ${counts(k)}`} aria-pressed={status === k} onClick={() => setStatus(k)}><Icon name={icon} /><span className="chip-n">{counts(k)}</span></button>)}
        </div>
        {!shown.length && <p className="empty muted">{jobs.length ? 'No roles match.' : 'No matches yet. Start a scan above: the companion reads the job sites and careers sites, and keeps the roles that fit your resume.'}</p>}
        <ul className="job-rows">
          {shown.map((j) => (
            <li key={j.id}>
              <button className={`job-row st-${j.status}${j.id === sel?.id ? ' on' : ''}`} onClick={() => setOpenId(j.id)} aria-current={j.id === sel?.id}>
                <span className="job-mono" aria-hidden="true">{(j.company.trim()[0] ?? '?').toUpperCase()}</span>
                <span className="job-row-main">
                  <strong>{j.title}</strong>
                  <span className="job-row-sub">{j.company}{j.location ? ` · ${j.location}` : ''}</span>
                  <span className="job-row-tags">
                    {j.direct ? <span className="job-tag">Direct</span> : null}
                    {j.employment_type === 'contract' && <span className="job-tag warn">Contract</span>}
                    {MODE[j.work_mode] && <span className="job-tag" title="How the listing says the role is worked">{MODE[j.work_mode]}</span>}
                    {j.salary && <span className="job-tag" title="As the listing states it">{j.salary}</span>}
                    {j.found === new Date().toISOString().slice(0, 10) && <span className="job-tag" title="Kept by a scan today">Found today</span>}
                    {j.status === 'interested' && <span className="job-tag">Interested</span>}
                    {j.status === 'applied' && <span className="job-tag">Applied</span>}
                    {ageDays(j.posted) >= 21 ? <span className="job-tag warn" title="Still on the employer's list, but posted a while ago">Posted {ageText(ageDays(j.posted))}</span> : <span className="muted">{j.posted ? fmt(j.posted) : 'date unknown'}</span>}
                  </span>
                </span>
                <FitRing job={j} />
              </button>
            </li>
          ))}
        </ul>
      </div>
      <PaneBar label="Width of the list" onSize={w => setPane(0, w)} />
      <section className="jobs-detail panel" aria-label="Role details">
        {!sel ? <p className="empty muted">Choose a match to see the role and add it to Shortlisted.</p> : (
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
                  {sel.scored_by && <span title="The model that judged this match in the scan"><WriterPill by={sel.scored_by} verb="Matched by" /></span>}
                </div>
              </div>
              <FitRing job={sel} />
            </header>
            <div className="job-actions">
              <button title="Add to shortlist" aria-label="Add to shortlist" className="primary" disabled={saving} onClick={() => void shortlistJob(sel)}>
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z M9 9h6 M12 6v6" /></svg>
                <span>Add to shortlist</span>
              </button>
              {sel.status === 'new' && <button title="Interested" aria-label="Interested" onClick={() => void change(sel, { status: 'interested' })}>
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 21 3 12C-2 5 7 0 12 6C17 0 26 5 21 12Z" /></svg>
                <span>Interested</span>
              </button>}
              {sel.status !== 'not_interested' && sel.status !== 'applied' && <button title="Not interested" aria-label="Not interested" onClick={() => void change(sel, { status: 'not_interested' })}>
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 5l14 14M19 5 5 19" /></svg>
                <span>Not interested</span>
              </button>}
              <button title={`Hide every role from ${sel.company} and leave it out of scans. The Ignored tab can bring it back.`} aria-label="Ignore company" disabled={saving} onClick={() => { setSaving(true); void onIgnore(sel.company).finally(() => setSaving(false)) }}>
                <Icon name="ban" />
                <span>Ignore company</span>
              </button>
            </div>
            {sel.fit_reason && (({ match, gap }) => <div className="job-fit-parts">
              {match && <section className="job-fit-part match"><h4>Why it matches</h4><p>{match}</p></section>}
              {gap && <section className="job-fit-part gap"><h4>Gap</h4><p>{gap.replace(/^The main gaps? (?:is|are) that /i, '').replace(/^./, c => c.toUpperCase())}</p></section>}
            </div>)(fitParts(sel.fit_reason))}
            {sel.status === 'not_interested' && <button className="danger job-delete" disabled={saving} onClick={async () => {
                if (!window.confirm(`Delete ${sel.title} at ${sel.company} and any saved documents for this role?`)) return
                setSaving(true)
                try {
                  await jobsApi.removeJob(sel.id)
                  onDelete(sel.id)
                  setOpenId(null)
                } catch (e) { onError((e as Error).message) }
                finally { setSaving(false) }
              }}>Delete</button>}
            <label className="jobs-field job-notes"><span>Notes</span><textarea key={sel.id} defaultValue={sel.notes} rows={4} placeholder="Anything to remember about this role" onBlur={(e) => e.target.value !== sel.notes && void change(sel, { notes: e.target.value })} /></label>
          </>
        )}
      </section>
      <PaneBar label="Width of the role" onSize={w => setPane(1, w)} />
      {/* The posting itself, as a page, in a panel of its own (user, 2026-12-19: list, details, PDF side by side) */}
      <section className="jobs-pdf panel" aria-label="Job description">
        {!sel ? null : sel.description ? <MatchDescription key={sel.id} text={sel.description} title={sel.title} company={sel.company} url={sel.url} onReread={sel.url ? () => void reread(sel) : undefined} rereading={rereading === sel.id} />
          : <p className="empty muted">This listing came without a description.{sel.url ? ' Its title opens the posting.' : ''} {sel.url && <button onClick={() => void reread(sel)} disabled={rereading === sel.id}>{rereading === sel.id ? 'Reading the posting...' : 'Read the posting again'}</button>}</p>}
      </section>
    </div>
  )
}

/** A bar between two panels: dragged (or the arrow keys) it sets the width of the panel before it; a double click gives the usual width back. */
function PaneBar({ label, onSize }: { label: string; onSize: (width: number) => void }) {
  const from = useRef<{ x: number; w: number } | null>(null)
  const width = (el: HTMLElement) => el.previousElementSibling?.getBoundingClientRect().width ?? 0
  const fit = (w: number) => Math.round(Math.min(900, Math.max(220, w)))
  return (
    <div className="pane-bar" role="separator" aria-orientation="vertical" aria-label={label} title="Drag to resize" tabIndex={0}
      onPointerDown={(e) => { from.current = { x: e.clientX, w: width(e.currentTarget) }; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault() }}
      onPointerMove={(e) => { if (from.current) onSize(fit(from.current.w + e.clientX - from.current.x)) }}
      onPointerUp={() => { from.current = null }}
      onPointerCancel={() => { from.current = null }}
      onDoubleClick={() => onSize(0)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        onSize(fit(width(e.currentTarget) + (e.key === 'ArrowLeft' ? -24 : 24)))
      }} />
  )
}

/** The job search's match score, in Job Search and in Shortlisted. */
function FitRing({ job }: { job: Pick<Job, 'fit' | 'pre_score'> }) {
  const { fit, pre_score } = job
  const level = fit === null ? 'none' : fit >= 80 ? 'hi' : fit >= 65 ? 'mid' : 'lo'
  const label = fit === null ? `Not scored by a model (pre-score ${pre_score ?? '?'})` : `Match with the resume: ${fit} out of 100`
  return (
    <span className={`job-ring ${level}`} style={{ '--p': `${fit ?? 0}%` } as CSSProperties} role="img" aria-label={label} title={label}>
      <span>{fit ?? '-'}</span>
    </span>
  )
}

/** What a shortlisted job has so far: filled with a tick when it is there, outlined when it is still to do. */
function JobParts({ a }: { a: Application }) {
  const { runs, searches } = useRunning()
  const busy = { Letter: 'letter', Resume: 'resume' } as Record<string, string>
  const making = (short: string) => short === 'Research' ? searches[a.id]?.status === 'running' : runs.some((r) => r.id === a.id && r.kind === busy[short] && r.status === 'running')
  const search = searches[a.id]
  const toReview = search?.status !== 'done' ? '' : !search.updates ? 'Research' : isEmpty(search.updates) ? '' : 'Updates'
  const parts: [string, string, boolean][] = [
    ['JD', 'Job description', a.jd_chars > 0],
    ['Resume', 'Custom resume', /^(Tailored for |Uploaded resume$)/.test(a.resume_name)], // the names tailor.ts gives; else a copy of the master
    ['Letter', 'Cover letter', a.letter_chars > 0],
    ['Research', 'Research', a.context_chars > 0 || !!a.context_file],
  ]
  return (
    <span className="job-row-tags">
      {a.applied_at && <span className="job-tag">Applied {fmt(a.applied_at)}</span>}
      {parts.map(([short, name, done]) => making(short) ? (
        <span key={short} className="job-part making" title={`${name}: being made`}>
          <span className="spinner" aria-hidden="true" />{short}<span className="visually-hidden"> being made</span>
        </span>
      ) : short === 'Research' && toReview ? (
        <span key={short} className="job-part making" title={`${toReview}: found, to review and save`}>{toReview} to review</span>
      ) : (
        <span key={short} className={`job-part${done ? ' done' : ''}`} title={`${name}: ${done ? 'ready' : 'not yet'}`}>
          {done && <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5 5 9.5 10 3" /></svg>}
          {short}<span className="visually-hidden"> {done ? 'ready' : 'not yet'}</span>
        </span>
      ))}
    </span>
  )
}

function Shortlisted({ username, focus, setJobs, apps, active, setApps, setActive, onError }: { username:string; focus: number | null; setJobs: (jobs: Job[]) => void; apps: Application[]; active: number; setApps: (a: Application[]) => void; setActive: (n: number) => void; onError: (e: string) => void }) {
  const { runs } = useRunning()
  const [filter, setFilter] = useState('All')
  const [selected, setSelected] = useState(focus)
  const shown = apps.filter(a => filter === 'All' || !!a.applied_at === (filter === 'Applied'))
  const a = shown.find(a => a.id === selected) ?? shown[0]
  const openId = a?.id ?? null
  const [uploads,setUploads]=useState({resume:0,cover_letter:0})
  const [area,setArea] = useState('Job Description')
  const [full, setFull] = useState<ApplicationFull | null>(null)
  const [ask, setAsk] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (openId === null) return setFull(null)
    let current = true
    jobsApi.application(openId).then((r) => { if (current) setFull(r.application) }).catch((e: Error) => onError(e.message))
    return () => { current = false }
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
  const reload = async (id: number) => {
    // The list too: its pills say what this job has
    const [one, list] = await Promise.all([jobsApi.application(id), jobsApi.applications()])
    setFull(prev=>prev?.id===id ? one.application : prev)
    setApps(list.applications)
  }
  // Letters and resumes finish on the site, perhaps while another tab was open: look when this opens and after each ends
  const ended = runs.filter(r => r.ended).map(r => r.kind + r.id + r.ended).sort().join()
  useEffect(() => { void refreshRuns(); resumeSearches() }, [])
  useEffect(() => {
    if (!ended) return
    if (openId !== null) void reload(openId).catch((e: Error) => onError(e.message))
    else void jobsApi.applications().then(r => setApps(r.applications)).catch(() => null)
  }, [ended])
  return (
    <div className="shortlist-grid ms:grid ms:flex-1 ms:min-h-0 ms:min-w-0 ms:grid-rows-[minmax(0,1fr)] ms:grid-cols-[minmax(0,1fr)] ms:min-[901px]:grid-cols-[clamp(18rem,27vw,32rem)_minmax(0,1fr)] ms:gap-3" data-open={selected === openId && openId !== null ? '1' : '0'}>
      <section className="jobs-listcol panel ms:min-h-0 ms:overflow-auto" aria-label="Shortlisted jobs">
        <div className="controls match-status">
          {['All','Not applied','Applied'].map(label =>
            <button key={label} className="chip" aria-pressed={filter === label} onClick={() => {
              setFilter(label); setSelected(null); setArea('Job Description')
            }}>{label} <span className="chip-n">{apps.filter(a => label === 'All' || !!a.applied_at === (label === 'Applied')).length}</span></button>)}
        </div>
        {!shown.length && <p className="empty muted">{apps.length ? 'No jobs match this filter.' : 'Add a role from Job Search.'}</p>}
        <ul className="job-rows">
          {shown.map(a => <li key={a.id}>
            <button className={`job-row${openId === a.id ? ' on' : ''}`} aria-current={openId === a.id}
              onClick={() => { setSelected(a.id); setArea('Job Description') }}>
              <span className="job-mono" aria-hidden="true">{a.company[0]?.toUpperCase()}</span>
              <span className="job-row-main"><strong>{a.title}</strong>
                <span className="job-row-sub">{a.company}</span>
                <JobParts a={a} />
              </span>
              {(a.fit ?? a.pre_score ?? null) !== null && <FitRing job={a} />}
            </button>
          </li>)}
        </ul>
      </section>
      <section key={openId} aria-label="Selected job" className="panel ms:min-w-0 ms:min-h-0 ms:overflow-auto ms:overscroll-contain ms:[overflow-wrap:anywhere]">
        <button className="link-button jobs-back" onClick={() => setSelected(null)}>Back to shortlist</button>
        {!a && <p className="muted">No role selected.</p>}
        {a && (
        <article key={a.id} className="saved-role ms:w-full ms:min-w-0">
          <div className="job-main">
            <h3>{a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer">{a.title}</a> : a.title}</h3>
            <div className="job-meta">
              <strong>{a.company}</strong>
              <span>{!a.applied_at ? 'Shortlisted' : 'Applied ' + fmt(a.applied_at)}</span>
              {a.id === active && <span className="job-tag">Practising for this job</span>}
              {!a.jd_chars && <span className="job-tag warn">No job description yet</span>}
              {a.context_chars ? <span className="job-tag">Research added</span> : <span className="job-tag warn">No research yet</span>}
            </div>
          <div className="job-side">
            {full?.id !== a.id && <button disabled>Loading job details...</button>}
            {!a.applied_at ? <button disabled={busy} onClick={() => void run(async () => { setApps((await jobsApi.setApplication(a.id, { markApplied: true })).applications) })}>I've applied</button> : <select value={a.status} onChange={(e) => void run(async () => setApps((await jobsApi.setApplication(a.id, { status: e.target.value })).applications))} aria-label="Where it is">
              {APP_STATUS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>}
            {a.applied_at && a.job_id !== null && (
              <button onClick={() => (a.context_chars > 0 || a.letter_chars > 0 || a.context_file ? window.confirm(`Undo applying to ${a.title} at ${a.company}? The research, cover letter and files kept with this application are removed; the role goes back on your list as Interested.`) : true) && void run(async () => { const r = await jobsApi.undoApplication(a.id); setApps(r.applications); setActive(r.active) })} disabled={busy} title="Takes the application away again and puts the role back on your list as Interested">Undo apply</button>
            )}
            {!a.applied_at && <button disabled={busy} onClick={() => void run(async () => {
              const r = await jobsApi.returnToSearch(a.id)
              setJobs(r.jobs); setApps(r.applications); setActive(r.active); setSelected(null); setArea('Job Description')
            })}>Move back to Job Search</button>}
            <button className="primary" disabled={busy} title="Job description, resume, cover letter and research" onClick={()=>void run(async()=>{
              const { downloadApplication } = await import('./applicationZip')
              await downloadApplication(username,a.id)
            })}>Download application documents (.zip)</button>
          </div>
            {full?.id === a.id && (
              <div className="job-more ms:min-w-0 ms:[&>*]:min-w-0">
                <nav className="job-sections" aria-label="Job details">
                  {['Job Description','Resume','Cover Letter','Research','Chat','Auto Fill Application'].map(section =>
                    <button key={section} aria-pressed={area === section} onClick={()=>setArea(section)}>{section}</button>)}
                </nav>
                <div hidden={area !== 'Job Description'}>
                <DescriptionCard key={full.job_description+full.jd_file+full.id} job={full} refresh={()=>reload(a.id)}/>
                <label className="upload-button">Upload job description<input className="visually-hidden" type="file" accept=".pdf,.docx,.txt,.md" disabled={busy} onChange={e=>{
                  const file=e.target.files?.[0]
                  e.target.value=''
                  if (file) void run(async()=>{ await jobsApi.upload(a.id,'job_description',file); await reload(a.id) })
                }}/></label>

                <label className="jobs-field wide"><span>Notes</span><textarea rows={2} defaultValue={a.notes} onBlur={(e) => e.target.value !== a.notes && void run(async () => setApps((await jobsApi.setApplication(a.id, { notes: e.target.value })).applications))} /></label>
                </div>
                <div hidden={area !== 'Research'}>
                <Research a={a} full={full} busy={busy} run={run} reload={() => reload(a.id)} />
                </div>
                <ApplicationChat key={full.id} job={full} visible={area==='Chat'}/>
                {area === 'Auto Fill Application' && <ApplicationFill job={full} />}
                <div hidden={area !== 'Resume'}>
                  <TailorDialog key={a.id+'-'+uploads.resume} kind="app" id={a.id} title={a.title} company={a.company}
                    original={full.originals?.resume} visible={area==='Resume'} initial={full.resume} onChanged={()=>void reload(a.id)} />
                  <Replacement job={full} kind="resume" disabled={busy} refresh={async()=>{await reload(a.id);setUploads(u=>({...u,resume:u.resume+1}))}} />
                </div>
                <div hidden={area !== 'Cover Letter'}>
                  <Replacement job={full} kind="cover_letter" disabled={busy} refresh={async()=>{await reload(a.id);setUploads(u=>({...u,cover_letter:u.cover_letter+1}))}} />
                <LetterHistory key={a.id+'-'+uploads.cover_letter} job={full} busy={busy}
                  changed={()=>void reload(a.id)} />
                {(JSON.parse(full.documents_json || '[]') as { name: string; text: string }[]).map((d, i) => (
                  <div key={i} className="job-letter"><strong>{d.name}</strong><pre>{d.text}</pre><button onClick={() => void navigator.clipboard.writeText(d.text).catch(() => null)}>Copy</button></div>
                ))}
                <div className="controls">
                  <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Other document, e.g. answers to the selection criteria" aria-label="Which document to write" />
                  <button onClick={() => void run(async () => (await jobsApi.write('applications', a.id, 'document', ask, coachModel()), setAsk(''), await reload(a.id)))} disabled={busy || !ask.trim()}>Write it</button>
                </div>
                </div>
              </div>
            )}
          </div>
        </article>
        )}
      </section>
    </div>
  )
}

/** The job's additional context: research on its interview (process, questions candidates report, advice), made with AI
 *  from Glassdoor, Reddit and the like (the request below, run in Claude with a signed-in browser). The member gets it as a
 *  PDF (user, 2026-12-16), shown here and kept for download; research uploaded as Word or text, or typed, is made into one.
 *  Its words are kept beside it for the AI (Bespoke Questions, the coach, the interviewer), not shown. */
function Research({ a, full, busy, run, reload }: { a: Application; full: ApplicationFull; busy: boolean; run: (f: () => Promise<void>) => Promise<void>; reload: () => Promise<void> }) {
  const research = useJobModel('Research')
  // The search and its report live outside this screen (running.ts): leaving it stops and loses nothing
  const found = useRunning().searches[a.id]
  const searching = found?.status === 'running'
  const updates = found?.status === 'done' ? found.updates : undefined
  const report = found?.status === 'done' && !updates ? found.text : null
  const leetcode = useLeetCode(a.id).kept
  const search = (checking = false) => {
    setNote(null)
    if (!checking && leetcode === null) collectLeetCode(a.id, a.company, { quiet: true }) // beside it, when nothing is kept yet
    void startSearch(a.id, research.model(), checking)
  }
  // Since when "Check updates" looks: asked again when the research changes and when a check ends or is put away
  const [since, setSince] = useState<{ since: string; from: string } | null>(null)
  useEffect(() => {
    let active = true
    jobsApi.updatesSince(a.id).then((s) => { if (active) setSince(s) }).catch(() => { if (active) setSince(null) })
    return () => { active = false }
  }, [a.id, full.updated_at, found?.status])
  const ask = RESEARCH_PROMPT.replace('[COMPANY]', a.company).replace('[JOB TITLE]', a.title).replace(' in [COUNTRY OR CITY]', '')
  const [note, setNote] = useState<string | null>(null)
  const typed = useRef<HTMLTextAreaElement>(null)
  const isPdf = !!a.context_file && /\.pdf$/i.test(a.context_file)
  const refresh = reload
  const tooBig = 'The original file could not be saved. Please keep your copy.'
  const pdfTitle = `${a.company}: ${a.title}`
  const pdfName = `Interview research - ${a.company} - ${a.title}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ')
  // The research as a PDF made from its words, kept with the job; the words go with it for the AI
  const asPdf = async (text: string,edit?:{question:string;reply:string;stamp:string}) => {
    const blob = await researchPdf(text, pdfTitle)
    const r = await jobsApi.upload(a.id, 'context', new File([blob], pdfName, { type: 'application/pdf' }), text,edit)
    if (!r.file_kept) setNote(tooBig)
  }
  const upload = (kind: 'context' | 'job_description', f: File | undefined) => f && void run(async () => {
    setNote(null)
    const r = await jobsApi.upload(a.id, kind, f)
    if (kind === 'context' && !/\.pdf$/i.test(f.name) && r.text) await asPdf(r.text)
    else if (kind === 'context' && !r.file_kept) setNote(tooBig)
    await refresh()
  })
  return (
    <ResearchHistory job={full} busy={busy || searching} run={run} model={research.model} save={asPdf} refresh={refresh} title={pdfTitle} name={pdfName}>
    <div className="job-research">
      {found?.error && <p role="alert">{found.error}</p>}
      {!!full.context.trim() && report === null && <div className="controls">
        <button disabled={busy || searching} onClick={() => search(true)}>{searching && found?.checking ? 'Checking updates...' : 'Check updates'}</button>
        {!!since?.since && <small className="muted">New since the last {since.from} on {new Date(since.since).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}: people hired or rejected and what they said, offers and pay, interviews, questions.</small>}
      </div>}
      {updates && <ResearchUpdates found={updates} by={found?.by ?? ''} busy={busy}
        add={() => void run(async () => {
          // The PDF is made again from the words with the updates in them; the one before stays in the version history
          const text = withUpdates(full.context, found?.text ?? '')
          await jobsApi.updatesSeen(a.id, updates)
          await asPdf(text, { question: '', reply: `Added updates: ${updatesTitle(updates)}`, stamp: full.updated_at })
          dropSearch(a.id)
          await refresh()
        })}
        drop={() => void run(async () => { if (!isEmpty(updates)) await jobsApi.updatesSeen(a.id, updates); dropSearch(a.id) })} />}
      {report !== null ? <>
        <div className="controls">
          <strong>New research, not saved yet</strong> <small className="muted">{found?.by}</small>
          <button className="primary" disabled={busy} onClick={() => void run(async () => { await asPdf(report); dropSearch(a.id); await refresh() })}>{a.context_chars ? 'Replace saved research' : 'Save research'}</button>
          <button disabled={busy} onClick={() => dropSearch(a.id)}>Discard</button>
        </div>
        <ResearchPdf title={pdfTitle} name={pdfName} text={report} />
      </> : isPdf ? <ResearchPdf title={pdfTitle} name={a.context_file ?? pdfName} url={`${jobsApi.fileUrl(a.id, 'context', true)}&v=${encodeURIComponent(full.updated_at)}`} />
        : full.context.trim() ? <ResearchPdf title={pdfTitle} name={pdfName} text={full.context} /> : null}
      {note && <p className="muted small-text" role="status">{note}</p>}
      <div className="controls">
        {research.picker(searching)}
        <button disabled={busy || searching} onClick={() => search()}>{searching && !found?.checking ? 'Searching interview reports...' : 'Search interview reports'}</button>
        <label className="upload-button">Upload research<input className="visually-hidden" type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => (upload('context', e.target.files?.[0]), (e.target.value = ''))} disabled={busy} /></label>
      </div>
      <p className="muted small-text">Codex or Claude Code searches the web in the background for public interview reports on Glassdoor, Reddit, LinkedIn, Blind and employer pages, using only the company and role, and collects every interview question it can find for Bespoke Questions. It takes about 15 minutes. No browser tabs open. The search continues if the page is left, and its PDF waits here to be saved.</p>
      <details open>
        <summary>LeetCode problems</summary>
        <LeetCodeCollect key={a.id} id={a.id} company={a.company} />
      </details>
      <details>
        <summary>How to make the research PDF</summary>
        <p className="muted">Paste this into a web-enabled assistant with your browser signed in to Glassdoor and Reddit, then upload the PDF it saves.</p>
        <pre className="context-prompt">{ask}</pre>
        <button onClick={() => void navigator.clipboard.writeText(ask).catch(() => null)}>Copy the request</button>
      </details>
      <details>
        <summary>Type or paste the research instead</summary>
        <p className="muted small-text">It is made into a PDF and replaces the research kept for this job.</p>
        <textarea ref={typed} rows={8} placeholder="Interview stages, questions candidates were asked, what interviewers value, facts about the company" />
        <button onClick={() => { const t = typed.current?.value.trim() ?? ''; if (t) void run(async () => { setNote(null); await asPdf(t); if (typed.current) typed.current.value = ''; await refresh() }) }} disabled={busy}>Make the PDF</button>
      </details>
    </div>
    </ResearchHistory>
  )
}

function Companies({ ready, companies, jobs, onIgnore, onChange, onError }: { ready: boolean; onIgnore: (company: string, on: boolean) => Promise<void>; companies: Company[]; jobs: Job[]; onChange: () => void; onError: (e: string) => void }) {
  const [find, setFind] = useState<ScanState | null>(null)
  const [schedule, setSchedule] = useState<{ weekly: boolean; last: number } | null>(null)
  const [finding, setFinding] = useState(false)
  const [found, setFound] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const lacking = companies.filter((c) => !c.ignored && !c.ats && !c.careers_url)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const collect = async (st: ScanState) => {
    const r = st.result
    if (!r) return
    if (localStorage.getItem('ms.find.stored') === st.id) return
    const cs = r.companies as Record<string, unknown>[]
    const s = r.stats as { feeds: number; pages: number; nothing: number; discovered?: number; discovery_at?: string }
    let added = 0
    const out: string[] = []
    for (let i = 0; i < cs.length; i += 200) { const r = await jobsApi.saveCompanies(cs.slice(i, i + 200), s.discovered != null); added += r.saved; out.push(...(r.removed ?? [])) }
    if (s.discovery_at) {
      setSchedule(await jobsApi.discovery({ last: Date.parse(s.discovery_at) }))
      setFound('Checked ' + s.discovered + ' potential suppliers. Added ' + added + ' employers to the scan queue.')
    } else {
      setFound('Looked up ' + cs.length + ' employers. Found ' + s.feeds + ' feeds and ' + s.pages + ' careers pages. ' + s.nothing + ' had no result.' + dropped(out))
    }
    localStorage.setItem('ms.find.stored', st.id)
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
    let cancelled = false
    Promise.all([jobsApi.discovery(), ready ? jobsApi.latestFind() : Promise.resolve({ find: null })]).then(async ([d, { find: st }]) => {
      if (cancelled) return
      setSchedule(d)
      if (st?.status === 'running') {
        setFinding(true); setFind(st); watch(st.id)
      } else if (st?.status === 'done' && localStorage.getItem('ms.find.stored') !== st.id) {
        await collect(st)
      } else if (ready && d.weekly && Date.now() - d.last >= 7 * 86400000) {
        await startFind(true)
      }
    }).catch((e: Error) => onError(e.message))
    return () => { cancelled = true }
  }, [ready])
  const startFind = async (discover = false) => {
    setFinding(true); setFound(null)
    try {
      const st = await jobsApi.findCompanies({ discover, companies: discover ? companies.map(({ slug, name }) => ({ slug, name })) : lacking.map((c) => ({ slug: c.slug, name: c.name, sector: c.sector, size: c.size, sydney: c.sydney, remote: c.remote, site_checked: c.site_checked, notes: c.notes })), limit: 20, batch: 5 })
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
      await jobsApi.saveCompanies(rows.map(([name, url]) => ({ name, careers_url: url ?? '' })), false, true)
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
  const counts = new Map<string, number>()
  for (const j of jobs) if (j.status !== 'not_interested') counts.set(j.company_slug, (counts.get(j.company_slug) ?? 0) + 1)
  const open = (c: Company) => counts.get(c.slug) ?? 0
  const [initial, setInitial] = useState('')
  const letter = (c: Company) => c.name.trim().charAt(0).toUpperCase().match(/[A-Z]/)?.[0] ?? '#'
  const [suppliersOnly, setSuppliersOnly] = useState(false)
  const supplier = (c: Company) => /^(AusTender|Buy NSW)/.test(c.notes)
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const flaggedN = companies.filter(c => flagged(c)).length
  const matches = companies.filter(c => (!suppliersOnly || supplier(c)) && (!flaggedOnly || flagged(c)) && c.name.toLowerCase().includes(q.trim().toLowerCase()))
  const initials = new Set(matches.map(letter))
  const shown = initial ? matches.filter(c => letter(c) === initial) : matches
  shown.sort((a, b) => open(b) - open(a) || a.name.localeCompare(b.name))
  return (
    <div className="jobs-list">
      <details className="panel jobs-discover">
        <summary>Discover Australian software companies</summary>
        <p className="muted">Check recent <a href="https://www.tenders.gov.au/" target="_blank" rel="noreferrer">AusTender</a> contracts and <a href="https://buy.nsw.gov.au/supplier/search" target="_blank" rel="noreferrer">Buy NSW</a> suppliers. Your companion writer checks up to 15 new employers for NSW offices or remote work in Australia and finds careers pages.</p>
        <div className="controls">
          <button className="primary" disabled={!ready || finding} onClick={() => void startFind(true)}>Discover companies</button>
          <label><input type="checkbox" disabled={!schedule} checked={!!schedule?.weekly} onChange={e => void jobsApi.discovery({ weekly: e.target.checked }).then(setSchedule, (err: Error) => onError(err.message))} /> Run weekly when I open Companies with my PC connected</label>
          {!!schedule?.last && <span className="muted">Last discovery {new Date(schedule.last).toLocaleString()}</span>}
        </div>
      </details>
      <section className="panel jobs-settings">
        <label className="jobs-field wide">
          <span>Add employers, one a line: name, careers page address. The scan finds their job feed, or learns their careers site once.</span>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Atlassian, https://www.atlassian.com/company/careers/all-jobs\nTransport for NSW, https://jobs.transport.nsw.gov.au/'} />
        </label>
        <button className="primary" onClick={() => void add()} disabled={!text.trim()}>Add</button>
      </section>
      <div className="controls">
        <span className="muted">{companies.length.toLocaleString()} employers: {companies.filter((c) => c.ats).length} with a job feed, {companies.filter((c) => !c.ats && c.careers_url).length} with a careers page</span>
        <button onClick={() => void startFind()} disabled={finding || !ready || !lacking.length} title="Your selected companion writer looks up the careers page and job board of up to 20 companies that have neither, checks each answer, and saves what it finds. Press again to carry on with the next 20.">{finding ? 'Looking up...' : `Find careers pages (${lacking.length.toLocaleString()} have none)`}</button>
        {finding && find && <button onClick={() => void jobsApi.stopFind(find.id).then(setFind, (e: Error) => onError(e.message))} disabled={find.step === 'Stopping'}>Stop</button>}
        <button onClick={() => void seed()} disabled={seeding} title="Adds about 1,400 employers (Australian and global tech, 450 with a public job feed) to your list. Ones you already have are updated, never removed.">{seeding ? 'Adding...' : 'Add the starter list'}</button>
      </div>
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
      <label><input type="checkbox" checked={suppliersOnly} onChange={e => { setSuppliersOnly(e.target.checked); setInitial('') }} /> Government suppliers only ({companies.filter(supplier).length})</label>
      <label title="Scanned for 8 weeks, at least 4 times, without listing one role that passed the title and place rules. Such a company is read every 90 days. Removing one takes it off this list only: what the project's files know about it stays."><input type="checkbox" checked={flaggedOnly} onChange={e => { setFlaggedOnly(e.target.checked); setInitial('') }} /> No fitting roles in 8 weeks, for possible removal ({flaggedN})</label>
      <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setInitial('') }} placeholder="Search your companies" aria-label="Search your companies" />
      {!companies.length && <p className="empty muted">No companies yet. Add the employers you want watched; job boards are scanned either way.</p>}
      <nav className="company-index" aria-label="Companies by first letter">
        {['', ...Array.from('#ABCDEFGHIJKLMNOPQRSTUVWXYZ')].map(k => <button key={k} aria-pressed={initial === k} disabled={!!k && !initials.has(k)} onClick={() => setInitial(k)}>{k || 'All'}</button>)}
      </nav>
      <span role="status" className="muted">{shown.length.toLocaleString()} of {companies.length.toLocaleString()} companies</span>
      <ul className="jobs-companies">
        {shown.map((c) => (
          <li key={c.id}>
            <strong>{c.name}</strong>
            {supplier(c) && <details><summary className="job-tag">{c.notes.split(' ').slice(0, 2).join(' ')}</summary>
              {c.notes.split('\n').map((line, i) => <p key={i}>{line.split(' ').map((token, j) => /^https:\/\//.test(token) ? <a key={j} href={token} target="_blank" rel="noreferrer">View source </a> : token + ' ')}</p>)}
            </details>}
            {c.notes.startsWith('Found in a scan') && <span className="job-tag" title={c.notes}>Found by a scan</span>}
            {open(c) > 0 && <span className="job-tag">{open(c)} open {open(c) === 1 ? 'role' : 'roles'}</span>}
            {flagged(c) && <span className="job-tag warn" title={`Scanned ${c.scans} times since ${c.first_scanned} and it listed no role that fits the search${c.last_role ? ' since ' + c.last_role : ''}. It is now read every 90 days. Remove takes it off this list only.`}>No fitting roles in 8 weeks</span>}
            {flagged(c) && <button onClick={() => void jobsApi.keepCompany(c.id).then(onChange, (e: Error) => onError(e.message))} title="Clears the flag and counts another 8 weeks">Keep watching</button>}
            <span className="muted" title={!c.ats && !c.careers_url && c.lookups ? 'After three lookups that find no careers page the employer is taken off this list.' : undefined}>{c.ats ? `job feed: ${c.ats}` : c.site_how ? 'careers site recipe' : c.careers_url ? 'careers site' : c.lookups ? `no careers page yet, looked up ${c.lookups} of 3 times` : 'no careers page yet'}</span>
            <span className="muted">{c.last_checked || c.site_checked ? `checked ${fmt(c.last_checked > c.site_checked ? c.last_checked : c.site_checked)}` : 'not checked yet'}</span>
            {c.careers_url && <a href={c.careers_url} target="_blank" rel="noopener noreferrer">Careers</a>}
            {c.ignored && <span className="job-tag warn">Ignored</span>}
            <button onClick={() => void onIgnore(c.name, !c.ignored)}>{c.ignored ? 'Unignore' : 'Ignore'}</button>
            <button className="danger" onClick={() => void jobsApi.removeCompany(c.id).then(onChange, (e: Error) => onError(e.message))}>Remove</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

