import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon } from '../Icons'
import { WriterPill } from '../WriterPill'
import { assistApi, type SessionInfo, type Turn } from './assistApi'
import { shotOf } from './capture'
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
              <span className="assist-pill speaker" title="Captured from the call's sound">From the call · {clock(t.at)}</span>
              {t.text}
            </p>
          )
        if (t.role === 'you')
          return (
            <p key={key} className="assist-you">
              <span className="assist-pill frommic" title="Captured from your microphone">From your mic · {clock(t.at)}</span>
              {t.text}
            </p>
          )
        const shot = t.role === 'screen'
        return (
          <div key={key} className={`assist-a ${shot ? 'shot' : ''} ${t.failed ? 'failed' : ''}`}>
            <span className={`assist-pill ${shot ? 'screen' : 'answer'}`} title={shot ? 'A screenshot, explained' : 'The response written for you to say'}>{shot ? 'Screenshot' : 'Your response'} · {clock(t.at)}</span>
            {t.pending ? (
              <p className="scoring" role="status">
                <span className="spinner" aria-hidden="true" />
                {t.role === 'screen' ? 'Looking at the screenshot...' : 'Writing the answer...'}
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
  turns.map((t) => `[${clock(t.at)}] ${t.role === 'interviewer' ? 'Interviewer' : t.role === 'you' ? 'You' : t.role === 'screen' ? 'Screenshot' : 'Suggested answer'}: ${t.text}`).join('\n\n')

/** A yes/no choice kept on this device. */
function useFlag(key: string, initial: boolean): [boolean, (on: boolean) => void] {
  const [on, set] = useState(() => (localStorage.getItem(`ms.assist.${key}`) ?? (initial ? 'on' : 'off')) === 'on')
  return [on, (next) => (localStorage.setItem(`ms.assist.${key}`, next ? 'on' : 'off'), set(next))]
}

/** The row above a transcript: hide or show the options, follow, the voice of your own microphone, the text size. */
function Tools({ bare, onBare, children }: { bare: boolean; onBare: (bare: boolean) => void; children: ReactNode }) {
  return (
    <div className="assist-tools">
      <button type="button" onClick={() => onBare(!bare)} aria-pressed={bare} title={bare ? 'Show the options and the Live / Past sessions tabs' : 'Hide the options and the tabs, leaving only the transcript'}>
        {bare ? 'Show options' : 'Hide options'}
      </button>
      {children}
    </div>
  )
}

const FONT_MIN = 0.6
const FONT_MAX = 2.4

/** The text size of the conversation (user, 2026-12-15: it must be able to shrink), kept on this device. */
function useFont() {
  const [size, setSize] = useState(() => {
    const kept = Number(localStorage.getItem('ms.assist.font'))
    return kept >= FONT_MIN && kept <= FONT_MAX ? kept : 1
  })
  const change = (by: number) =>
    setSize((s) => {
      const next = Math.round(Math.min(FONT_MAX, Math.max(FONT_MIN, s + by)) * 10) / 10
      localStorage.setItem('ms.assist.font', String(next))
      return next
    })
  const tools = (
    <span className="assist-font" role="group" aria-label="Text size">
      <button type="button" onClick={() => change(-0.1)} disabled={size <= FONT_MIN} aria-label="Smaller text" title="Smaller text">A-</button>
      <button type="button" onClick={() => change(0.1)} disabled={size >= FONT_MAX} aria-label="Larger text" title="Larger text">A+</button>
    </span>
  )
  return { size, tools }
}

/** What is being heard now, and the answers written for it. */
function Live({ bare, onBare }: { bare: boolean; onBare: (bare: boolean) => void }) {
  const [speaker, setSpeaker] = useState(() => localStorage.getItem('ms.assist.speaker') !== 'off')
  const [mic, setMic] = useState(() => localStorage.getItem('ms.assist.mic') === 'on')
  const [auto, setAuto] = useState(() => localStorage.getItem('ms.assist.auto') !== 'off')
  const [pause, setPause] = useState(() => Number(localStorage.getItem('ms.assist.pause')) || 1.2)
  const a = useAssist({ auto, pause })
  const [follow, setFollow] = useState(true) // optional: the switch above the conversation
  const font = useFont()
  const [showMe, setShowMe] = useFlag('showme', true) // your own microphone's lines in the transcript; they are heard and kept either way
  const feed = useRef<HTMLDivElement>(null)
  const listening = a.status !== 'idle'
  const [note, setNote] = useState('')
  const [shotError, setShotError] = useState('')
  const pick = useRef<HTMLInputElement>(null)
  // A picture from the clipboard (a snipped region, a copied image) is explained the same way as a frame of the shared screen.
  const giveShot = async (file: Blob) => {
    try {
      setShotError('')
      void a.explain(await shotOf(file), note)
    } catch (e) {
      setShotError(`That picture could not be read: ${(e as Error).message}`)
    }
  }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
      if (file && !(e.target instanceof HTMLInputElement && e.target.type === 'text')) {
        e.preventDefault()
        void giveShot(file)
      }
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- giveShot reads the latest note through the closure it is made with
  }, [note, a.explain])
  const remember = (key: string, value: string) => localStorage.setItem(`ms.assist.${key}`, value)

  useEffect(() => {
    const el = feed.current
    if (el && follow) el.scrollTop = el.scrollHeight
  }, [a.turns, follow, showMe])
  const shown = showMe ? a.turns : a.turns.filter((t) => t.role !== 'you')

  return (
    <div className="assist-live">
      {!bare && (
      <section className="panel assist-controls" aria-label="What to listen to">
        <div className="assist-row">
          <label className="handsfree" title="Shares your screen with the system audio, so a call in any app is heard: Teams, Zoom, Meet (Chrome or Edge on Windows)">
            <input type="checkbox" checked={speaker} disabled={listening} onChange={(e) => (setSpeaker(e.target.checked), remember('speaker', e.target.checked ? 'on' : 'off'))} />
            <span>The call: system audio</span>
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
        <div className="assist-row">
          <input type="text" className="assist-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What to look for in a screenshot (optional)" aria-label="What to look for in a screenshot" />
          <button onClick={() => void a.explain(null, note)} disabled={!listening || !speaker} title="Take a picture of the shared tab or screen now and have it explained">
            Explain the screen
          </button>
          <button onClick={() => pick.current?.click()} title="Choose a picture to have explained. You can also paste one (Ctrl+V) anywhere on this page">
            Explain a picture
          </button>
          <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void giveShot(f) }} />
        </div>
        {(a.message || shotError) && <p className="error" role="alert">{a.message || shotError}</p>}
        {a.kept && <p className="muted small-text" role="status">{a.kept}</p>}
        {!listening && !a.turns.length && (
          <p className="muted small-text">
            Press Start, choose Entire screen and tick "Also share system audio": a call in any app is heard, Teams included. The interviewer's words appear here as they are said, with an answer written for each question. Listening stops if you leave this tab.
          </p>
        )}
      </section>
      )}
      <section className="panel assist-feed" aria-label="The conversation" aria-live="polite">
        <Tools bare={bare} onBare={onBare}>
          {bare && listening && <span className="assist-state" role="status">{a.status === 'starting' ? 'Starting...' : 'Listening'}</span>}
          <label className="handsfree" title="Keep the newest line in view. Scrolling up turns it off; tick it again to jump back to the newest">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            <span>Follow new text</span>
          </label>
          <label className="handsfree" title="Show what your own microphone heard, muted. Hidden, it is still heard and kept as private context for the answers">
            <input type="checkbox" checked={showMe} onChange={(e) => setShowMe(e.target.checked)} />
            <span>My voice</span>
          </label>
          {font.tools}
        </Tools>
        <div
          className="assist-scroll"
          ref={feed}
          style={{ '--assist-font': `${font.size}rem` } as CSSProperties}
          onScroll={(e) => {
            const el = e.currentTarget
            if (el.scrollHeight - el.scrollTop - el.clientHeight > 40) setFollow(false) // scrolling up stops the following; only the switch starts it again
          }}
        >
          {shown.length ? <Feed turns={shown} onRetry={a.retry} /> : <p className="muted">{a.status === 'listening' ? 'Listening...' : bare && !listening ? 'Nothing heard yet. Show the options to start listening.' : 'Nothing heard yet.'}</p>}
        </div>
      </section>
    </div>
  )
}

