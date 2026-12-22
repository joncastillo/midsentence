import { useEffect, useRef, useState } from 'react'
import { HerPicture } from '../interviewer/face'
import { createPortal } from 'react-dom'
import { Icon } from '../Icons'
import { practiceApi } from '../practice/practiceApi'
import { speak, stopSpeaking } from '../practice/speak'
import { AWAY, bridge, companionLink, duplexText, findCompanion, readyForInterview, useCompanion, wakeFace } from './companion'
import { startLive } from './liveTalk'
import { liveVia, useFishFirst, useFishKey } from '../liveVoice'
import { NeuralInterviewer } from './NeuralInterviewer'

// The turn-based interview: she asks, you answer aloud, a pause ends your turn, the chosen language model writes her
// next line and the device says it. Nothing here needs a GPU.

type Turn = { role: 'candidate' | 'interviewer'; text: string }
type ModelChoice = { id: string; label: string; provider: string; available: boolean }
type Phase = 'idle' | 'face' | 'thinking' | 'speaking' | 'listening' | 'transcribing' | 'connecting' | 'live'
const MODE_KEY = 'ms.talk.mode'

const PAUSE_KEY = 'ms.talk.pause' // seconds of silence that hand the turn to her
const MIN_SPEECH_S = 0.5
const SPEECH_LEVEL = 0.07 // same guess as the practice drill
const LOCAL = 'http://127.0.0.1:11434' // Ollama on the visitor's own computer, when it is running and allows this site
const KEY = 'ms.talk.model'
const FACE_KEY = 'ms.talk.face' // 'off' = still picture even when this computer can animate her
const HEAR_KEY = 'ms.talk.hearing' // 'browser' = the browser's own speech recognition (instant), 'site' = Whisper on the site

// The browser's own recognition writes the words while you speak, so nothing is waited for after your pause.
type Recognition = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start(): void
  stop(): void
}
const BrowserRecognition = (window as unknown as Record<string, (new () => Recognition) | undefined>).SpeechRecognition ?? (window as unknown as Record<string, (new () => Recognition) | undefined>).webkitSpeechRecognition

type Note = { loading: boolean; text: string; error?: string } // hints, or the review after the interview

/** A model's plain-text answer, line by line; lines that start with a dash are shown as points. */
function Lines({ text }: { text: string }) {
  return (
    <>
      {text
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s, i) => (/^[-*\u2022]\s/.test(s) ? <p key={i} className="point">{s.slice(2)}</p> : <p key={i}>{s}</p>))}
    </>
  )
}

async function call<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const r = await fetch(path, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  if (!r.ok) {
    let detail = await r.text()
    try {
      detail = JSON.parse(detail).detail ?? detail
    } catch {
      /* keep raw text */
    }
    throw new Error(detail)
  }
  return r.json() as Promise<T>
}

