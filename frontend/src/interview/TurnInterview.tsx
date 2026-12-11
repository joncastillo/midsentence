import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../Icons'
import { practiceApi } from '../practice/practiceApi'
import { speak, stopSpeaking } from '../practice/speak'
import { startLive } from './liveTalk'
import { NeuralInterviewer, type FaceFeed, type Hello } from './NeuralInterviewer'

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
const HERE = (import.meta.env.VITE_BRIDGE as string | undefined) ?? 'http://127.0.0.1:8766' // the companion (or the plain bridge) on this computer
const AWAY = '/api/companion' // the same companion on the owner's PC, asked through the site: a page open on a phone
let BRIDGE = HERE
const faceSocket = () => (BRIDGE === AWAY ? `${location.origin.replace(/^http/, 'ws')}/ws/companion/face` : `${BRIDGE.replace('http', 'ws')}/face`)
type BridgeHealth = { ok?: boolean; model?: string; face?: object }
/** This computer first; failing that, the owner's PC through the site. */
async function bridgeHealth(waitMs: number): Promise<BridgeHealth> {
  try {
    const d = (await (await fetch(`${HERE}/health`, { signal: AbortSignal.timeout(waitMs) })).json()) as BridgeHealth
    if (d.ok) {
      BRIDGE = HERE
      return d
    }
  } catch {
    /* not on this computer */
  }
  const d = (await (await fetch(`${AWAY}/health`, { signal: AbortSignal.timeout(8000) })).json()) as BridgeHealth
  if (!d.ok) throw new Error('no companion')
  BRIDGE = AWAY
  return d
}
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

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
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
async function bridgeReply(history: Turn[]): Promise<string> {
  const setup = await call<{ instructions: string }>('/api/interview/setup')
  return (await call<{ reply: string }>(`${BRIDGE}/reply`, { instructions: setup.instructions, history })).reply
}

