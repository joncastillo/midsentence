// The live interview through Fish Audio's Duplex API: Fish listens, decides whose turn it is and speaks; the words she
// says come from the language model the person picked (talk.ts). This Worker sits between the page and Fish so the Fish
// key never reaches a browser.
//
//   page  --binary: microphone, PCM16 mono 16 kHz, 20-100 ms pieces-->  here  --MessagePack {type:"audio",data}-->  Fish
//   page  <--binary: her voice, PCM16 mono 24 kHz--                     here  <--MessagePack {type:"audio",data}--
//   page  <--JSON: started | caption | interrupted | spoke | ending | error
//   page  --JSON: {type:"start", model}--> (first message)
//
// Protocol read from docs.fish.audio (Duplex API, 2026-12-11). Billed by Fish at $1.00 per session hour from
// `session.started` to close, silence included; a session ends by itself at 30 minutes.
import { decode, encode } from '@msgpack/msgpack'
import type { Env } from './index'
import { TalkError, reply, type Turn } from './talk'

export const FISH_URL = 'https://api.fish.audio/v1/duplex/converse'
/** Seconds of live conversation a day, all members together: a ceiling on what Fish can bill ($1 at 3600). */
export const DAILY_LIVE_SECONDS = 3600
export const MIC_RATE = 16000
export const VOICE_RATE = 24000
const day = () => 'fish:' + new Date().toISOString().slice(0, 10)

export const liveAvailable = (env: Env) => !!env.FISH_API_KEY

async function secondsUsed(env: Env): Promise<number> {
  const row = await env.DB.prepare('SELECT neurons FROM midsentence_usage WHERE day = ?').bind(day()).first<{ neurons: number }>()
  return row?.neurons ?? 0
}

type FishEvent = {
  type?: string
  data?: Uint8Array
  turn_id?: string
  text?: string
  kind?: string
  reply_id?: string
  heard_text?: string
  status?: string
  final?: boolean
  in_s?: number
  code?: string
  message?: string
  recoverable?: boolean
}