/** Her next line from a model on this computer. The instructions come from the site; the conversation never leaves the machine. */
async function localReply(model: string, history: Turn[]): Promise<string> {
  const setup = await call<{ instructions: string }>('/api/interview/setup')
  const messages = [
    { role: 'system', content: setup.instructions },
    ...(history.length ? [] : [{ role: 'user', content: '(The candidate has just joined the call. Greet them in one sentence and ask your first question.)' }]),
    ...history.map((t) => ({ role: t.role === 'candidate' ? 'user' : 'assistant', content: t.text })),
  ]
  const r = await fetch(`${LOCAL}/api/chat`, { method: 'POST', body: JSON.stringify({ model, messages, stream: false, think: false }) })
  if (!r.ok) throw new Error(`The model on this computer answered with an error (${r.status}).`)
  const d = (await r.json()) as { message?: { content?: string } }
  return (d.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}

/** Her next line from Claude Code on this computer, through the bridge script. */
async function bridgeReply(name: string, history: Turn[]): Promise<string> {
  const setup = await call<{ instructions: string }>('/api/interview/setup')
  return (await call<{ reply: string }>(`${bridge.base}/reply`, { instructions: setup.instructions, history, model: name })).reply
}

export function TurnInterview() {
  const [models, setModels] = useState<ModelChoice[]>([])
  const [model, setModel] = useState('')
  const [note, setNote] = useState<string | null>(null) // why another model than the chosen one is answering
  const [phase, setPhase] = useState<Phase>('idle')
  const [turns, setTurns] = useState<Turn[]>([])
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [pause, setPause] = useState(() => Math.min(5, Math.max(1, Number(localStorage.getItem(PAUSE_KEY)) || 1.5)))
  const [hearing, setHearing] = useState<'browser' | 'site'>(() => (BrowserRecognition && localStorage.getItem(HEAR_KEY) !== 'site' ? 'browser' : 'site'))
  const hearingNow = useRef(hearing)
  hearingNow.current = hearing
  const [heard, setHeard] = useState('') // your words as the browser hears them
  const [pop, setPop] = useState<Window | null>(null) // the conversation in a window of its own
  const popNow = useRef<Window | null>(null)
  popNow.current = pop
  const frame = useRef<HTMLElement | null>(null) // the conversation scrolls inside this, never the page
  const turnsNow = useRef<Turn[]>([])
  turnsNow.current = turns
  const [help, setHelp] = useState<Note | null>(null) // hints for the question she has just asked
  const [review, setReview] = useState<Note | null>(null) // scores and advice once the interview has ended
  const hold = useRef<'none' | 'waiting' | 'ready'>('none') // Help was pressed: a silence must not end the turn while you read
  // Her animated face (SoulX-FlashHead on this computer's GPU, through the companion). Voice and frames arrive together.
  const link = useCompanion() // one connection for the whole page, switched on from the header or by Start here
  const faceOffered = link.hasFace
  const [faceOn, setFaceOn] = useState(() => localStorage.getItem(FACE_KEY) !== 'off')
  const pauseNow = useRef(pause)
  pauseNow.current = pause
  const run = useRef(0) // changes when the interview ends, so late answers from an old one are dropped
  const mic = useRef<MediaStream | null>(null)
  const endTurn = useRef<(() => void) | null>(null)
  const [mode, setMode] = useState<'turns' | 'live'>(() => (localStorage.getItem(MODE_KEY) === 'live' ? 'live' : 'turns'))
  const endLive = useRef<(() => void) | null>(null)
  // Live: the full-duplex model on the companion (a rented machine with a large enough card).
  // ...or Fish Audio's live voice on the member's own key (user, 2026-12-20), its lines written by the chosen model on the site.
  const liveWay = liveVia(link.duplex, useFishKey(), useFishFirst())
  const duplexReady = !!liveWay
  const isLive = mode === 'live' && duplexReady

  useEffect(() => {
    let alive = true
    call<{ models: ModelChoice[]; default: string }>('/api/interview/models')
      .then((d) => {
        if (!alive) return
        setModels((list) => [...d.models, ...list.filter((m) => m.provider === 'local')]) // the two local probes may have answered first
        const saved = localStorage.getItem(KEY)
        setModel((m) => m || (d.models.some((x) => x.id === saved && x.available) ? saved! : d.default))
      })
      .catch((e: Error) => alive && setError(e.message))
    // Models on this computer, if Ollama is running and lets this page ask. Silence is the normal answer on a phone.
    fetch(`${LOCAL}/api/tags`, { signal: AbortSignal.timeout(1500) })
      .then((r) => r.json())
      .then((d: { models?: { name: string }[] }) => {
        if (!alive || !d.models?.length) return
        const local = d.models.filter((m) => !/embed|asr|whisper|tts/i.test(m.name)).map((m) => ({ id: `local:${m.name}`, label: m.name, provider: 'local', available: true }))
        setModels((list) => [...list.filter((m) => !m.id.startsWith('local:')), ...local])
        const saved = localStorage.getItem(KEY)
        if (saved && local.some((m) => m.id === saved)) setModel(saved)
      })
      .catch(() => {})
    void findBridge(1500)
    return () => {
      alive = false
      run.current++
      stopSpeaking()
      companionLink().face?.hush()
      endLive.current?.()
      mic.current?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  /** Has Claude Code started and waiting with her instructions, so the first question comes quickly. */
  const warmBridge = (id: string) => {
    if (!id.startsWith('code:')) return
    void call<{ instructions: string }>('/api/interview/setup')
      .then((s) => call(`${bridge.base}/warm`, { instructions: s.instructions, model: id.slice(5) }))
      .catch(() => {})
  }

  /** Claude Code on this computer, when its bridge is running. Preferred when nothing else was chosen before. */
  const findBridge = async (waitMs: number) => {
    // Chrome asks the visitor before a site may reach their own computer; a long wait leaves time to answer.
    if (!(await findCompanion(waitMs))) return
    offerBridge(waitMs)
  }
  const offerBridge = (waitMs = 0) => {
    const { model: usual, models: names } = companionLink()
    if (!names.length) return setModels((list) => list.filter((m) => !m.id.startsWith('code:'))) // voice and face only: the site's models write her lines
    const where = bridge.base === AWAY ? ' on your PC' : ''
    const offered = names.map((name) => ({
      id: `code:${name}`,
      label: name === 'codex' ? `Codex (ChatGPT account${where})` : `Claude ${name.replace(/^./, (c) => c.toUpperCase())} (Claude Code${where})`,
      provider: 'local',
      available: true,
    }))
    setModels((list) => [...list.filter((m) => !m.id.startsWith('code:')), ...offered])
    const saved = localStorage.getItem(KEY)
    const id = saved && offered.some((m) => m.id === saved) ? saved : `code:${usual ?? 'sonnet'}`
    // The companion writes her lines whenever it is connected (user, 2026-12-11: companion first, then the free model),
    // unless a paid model on the site was chosen on purpose. A saved free-model choice no longer keeps Claude Code out
    // (user, 2026-12-12: on an iPhone the interview stayed on the used-up free model with the companion connected).
    const paidChoice = !!saved && !/^(code|local):/.test(saved) && saved !== 'llama'
    if (waitMs > 5000 || !paidChoice) {
      setModel(id)
      if (waitMs > 5000) localStorage.setItem(KEY, id)
      warmBridge(id)
    }
  }

  // The companion often answers after the first quick look (through the tunnel from a phone, or Connect pressed later):
  // its models are offered whenever it connects.
  const offered = link.found ? link.models.join(',') : ''
  useEffect(() => {
    if (offered) offerBridge()
  }, [offered]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Hints for her latest question, or the review of the whole interview, from the same model that writes her lines. */
  const coach = async (kind: 'hints' | 'review', history: Turn[]): Promise<string> => {
    if (!/^(local|code):/.test(model)) return (await call<{ reply: string }>('/api/interview/help', { history, kind, model })).reply
    // A model on this computer: the site hands over the instructions (your resume and projects) and the model is asked here.
    const p = await call<{ instructions: string; prompt: string }>('/api/interview/help', { history, kind, prepare: true })
    if (model.startsWith('code:')) {
      try {
        return (await call<{ reply: string }>(`${bridge.base}/ask`, { ...p, model: model.slice(5) })).reply
      } catch {
        return (await call<{ reply: string }>('/api/interview/help', { history, kind, model: 'llama' })).reply // an older bridge: the free model instead
      }
    }
    const messages = [{ role: 'system', content: p.instructions }, { role: 'user', content: p.prompt }]
    const r = await fetch(`${LOCAL}/api/chat`, { method: 'POST', body: JSON.stringify({ model: model.slice(6), messages, stream: false, think: false }) })
    if (!r.ok) throw new Error(`The model on this computer answered with an error (${r.status}).`)
    return (((await r.json()) as { message?: { content?: string } }).message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  }

  const askHelp = async () => {
    hold.current = 'waiting'
    setHelp({ loading: true, text: '' })
    try {
      setHelp({ loading: false, text: await coach('hints', turnsNow.current) })
    } catch (e) {
      setHelp({ loading: false, text: '', error: e instanceof Error ? e.message : 'No hints could be written.' })
    }
    hold.current = 'ready' // the turn stays open until you start speaking again
  }

  const writeReview = async (history: Turn[]) => {
    setReview({ loading: true, text: '' })
    let text = ''
    try {
      text = await coach('review', history)
      setReview({ loading: false, text })
    } catch (e) {
      setReview({ loading: false, text: '', error: e instanceof Error ? e.message : 'The review could not be written.' })
    }
    // Kept for the Progress tab (the website only; the PC app has no such route and the failure is ignored).
    void fetch('/api/saved/interview', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ history, review: text }) }).catch(() => {})
  }

  const interrupt = () => {
    stopSpeaking()
    companionLink().face?.hush()
  }

  /** Records until you pause (or press Done); resolves with the recording, or null when nothing was said. */
  const listen = (stream: MediaStream, mine: number) =>
    new Promise<{ blob: Blob; text: string } | null>((resolve) => {
      const media = new MediaRecorder(stream)
      const chunks: Blob[] = []
      media.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      const audio = new AudioContext()
      void audio.resume()
      const analyser = audio.createAnalyser()
      analyser.fftSize = 512
      audio.createMediaStreamSource(stream).connect(analyser)
      const samples = new Uint8Array(analyser.fftSize)
      let spoke = 0
      let silent = 0
      let words = ''
      let partial = ''
      let recEnded = true
      let rec: Recognition | null = null
      if (hearingNow.current === 'browser' && BrowserRecognition) {
        try {
          rec = new BrowserRecognition()
          rec.continuous = true
          rec.interimResults = true
          rec.lang = 'en-US'
          rec.onresult = (e) => {
            partial = ''
            for (let i = e.resultIndex; i < e.results.length; i++) {
              if (e.results[i].isFinal) words += e.results[i][0].transcript + ' '
              else partial += e.results[i][0].transcript
            }
            setHeard((words + partial).trim())
          }
          rec.onend = () => (recEnded = true)
          rec.onerror = () => (recEnded = true)
          rec.start()
          recEnded = false
        } catch {
          rec = null
        }
      }
      const finish = () => {
        if (media.state !== 'inactive') media.stop()
      }
      const tick = setInterval(() => {
        if (mine !== run.current) return finish()
        analyser.getByteTimeDomainData(samples)
        let peak = 0
        for (const v of samples) peak = Math.max(peak, Math.abs(v - 128) / 128)
        setLevel(peak)
        if (peak >= SPEECH_LEVEL) {
          spoke += 0.1
          silent = 0
          if (hold.current === 'ready') hold.current = 'none' // you have read the hints and are answering
        } else silent += 0.1
        if (spoke >= MIN_SPEECH_S && silent >= pauseNow.current && hold.current === 'none') finish()
      }, 100)
      endTurn.current = finish
      media.onstop = () => {
        clearInterval(tick)
        void audio.close()
        setLevel(0)
        endTurn.current = null
        const ok = mine === run.current && spoke >= MIN_SPEECH_S
        const done = () => {
          setHeard('')
          resolve(ok ? { blob: new Blob(chunks, { type: media.mimeType }), text: (words + partial).trim() } : null)
        }
        if (!rec || recEnded) return done()
        rec.stop() // the last words usually arrive within a moment of stopping
        const began = Date.now()
        const wait = setInterval(() => {
          if (recEnded || Date.now() - began > 700) {
            clearInterval(wait)
            done()
          }
        }, 40)
      }
      media.start(1000)
    })

  /** The live conversation: she and you can talk over each other; the companion's duplex model decides whose turn it is. */
  const startLiveTalk = async () => {
    setError(null)
    setTurns([])
    const said: Turn[] = []
    try {
      const via = liveWay?.fish
        ? { url: liveWay.url, start: { type: 'start', begin: true, model } } // the site writes the lines from its own instructions
        : { url: '/ws/companion/duplex', start: { type: 'start', begin: true, instructions: (await call<{ instructions: string }>('/api/interview/duplex-prompt')).instructions } }
      endLive.current = await startLive({
        onState: setPhase,
        onLevel: setLevel,
        onCaption: (role, text, interrupted, update) => {
          const turn = { role, text: interrupted ? `${text} -` : text }
          if (update && said.at(-1)?.role === role) said[said.length - 1] = turn
          else said.push(turn)
          setTurns([...said])
        },
        onEnd: (problem) => {
          endLive.current = null
          setPhase('idle')
          if (problem) setError(problem)
        },
      }, via)
    } catch {
      setPhase('idle')
      setError('The microphone is blocked. Allow it for this page in the browser, then start again.')
    }
  }

  const start = async () => {
    if (isLive) return startLiveTalk()
    const mine = ++run.current
    setError(null)
    setTurns([])
    setReview(null)
    setHelp(null)
    hold.current = 'none'
    void speak(' ') // phones allow speech only after a tap: this is the tap
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
    } catch {
      setError('The microphone is blocked. Allow it for this page in the browser, then start again.')
      return
    }
    mic.current = stream
    let animated = false
    await readyForInterview(false) // unused models leave the companion's graphics card first (user, 2026-12-13)
    if (mine !== run.current) return
    if (faceOffered && faceOn) {
      // Her face stays loaded after the interview, for the next one or for Practice: the header switches it off.
      setPhase('face')
      try {
        animated = !!(await wakeFace())
      } catch (e) {
        setError(`${e instanceof Error ? e.message : 'The face could not start.'} Carrying on with the picture and this device's voice.`)
      }
      if (mine !== run.current) return
    }
    const history: Turn[] = []
    const add = (t: Turn) => {
      history.push(t)
      setTurns([...history])
      if (t.role === 'interviewer') {
        setHelp(null) // the hints were for the question before
        hold.current = 'none'
      }
    }
    try {
      while (mine === run.current) {
        setPhase('thinking')
        const fromSite = async (id: string) => (await call<{ reply: string }>('/api/interview/turn', { model: id, history })).reply
        let text: string
        try {
          text = model.startsWith('code:') ? await bridgeReply(model.slice(5), history) : model.startsWith('local:') ? await localReply(model.slice(6), history) : await fromSite(model)
        } catch (e) {
          // The chosen model did not answer (the companion or Ollama is not running, or a key was refused): the site's free
          // model carries on, so the interview is never silent, and the page says which model is speaking.
          if (model === 'llama') throw e
          text = await fromSite('llama')
          setNote(`${models.find((m) => m.id === model)?.label ?? 'The chosen model'} did not answer, so the free model on the site is writing the lines.`)
        }
        if (mine !== run.current) break
        add({ role: 'interviewer', text })
        setPhase('speaking')
        const face = animated ? companionLink().face : null
        await (face ? face.say(text) : speak(text))
        if (mine !== run.current) break
        let said = ''
        while (!said && mine === run.current) {
          setPhase('listening')
          const got = await listen(stream, mine)
          if (!got) continue
          said = got.text
          if (said) break
          setPhase('transcribing') // the browser heard nothing usable: the site's Whisper reads the recording
          said = (await practiceApi.transcribe(got.blob)).text.trim()
        }
        if (said) add({ role: 'candidate', text: said })
      }
    } catch (e) {
      if (mine === run.current) setError(e instanceof Error ? e.message : 'Something went wrong.')
    }
    if (mine === run.current) stop()
  }

  const stop = () => {
    endLive.current?.()
    run.current++
    stopSpeaking()
    companionLink().face?.hush()
    endTurn.current?.()
    mic.current?.getTracks().forEach((t) => t.stop())
    mic.current = null
    setPhase('idle')
    setLevel(0)
    setHelp(null)
    hold.current = 'none'
    // The interview is over: scores and advice on what you said, if you answered anything.
    const said = turnsNow.current
    if (said.some((t) => t.role === 'candidate')) void writeReview(said)
  }

  /** Moves the conversation into a small window of its own (kept on top where the browser can do that). */
  const popOut = async () => {
    let w: Window | null = null
    const onTop = (window as unknown as { documentPictureInPicture?: { requestWindow(o: object): Promise<Window> } }).documentPictureInPicture
    try {
      w = onTop ? await onTop.requestWindow({ width: 400, height: 560 }) : null
    } catch {
      w = null
    }
    w ??= window.open('', 'midsentence-conversation', 'popup,width=400,height=600')
    if (!w) return setError('The browser blocked the window. Allow pop-ups for this site and try again.')
    w.document.title = 'MidSentence conversation'
    for (const a of document.documentElement.attributes) w.document.documentElement.setAttribute(a.name, a.value)
    w.document.head.querySelectorAll('link[rel=stylesheet], style').forEach((n) => n.remove())
    document.querySelectorAll('link[rel=stylesheet], style').forEach((n) => {
      const copy = n.cloneNode(true) as HTMLElement
      if (n instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = n.href
      w.document.head.appendChild(copy)
    })
    w.document.body.className = 'popout'
    w.document.body.replaceChildren()
    w.addEventListener('pagehide', () => setPop(null))
    setPop(w)
  }
  useEffect(() => () => popNow.current?.close(), [])
  useEffect(() => {
    if (frame.current) frame.current.scrollTop = frame.current.scrollHeight // the newest line, without moving the page
  }, [turns, heard, pop])

  const live = phase !== 'idle'
  const helpButton = turns.some((t) => t.role === 'interviewer') && phase !== 'thinking' && (
    <button onClick={() => void askHelp()} disabled={help?.loading}>
      Help
    </button>
  )
  const status: Record<Phase, string> = {
    idle: '',
    face: 'Loading the interviewer... the first time takes about twenty seconds.',
    thinking: 'Thinking...',
    speaking: 'Speaking. Tap Interrupt to cut in.',
    listening: 'Listening. Pause when you have finished.',
    transcribing: 'Got it...',
    connecting: 'Connecting...',
    live: 'Live. Speak naturally; you can talk over the interviewer.',
  }
  const groups = [
    ['anthropic', 'Claude'],
    ['openai', 'OpenAI'],
    ['cloudflare', 'Free'],
    ['local', 'On this computer'],
  ] as const
  return (
    <div className="interview">
      {/* Her still picture stays underneath; her moving face fades in over it and out again (user, 2026-12-11). */}
      <div className="her-stage">
        <div className="stream neural">
          <HerPicture className="stream-canvas" />
        </div>
        {link.face && faceOn && (
          <div className="stage-moving">
            <NeuralInterviewer feed={link.face.feed} autoStart />
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {note && <p className="notice" role="status">{note}</p>}
      <div className="actions interview-actions">
        {!live && (
          <>
            <button className="primary big" disabled={!model} onClick={() => void start()}>
              <Icon name="mic" />
              Start the interview
            </button>
          </>
        )}
        {live && (
          <>
            <span className="mic" aria-label="Microphone level">
              <span style={{ width: `${Math.min(100, level * 140)}%` }} />
            </span>
            {phase === 'speaking' && <button onClick={interrupt}>Interrupt</button>}
            {phase === 'listening' && <button onClick={() => endTurn.current?.()}>Done</button>}
            {helpButton}
            <button onClick={stop}>End the interview</button>
          </>
        )}
      </div>
      {!live && (
        <details className="panel disclosure">
          <summary>Settings</summary>
          <div className="disclosure-body talk-settings">
            <label className="talk-model">
              <span>Conversation</span>
              <select
                value={duplexReady ? mode : 'turns'}
                onChange={(e) => {
                  const m = e.target.value === 'live' ? 'live' : 'turns'
                  setMode(m)
                  localStorage.setItem(MODE_KEY, m)
                }}
              >
                <option value="turns">Turn by turn (the interviewer waits for your pause)</option>
                <option value="live" disabled={!duplexReady}>
                  Live, talk over each other: {liveWay ? liveWay.name : `not available (${duplexText(link.duplex)}; or store a Fish Audio key in Companion settings, under Voices)`}
                </option>
              </select>
            </label>
            <label className="talk-model">
              <span>Replies come from</span>
              <select
                value={model}
                onChange={(e) => {
                  setModel(e.target.value)
                  localStorage.setItem(KEY, e.target.value)
                  warmBridge(e.target.value)
                }}
              >
                {groups.map(([provider, title]) => {
                  const list = models.filter((m) => m.provider === provider)
                  return list.length ? (
                    <optgroup key={provider} label={title}>
                      {list.map((m) => (
                        <option key={m.id} value={m.id} disabled={!m.available}>
                          {m.label}
                          {m.available ? '' : ' (no key)'}
                        </option>
                      ))}
                    </optgroup>
                  ) : null
                })}
              </select>
            </label>
            {!models.some((m) => m.id.startsWith('code:')) && (
              <div className="talk-model">
                <button onClick={() => void findBridge(60000)}>Use Claude Code on this computer</button>
                {link.note && <p className="error small-text" role="alert">{link.note}</p>}
              </div>
            )}
            {faceOffered && (
              <label className="talk-model">
                <span>Face</span>
                <select
                  value={faceOn ? 'on' : 'off'}
                  onChange={(e) => {
                    setFaceOn(e.target.value === 'on')
                    localStorage.setItem(FACE_KEY, e.target.value)
                  }}
                >
                  <option value="on">Animated, with its own voice (through the companion)</option>
                  <option value="off">Still picture, this device's voice</option>
                </select>
              </label>
            )}
            {BrowserRecognition && (
              <label className="talk-model">
                <span>Hearing you</span>
                <select
                  value={hearing}
                  onChange={(e) => {
                    const h = e.target.value === 'site' ? 'site' : 'browser'
                    setHearing(h)
                    localStorage.setItem(HEAR_KEY, h)
                  }}
                >
                  <option value="browser">This browser, as you speak (fastest)</option>
                  <option value="site">The site's Whisper, after your pause (slower)</option>
                </select>
              </label>
            )}
            <label className="talk-model">
              <span>The answer comes after a pause of {pause.toFixed(1)} s</span>
              <input
                type="range"
                min={1}
                max={5} // 1 to 5 s, like Practice's (user, 2026-12-13)
                step={0.1}
                value={pause}
                onChange={(e) => {
                  setPause(Number(e.target.value))
                  localStorage.setItem(PAUSE_KEY, e.target.value)
                }}
              />
            </label>
            <p className="muted small-text">Your resume, the job description and your projects are in the Profile tab. The questions, the Help button and the review all draw on them.</p>
            <p className="muted small-text">Claude and OpenAI are billed to the site owner's keys. The voice is this device's own. Models on this computer appear when Ollama, or the Claude Code bridge, is running here and allows this site.</p>
          </div>
        </details>
      )}
      {(() => {
        const controls = live && (
          <div className="actions">
            {phase === 'speaking' && <button onClick={interrupt}>Interrupt</button>}
            {phase === 'listening' && <button onClick={() => endTurn.current?.()}>Done</button>}
            {helpButton}
            <button onClick={stop}>End the interview</button>
          </div>
        )
        const conversation = (
          <>
            {live && <p className="muted" aria-live="polite">{status[phase]}</p>}
            {(turns.length > 0 || heard) && (
              <section className="panel captions" aria-label="Conversation" aria-live="polite" ref={frame} tabIndex={0}>
                {turns.map((t, i) => (
                  <p key={i} className={t.role === 'candidate' ? 'muted' : undefined}>
                    {t.role === 'candidate' ? 'You: ' : ''}
                    {t.text}
                  </p>
                ))}
                {heard && <p className="muted">You: {heard}...</p>}
              </section>
            )}
            {help && (
              <section className="panel hints" aria-label="Hints" aria-live="polite">
                <div className="note-head">
                  <strong>Hints</strong>
                  <button className="link" onClick={() => setHelp(null)}>Hide</button>
                </div>
                {help.loading ? <p className="muted">Thinking of hints...</p> : help.error ? <p className="error">{help.error}</p> : <Lines text={help.text} />}
                {!help.loading && phase === 'listening' && <p className="muted small-text">Take your time: the interviewer waits until you start speaking.</p>}
              </section>
            )}
            {review && !live && (
              <section className="panel review" aria-label="Review of the interview" aria-live="polite">
                <div className="note-head">
                  <strong>How it went</strong>
                </div>
                {review.loading ? <p className="muted">Writing your review...</p> : review.error ? <p className="error">{review.error}</p> : <Lines text={review.text} />}
              </section>
            )}
          </>
        )
        if (pop)
          return (
            <>
              <p className="muted">
                The conversation is in its own window. <button className="link" onClick={() => pop.close()}>Bring it back</button>
              </p>
              {createPortal(
                <>
                  {controls}
                  {conversation}
                </>,
                pop.document.body,
              )}
            </>
          )
        return (
          <>
            {conversation}
            <p>
              <button className="link" onClick={() => void popOut()}>Open the conversation in its own window</button>
            </p>
          </>
        )
      })()}
    </div>
  )
}