export function TurnInterview() {
  const [models, setModels] = useState<ModelChoice[]>([])
  const [model, setModel] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [turns, setTurns] = useState<Turn[]>([])
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [pause, setPause] = useState(() => Math.min(4, Math.max(1, Number(localStorage.getItem(PAUSE_KEY)) || 1.5)))
  const [hearing, setHearing] = useState<'browser' | 'site'>(() => (BrowserRecognition && localStorage.getItem(HEAR_KEY) !== 'site' ? 'browser' : 'site'))
  const hearingNow = useRef(hearing)
  hearingNow.current = hearing
  const [heard, setHeard] = useState('') // your words as the browser hears them
  const [pop, setPop] = useState<Window | null>(null) // the conversation in a window of its own
  const popNow = useRef<Window | null>(null)
  popNow.current = pop
  const lastLine = useRef<HTMLDivElement | null>(null)
  // Her animated face (SoulX-FlashHead on this computer's GPU, through the companion). Voice and frames arrive together.
  const [faceOffered, setFaceOffered] = useState(false)
  const [faceOn, setFaceOn] = useState(() => localStorage.getItem(FACE_KEY) !== 'off')
  const [faceLive, setFaceLive] = useState(false)
  const feed = useRef<FaceFeed>({ hello: null, onSlice: null, onFlush: null }).current
  const faceWs = useRef<WebSocket | null>(null)
  const faceDone = useRef<(() => void) | null>(null) // ends the wait for her current line
  const pauseNow = useRef(pause)
  pauseNow.current = pause
  const run = useRef(0) // changes when the interview ends, so late answers from an old one are dropped
  const mic = useRef<MediaStream | null>(null)
  const endTurn = useRef<(() => void) | null>(null)
  const [liveOffered, setLiveOffered] = useState(false) // the site has the live voice service connected
  const [mode, setMode] = useState<'turns' | 'live'>(() => (localStorage.getItem(MODE_KEY) === 'live' ? 'live' : 'turns'))
  const endLive = useRef<(() => void) | null>(null)
  const [bridgeNote, setBridgeNote] = useState<string | null>(null)
  const isLive = mode === 'live' && liveOffered && !/^(local|code):/.test(model)

  useEffect(() => {
    let alive = true
    call<{ models: ModelChoice[]; default: string; live?: boolean }>('/api/interview/models')
      .then((d) => {
        if (!alive) return
        setModels((list) => [...d.models, ...list.filter((m) => m.provider === 'local')]) // the two local probes may have answered first
        setLiveOffered(!!d.live)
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
      closeFace()
      endLive.current?.()
      mic.current?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  /** Claude Code on this computer, when its bridge is running. Preferred when nothing else was chosen before. */
  const findBridge = async (waitMs: number) => {
    try {
      // Chrome asks the visitor before a site may reach their own computer; a long wait leaves time to answer.
      const d = await bridgeHealth(waitMs)
      setFaceOffered(!!d.face)
      const id = `code:${d.model ?? 'sonnet'}`
      const label = `Claude ${(d.model ?? 'sonnet').replace(/^./, (c) => c.toUpperCase())} (Claude Code${BRIDGE === AWAY ? ' on your PC' : ''})`
      setModels((list) => [...list.filter((m) => m.id !== id), { id, label, provider: 'local', available: true }])
      const saved = localStorage.getItem(KEY)
      if (waitMs > 5000 || !saved || saved === id) {
        setModel(id)
        if (waitMs > 5000) localStorage.setItem(KEY, id)
      }
      setBridgeNote(null)
      // Have Claude Code started and waiting before the first question is needed.
      void call<{ instructions: string }>('/api/interview/setup').then((s) => call(`${BRIDGE}/warm`, { instructions: s.instructions })).catch(() => {})
    } catch {
      if (waitMs <= 5000) return // the quiet look at page load: say nothing
      let state = ''
      try {
        state = (await navigator.permissions.query({ name: 'local-network-access' as PermissionName })).state
      } catch {
        /* a browser without that permission */
      }
      setBridgeNote(
        state === 'denied'
          ? 'This browser is blocking the site from reaching this computer. Click the icon at the left of the address bar, open Site settings, set "Local network access" to Allow, then reload.'
          : 'Nothing answered on this computer. Start the bridge (python scripts/claude_bridge.py) and, if the browser asks, allow the site to reach this computer.',
      )
    }
  }

  /** Loads her face on this computer's GPU and opens the socket her voice and frames arrive on. False when it cannot. */
  const openFace = async (mine: number): Promise<boolean> => {
    type Face = { connected: boolean; error: string | null }
    try {
      let face = await call<Face>(`${BRIDGE}/face/start`, {})
      const began = Date.now()
      while (!face.connected) {
        if (mine !== run.current) return false
        if (face.error || Date.now() - began > 180000) throw new Error(face.error ?? 'Her face took too long to start.')
        await new Promise((r) => setTimeout(r, 1500))
        face = (await call<{ face: Face }>(`${BRIDGE}/health`)).face
      }
      const ws = new WebSocket(faceSocket())
      ws.binaryType = 'arraybuffer'
      let said = false // she has been given all of her line; the next silent slice means she has finished saying it
      await new Promise<void>((resolve, reject) => {
        ws.onerror = () => reject(new Error('The connection to her face failed.'))
        ws.onclose = () => {
          faceDone.current?.()
          reject(new Error('The connection to her face closed.'))
        }
        ws.onmessage = (e) => {
          if (typeof e.data === 'string') {
            const m = JSON.parse(e.data) as { type: string; epoch?: number }
            if (m.type === 'hello') {
              feed.hello = m as unknown as Hello
              resolve()
            } else if (m.type === 'flush') feed.onFlush?.(m.epoch ?? 0)
            else if (m.type === 'said') said = true
            return
          }
          const data = e.data as ArrayBuffer
          feed.onSlice?.(data)
          if (said && faceDone.current) {
            const n = new DataView(data).getUint32(0, true)
            const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, n))) as { speech: boolean }
            if (!header.speech) {
              said = false
              faceDone.current()
            }
          }
        }
      })
      faceWs.current = ws
      setFaceLive(true)
      return true
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'Her face could not start.'} Carrying on with her picture and this device's voice.`)
      return false
    }
  }

  /** She says the line with her own voice and face; resolves when she has finished or was interrupted. */
  const faceSay = (text: string) =>
    new Promise<void>((resolve) => {
      const guard = setTimeout(() => faceDone.current?.(), 5000 + text.length * 110) // never wait for ever
      faceDone.current = () => {
        clearTimeout(guard)
        faceDone.current = null
        resolve()
      }
      faceWs.current?.send(JSON.stringify({ type: 'say', text }))
    })

  const closeFace = () => {
    faceDone.current?.()
    if (faceWs.current) {
      faceWs.current.onclose = null
      faceWs.current.close()
      faceWs.current = null
      // Her face holds about 8 GB of this computer's graphics memory: give it back when the interview ends.
      void fetch(`${BRIDGE}/face/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {})
    }
    feed.hello = null
    setFaceLive(false)
  }

  const interrupt = () => {
    stopSpeaking()
    if (faceWs.current?.readyState === WebSocket.OPEN) faceWs.current.send(JSON.stringify({ type: 'stop' }))
    faceDone.current?.()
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
        } else silent += 0.1
        if (spoke >= MIN_SPEECH_S && silent >= pauseNow.current) finish()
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

  /** The live conversation: she and you can talk over each other; the voice service decides whose turn it is. */
  const startLiveTalk = async () => {
    setError(null)
    setTurns([])
    const said: Turn[] = []
    try {
      endLive.current = await startLive(model, {
        onState: setPhase,
        onLevel: setLevel,
        onCaption: (role, text, interrupted) => {
          said.push({ role, text: interrupted ? `${text} —` : text })
          setTurns([...said])
        },
        onEnd: (problem) => {
          endLive.current = null
          setPhase('idle')
          if (problem) setError(problem)
        },
      })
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
    if (faceOffered && faceOn) {
      setPhase('face')
      animated = await openFace(mine)
      if (mine !== run.current) return closeFace()
    }
    const history: Turn[] = []
    const add = (t: Turn) => {
      history.push(t)
      setTurns([...history])
    }
    try {
      while (mine === run.current) {
        setPhase('thinking')
        const text = model.startsWith('code:')
          ? await bridgeReply(history)
          : model.startsWith('local:')
          ? await localReply(model.slice(6), history)
          : (await call<{ reply: string }>('/api/interview/turn', { model, history })).reply
        if (mine !== run.current) break
        add({ role: 'interviewer', text })
        setPhase('speaking')
        await (animated && faceWs.current ? faceSay(text) : speak(text))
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
    closeFace()
    endTurn.current?.()
    mic.current?.getTracks().forEach((t) => t.stop())
    mic.current = null
    setPhase('idle')
    setLevel(0)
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
    void lastLine.current?.scrollIntoView({ block: 'nearest' }) // newer browsers return a promise here: an effect must not
  }, [turns, heard])

  const live = phase !== 'idle'
  const status: Record<Phase, string> = {
    idle: '',
    face: 'Waking her up… the first time takes about twenty seconds.',
    thinking: 'She is thinking…',
    speaking: 'She is speaking. Tap Interrupt to cut in.',
    listening: 'Listening. Pause when you have finished.',
    transcribing: 'Got it…',
    connecting: 'Connecting…',
    live: 'Live. Speak naturally; you can talk over her.',
  }
  const groups = [
    ['anthropic', 'Claude'],
    ['openai', 'OpenAI'],
    ['cloudflare', 'Free'],
    ['local', 'On this computer'],
  ] as const
  return (
    <div className="interview">
      <p className="lede">A mock interview, one turn at a time. She asks, you answer aloud, and a pause hands the turn back to her.</p>
      {faceLive ? (
        <NeuralInterviewer feed={feed} autoStart />
      ) : (
        <div className="stream neural">
          <img className="stream-canvas" src="/interviewer.jpg" alt="Your interviewer" onError={(e) => (e.currentTarget.hidden = true)} />
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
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
                value={liveOffered ? mode : 'turns'}
                onChange={(e) => {
                  const m = e.target.value === 'live' ? 'live' : 'turns'
                  setMode(m)
                  localStorage.setItem(MODE_KEY, m)
                }}
              >
                <option value="turns">Turn by turn (she waits for your pause)</option>
                <option value="live" disabled={!liveOffered}>
                  Live, talk over each other (Fish Audio){liveOffered ? '' : ': not connected yet'}
                </option>
              </select>
            </label>
            <label className="talk-model">
              <span>Her replies come from</span>
              <select
                value={model}
                onChange={(e) => {
                  setModel(e.target.value)
                  localStorage.setItem(KEY, e.target.value)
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
                {bridgeNote && <p className="error small-text" role="alert">{bridgeNote}</p>}
              </div>
            )}
            {faceOffered && (
              <label className="talk-model">
                <span>Her face</span>
                <select
                  value={faceOn ? 'on' : 'off'}
                  onChange={(e) => {
                    setFaceOn(e.target.value === 'on')
                    localStorage.setItem(FACE_KEY, e.target.value)
                  }}
                >
                  <option value="on">Animated, with her own voice (uses this computer's graphics card)</option>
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
              <span>She answers after a pause of {pause.toFixed(1)} s</span>
              <input
                type="range"
                min={1}
                max={4}
                step={0.1}
                value={pause}
                onChange={(e) => {
                  setPause(Number(e.target.value))
                  localStorage.setItem(PAUSE_KEY, e.target.value)
                }}
              />
            </label>
            <p className="muted small-text">Claude and OpenAI are billed to the site owner's keys. Her voice is this device's own. Models on this computer appear when Ollama, or the Claude Code bridge, is running here and allows this site.</p>
          </div>
        </details>
      )}
      {(() => {
        const controls = live && (
          <div className="actions">
            {phase === 'speaking' && <button onClick={interrupt}>Interrupt</button>}
            {phase === 'listening' && <button onClick={() => endTurn.current?.()}>Done</button>}
            <button onClick={stop}>End the interview</button>
          </div>
        )
        const conversation = (
          <>
            {live && <p className="muted" aria-live="polite">{status[phase]}</p>}
            {(turns.length > 0 || heard) && (
              <section className="panel captions" aria-label="Conversation" aria-live="polite">
                {turns.map((t, i) => (
                  <p key={i} className={t.role === 'candidate' ? 'muted' : undefined}>
                    {t.role === 'candidate' ? 'You: ' : ''}
                    {t.text}
                  </p>
                ))}
                {heard && <p className="muted">You: {heard}…</p>}
                <div ref={lastLine} aria-hidden="true" />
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
