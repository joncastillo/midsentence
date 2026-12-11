import { useEffect, useState } from 'react'

type Score = { id: string; title: string; score: number }
type Answer = { id: number; question: string; attempt: number; text: string; written: boolean; scores: Score[]; average: number; passed: boolean; strengths: string[]; improvements: string[]; at: string }
type Interview = { id: number; turns: { role: 'candidate' | 'interviewer'; text: string }[]; review: string; at: string }
type Saved = { answers: Answer[]; interviews: Interview[] }

const day = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Everything you have said or written, to read again and to delete: practice answers and finished interviews. */
export function SavedScreen() {
  const [saved, setSaved] = useState<Saved | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [sure, setSure] = useState<string | null>(null) // the row whose Delete has been pressed once

  useEffect(() => {
    fetch('/api/saved', { credentials: 'same-origin' })
      .then(async (r) => (r.ok ? setSaved((await r.json()) as Saved) : setError(r.status === 404 ? 'Saved answers are kept on the website only.' : 'Your saved answers could not be loaded.')))
      .catch(() => setError('Your saved answers could not be loaded.'))
  }, [])

  const remove = async (kind: 'answer' | 'interview', id: number) => {
    const key = `${kind}${id}`
    if (sure !== key) return setSure(key)
    setSure(null)
    const r = await fetch('/api/saved/delete', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, id }) })
    if (!r.ok && r.status !== 404) return setError('That could not be deleted.')
    setSaved((s) => s && { answers: kind === 'answer' ? s.answers.filter((a) => a.id !== id) : s.answers, interviews: kind === 'interview' ? s.interviews.filter((i) => i.id !== id) : s.interviews })
  }

  if (error) return <p className="error" role="alert">{error}</p>
  if (!saved) return <p className="muted" role="status">Loading…</p>
  const toggle = (key: string) => setOpen(open === key ? null : key)
  return (
    <div className="saved">
      <section className="panel">
        <h3>Interviews</h3>
        {!saved.interviews.length && <p className="muted">An interview is saved here when you end it.</p>}
        {saved.interviews.map((i) => {
          const key = `interview${i.id}`
          const first = i.turns.find((t) => t.role === 'interviewer')?.text ?? ''
          return (
            <article key={key} className="saved-row">
              <button className="saved-head" aria-expanded={open === key} onClick={() => toggle(key)}>
                <span className="saved-title">{first.slice(0, 90) || 'Interview'}</span>
                <span className="saved-meta">
                  {day(i.at)} · {i.turns.filter((t) => t.role === 'candidate').length} answers
                </span>
              </button>
              {open === key && (
                <div className="saved-body">
                  {i.turns.map((t, n) => (
                    <p key={n} className={t.role === 'candidate' ? 'saved-you' : 'saved-her'}>
                      <b>{t.role === 'candidate' ? 'You' : 'Interviewer'}</b> {t.text}
                    </p>
                  ))}
                  {i.review && (
                    <>
                      <h4>How it went</h4>
                      <p className="saved-review">{i.review}</p>
                    </>
                  )}
                  <button className="danger" onClick={() => void remove('interview', i.id)}>
                    {sure === key ? 'Press again to delete' : 'Delete'}
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </section>
      <section className="panel">
        <h3>Practice answers</h3>
        {!saved.answers.length && <p className="muted">Each answer you give in Practice, spoken or written, is saved here with its scores.</p>}
        {saved.answers.map((a) => {
          const key = `answer${a.id}`
          return (
            <article key={key} className="saved-row">
              <button className="saved-head" aria-expanded={open === key} onClick={() => toggle(key)}>
                <span className="saved-title">{a.question}</span>
                <span className="saved-meta">
                  {day(a.at)} · {a.written ? 'written' : 'spoken'} · attempt {a.attempt} · <b className={a.passed ? 'good' : ''}>{a.average.toFixed(1)}</b>
                </span>
              </button>
              {open === key && (
                <div className="saved-body">
                  <p className="saved-you">{a.text}</p>
                  <p className="saved-scores">
                    {a.scores.map((s) => (
                      <span key={s.id}>
                        {s.title} <b>{s.score}</b>
                      </span>
                    ))}
                  </p>
                  {a.improvements.length > 0 && (
                    <ul>
                      {a.improvements.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  )}
                  <button className="danger" onClick={() => void remove('answer', a.id)}>
                    {sure === key ? 'Press again to delete' : 'Delete'}
                  </button>
                  {sure === key && <p className="muted small-text">Deleting an answer also takes it out of your progress for that question.</p>}
                </div>
              )}
            </article>
          )
        })}
      </section>
    </div>
  )
}
