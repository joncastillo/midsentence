// The live voice through Fish Audio's Duplex API, on a key the member typed in (user, 2026-12-20: "allow inputting a fish
// audio key for duplex"). Fish listens, decides whose turn it is and speaks; it has no language model, so the words come
// from here: lines the page sends (Practice, the coding rounds) or lines written by the model the member chose (the Live
// interview). The Worker sits between the page and Fish so the key never reaches a browser.
//
// The page talks to this exactly as it talks to a companion's duplex model (backend/midsentence/duplex_live.py), so
// duplexSession.ts and liveTalk.ts run either:
//   page  --binary: microphone, PCM16 mono 16 kHz-->   here  --MessagePack {type:"audio",data}-->  Fish
//   page  <--binary: the voice, PCM16 mono 24 kHz--    here  <--MessagePack {type:"audio",data}--
//   page  --JSON: start {listen_only?, first?, begin?, model?} | say {text} | cancel | stop
//   page  <--JSON: started | caption | reply {started|done|cancelled} | you {started|stopped} | interrupted | ending | error
//
// Protocol read from docs.fish.audio (Duplex API, 2026-12-20): model live-3, billed by Fish to the member's key at $1.00
// a session hour from session.started until the socket closes, silence included; a session ends by itself at 30 minutes.
// Nothing of the conversation and nothing of the key is logged.
import { decode, encode } from '@msgpack/msgpack'
import type { Env } from './index'
import { sealRentalKey, unseal } from './live.ts'
import type { Turn } from './talk'

export const FISH_DUPLEX = 'https://api.fish.audio/v1/duplex/converse'
const FISH_SELF = 'https://api.fish.audio/apikey/self'
export const MIC_RATE = 16000
export const VOICE_RATE = 24000
const keyName = (userId: number) => `apikey:fish:${userId}`

/** The member's own Fish Audio key, or null. Sealed like the writers' keys; never sent to a page. */
export async function fishKey(env: Env, userId: number): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(keyName(userId)).first<{ value: string }>()
  return row?.value ? unseal(env, row.value) : null
}

/** Keeps the key sealed, or forgets it when `key` is empty. */
export async function storeFishKey(env: Env, userId: number, key: string): Promise<void> {
  if (!key) {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(keyName(userId)).run()
    return
  }
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(keyName(userId), await sealRentalKey(env, key)).run()
}

const voiceName = (userId: number) => `fishvoice:${userId}`
export const VOICE_ID = /^[\w-]{1,128}$/

/** The Fish voice the member chose for the live voice (user, 2026-12-20), or '' for Fish's own default. Not a secret. */
export async function fishVoice(env: Env, userId: number): Promise<string> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(voiceName(userId)).first<{ value: string }>()
  return row?.value && VOICE_ID.test(row.value) ? row.value : ''
}

export async function storeFishVoice(env: Env, userId: number, voice: string): Promise<void> {
  if (!voice) {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(voiceName(userId)).run()
    return
  }
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(voiceName(userId), voice).run()
}

