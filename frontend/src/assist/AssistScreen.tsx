import { useEffect, useRef, useState } from 'react'
import { Icon } from '../Icons'
import { WriterPill } from '../WriterPill'
import { assistApi, type SessionInfo, type Turn } from './assistApi'
import { useAssist } from './useAssist'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const day = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** The conversation as lines: the interviewer's words, the answer written for each, and (muted) what you said yourself. */
type Line = Omit<Turn, 'id'> & { id?: number } // a kept line has no id; a live one has
function Feed({ turns, onRetry }: { turns: Line[]; onRetry?: (id: number) => void }) {
  return (
    <div className="assist-feed-lines">
      {turns.map((t, n) => {
        const key = t.id ?? n
        if (t.role === 'interviewer')
          return (
            <p key={key} className="assist-q">
              <b>Interviewer · {clock(t.at)}</b>
              {t.text}
            </p>
          )
        if (t.role === 'you')
          return (
            <p key={key} className="assist-you">
              <b>You · {clock(t.at)}</b>
              {t.text}
            </p>
          )
        return (
          <div key={key} className={`assist-a ${t.failed ? 'failed' : ''}`}>
            {t.pending ? (
              <p className="scoring" role="status">
                <span className="spinner" aria-hidden="true" />
                Writing the answer...
              </p>
            ) : t.failed ? (
              <>
                <p className="error" role="alert">{t.failed}</p>
                {onRetry && t.id !== undefined && (
                  <button onClick={() => onRetry(t.id!)}>
                    <Icon name="retry" />
                    Try again
                  </button>
                )}
              </>
            ) : (
              <>
                <p className="assist-a-text">{t.text}</p>
                <div className="assist-a-foot">
                  {t.by && <WriterPill by={t.by} />}
                  <button className="link" onClick={() => void navigator.clipboard?.writeText(t.text)} title="Copy this answer">
                    Copy
                  </button>
                </div>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

const transcriptText = (turns: Omit<Turn, 'id'>[]) =>
  turns.map((t) => `[${clock(t.at)}] ${t.role === 'interviewer' ? 'Interviewer' : t.role === 'you' ? 'You' : 'Suggested answer'}: ${t.text}`).join('\n\n')

/** What is being heard now, and the answers written for it. */
function Live() {
  const [speaker, setSpeaker] = useState(() => localStorage.getItem('ms.assist.speaker') !== 'off')
  const [mic, setMic] = useState(() => localStorage.getItem('ms.assist.mic') === 'on')
  const [auto, setAuto] = useState(() => localStorage.getItem('ms.assist.auto') !== 'off')
  const [pause, setPause] = useState(() => Number(localStorage.getItem('ms.assist.pause')) || 1.2)
  const a = useAssist({ auto, pause })
  const [follow, setFollow] = useState(true)
  const feed = useRef<HTMLDivElement>(null)
  const listening = a.status !== 'idle'
  const remember = (key: string, value: string) => localStorage.setItem(`ms.assist.${key}`, value)

  useEffect(() => {
    const el = feed.current
    if (el && follow) el.scrollTop = el.scrollHeight
  }, [a.turns, follow])

  return (
    <div className="assist-live">
      <section className="panel assist-controls" aria-label="What to listen to">
        <div className="assist-row">
          <label className="handsfree" title="Share the tab or screen the call is in, with its sound (Chrome or Edge on a computer)">
            <input type="checkbox" checked={speaker} disabled={listening} onChange={(e) => (setSpeaker(e.target.checked), remember('speaker', e.target.checked ? 'on' : 'off'))} />
            <span>The call: a shared tab or screen</span>
          </label>
          <label className="handsfree" title="Your own voice is kept as private context for the next answer, shown muted, never taken for a question">
            <input type="checkbox" checked={mic} disabled={listening} onChange={(e) => (setMic(e.target.checked), remember('mic', e.target.checked ? 'on' : 'off'))} />
            <span>My microphone</span>
          </label>
          {!listening ? (
            <button className="primary" disabled={!speaker && !mic} onClick={() => void a.start({ speaker, mic })}>
              <Icon name="mic" />
              Start listening
            </button>
          ) : (
            <button onClick={a.stop} disabled={a.status === 'starting'}>
              <Icon name="stop" />
              Stop
            </button>
          )}
          <button onClick={a.answerNow} disabled={!a.open || a.writing} title="Write the answer to what the interviewer has said so far, without waiting for a pause">
            Answer now
          </button>
          {!listening && a.turns.length > 0 && (
            <button onClick={a.clear} title="Start a new session; this one stays kept under Past sessions">
              New session
            </button>
          )}
        </div>
        <div className="assist-row">
          <label className="handsfree" title="The answer is written by itself once the interviewer has paused">
            <input type="checkbox" checked={auto} onChange={(e) => (setAuto(e.target.checked), remember('auto', e.target.checked ? 'on' : 'off'))} />
            <span>Answer by itself after a pause of {pause.toFixed(1)} s</span>
          </label>
          <input
            type="range"
            min={0.6}
            max={4}
            step={0.2}
            value={pause}
            disabled={!auto}
            onChange={(e) => (setPause(Number(e.target.value)), remember('pause', e.target.value))}
            aria-label="Seconds of pause before the answer is written"
          />
          {listening && (
            <span className="assist-meters" aria-label="What is being heard">
              {speaker && <span className="mic" title="The call"><span style={{ width: `${Math.min(100, a.levels.speaker * 400)}%` }} /></span>}
              {mic && <span className="mic" title="Your microphone"><span style={{ width: `${Math.min(100, a.levels.mic * 400)}%` }} /></span>}
            </span>
          )}
        </div>
        {a.message && <p className="error" role="alert">{a.message}</p>}
        {a.kept && <p className="muted small-text" role="status">{a.kept}</p>}
        {!listening && !a.turns.length && (
          <p className="muted small-text">
            Press Start, choose the tab or screen the call is in and tick "Share audio". The interviewer's words appear here as they are said, with an answer written for each question. Listening stops if you leave this tab.
          </p>
        )}
      </section>
      <section className="panel assist-feed" aria-label="The conversation" aria-live="polite">
        <div
          className="assist-scroll"
          ref={feed}
          onScroll={(e) => {
            const el = e.currentTarget
            setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40) // scrolling up stops the following; the foot starts it again
          }}
        >
          {a.turns.length ? <Feed turns={a.turns} onRetry={a.retry} /> : <p className="muted">{a.status === 'listening' ? 'Listening...' : 'Nothing heard yet.'}</p>}
        </div>
        {!follow && (
          <button className="assist-follow" onClick={() => setFollow(true)}>
            <Icon name="chevron" />
            Follow new text
          </button>
        )}
      </section>
    </div>
  )
}

/** Sessions kept before: a list, the chosen one's whole transcript. */
function Past() {
  const [list, setList] = useState<SessionInfo[] | null>(null)
  const [error, setError] = useState('')
  const [pick, setPick] = useState<number | null>(null)
  const [open, setOpen] = useState<{ id: number; title: string; turns: Omit<Turn, 'id'>[] } | null>(null)
  const [sure, setSure] = useState(false)
  const [reading, setReading] = useState(false)

  useEffect(() => {
    assistApi
      .sessions()
      .then((r) => setList(r.sessions))
      .catch((e: Error) => setError(e.message))
  }, [])
  useEffect(() => {
    if (pick === null) return setOpen(null)
    let live = true
    assistApi
      .session(pick)
      .then((s) => live && setOpen({ id: s.id, title: s.title, turns: s.turns }))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [pick])

  const remove = async () => {
    if (!open) return
    if (!sure) return setSure(true)
    setSure(false)
    try {
      await assistApi.remove(open.id)
      setList((l) => (l ?? []).filter((s) => s.id !== open.id))
      setPick(null)
      setReading(false)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (error) return <p className="error" role="alert">{error}</p>
  if (!list) return <p className="muted" role="status">Loading...</p>
  return (
    <div className={`saved ${reading ? 'is-reading' : ''}`}>
      <aside className="panel saved-list" aria-label="Past sessions">
        {!list.length && <p className="muted small-text">Each session you listen to is kept here with its transcript and the answers written for it.</p>}
        {list.map((s) => (
          <button key={s.id} className={`saved-item ${pick === s.id ? 'active' : ''}`} onClick={() => (setPick(s.id), setSure(false), setReading(true))}>
            <span className="saved-title">{s.title || s.first || 'Session'}</span>
            <span className="saved-meta">{day(s.updated)} | {s.questions} {s.questions === 1 ? 'question' : 'questions'}</span>
          </button>
        ))}
      </aside>
      <div className="saved-detail" aria-live="polite">
        <button className="link saved-back" onClick={() => setReading(false)}>
          <Icon name="back" />
          Back to all sessions
        </button>
        {!open && <p className="panel muted">Choose a session to read its transcript.</p>}
        {open && (
          <section className="panel assist-past">
            <div className="assist-scroll">
              <Feed turns={open.turns} />
            </div>
            <p className="saved-delete">
              <button onClick={() => void navigator.clipboard?.writeText(transcriptText(open.turns))}>Copy transcript</button>{' '}
              <button className="danger" onClick={() => void remove()} onBlur={() => setSure(false)}>
                {sure ? 'Press again to delete' : 'Delete'}
              </button>
            </p>
          </section>
        )}
      </div>
    </div>
  )
}

/** The Assist tab: listens to a conversation, writes an answer to each question, keeps the transcript. */
export function AssistScreen() {
  const [part, setPart] = useState<'live' | 'past'>('live')
  return (
    <div className="assist">
      <p className="saved-split" role="tablist" aria-label="Assist">
        {([['live', 'Live'], ['past', 'Past sessions']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={part === id} className={part === id ? 'active' : ''} onClick={() => setPart(id)}>
            {label}
          </button>
        ))}
      </p>
      {part === 'live' ? <Live /> : <Past />}
    </div>
  )
}
