import { useState } from 'react'
import type { Job } from './jobsApi'
import type { scanQueue } from './queue'

function stamp(ms: number) {
  return ms ? new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Never'
}

function Row({ name, method, state, last, due, jobs }: { name: string; method: string; state: string; last: number; due: number; jobs: Job[] }) {
  return <details className="queue-row">
    <summary>
      <span><strong>{name}</strong><small>{method}</small></span>
      <span><b className="job-tag" data-state={state}>{state}</b>{state === 'Waiting' && <small>Due {stamp(due)}</small>}</span>
      <span><small>Last scan</small>{stamp(last)}</span>
      <span>{jobs.length} {jobs.length === 1 ? 'job' : 'jobs'} ▾</span>
    </summary>
    {jobs.length ? <ul>{jobs.map(j => <li key={j.id}>{j.url ? <a href={j.url} target="_blank" rel="noopener noreferrer">{j.title}</a> : j.title} · {j.company} · {j.location}</li>)}</ul> : <p className="muted">No saved matches for this source.</p>}
  </details>
}

export function ScanQueue({ plan, jobs, lastBoard }: { plan: ReturnType<typeof scanQueue>; jobs: Job[]; lastBoard: number }) {
  const [filter, setFilter] = useState('Scannable')
  const [term, setTerm] = useState('')
  const [count, setCount] = useState(50)
  const matches = (name: string, state: string) => (filter === 'All' || (filter === 'Scannable' && state !== 'Needs lookup' && state !== 'Off' && state !== 'Ignored') || state === filter) && name.toLowerCase().includes(term.trim().toLowerCase())
  const rows = plan.rows.filter(r => matches(r.c.name, r.state))
  const state = !plan.boards.length ? 'Off' : plan.boardPending ? 'Pending' : 'Waiting'
  return <section className="panel scan-queue">
    <strong>{plan.pending.length} employers pending · Job boards {state.toLowerCase()}</strong>
    <p className="muted">A scan checks the pending sources. Queued employers follow in later batches; Continuous scanning goes through them all. Expand a row for saved jobs.</p>
    <div className="controls">
      <input type="search" placeholder="Search employers" aria-label="Search scan queue" value={term} onChange={e => { setTerm(e.target.value); setCount(50) }} />
      <select aria-label="Scan status" value={filter} onChange={e => { setFilter(e.target.value); setCount(50) }}>
        {['Scannable', 'All', 'Pending', 'Queued', 'Waiting', 'Needs lookup', 'Off', 'Ignored'].map(s => <option key={s}>{s}</option>)}
      </select>
      <span className="muted">{rows.length} employers</span>
    </div>
    {matches('Job boards ' + plan.boards.join(' '), state) && <Row name="Job boards" method={plan.boards.join(' · ') || 'Disabled'} state={state} last={lastBoard} due={plan.boardDue} jobs={jobs.filter(j => !j.direct)} />}
    {rows.slice(0, count).map(r => <Row key={r.c.slug} name={r.c.name} method={r.method || 'Careers page not known yet: Continuous scanning looks it up'} state={r.state} last={r.last} due={r.due} jobs={jobs.filter(j => j.company_slug === r.c.slug)} />)}
    {rows.length > count && <button onClick={() => setCount(count + 50)}>Show 50 more</button>}
  </section>
}