/** Asks Fish, with the member's key, whether it has that voice; null when it does, else why not. Costs nothing. */
export async function checkFishVoice(key: string, voice: string, ask: typeof fetch = fetch): Promise<string | null> {
  let r: Response
  try {
    r = await ask(`https://api.fish.audio/model/${encodeURIComponent(voice)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
  } catch {
    return 'Could not check the voice with Fish Audio; try again.'
  }
  if (r.status === 404 || r.status === 400 || r.status === 422) return 'Fish Audio has no voice with that id.'
  if (r.status === 401 || r.status === 403) return 'Fish Audio does not let the stored key use that voice.'
  return r.ok ? null : 'Could not check the voice with Fish Audio; try again.'
}

/** Asks Fish whether the key is good for the live voice; null when it is, else why not, in words. Costs nothing. */
export async function checkFishKey(key: string, ask: typeof fetch = fetch): Promise<string | null> {
  let r: Response
  try {
    r = await ask(FISH_SELF, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
  } catch {
    return 'Could not check the key with Fish Audio; try again.'
  }
  if (r.status === 401) return 'Fish Audio refused that key.'
  if (r.status === 403) return 'Fish Audio does not let that key be used here.'
  if (!r.ok) return 'Could not check the key with Fish Audio; try again.'
  const d = (await r.json().catch(() => null)) as { key_type?: string; effective_scopes?: unknown; spend_limit_exceeded?: boolean } | null
  // A scoped key must be allowed the live voice; a classic key always is.
  if (d?.key_type === 'scoped' && Array.isArray(d.effective_scopes) && !d.effective_scopes.includes('realtime:write'))
    return 'That key is not allowed the live voice: it needs the realtime:write scope.'
  if (d?.spend_limit_exceeded) return 'That key has reached its spending limit at Fish Audio.'
  return null
}

type FishEvent = {
  type?: string
  data?: Uint8Array
  turn_id?: string
  text?: string | null
  kind?: string
  reply_id?: string
  heard_text?: string
  status?: string
  by?: string | null
  in_s?: number
  code?: string
  recoverable?: boolean
}

const REFUSED: Record<number, string> = {
  401: 'Fish Audio refused the stored key. Store it again in Companion settings, under Voices.',
  402: 'The Fish Audio account has no credit, or the key reached its spending limit.',
  403: 'The stored Fish Audio key is not allowed the live voice (it needs the realtime:write scope).',
  429: 'Fish Audio is busy, or too many of its sessions are open on this account. Try again in a moment.',
}
const CLOSED: Record<number, string> = {
  4002: 'The Fish Audio key reached its spending limit.',
  4408: 'Fish Audio closed the live voice: it heard nothing for too long.',
  4413: 'The live voice session reached the 30 minutes Fish Audio allows. Start again to go on.',
  4429: 'Fish Audio is busy. Try again in a moment.',
}

/**
 * One live conversation. `write` gives the interviewer's next line for the Live interview (the model the page named, the
 * conversation so far); it throws an Error whose message is for the person. `voiceId`: the Fish voice to speak with, the
 * member's own choice; none means Fish's default.
 */
export async function fishLive(request: Request, env: Env & { FISH_URL?: string }, userId: number, voiceId: string | null, write: (model: string, turns: Turn[]) => Promise<string>): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return Response.json({ detail: 'Expected a WebSocket' }, { status: 426 })
  const key = await fishKey(env, userId)
  if (!key) return Response.json({ detail: 'No Fish Audio key is stored for this account.' }, { status: 503 })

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
  let started = false
  let closed = false
  let listenOnly = false
  let model = 'llama'
  let withVoice = !!voiceId
  let opening: { first?: string; begin?: boolean } = {}
  let latest = 0 // the newest turn: a line written for an older one is dropped
  let current: string | null = null // the reply the page is waiting on
  const history: Turn[] = []
  const said = new Map<string, string>() // reply id -> the whole line, until Fish says how much of it was heard
  const cut = new Set<string>() // replies the page was already told were talked over

  const finish = (why?: string) => {
    if (closed) return
    closed = true
    if (why) tell({ type: 'error', message: why })
    for (const s of [fish, page]) {
      try {
        s?.close(1000)
      } catch {
        /* already closed */
      }
    }
  }

  /** Fish says these words. A new reply takes the place of one still being said. */
  const speak = (text: string, forTurn?: string) => {
    text = text.trim().slice(0, 1500)
    if (!text || !fish || closed) return
    const id = crypto.randomUUID()
    said.set(id, text)
    current = id
    fish.send(encode({ type: 'reply.text', reply_id: id, text, ...(forTurn ? { for: forTurn } : {}), flush: true, last: true }))
  }

  /** The interviewer's next line, written by the chosen model (the Live interview only). */
  const answer = async (forTurn?: string) => {
    const mine = ++latest
    let text: string
    try {
      text = await write(model, history)
    } catch (e) {
      return finish(e instanceof Error && e.message ? e.message : 'The next line could not be written.')
    }
    if (mine !== latest || closed) return // the candidate went on talking: this line is out of date
    speak(text, forTurn)
  }

  const onFish = (raw: ArrayBuffer) => {
    const m = decode(new Uint8Array(raw)) as FishEvent
    switch (m.type) {
      case 'audio':
        if (m.data && !closed) page.send(m.data)
        return
      case 'session.started':
        started = true
        tell({ type: 'started', voice_rate: VOICE_RATE, face: false, by: 'Fish Audio', voice: withVoice ? voiceId : 'default', ...(voiceId && !withVoice ? { voice_refused: true } : {}) })
        if (opening.first) speak(opening.first)
        else if (opening.begin && !listenOnly) void answer()
        return
      case 'turn.speech_started':
        tell({ type: 'you', state: 'started' })
        return
      case 'turn.speech_ended':
        tell({ type: 'you', state: 'stopped' })
        return
      case 'turn.committed': {
        const text = (m.text ?? '').trim()
        if (!text || m.kind === 'aside') return
        tell({ type: 'caption', role: 'candidate', text })
        if (listenOnly) return
        history.push({ role: 'candidate', text })
        void answer(m.turn_id)
        return
      }
      case 'reply.started':
        if (m.reply_id && m.reply_id === current) {
          tell({ type: 'reply', state: 'started' })
          tell({ type: 'caption', role: 'interviewer', text: said.get(m.reply_id) ?? '' })
        }
        return
      case 'reply.interrupted':
        if (m.reply_id && m.reply_id === current && m.by === 'caller' && !cut.has(m.reply_id)) {
          cut.add(m.reply_id)
          tell({ type: 'interrupted' }) // the page drops the voice it has not played yet
        }
        return
      case 'reply.done': {
        const id = m.reply_id ?? ''
        const whole = said.get(id)
        said.delete(id)
        // Only what was heard goes into the conversation, so the writer knows where the line was cut off.
        const heard = (m.heard_text ?? '').trim() || (m.status === 'completed' ? (whole ?? '') : '')
        if (heard && !listenOnly) history.push({ role: 'interviewer', text: heard })
        if (id !== current) return // replaced or cancelled: the page waits on a newer line, or on none
        current = null
        if (m.status === 'completed') return tell({ type: 'reply', state: 'done' })
        if ((m.status === 'interrupted' || m.status === 'partial') && m.by !== 'client' && !cut.has(id)) tell({ type: 'interrupted' })
        cut.delete(id)
        tell({ type: 'reply', state: 'cancelled' })
        return
      }
      case 'session.ending':
        tell({ type: 'ending', in_s: m.in_s ?? 0 })
        return
      case 'error':
        console.error('fish live', m.code)
        if (!m.recoverable && started) finish('Fish Audio reported a problem with the live voice. Try again.')
        return
    }
  }

  const connect = async () => {
    const r = await fetch(env.FISH_URL || FISH_DUPLEX, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}` } })
    const ws = r.webSocket
    if (!ws) return finish(REFUSED[r.status] ?? `Fish Audio did not connect (${r.status}).`)
    fish = ws
    ws.accept()
    ws.binaryType = 'arraybuffer'
    ws.addEventListener('message', (e) => {
      try {
        if (e.data instanceof ArrayBuffer) onFish(e.data)
      } catch (err) {
        console.error('fish live relay', err instanceof Error ? err.name : 'error')
      }
    })
    ws.addEventListener('close', (e) => {
      if (closed || fish !== ws) return
      // A voice Fish will not speak with here (one the account cannot use) refuses the start: once more with Fish's own
      // default, and the page is told so.
      if (!started && withVoice && (e.code === 4400 || e.code === 1002)) {
        withVoice = false
        return void connect().catch(() => finish('Fish Audio could not be reached.'))
      }
      finish(e.code === 1000 ? undefined : (CLOSED[e.code] ?? `The live voice ended (Fish Audio, code ${e.code}).`))
    })
    ws.send(
      encode({
        type: 'session.start',
        ...(withVoice ? { voice: { reference_id: voiceId } } : {}),
        language: 'en',
        audio: { encoding: 'pcm_s16le', sample_rate: MIC_RATE, output_sample_rate: VOICE_RATE, noise_cancellation: true },
        turns: { speech_started: true },
        session_ending: true,
      }),
    )
  }

  page.addEventListener('message', (ev) => {
    if (closed) return
    if (typeof ev.data !== 'string') {
      // The microphone. Nothing is sent before Fish has said the session started.
      if (fish && started && ev.data instanceof ArrayBuffer && ev.data.byteLength) fish.send(encode({ type: 'audio', data: new Uint8Array(ev.data) }))
      return
    }
    let m: { type?: string; model?: unknown; text?: unknown; first?: unknown; begin?: unknown; listen_only?: unknown }
    try {
      m = JSON.parse(ev.data)
    } catch {
      return
    }
    if (m.type === 'stop') return finish()
    if (m.type === 'say' && started && typeof m.text === 'string') return speak(m.text)
    if (m.type === 'cancel') {
      if (current && fish) fish.send(encode({ type: 'reply.cancel', reply_id: current }))
      current = null
      return
    }
    if (m.type !== 'start' || fish) return
    listenOnly = !!m.listen_only
    // The companion's and this computer's own models are asked by the page, not here: the free model stands in.
    if (typeof m.model === 'string' && m.model && !/^(code|local):/.test(m.model)) model = m.model.slice(0, 80)
    opening = { first: typeof m.first === 'string' ? m.first : undefined, begin: !!m.begin }
    void connect().catch(() => finish('Fish Audio could not be reached.'))
  })
  page.addEventListener('close', () => finish())
  page.addEventListener('error', () => finish())

  return new Response(null, { status: 101, webSocket: pair[0] })
}