/** Sessions kept before: a list, the chosen one's whole transcript. */
function Past({ bare, onBare }: { bare: boolean; onBare: (bare: boolean) => void }) {
  const font = useFont()
  // Its own choice (user, 2026-12-15): hiding your microphone on Live leaves it in the kept sessions, which show it unless this is unticked.
  const [showMe, setShowMe] = useFlag('showme_past', true)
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
        {!open && <p className="panel muted">{bare ? 'Show the options to choose a session.' : 'Choose a session to read its transcript.'}</p>}
        {open && (
          <section className="panel assist-past">
            <Tools bare={bare} onBare={onBare}>
              <label className="handsfree" title="Show what the microphone heard, muted">
                <input type="checkbox" checked={showMe} onChange={(e) => setShowMe(e.target.checked)} />
                <span>My voice</span>
              </label>
              {font.tools}
            </Tools>
            <div className="assist-scroll" style={{ '--assist-font': `${font.size}rem` } as CSSProperties}>
              <Feed turns={showMe ? open.turns : open.turns.filter((t) => t.role !== 'you')} />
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
  // Only the transcript (user, 2026-12-15): the options and the Live / Past sessions tabs are put away; one button brings them back.
  const [bare, setBare] = useFlag('bare', false)
  return (
    <div className={`assist ${bare ? 'bare' : ''}`}>
      {!bare && (
        <p className="saved-split" role="tablist" aria-label="Assist">
          {([['live', 'Live'], ['past', 'Past sessions']] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={part === id} className={part === id ? 'active' : ''} onClick={() => setPart(id)}>
              {label}
            </button>
          ))}
        </p>
      )}
      {part === 'live' ? <Live bare={bare} onBare={setBare} /> : <Past bare={bare} onBare={setBare} />}
    </div>
  )
}
