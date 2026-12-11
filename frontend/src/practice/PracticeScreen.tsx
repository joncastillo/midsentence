import { useCallback, useEffect, useState } from 'react'
import { Panes } from '../Panes'
import { Art } from '../Art'
import { api, type AvatarStatus } from '../api'
import { Icon } from '../Icons'
import { Drill } from './Drill'
import { key, practiceApi, type CourseResponse, type Group, type Section } from './practiceApi'

type Where = { section: string; group?: string; question?: string }

/** Generic questions (the fixed sections) or Customized questions (the sections written from the person's profile). */
export function PracticeScreen({ onProfile, kind }: { onProfile: () => void; kind: 'fixed' | 'generated' }) {
  const [data, setData] = useState<CourseResponse | null>(null)
  const [where, setWhere] = useState<Where | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [avatar, setAvatar] = useState<AvatarStatus | null>(null)

  const load = useCallback(() => practiceApi.course().then(setData).catch((e: Error) => setError(e.message)), [])
  // Who will write them, for the button's hover. Asked when the screen opens and again on each hover: the site checks
  // that the companion answers at that moment. The PC app has no such route and says nothing.
  const [writer, setWriter] = useState('')
  const [wrote, setWrote] = useState('') // after a run: who actually wrote the groups
  const askWriter = useCallback(() => {
    if (kind !== 'generated') return
    practiceApi
      .writer()
      .then((w) =>
        setWriter(
          w.by === 'companion'
            ? w.model === 'codex'
              ? 'Codex on the companion will write them (it answered just now). The free Llama takes over if it stops answering.'
              : `Claude ${w.model.replace(/^./, (c) => c.toUpperCase())}, through Claude Code on the companion, will write them (it answered just now). The free Llama takes over if it stops answering.`
            : `The free ${w.model} on Cloudflare will write them: no companion that writes answered for this device.`,
        ),
      )
      .catch(() => {})
  }, [kind])
  useEffect(askWriter, [askWriter])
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
        {error ?? 'Loading your course...'}
      </p>
    )
  const { progress } = data
  const hasProfile = !!(data.profile.resume || data.profile.job_description)
  const course = { ...data.course, sections: data.course.sections.filter((s) => (s.kind === 'generated') === (kind === 'generated')) }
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

  // The groups to write: those whose questions do not match the resume, job description and context as they are now.
  // (The PC app does not say, so there every group counts.)
  const due = data.course.sections
    .filter((s) => s.kind === 'generated')
    .flatMap((s) => s.groups.map((g) => ({ s, g })))
    .filter((x) => !data.stale || data.stale.includes(`${x.s.id}/${x.g.id}`))
  /** Writes them, one request a group. What was written stays written if a later one fails, and only the rest is due next time. */
  const writeNew = async () => {
    setError(null)
    const by: Record<string, number> = {}
    let why = ''
    let todo = due
    let caps: string[] = []
    try {
      if (data.stale) {
        // First, whether the job description or the notes list the capabilities that will be assessed: the behavioural
        // groups follow them, so the list of groups to write is read again afterwards.
        setBusy('Reading the job description for the capabilities it assesses...')
        caps = (await practiceApi.capabilities()).names
        const fresh = await practiceApi.course()
        todo = fresh.course.sections
          .filter((s) => s.kind === 'generated')
          .flatMap((s) => s.groups.map((g) => ({ s, g })))
          .filter((x) => !fresh.stale || fresh.stale.includes(`${x.s.id}/${x.g.id}`))
      }
      for (const [i, x] of todo.entries()) {
        setBusy(`Writing ${i + 1} of ${todo.length}...`)
        const made = await practiceApi.generate(x.s.id, x.g.id)
        if (made.written_by) by[made.written_by] = (by[made.written_by] ?? 0) + 1
        if (made.fallback_reason) why = made.fallback_reason
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      const said = [by.companion ? `${by.companion} by Claude Code on the companion` : '', by.llama ? `${by.llama} by the free Llama${why ? ` (not Claude Code: ${why})` : ''}` : ''].filter(Boolean).join(', ')
      setWrote(said ? `Groups written: ${said}.${caps.length ? ` Behavioral questions follow the capabilities assessed: ${caps.join(', ')}.` : ''}` : '')
      await load()
      setBusy(null)
    }
  }

  if (section) {
    return (
      <div className="practice practice-section">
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
        <Panes
          side
          label="Groups of questions"
          items={section.groups.map((g) => {
          const c = count(section, g)
          return {
            id: g.id,
            label: g.title,
            count: c.total ? `${c.done}/${c.total}` : undefined,
            node: (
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
                          {p ? (p.passed ? `Passed | ${p.best.toFixed(1)}` : `Best so far ${p.best.toFixed(1)}`) : 'New'}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            </section>
            ),
          }
        })}
        />
      </div>
    )
  }

  const all = course.sections.map((s) => ({ s, c: count(s) }))
  const passed = all.reduce((n, x) => n + x.c.done, 0)
  const total = all.reduce((n, x) => n + x.c.total, 0)
  return (
    <div className={`practice practice-home home-${kind}`}>
      {banner}
      {error && <p className="error" role="alert">{error}</p>}
      {profileNote(false)}
      <h2 className="home-title">{kind === 'generated' ? 'Customized questions' : 'Generic questions'}</h2>
      <section className="panel home-progress" aria-label="Your progress">
        <div className="home-total">
          <b>{passed}</b>
          <span>of {total} answers passed</span>
        </div>
        <div className="home-bars">
          {all.map(({ s, c }) => (
            <div key={s.id} className="home-bar">
              <span>{s.title}</span>
              <span className="bar" aria-hidden="true">
                <span style={{ width: c.total ? `${(100 * c.done) / c.total}%` : 0 }} />
              </span>
              <b>
                {c.done}/{c.total}
              </b>
            </div>
          ))}
        </div>
      </section>
      <div className="sections">
        {kind === 'generated' && (due.length > 0 || busy) && hasProfile && (
          <span className="regen-wrap" onMouseEnter={askWriter} onFocus={askWriter}>
            <button className="regen home-regen" disabled={busy !== null} onClick={() => void writeNew()} aria-describedby="regen-by">
              {busy ?? 'Regenerate all questions'}
            </button>
            {writer && (
              <span className="regen-by" id="regen-by" role="tooltip">
                {writer}
              </span>
            )}
          </span>
        )}
        {kind === 'generated' && wrote && !busy && <p className="regen-done" role="status">{wrote}</p>}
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
                {c.total ? `${c.done} of ${c.total} answers passed` : 'Not written yet'}
              </p>
            </button>
          )
        })}
      </div>
    </div>
  )
}
