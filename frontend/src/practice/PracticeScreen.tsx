import { useCallback, useEffect, useState } from 'react'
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
          <img src={`/art/${section.id}.jpg`} alt="" width={1024} height={768} onError={(e) => (e.currentTarget.hidden = true)} />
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
                <img className="group-art" src={`/art/q/g_${g.id}.jpg`} alt="" width={640} height={480} loading="lazy" onError={(e) => (e.currentTarget.hidden = true)} />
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
                        <img className="q-art" src={`/art/q/${q.id}.jpg`} alt="" width={640} height={480} loading="lazy" onError={(e) => (e.currentTarget.hidden = true)} />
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

  return (
    <div className="practice">
      {banner}
      <p className="lede">
        Pick a section. Your interviewer asks, you answer aloud, and you get a score with advice. Try again until each
        answer reaches {course.pass_average.toFixed(1)} out of 5.
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {profileNote(false)}
      <div className="ticker" aria-hidden="true">
        <div>
          {[0, 1].map((half) => (
            <span key={half}>
              {course.sections
                .flatMap((s) => s.groups.flatMap((g) => g.questions.slice(0, 1)))
                .slice(0, 10)
                .map((q) => (
                  <i key={q.id}>{q.text}</i>
                ))}
            </span>
          ))}
        </div>
      </div>
      <div className="sections">
        {course.sections.map((s, i) => {
          const c = count(s)
          const complete = c.total > 0 && c.done === c.total
          return (
            <button key={s.id} className={`panel section-card ${complete ? 'complete' : ''}`} onClick={() => setWhere({ section: s.id })}>
              <span className="section-art" aria-hidden="true">
                <img src={`/art/${s.id}.jpg`} alt="" width={1024} height={768} loading="lazy" onError={(e) => (e.currentTarget.parentElement!.hidden = true)} />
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
