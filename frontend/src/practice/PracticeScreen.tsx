import { useCallback, useEffect, useState } from 'react'
import { Art } from '../Art'
import { api, type AvatarStatus } from '../api'
import { Icon } from '../Icons'
import { Drill } from './Drill'
import { key, practiceApi, type CourseResponse, type Group, type Section } from './practiceApi'

type Where = { section: string; group?: string; question?: string }

export function PracticeScreen({ onProfile }: { onProfile: () => void }) {
  const [data, setData] = useState<CourseResponse | null>(null)
  const [where, setWhere] = useState<Where | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [avatar, setAvatar] = useState<AvatarStatus | null>(null)

  const load = useCallback(() => practiceApi.course().then(setData).catch((e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
    let alive = true
    const poll = () => api.avatarStatus().then((s) => alive && setAvatar(s)).catch(() => {})
    poll()
    const t = setInterval(poll, 3000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [load])

  if (!data)
    return (
      <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>
        {error ?? 'Loading your course…'}
      </p>
    )
  const { course, progress } = data
  const count = (s: Section, g?: Group) => {
    const groups = g ? [g] : s.groups
    const all = groups.flatMap((x) => x.questions.map((q) => key(s.id, x.id, q.id)))
    return { done: all.filter((k) => progress[k]?.passed).length, total: all.length }
  }

  const section = where && course.sections.find((s) => s.id === where.section)
  const group = section && where?.group ? section.groups.find((g) => g.id === where.group) : undefined
  const qIndex = group && where?.question ? group.questions.findIndex((q) => q.id === where.question) : -1
  // The public address has no animated interviewer: a still picture, and the visitor's device speaks for her.
  const hosted = !!(avatar as { hosted?: boolean } | null)?.hosted
  const interviewerOff = avatar && !avatar.neural.connected && !hosted

  // Advice is about your own experience only when the coach knows it: point at the Profile tab while something is missing.
  const missing = [!data.profile.resume.trim() && 'your resume', !data.profile.job_description.trim() && 'the job description'].filter(Boolean).join(' and ')
  const profileNote = (need: boolean) =>
    missing ? (
      <p className="notice profile-note">
        <span>
          {need ? `These questions are written from your profile: add ${missing} first.` : `Add ${missing} for advice about your own experience and this exact role.`}
        </span>
        <button onClick={onProfile}>Open your profile</button>
      </p>
    ) : null

  const startInterviewer = () => api.avatarStart().then(() => api.avatarStatus().then(setAvatar)).catch((e: Error) => setError(e.message))

  const banner = interviewerOff && (
    <div className="notice" role="status">
      {avatar!.neural.worker_running ? (
        <>
          <span className="spinner" aria-hidden="true" />
          <span>Your interviewer is getting ready. This takes about a minute.</span>
        </>
      ) : (
        <>
          <span>Your interviewer isn't switched on yet. You can still practise and get written feedback.</span>
          <button onClick={() => void startInterviewer()}>Start the interviewer</button>
        </>
      )}
    </div>
  )

  if (section && group && qIndex >= 0) {
    const question = group.questions[qIndex]
    return (
      <>
        {banner}
        <Drill
          section={section}
          group={group}
          question={question}
          hasNext={qIndex + 1 < group.questions.length}
          onNext={() => setWhere({ section: section.id, group: group.id, question: group.questions[qIndex + 1].id })}
          onBack={() => setWhere({ section: section.id })}
          onScored={() => void load()}
          interviewerOn={!!avatar?.neural.connected}
          browserVoice={hosted}
        />
      </>
    )
  }

  if (section) {
    const generate = (g: Group) => {
      setBusy(g.id)
      setError(null)
      practiceApi
        .generate(section.id, g.id)
        .then(load)
        .catch((e: Error) => setError(e.message))
        .finally(() => setBusy(null))
    }
    return (
      <div className="practice">
        <button className="link back" onClick={() => setWhere(null)}>
          <Icon name="back" />
          All sections
        </button>
        <div className="section-head">
          <div>
            <h3 className="section-title">{section.title}</h3>
            <p className="muted">{section.summary}</p>
          </div>
          <Art ids={[section.id]} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {section.kind === 'generated' ? (
          profileNote(true) ?? (
            <p className="muted">
              Written from the resume and job description in your profile.{' '}
              <button className="link" onClick={onProfile}>
                Change them
              </button>
            </p>
          )
        ) : (
          profileNote(false)
        )}
        {section.groups.map((g) => {
          const c = count(section, g)
          return (
            <section key={g.id} className="panel group">
              <header className="group-head">
                <Art className="group-art" ids={[`g_${g.id}`]} />
                <div>
                  <h4>{g.title}</h4>
                  <p className="muted">{g.summary}</p>
                </div>
                {c.total > 0 && (
                  <span className={c.done === c.total ? 'badge pass' : 'tally'}>
                    {c.done === c.total && <Icon name="check" />}
                    {c.done} of {c.total} passed
                  </span>
                )}
              </header>
              {section.kind === 'generated' && (
                <button disabled={busy !== null} onClick={() => generate(g)}>
                  {busy === g.id ? 'Writing questions for your role…' : g.questions.length ? 'Write new questions' : 'Write my questions'}
                </button>
              )}
              <ol className="questions">
                {g.questions.map((q) => {
                  const p = progress[key(section.id, g.id, q.id)]
                  return (
                    <li key={q.id}>
                      <button className="question" onClick={() => setWhere({ section: section.id, group: g.id, question: q.id })}>
                        <Art className="q-art" ids={[q.id]} />
                        <span className="q-text">{q.text}</span>
                        <span className={`badge ${p ? (p.passed ? 'pass' : '') : 'new'}`}>
                          {p?.passed && <Icon name="check" />}
                          {p ? (p.passed ? `Passed · ${p.best.toFixed(1)}` : `Best so far ${p.best.toFixed(1)}`) : 'New'}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            </section>
          )
        })}
      </div>
    )
  }

  // Where to pick up: the first question not passed yet.
  const started = Object.keys(progress).length > 0
  const next = (() => {
    for (const s of course.sections)
      for (const g of s.groups) {
        const i = g.questions.findIndex((q) => !progress[key(s.id, g.id, q.id)]?.passed)
        if (i >= 0) return { s, g, i, p: progress[key(s.id, g.id, g.questions[i].id)] }
      }
    return null
  })()

  return (
    <div className="practice">
      {banner}
      {error && <p className="error" role="alert">{error}</p>}
      {profileNote(false)}
      {next && (
        <section className="panel hero">
          <div className="hero-text">
            <p className="eyebrow">{started ? 'Continue' : 'Start here'}</p>
            <h3>{next.s.title}</h3>
            <p className="muted">
              {next.g.title} · question {next.i + 1} of {next.g.questions.length}
              {next.p ? ` · best so far ${next.p.best.toFixed(1)}` : ''}
            </p>
            <p className="hero-question">{next.g.questions[next.i].text}</p>
            <button className="primary big" onClick={() => setWhere({ section: next.s.id, group: next.g.id, question: next.g.questions[next.i].id })}>
              {started ? 'Resume practice' : 'Start practising'}
            </button>
          </div>
          <Art className="hero-art" ids={[next.g.questions[next.i].id, `g_${next.g.id}`, next.s.id]} />
        </section>
      )}
      <div className="sections">
        {course.sections.map((s, i) => {
          const c = count(s)
          const complete = c.total > 0 && c.done === c.total
          return (
            <button key={s.id} className={`panel section-card ${complete ? 'complete' : ''}`} onClick={() => setWhere({ section: s.id })}>
              <span className="section-art" aria-hidden="true">
                <Art ids={[s.id]} />
              </span>
              <span className="section-top" aria-hidden="true">
                <span className="section-step">{i + 1}</span>
                <Icon name="chevron" />
              </span>
              <h3>{s.title}</h3>
              <p className="muted">{s.summary}</p>
              <span className="bar" aria-hidden="true">
                <span style={{ width: c.total ? `${(100 * c.done) / c.total}%` : 0 }} />
              </span>
              <p className="tally">
                {complete && <Icon name="check" />}
                {c.total ? `${c.done} of ${c.total} answers passed` : 'Made from your resume and the job description'}
              </p>
            </button>
          )
        })}
      </div>
    </div>
  )
}
