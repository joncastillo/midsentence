// Assist's loop (user, 2026-12-14; after Agent_Assist's Auto Answer): listen, turn each utterance into words, gather the
// interviewer's words into a question, and when they pause write the answer (Claude Code on the companion, else Llama).
// The microphone's words are held as private context for the next answer, shown muted, never taken for a question.
// Every line is kept with the account as it comes (assist.ts on the site).
import { useCallback, useEffect, useRef, useState } from 'react'
import { assistApi, type Turn } from './assistApi'
import { startCapture, type Capture, type Utterance } from './capture'
import { RecentLines, tidy } from './heard'

export type Status = 'idle' | 'starting' | 'listening'
export type Want = { speaker: boolean; mic: boolean }
const LOUD = 0.012 // the call's sound is "being spoken now" above this, so the answer waits for a pause

export function useAssist(options: { auto: boolean; pause: number }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [status, setStatus] = useState<Status>('idle')
  const [message, setMessage] = useState('')
  const [kept, setKept] = useState('') // why the session is not being kept, when it is not
  const [levels, setLevels] = useState({ speaker: 0, mic: 0 })
  const live = useRef(turns) // the same turns, readable from the timers and the promises
  const next = useRef(1)
  const offset = useRef(0) // seconds already in the session when this listening began
  const capture = useRef<Capture | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const inFlight = useRef(0)
  const timer = useRef(0)
  const answering = useRef(false)
  const again = useRef(false) // a new question came while an answer was being written
  const said = useRef<string[]>([]) // the microphone's words since the last question
  const lastLoud = useRef(0)
  const began = useRef(performance.now()) // when this listening began, for the time of a screenshot
  const recent = useRef(new RecentLines())
  const run = useRef(0) // a new session or a new listening drops what is still on its way
  const sessionId = useRef<number | null>(null)
  const opts = useRef(options)
  opts.current = options

  const commit = useCallback((change: (t: Turn[]) => Turn[]) => {
    live.current = change(live.current)
    setTurns(live.current)
  }, [])
  const add = (t: Omit<Turn, 'id'>): number => {
    const id = next.current++
    commit((all) => [...all, { ...t, id }])
    return id
  }
  const patch = (id: number, p: Partial<Turn>) => commit((all) => all.map((t) => (t.id === id ? { ...t, ...p } : t)))

  /** The interviewer's turn still waiting for its answer (the last interviewer line, with no answer after it). */
  const openQuestion = () => {
    const all = live.current
    const q = all.map((t) => t.role).lastIndexOf('interviewer')
    return q >= 0 && q > all.map((t) => t.role).lastIndexOf('answer') ? all[q] : null
  }

  const send = useCallback(async () => {
    const q = openQuestion()
    if (!q) return
    if (answering.current) {
      again.current = true
      return
    }
    answering.current = true
    const mine = run.current
    const said0 = said.current.join(' ')
    said.current = []
    const history: { q: string; a: string }[] = []
    let ask = ''
    for (const t of live.current) {
      if (t.role === 'interviewer') ask = `${ask} ${t.text}`.trim()
      else if (t.role === 'answer') {
        if (ask && !t.pending && !t.failed) history.push({ q: ask, a: t.text })
        ask = ''
      }
    }
    const all = live.current
    const asked = all
      .slice(all.map((t) => t.role).lastIndexOf('answer') + 1)
      .filter((t) => t.role === 'interviewer')
      .map((t) => t.text)
      .join(' ')
    const id = add({ role: 'answer', text: '', at: q.at, pending: true })
    try {
      const r = await assistApi.answer(asked || q.text, said0, history.slice(-6))
      if (mine === run.current) patch(id, { text: r.answer, pending: false, by: r.by === 'companion' ? 'Claude Code' : 'llama' })
    } catch (e) {
      said.current = [said0, ...said.current].filter(Boolean) // kept for the next try
      if (mine === run.current) patch(id, { pending: false, failed: (e as Error).message })
    } finally {
      answering.current = false
      if (again.current && mine === run.current) {
        again.current = false
        schedule()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the state
  }, [])

  /** After a pause the question is sent: not while the call is being heard or a stretch is still being read. */
  const schedule = useCallback(() => {
    clearTimeout(timer.current)
    if (!opts.current.auto || !openQuestion()) return
    timer.current = window.setTimeout(function fire() {
      if (inFlight.current > 0 || performance.now() - lastLoud.current < 600) {
        timer.current = window.setTimeout(fire, 400)
        return
      }
      void send()
    }, opts.current.pause * 1000)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [send])

  const handle = async (u: Utterance, mine: number) => {
    let text = ''
    try {
      text = tidy((await assistApi.hear(u.wav)).text, u.seconds)
    } catch (e) {
      if (mine === run.current) setMessage(`Could not read that speech: ${(e as Error).message}`)
      return
    }
    if (!text || mine !== run.current) return
    const seen = recent.current.check(text, u.source)
    if (seen.dup) return
    setMessage('')
    const at = Math.round(offset.current + u.at)
    if (u.source === 'mic') {
      said.current.push(text)
      said.current = said.current.slice(-8)
      recent.current.tag(add({ role: 'you', text, at }))
      return
    }
    // The microphone heard the call through the speakers before the call's own sound was read: that copy goes, this one stays.
    if (seen.replaces !== undefined) {
      const gone = live.current.find((t) => t.id === seen.replaces)
      if (gone) {
        const i = said.current.lastIndexOf(gone.text)
        if (i >= 0) said.current.splice(i, 1)
        commit((all) => all.filter((t) => t.id !== seen.replaces))
      }
    }
    // The interviewer carries on one line only while nobody else has spoken since; after your own words or an answer it is a new line.
    const last = live.current[live.current.length - 1]
    if (last?.role === 'interviewer') patch(last.id, { text: `${last.text} ${text}`.trim() })
    else recent.current.tag(add({ role: 'interviewer', text, at }))
  }

  const onUtterance = useCallback((u: Utterance) => {
    const mine = run.current
    inFlight.current++
    clearTimeout(timer.current)
    queue.current = queue.current
      .then(() => handle(u, mine))
      .finally(() => {
        inFlight.current--
        schedule()
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule])

  const stop = useCallback(() => {
    capture.current?.stop()
    capture.current = null
    clearTimeout(timer.current)
    setStatus('idle')
    setLevels({ speaker: 0, mic: 0 })
  }, [])

  const start = useCallback(
    async (want: Want) => {
      if (capture.current) return
      setMessage('')
      setStatus('starting')
      began.current = performance.now()
      offset.current = live.current.length ? Math.max(...live.current.map((t) => t.at)) + 2 : 0
      try {
        capture.current = await startCapture(want, {
          onUtterance,
          onLevel: (source, level) => {
            if (source === 'speaker' && level > LOUD) lastLoud.current = performance.now()
            setLevels((l) => ({ ...l, [source]: level }))
          },
          onEnded: (source) => {
            setMessage(source === 'speaker' ? 'The share was stopped.' : 'The microphone was disconnected.')
            if (!capture.current?.sources.some((s) => s !== source)) stop()
          },
        })
        setStatus('listening')
      } catch (e) {
        setStatus('idle')
        setMessage((e as Error).message)
      }
    },
    [onUtterance, stop],
  )

  /** A screenshot (a frame of the shared screen, or a picture handed over) explained; the explanation is a line of the session. */
  const explain = useCallback(async (shot: Blob | null, note: string) => {
    const mine = run.current
    let picture = shot
    if (!picture) {
      try {
        picture = (await capture.current?.snapshot()) ?? null
      } catch (e) {
        return setMessage(`Could not take the screenshot: ${(e as Error).message}`)
      }
      if (!picture) return setMessage('Nothing is shared to take a picture of. Start listening to a tab or screen, or paste or choose a picture.')
    }
    const last = live.current.length ? Math.max(...live.current.map((t) => t.at)) : 0
    const id = add({ role: 'screen', text: '', at: Math.max(last, Math.round(offset.current + (performance.now() - began.current) / 1000)), pending: true })
    try {
      const r = await assistApi.explain(picture, note, said.current.join(' '))
      if (mine === run.current) patch(id, { text: r.answer, pending: false, by: r.writer ?? 'Claude Code' })
    } catch (e) {
      if (mine === run.current) patch(id, { pending: false, failed: (e as Error).message })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the state
  }, [])

  /** A new session: what is on the screen stays kept; the next line starts another. */
  const clear = useCallback(() => {
    stop()
    run.current++
    live.current = []
    setTurns([])
    said.current = []
    again.current = false
    answering.current = false
    sessionId.current = null
    setMessage('')
    setKept('')
  }, [stop])

  const retry = useCallback(
    (id: number) => {
      commit((all) => all.filter((t) => t.id !== id))
      void send()
    },
    [commit, send],
  )

  // Kept as it comes: the first line makes the session, each later one replaces it (one save at a time).
  const saving = useRef<Promise<void>>(Promise.resolve())
  const saveTimer = useRef(0)
  useEffect(() => {
    const worth = turns.filter((t) => !t.pending && !t.failed && t.text)
    if (!worth.length) return
    clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const first = worth.find((t) => t.role === 'interviewer')?.text ?? ''
      const title = first ? first.slice(0, 60) : ''
      saving.current = saving.current.then(async () => {
        try {
          const r = await assistApi.save(sessionId.current, title, worth)
          sessionId.current = r.id
          setKept('')
        } catch (e) {
          setKept(`Not kept: ${(e as Error).message}`)
        }
      })
    }, 800)
    return () => clearTimeout(saveTimer.current)
  }, [turns])

  useEffect(
    () => () => {
      capture.current?.stop()
      clearTimeout(timer.current)
      run.current++
    },
    [],
  )

  return { turns, status, message, kept, levels, start, stop, clear, explain, answerNow: () => void send(), retry, open: !!openQuestion(), writing: turns.some((t) => t.pending) }
}