export async function liveRoute(request: Request, env: Env, system: string): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return Response.json({ detail: 'Expected a WebSocket' }, { status: 426 })
  if (!liveAvailable(env)) return Response.json({ detail: 'The live conversation is not connected on this site yet.' }, { status: 503 })
  if ((await secondsUsed(env)) >= DAILY_LIVE_SECONDS) return Response.json({ detail: "Today's live conversation time is used up. Turn-by-turn still works." }, { status: 429 })

  const pair = new WebSocketPair()
  const page = pair[1]
  page.accept()
  page.binaryType = 'arraybuffer' // without this the runtime hands binary frames over as Blobs, which read as empty here
  const tell = (m: Record<string, unknown>) => {
    try {
      page.send(JSON.stringify(m))
    } catch {
      /* the page has gone */
    }
  }

  let fish: WebSocket | null = null
  let model = ''
  let billedFrom = 0
  let closed = false
  let latest = 0 // the newest turn: a reply written for an older one is dropped
  const history: Turn[] = []
  const said = new Map<string, string>() // reply id -> the whole line, until Fish says how much of it was heard

  const finish = async (why?: string) => {
    if (closed) return
    closed = true
    if (why) tell({ type: 'error', message: why })
    try {
      fish?.close(1000)
    } catch {
      /* already closed */
    }
    try {
      page.close(1000)
    } catch {
      /* already closed */
    }
    if (billedFrom) {
      const seconds = Math.ceil((Date.now() - billedFrom) / 1000)
      await env.DB.prepare('INSERT INTO midsentence_usage (day, neurons, calls) VALUES (?, ?, 1) ON CONFLICT(day) DO UPDATE SET neurons = neurons + excluded.neurons, calls = calls + 1')
        .bind(day(), seconds)
        .run()
    }
  }

  /** Her next line, written by the chosen model and handed to Fish to speak. `forTurn` ties it to the caller's turn. */
  const answer = async (forTurn?: string) => {
    const mine = ++latest
    let text: string
    try {
      text = (await reply(env, model, system, history)).text
    } catch (e) {
      if (e instanceof TalkError) return void finish(e.message)
      throw e
    }
    if (mine !== latest || closed || !fish) return // the candidate went on talking: this line is out of date
    const id = crypto.randomUUID().slice(0, 32)
    said.set(id, text)
    fish.send(encode({ type: 'reply.text', reply_id: id, text: text.slice(0, 3800), ...(forTurn ? { for: forTurn } : {}), flush: true, last: true }))
  }

  const onFish = (ev: MessageEvent) => {
    if (typeof ev.data === 'string') return
    if (!(ev.data instanceof ArrayBuffer)) return void (ev.data as Blob).arrayBuffer().then((b) => onFish({ data: b } as MessageEvent))
    const m = decode(new Uint8Array(ev.data)) as FishEvent
    switch (m.type) {
      case 'audio':
        if (m.data) page.send(m.data)
        return
      case 'session.started':
        billedFrom = Date.now()
        tell({ type: 'started', mic_rate: MIC_RATE, voice_rate: VOICE_RATE })
        void answer() // she opens the interview
        return
      case 'turn.committed':
        if (!m.text?.trim() || m.kind === 'aside') return
        history.push({ role: 'candidate', text: m.text.trim() })
        tell({ type: 'caption', role: 'candidate', text: m.text.trim() })
        void answer(m.turn_id)
        return
      case 'reply.interrupted':
        tell({ type: 'interrupted' }) // the page drops her voice it has not played yet
        return
      case 'reply.done': {
        // Only what was actually heard goes into the conversation, so the model knows where she was cut off.
        const whole = m.reply_id ? said.get(m.reply_id) : undefined
        if (m.reply_id) said.delete(m.reply_id)
        const heard = (m.heard_text ?? '').trim() || (m.status === 'completed' ? (whole ?? '') : '')
        if (heard) {
          history.push({ role: 'interviewer', text: heard })
          tell({ type: 'caption', role: 'interviewer', text: heard, interrupted: m.status === 'interrupted' || m.status === 'partial' })
        }
        tell({ type: 'spoke' })
        return
      }
      case 'session.ending':
        tell({ type: 'ending', in_s: m.in_s ?? 0 })
        return
      case 'error':
        console.error('fish', m.code, m.message)
        if (!m.recoverable) void finish('The live voice service reported a problem. Try again, or use turn-by-turn.')
        return
    }
  }

  page.addEventListener('message', (ev) => {
    if (closed) return
    if (typeof ev.data !== 'string') {
      // Microphone. Nothing is sent before Fish has said the session started.
      if (!fish || !billedFrom) return
      const send = (b: ArrayBuffer) => b.byteLength && fish?.send(encode({ type: 'audio', data: new Uint8Array(b) }))
      if (ev.data instanceof ArrayBuffer) send(ev.data)
      else void (ev.data as Blob).arrayBuffer().then(send)
      return
    }
    let m: { type?: string; model?: string }
    try {
      m = JSON.parse(ev.data)
    } catch {
      return
    }
    if (m.type === 'stop') return void finish()
    if (m.type !== 'start' || fish || typeof m.model !== 'string') return
    model = m.model
    void (async () => {
      const r = await fetch(env.FISH_URL || FISH_URL, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${env.FISH_API_KEY}` } })
      if (!r.webSocket) {
        const why: Record<number, string> = { 401: 'The Fish Audio key was refused.', 402: 'The Fish Audio account has no credit.', 429: 'The live voice service is busy. Try again in a moment.' }
        return void finish(why[r.status] ?? `The live voice service did not connect (${r.status}).`)
      }
      fish = r.webSocket
      fish.accept()
      fish.binaryType = 'arraybuffer'
      fish.addEventListener('message', (e) => {
        try {
          onFish(e)
        } catch (err) {
          console.error('fish relay', err instanceof Error ? err.message : err)
        }
      })
      fish.addEventListener('close', (e) => void finish(e.code === 1000 || closed ? undefined : e.code === 4002 ? 'The Fish Audio credit ran out.' : `The live conversation ended (${e.code}).`))
      fish.send(
        encode({
          type: 'session.start',
          ...(env.FISH_VOICE_ID ? { voice: { reference_id: env.FISH_VOICE_ID } } : {}),
          language: 'en',
          audio: { encoding: 'pcm_s16le', sample_rate: MIC_RATE, output_sample_rate: VOICE_RATE, noise_cancellation: true },
        }),
      )
    })().catch((e) => {
      console.error('fish connect', e instanceof Error ? e.message : e)
      void finish('The live voice service could not be reached.')
    })
  })
  page.addEventListener('close', () => void finish())
  page.addEventListener('error', () => void finish())

  return new Response(null, { status: 101, webSocket: pair[0] })
}
