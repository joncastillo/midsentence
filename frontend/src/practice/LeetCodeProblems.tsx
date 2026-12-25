import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Icon } from '../Icons'
import { LeetCodeCollect } from '../jobs/LeetCodeCollect'
import { loadLeetCode, useLeetCode } from '../jobs/leetcode'
import type { TechnicalJob } from './technical/exercises'
import type { LeetProblem, LeetSet } from './technical/leetcode'
import { triedProblems, type Tried } from './technical/Submissions'

const Room = lazy(() => import('./technical/Room'))
const RECENT = ['30 days', '3 months', '6 months'] // each also holds the ones before it

/** Bespoke Questions, LeetCode problems (user, 2026-12-25): the ones tagged with the company, each opened as a coding round. */
export function LeetCodeProblems({ job, onBack }: { job: TechnicalJob; onBack: () => void }) {
  const { kept } = useLeetCode(job.id)
  const [set, setSet] = useState<LeetSet | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<LeetProblem | null>(null)
  const [tried, setTried] = useState<Tried>({})
  useEffect(() => {
    if (open) return
    let active = true
    triedProblems().then((t) => { if (active) setTried(t) }).catch(() => {})
    return () => { active = false }
  }, [open])
  const [find, setFind] = useState('')
  const [level, setLevel] = useState('')
  const [recent, setRecent] = useState('')
  useEffect(() => {
    if (!kept) return
    let active = true
    loadLeetCode(job.id).then((s) => { if (active) { setSet(s); setError('') } }).catch((e: Error) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [job.id, kept])
  const shown = useMemo(() => (set?.problems ?? []).filter((p) =>
    (!level || p.difficulty === level) && (!recent || (!!p.recent && RECENT.indexOf(p.recent) <= RECENT.indexOf(recent))) &&
    (!find.trim() || (p.id + ' ' + p.title + ' ' + p.topics.join(' ')).toLowerCase().includes(find.trim().toLowerCase()))), [set, level, recent, find])
  const round = job.rounds.find((r) => r.kind === 'coding')
  return (
    <div className="practice practice-section leet">
      <button className="link back" onClick={onBack}><Icon name="back" />All sections</button>
      <div className="section-head"><div>
        <h3 className="section-title">LeetCode problems</h3>
        <p className="muted">{job.company}, {job.title}. Each opens in the coding room with the interviewer, by live voice or turn by turn.</p>
      </div></div>
      <section className="panel leet-panel">
        {kept === undefined ? <p role="status">Loading...</p> : <>
          {kept ? <details><summary>{kept.name}</summary><LeetCodeCollect id={job.id} company={set?.company.name ?? job.company} /></details> : <LeetCodeCollect id={job.id} company={job.company} />}
          {error && <p className="error" role="alert">{error}</p>}
          {kept && !set && !error && <p role="status">Loading...</p>}
          {set && <>
            <div className="controls leet-filters">
              <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a problem or a topic" aria-label="Find a problem or a topic" />
              <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Difficulty"><option value="">Any difficulty</option>{['Easy', 'Medium', 'Hard'].map((d) => <option key={d}>{d}</option>)}</select>
              <select value={recent} onChange={(e) => setRecent(e.target.value)} aria-label="Asked"><option value="">Asked at any time</option>{RECENT.map((r) => <option key={r} value={r}>Last {r}</option>)}</select>
              <small className="muted">{shown.length} of {set.problems.length}</small>
            </div>
            <ol className="questions leet-list">
              {shown.map((p) => <li key={p.slug}>
                <button className="question" disabled={!p.html || !round} title={p.html ? undefined : 'LeetCode did not show this statement to the account'} onClick={() => setOpen(p)}>
                  <span className="q-text">{p.id}. {p.title}</span>
                  {tried[p.slug] && <span className="badge">{tried[p.slug].solved ? 'Solved' : 'Tried'}</span>}
                  {p.recent && <span className="badge new">Last {p.recent}</span>}
                  <span className="badge">{p.html ? p.difficulty : 'Not available'}</span>
                </button>
              </li>)}
            </ol>
          </>}
        </>}
      </section>
      {open && round && <Suspense fallback={<span>Opening...</span>}><Room job={job} description={job.description} offer={round} problem={open} close={() => setOpen(null)} /></Suspense>}
    </div>
  )
}
