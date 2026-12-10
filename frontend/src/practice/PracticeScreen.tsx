import { useCallback, useEffect, useState } from 'react'
import { api, type AvatarStatus } from '../api'
import { Icon } from '../Icons'
import { Drill } from './Drill'
import { key, practiceApi, type CourseResponse, type Group, type SavedDocument, type Section } from './practiceApi'

type Where = { section: string; group?: string; question?: string }

export function PracticeScreen() {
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
        <h3 className="section-title">{section.title}</h3>
        <p className="muted">{section.summary}</p>
        {error && <p className="error" role="alert">{error}</p>}
        {section.kind === 'generated' && <ProfileEditor data={data} onSaved={load} />}
        {section.groups.map((g) => {
          const c = count(section, g)
          return (
            <section key={g.id} className="panel group">
              <header className="group-head">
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
      <div className="sections">
        {course.sections.map((s, i) => {
          const c = count(s)
          const complete = c.total > 0 && c.done === c.total
          return (
            <button key={s.id} className={`panel section-card ${complete ? 'complete' : ''}`} onClick={() => setWhere({ section: s.id })}>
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

function ProfileEditor({ data, onSaved }: { data: CourseResponse; onSaved: () => unknown }) {
  const [resume, setResume] = useState(data.profile.resume)
  const [jd, setJd] = useState(data.profile.job_description)
  const [names, setNames] = useState({ resume: data.profile.resume_name, job_description: data.profile.job_description_name })
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const dirty = resume !== data.profile.resume || jd !== data.profile.job_description
  // Saved versions (null = this address does not keep versions, so the controls stay hidden).
  const [docs, setDocs] = useState<SavedDocument[] | null>(null)
  const [picked, setPicked] = useState<{ resume: number; job_description: number }>({ resume: 0, job_description: 0 })
  useEffect(() => {
    practiceApi.documents().then(setDocs).catch(() => setDocs(null))
  }, [])
  const run = (work: Promise<unknown>, done: string) => {
    setError(null)
    work.then(() => setMessage(done)).catch((e: Error) => setError(e.message))
  }
  const versions = (kind: 'resume' | 'job_description', label: string, value: string, set: (v: string) => void) => {
    if (!docs) return null
    const mine = docs.filter((d) => d.kind === kind)
    const current = mine.find((d) => d.id === picked[kind])
    const saveNew = () => {
      const name = window.prompt(`Name this version of the ${label.toLowerCase()}`, current ? ` (copy)` : '')?.trim()
      if (!name) return
      run(practiceApi.saveDocument(kind, name, value).then((d) => (setDocs([d, ...docs]), setPicked({ ...picked, [kind]: d.id }))), `Saved as "${name}".`)
    }
    return (
      <div className="doc-versions">
        <select
          aria-label={`Saved versions of the ${label.toLowerCase()}`}
          value={picked[kind]}
          onChange={(e) => {
            const d = mine.find((x) => x.id === Number(e.target.value))
            setPicked({ ...picked, [kind]: d?.id ?? 0 })
            if (d) (set(d.text), setMessage(`Loaded "${d.name}". Press Save to use it.`))
          }}
        >
          <option value={0}>{mine.length ? `Saved versions (${mine.length})` : 'No saved versions yet'}</option>
          {mine.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        {current && current.text !== value.trim() && (
          <button onClick={() => run(practiceApi.updateDocument(current.id, current.name, value).then((d) => setDocs(docs.map((x) => (x.id === d.id ? d : x)))), `Updated "${current.name}".`)}>Update</button>
        )}
        <button disabled={!value.trim()} onClick={saveNew}>
          Save as new
        </button>
        {current && (
          <button
            className="danger"
            onClick={() =>
              window.confirm(`Delete the saved version "${current.name}"?`) &&
              run(practiceApi.deleteDocument(current.id).then(() => (setDocs(docs.filter((x) => x.id !== current.id)), setPicked({ ...picked, [kind]: 0 }))), 'Deleted.')
            }
          >
            Delete
          </button>
        )}
      </div>
    )
  }

  const upload = (kind: 'resume' | 'job_description', file: File | undefined) => {
    if (!file) return
    setError(null)
    setMessage(null)
    practiceApi
      .uploadDocument(kind, file)
      .then((p) => {
        setResume(p.resume)
        setJd(p.job_description)
        setNames({ resume: p.resume_name, job_description: p.job_description_name })
        setMessage(`Read ${file.name}. Check the text below.`)
        onSaved()
      })
      .catch((e: Error) => setError(e.message))
  }
  const save = () =>
    practiceApi
      .saveProfile({ resume, job_description: jd })
      .then((p) => {
        setNames({ resume: p.resume_name, job_description: p.job_description_name })
        setMessage('Saved')
        onSaved()
      })
      .catch((e: Error) => setError(e.message))

  const field = (kind: 'resume' | 'job_description', label: string, value: string, set: (v: string) => void) => (
    <div className="doc-field">
      <div className="doc-head">
        <label htmlFor={`doc-${kind}`}>{label}</label>
        <label className="upload">
          <Icon name="upload" />
          Upload PDF, Word or text
          <input className="visually-hidden" type="file" aria-label={`Upload ${label.toLowerCase()} as PDF, Word or text`} accept=".pdf,.docx,.txt,.md,.rtf,text/plain,application/pdf" onChange={(e) => (upload(kind, e.target.files?.[0]), (e.target.value = ''))} />
        </label>
      </div>
      {names[kind] && <p className="muted">From {names[kind]}</p>}
      <textarea id={`doc-${kind}`} rows={8} value={value} placeholder="Or type or paste the text here" onChange={(e) => (set(e.target.value), setMessage(null))} />
      {versions(kind, label, value, set)}
    </div>
  )

  return (
    <section className="panel profile">
      <h4>Your role</h4>
      <p className="muted">Add the job description and your resume. They are saved to your account and used to write questions for this exact role.</p>
      <div className="columns">
        {field('job_description', 'Job description', jd, setJd)}
        {field('resume', 'Your resume', resume, setResume)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {message && <span className="muted" role="status">{message}</span>}
        <button className="primary" disabled={!dirty} onClick={() => void save()}>
          Save
        </button>
      </div>
    </section>
  )
}