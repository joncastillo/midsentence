import {TaskModel} from '../jobs/JobModels'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Panes } from '../Panes'
import { Art } from '../Art'
import { api, type AvatarStatus } from '../api'
import { Icon } from '../Icons'
import { Drill } from './Drill'
import { Marquee } from '../Marquee'
import { LeetCodeProblems } from './LeetCodeProblems'
import { key, practiceApi, type CourseResponse, type Group, type RegenState, type Section } from './practiceApi'
import { onPractise, takeWanted, type Wanted } from './practiseAgain'

const LEETCODE = 'leetcode' // not a section of the course: the problems LeetCode tags with the job's company
type Where = { section: string; group?: string; question?: string }

/** Generic Questions (the fixed sections) or Bespoke Questions (the sections written from the person's profile). */
export function PracticeScreen({ onProfile, kind }: { onProfile: () => void; kind: 'fixed' | 'generated' }) {
  const [data, setData] = useState<CourseResponse | null>(null)
  const [where, setWhere] = useState<Where | null>(null)
  // A question sent from Progress (Practise this question) opens here and starts by itself; `autoStart` names it.
  const [autoStart, setAutoStart] = useState<string | null>(null)
  useEffect(() => {
    const open = (w: Wanted | null) => {
      if (!w) return
      setWhere({ section: w.section, group: w.group, question: w.question })
      setAutoStart(w.question)
    }
    open(takeWanted(kind === 'fixed'))
    return onPractise(() => open(takeWanted(kind === 'fixed')))
  }, [kind])
  // Started once: going on to another question, or coming back to this one later, waits for Start as usual.
  useEffect(() => {
    if (autoStart && where?.question !== autoStart) setAutoStart(null)
  }, [autoStart, where?.question])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [avatar, setAvatar] = useState<AvatarStatus | null>(null)

  const load = useCallback(() => practiceApi.course().then(setData).catch((e: Error) => setError(e.message)), [])
  // Who will write them, for the button's hover. Asked when the screen opens and again on each hover: the site checks
  // that the companion answers at that moment. The PC app has no such route and says nothing.
  const [questionModel,setQuestionModel]=useState('')
  const [localModels,setLocalModels]=useState<string[]>([])
  const local=kind==='generated' && !!data && !data.stale
  useEffect(()=>{
    if(local)void practiceApi.questionModels().then(r=>setLocalModels(r.models)).catch(()=>setLocalModels([]))
  },[local])
  const [writer, setWriter] = useState('')
  const [wrote, setWrote] = useState('') // after a run: who actually wrote the groups
  const [removed, setRemoved] = useState<RegenState['removed']>([])
  // On the site the run happens on the server (it goes on if this page closes): the page reads its state every 2.5 s.
  const [job, setJob] = useState<RegenState | null>(null)
  const watching = useRef(false)
  const follow = useCallback(
    (first?: RegenState) => {
      if (kind !== 'generated' || watching.current) return
      watching.current = true
      const look = async (st?: RegenState) => {
        const now = st ?? (await practiceApi.regenState().catch(() => null))
        if (!now) return void setTimeout(() => void look(), 4000)
        if (now.status === 'running') {
          setJob(now)
          setQuestionModel(now.selection ?? '')
          setBusy(now.total ? `${now.step || `Writing ${now.done + 1} of ${now.total}...`}` : now.step || 'Starting...')
          return void setTimeout(() => void look(), 2500)
        }
        watching.current = false
        setJob(null)
        if (busyRef.current) {
          // It finished while this page watched: say who wrote what, and what was removed.
          const source = now.selection?.startsWith('pick:') ? now.selection.split(':').slice(2).join(':') : 'your configured writers'
          const said = [now.by.companion ? `${now.by.companion} by ${source}` : '', now.by.llama ? `${now.by.llama} by the free Llama${now.why ? ` (not Claude Code: ${now.why})` : ''}` : ''].filter(Boolean).join(', ')
          setWrote(
            now.status === 'failed'
              ? `Stopped: ${now.error}${said ? ` Groups written before that: ${said}.` : ''}`
              : `${said ? `Groups written: ${said}.` : 'Nothing was due.'}${now.caps.length ? ` Behavioral questions follow the capabilities assessed: ${now.caps.join(', ')}.` : ''}${now.removed.length ? ` Removed ${now.removed.length} duplicate or unlikely question${now.removed.length > 1 ? 's' : ''}.` : ''}`,
          )
          setRemoved(now.removed)
          await load()
        }
        setBusy(null)
      }
      void look(first)
    },
    [kind, load],
  )
  const busyRef = useRef<string | null>(null)
  // Phones (user, 2026-12-12): no "All sections" link; a swipe to the right on the section goes back, as on a question.
  const swipeStart = useRef<{ x: number; y: number; at: number } | null>(null)
  const swipeBegin = (e: React.TouchEvent) => {
    const t = e.touches[0]
    const from = e.target as HTMLElement
    // Not from something that scrolls sideways itself (the groups' tabs, a row that slides).
    let sideways = false
    for (let el: HTMLElement | null = from; el && el !== e.currentTarget; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 4 && getComputedStyle(el).overflowX !== 'visible') sideways = true
    swipeStart.current = e.touches.length === 1 && !sideways && !from.closest('input, textarea, select, .pane-tabs') ? { x: t.clientX, y: t.clientY, at: performance.now() } : null
  }
  const swipeEnd = (e: React.TouchEvent) => {
    const s0 = swipeStart.current
    swipeStart.current = null
    const t = e.changedTouches[0]
    if (!s0 || !t) return
    const dx = t.clientX - s0.x
    if (dx > 80 && Math.abs(t.clientY - s0.y) < dx * 0.5 && performance.now() - s0.at < 800) setWhere(null)
  }
  useEffect(() => {
    busyRef.current = busy
  }, [busy])
  // A run started earlier (another tab, before a reload) is picked up when the screen opens.
  useEffect(() => {
    if (kind !== 'generated') return
    practiceApi
      .regenState()
      .then((st) => st.status === 'running' && (setBusy(st.step || 'Writing...'), (busyRef.current = 'x'), follow(st)))
      .catch(() => {})
  }, [kind, follow])
  const askWriter = useCallback(() => {
    if (kind !== 'generated') return
    practiceApi
      .writer()
      .then((w) =>
        setWriter(
          w.by === 'companion'
            ? `${w.model} is first in your available writers. If it cannot answer, the next available writer takes over.`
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
  // Bespoke Questions need only the job description (never the resume; user, 2026-12-13).
  const profileNote = (need: boolean) =>
    missing && !(need && data.profile.job_description.trim()) ? (
      <p className="notice profile-note">
        <span>
          {need ? 'These questions are written from the job description: add it first.' : `Add ${missing} for advice about your own experience and this exact role.`}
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
          autoStart={autoStart === question.id}
        />
      </>
    )
  }

  if (where?.section === LEETCODE && data.technical?.id) return <LeetCodeProblems job={data.technical} onBack={() => { setWhere(null); void load() }} />

  // The groups to write: those whose questions do not match the job description and notes as they are now.
  // (The PC app does not say, so there every group counts.)
  const due = data.course.sections
    .filter((s) => s.kind === 'generated')
    .flatMap((s) => s.groups.map((g) => ({ s, g })))
    .filter((x) => !data.stale || data.stale.includes(`${x.s.id}/${x.g.id}`))
  /** Writes them, one request a group. What was written stays written if a later one fails, and only the rest is due next time. */
  const writeNew = async () => {
    setError(null)
    setWrote('')
    setRemoved([])
    if (data.stale) {
      // The site: the server writes them all; this page only follows.
      try {
        setBusy('Starting...')
        busyRef.current = 'x'
        follow(await practiceApi.regenerate(questionModel))
      } catch (e) {
        setError((e as Error).message)
        setBusy(null)
      }
      return
    }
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
        const made = await practiceApi.generate(x.s.id, x.g.id,questionModel)
        if (made.written_by) by[made.written_by] = (by[made.written_by] ?? 0) + 1
        if (made.fallback_reason) why = made.fallback_reason
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      const said = [by.companion ? `${by.companion} by your configured writers` : '', by.llama ? `${by.llama} by the free Llama${why ? ` (${why})` : ''}` : ''].filter(Boolean).join(', ')
      setWrote(said ? `Groups written: ${said}.${caps.length ? ` Behavioral questions follow the capabilities assessed: ${caps.join(', ')}.` : ''}` : '')
      await load()
      setBusy(null)
    }
  }

  if (section) {
    return (
      <div className="practice practice-section" onTouchStart={swipeBegin} onTouchEnd={swipeEnd}>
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
        {/* Only a note that asks for something: the profile is missing, or changed since these were written (user, 2026-12-12). */}
        {profileNote(section.kind === 'generated')}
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
                      <button className="question" title={q.reported ? `Reported: ${q.reported}` : undefined} onClick={() => setWhere({ section: section.id, group: g.id, question: q.id })}>
                        <Art className="q-art" ids={[q.id]} />
                        <Marquee className="q-text">{q.text}</Marquee>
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
          <div className="regen-options">
            {local ? <label className="job-model">Question model
              <select value={questionModel} onChange={e=>setQuestionModel(e.target.value)} disabled={busy!==null}>
                <option value="">Current coach</option>
                {localModels.map(name=><option key={name}>{name}</option>)}
              </select>
            </label> : <TaskModel task="Question" value={questionModel} onChange={setQuestionModel} disabled={busy!==null}/>}
          <span className="regen-wrap"  onMouseEnter={askWriter} onFocus={askWriter}>
            <button className="regen home-regen" disabled={busy !== null} onClick={() => void writeNew()} aria-describedby="regen-by">
              {busy ?? 'Regenerate all questions'}
            </button>
            {!local && (writer || questionModel) && (
              <span className="regen-by" id="regen-by" role="tooltip">
                {questionModel?'Only the selected model will be used for this run.':writer}
              </span>
            )}
          </span>
          </div>
        )}
        {kind === 'generated' && wrote && !busy && (
          <div className="regen-done" role="status">
            <p>{wrote}</p>
            {removed.length > 0 && (
              <details>
                <summary>What was removed</summary>
                <ul>
                  {removed.map((r, i) => (
                    <li key={i}>
                      <strong>{r.title}:</strong> {r.text} <span className="muted">({r.why})</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
        {kind === 'generated' && job && <p className="muted regen-note">Running on the server: you can leave this page or reload it.</p>}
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
        {kind === 'generated' && !!data.technical?.id && (
          <button className="panel section-card" onClick={() => setWhere({ section: LEETCODE })}>
            <span className="section-art" aria-hidden="true">
              <Art ids={[LEETCODE]} />
            </span>
            <span className="section-top" aria-hidden="true">
              <span className="section-step">{course.sections.length + 1}</span>
              <Icon name="chevron" />
            </span>
            <h3>LeetCode problems</h3>
            <p className="muted">Problems LeetCode tags with {data.technical.company}, solved in the coding room with the interviewer.</p>
            <p className="tally">{data.technical.leetcode?.name ?? 'Not collected yet'}</p>
          </button>
        )}
      </div>
    </div>
  )
}
