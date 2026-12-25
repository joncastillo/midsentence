import { useState } from 'react'
import { collectLeetCode, useLeetCode } from './leetcode'

/** Collects the LeetCode problems tagged with a job's company, and says how it went. */
export function LeetCodeCollect({ id, company }: { id: number; company: string }) {
  const { step, error, note, choices, kept } = useLeetCode(id)
  const [name, setName] = useState(company)
  return (
    <div className="leet-collect">
      <div className="controls">
        <label className="job-model">Company on LeetCode<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} disabled={!!step} /></label>
        <button disabled={!!step || !name.trim()} onClick={() => collectLeetCode(id, name.trim())}>{step ? 'Collecting...' : kept ? 'Collect again' : 'Get LeetCode problems'}</button>
      </div>
      {step && <p role="status">{step}...</p>}
      {error && <p role="alert">{error}</p>}
      {choices.length > 0 && <div className="controls">{choices.map((c) => <button key={c.slug} onClick={() => { setName(c.name); collectLeetCode(id, c.name, { slug: c.slug }) }}>{c.name} ({c.questionCount})</button>)}</div>}
      {note && <p className="muted small-text" role="status">{note}</p>}
      <p className="muted small-text">
        {kept && <><strong>{kept.name}</strong>, collected {new Date(kept.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}. They are in Bespoke Questions under LeetCode problems. </>}
        Read through a LeetCode account signed in to this Chrome. LeetCode shows company lists to Premium accounts. A company's problems are collected once and shared by everyone here for three months.
      </p>
    </div>
  )
}
