// The companion (backend/midsentence/companion.py), reached through this Worker. Three kinds, all at once (user, 2026-12-12):
//   - the owner's PC, through the private tunnel: her face and voice, and replies written by the owner's Claude Code.
//     Administrator only. It tells us a random token made for that run (PUT /api/companion every minute, RUNTIME_KEY).
//   - a member's own companion, through its throwaway tunnel and pairing code (pair.ts).
//   - machines rented from the site (rentals.ts): her face and voice only, each through a throwaway tunnel of its own. They
//     hold no model key: her lines are written here, by the site's own models. One device at a time uses each.
import type { Env } from './index'
import { isOperator } from './live'
import { heldPairings } from './pair'
import { API_DEFAULT, apiKey, claudeAnswer, LABEL, loadPrefs, openaiAnswer, type Provider } from './writers'
import { companionThere, listRentals, rentalHeldBy, slotPath, touchRental, type Rental } from './rentals'

const PC = 'http://127.0.0.1:8001' // as seen from the PC, at the far end of the tunnel
const KEY = 'companion'
const FRESH_S = 150
// voice, voice/list, voice/use: the administrator choosing her voice from a phone (her faces stay on the PC's own page).
const PATHS = new Set(['duplex', 'health', 'warm', 'reply', 'ask', 'prepare', 'face/start', 'face/stop', 'voice', 'voice/list', 'voice/use', 'describe', 'speak'])
const DESCRIBED = /^describe\/[0-9a-f]{16}$/ // GET: how a project description from its code is getting on
const READS = new Set(['duplex', 'health', 'voice', 'voice/list'])
const RENTED_PATHS = new Set(['duplex', 'health', 'face/start', 'face/stop']) // a rented machine writes no replies
const MAX_BODY = 200_000

type Registration = { token: string; model: string; at: number; rented?: boolean }
const touch = (env: Env, reg: Target) => (reg.rentalId ? touchRental(env, reg.rentalId) : Promise.resolve(null))

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function registered(env: Env): Promise<Registration | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(KEY).first<{ value: string }>()
  if (!row) return null
  const r = JSON.parse(row.value) as Registration
  // The owner's PC only (a rented machine registered here before 2026-12-12; such a row is ignored).
  return now() - r.at < FRESH_S && !r.rented ? r : null
}

/** Who is asking: the signed-in device (pair.ts), whether it is the administrator's, or the operator's own test. */
export type Who = { holder: string; isAdmin: boolean; operator?: boolean; userId?: number }
type Target = { rented: boolean; rentalId?: number; model: string; fetch: (path: string, init?: RequestInit) => Promise<Response> }

const auth = (token: string, init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } })
const atRental = (env: Env, r: Rental): Target => {
  // On one of the owner's tunnels the machine is reached privately, as the PC is; else through its throwaway address.
  const via = slotPath(env, r.cf_url)
  return { rented: true, rentalId: r.id, model: '', fetch: (path, init) => (via ? via.fetch(PC + path, auth(r.cf_token, init)) : fetch(r.cf_url + path, auth(r.cf_token, init))) }
}

/**
 * The companion this device may use, first match:
 *  1. the rented machine this device is using (rentals.ts: rented here, or connected to and maybe taken over);
 *  2. a member's own companion, for the device that entered its code (reached at its own tunnel);
 *  3. the owner's PC, for the administrator. The operator's own tests use the newest rented machine, else the PC.
 */
/**
 * Every companion this device may use (user, 2026-12-12: "keep adding even more than two companions"): the rented machine
 * it holds, the companions it paired with by code, and the owner's PC for the administrator. The operator's own tests use
 * the newest rented machine (never a member's private one).
 */
async function heldAll(env: Env, who: Who): Promise<Held[]> {
  const out: Held[] = []
  const held = await rentalHeldBy(env, who.holder)
  const rental = held && companionThere(held) ? held : who.operator ? (await listRentals(env)).filter((r) => !r.own_key && companionThere(r)).at(-1) : null
  if (rental) {
    const d = JSON.parse(rental.details || '{}') as { gpu?: string }
    const slot = /^vpc:(\d)$/.exec(rental.cf_url)?.[1]
    const via = slot ? `private tunnel midsentence-rent-${slot}, this machine's alone` : `temporary tunnel ${hostOf(rental.cf_url)}, this machine's alone`
    out.push({ ...atRental(env, rental), id: `rental:${rental.id}`, kind: 'rented', name: d.gpu ? `Rented ${d.gpu}` : 'Rented GPU', via })
  }
  ;(await heldPairings(env, who.holder)).forEach((p, i, all) =>
    out.push({ rented: false, model: p.model, fetch: (path, init) => fetch(p.url + path, auth(p.token, init)), id: `pair:${p.id}`, kind: 'paired', name: all.length > 1 ? `Paired companion ${i + 1}` : 'Paired companion', via: `temporary tunnel ${hostOf(p.url)}, opened by that computer` }),
  )
  const reg = await registered(env)
  if (reg && (who.isAdmin || who.operator) && !(await pcLetGo(env, who.holder))) out.push({ rented: false, model: reg.model, fetch: (path, init) => env.GPU.fetch(PC + path, auth(reg.token, init)), id: 'pc', kind: 'pc', name: 'This PC', via: 'tunnel midsentence-gpu, one for this PC, shared by every device signed in to the administrator account; on the PC itself the page uses 127.0.0.1:8766' })
  return out
}

/** The member pressed the PC's own disconnect (user, 2026-12-12: each companion has its own): it is not used until added again. */
const pcOffKey = (holder: string) => `pcoff:${holder}`
const pcLetGo = async (env: Env, holder: string) => !!holder && !!(await env.DB.prepare('SELECT 1 FROM midsentence_settings WHERE key = ?').bind(pcOffKey(holder)).first())

/**
 * Jobs are split between companions (user, 2026-12-12). Each job goes to the companion the device chose for it, when that
 * one is still there and may do it; else, as before: the face, its voice and the live voice to the rented machine first
 * (the live voice feeds the face there), the lines to the first companion that is not rented (Claude Code never goes to a
 * rented machine), hearing to the device's own companion first.
 */
type Job = 'face' | 'write' | 'hear' | 'splat'
const JOBS: Job[] = ['write', 'hear', 'face', 'splat']
type Kind = 'pc' | 'paired' | 'rented'
/** `via`: how the site reaches it, for its details (user, 2026-12-13: say when a tunnel is shared). */
type Held = Target & { id: string; kind: Kind; name: string; via?: string }
const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return 'its own address'
  }
}

async function target(env: Env, who: Who, job: Job = 'face', all?: Held[]): Promise<Held | null> {
  all ??= await heldAll(env, who)
  const want = (await chosenJobs(env, who.holder))[job]
  const chosen = all.find((c) => c.id === want)
  if (chosen && !(job === 'write' && chosen.rented)) return chosen
  if (job === 'write') return all.find((c) => !c.rented) ?? null
  // Hearing: a rented GPU first when one is held (user, 2026-12-13: "listening back takes a long time": a text companion
  // hears on the PC's processor, a whole answer again at every pause); else the PC. A choice made in the companion box
  // wins; when the machine fails, the site's own Whisper hears it.
  if (job === 'hear') return all.find((c) => c.rented) ?? all.find((c) => !c.rented) ?? null
  // Splat training (user, 2026-12-13: "borrow a companion and assign it to splat training"): the one chosen for it, else
  // the PC (a rented machine does not train yet).
  if (job === 'splat') return all.find((c) => c.kind === 'pc') ?? all.find((c) => !c.rented) ?? null
  return all[0] ?? null
}

const jobsKey = (holder: string) => `jobs:${holder}`
async function chosenJobs(env: Env, holder: string): Promise<Partial<Record<Job, string>>> {
  if (!holder) return {}
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(jobsKey(holder)).first<{ value: string }>()
  return row ? (JSON.parse(row.value) as Partial<Record<Job, string>>) : {}
}

/**
 * GET /api/companion/jobs: the companions this device uses, what each can do (asked now) and which does each job.
 * POST {job, id}: give a job to one of them.
 */
async function jobsRoute(request: Request, env: Env, who: Who): Promise<Response> {
  if (request.method === 'POST') {
    const p = (await request.clone().json().catch(() => null)) as { pc?: unknown } | null
    if (typeof p?.pc === 'boolean' && who.holder) {
      // {pc: false}: let go of the PC on this account; {pc: true}: use it again.
      if (p.pc) await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(pcOffKey(who.holder)).run()
      else await env.DB.prepare("INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, '1')").bind(pcOffKey(who.holder)).run()
      request = new Request(request.url, { method: 'GET' })
    }
  }
  const all = await heldAll(env, who)
  if (request.method === 'POST') {
    const b = (await request.json().catch(() => null)) as { job?: unknown; id?: unknown } | null
    const job = JOBS.find((j) => j === b?.job)
    const to = all.find((c) => c.id === b?.id)
    if (!job || !to) return json({ detail: 'Unknown job or companion.' }, 422)
    if (job === 'write' && to.rented) return json({ detail: 'A rented machine does not write the lines.' }, 409)
    if (!who.holder) return json({ detail: 'Sign in on this device first.' }, 403)
    if (job === 'splat') {
      const h = (await to.fetch('/health', { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null), () => null)) as { splat?: unknown } | null
      if (!h?.splat) return json({ detail: 'That companion cannot train splats (Splat Studio is not set up there).' }, 409)
    }
    const jobs = { ...(await chosenJobs(env, who.holder)), [job]: to.id }
    await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(jobsKey(who.holder), JSON.stringify(jobs)).run()
  } else if (request.method !== 'GET') return json({ detail: 'Method not allowed' }, 405)
  const companions = await Promise.all(
    all.map(async (c) => {
      const h = await c
        .fetch('/health', { signal: AbortSignal.timeout(4000) })
        .then((r) => (r.ok ? (r.json() as Promise<{ face?: unknown; replies?: string; model?: string | null; duplex?: unknown; voice?: unknown; splat?: unknown }>) : null))
        .catch(() => null)
      // duplex and voice: each companion's own live voice and voice, so a pill shows its machine's state whichever
      // companion the page itself talks to (user, 2026-12-13: hovering the GPU should state the GPU's status).
      return { id: c.id, kind: c.kind, name: c.name, via: c.via ?? null, online: !!h, face: h ? h.face !== null && h.face !== undefined : null, writes: h ? h.replies === 'claude' && !!h.model : null, model: h?.model ?? null, duplex: h?.duplex ?? null, voice: h?.voice ?? null, splat: h?.splat ?? null }
    }),
  )
  const doing: Record<string, string | null> = {}
  for (const j of JOBS) doing[j] = (await target(env, who, j, all))?.id ?? null
  const reg = await registered(env)
  // pc_off: the owner's PC is running but this member let go of it (the Add panel offers it back).
  return json({ companions, jobs: doing, pc_off: !!reg && (who.isAdmin || !!who.operator) && (await pcLetGo(env, who.holder)) })
}

/** The companion says it is there (PUT, repeated as a heartbeat) or has stopped (DELETE). Operator only. */
export async function companionRegister(request: Request, env: Env): Promise<Response> {
  if (!isOperator(request, env)) return json({ detail: 'Not allowed' }, 403)
  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(KEY).run()
    return json({ ok: true })
  }
  if (request.method !== 'PUT') return json({ detail: 'Method not allowed' }, 405)
  // Rented machines no longer use this tunnel (each has its own), so the PC is never refused for one.
  const b = (await request.json().catch(() => null)) as { token?: unknown; model?: unknown } | null
  if (!b || typeof b.token !== 'string' || b.token.length < 24 || b.token.length > 200) return json({ detail: 'a token of at least 24 characters is required' }, 422)
  const value: Registration = { token: b.token, model: String(b.model ?? '').slice(0, 40), at: now() }
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(KEY, JSON.stringify(value)).run()
  // The ceiling on the full-duplex voice model, so the companion never runs a larger one than the site allows.
  const saved = JSON.parse((await env.DB.prepare("SELECT value FROM midsentence_settings WHERE key = 'settings'").first<{ value: string }>())?.value ?? '{}') as { companion?: { max_duplex?: string } }
  // voice_sample: which chosen voice's sample the site keeps, so the PC sends it only when it changes.
  const sample = await env.DB.prepare("SELECT json_extract(value, '$.id') AS id FROM midsentence_settings WHERE key = 'voice_sample'").first<{ id: string | null }>()
  return json({ ok: true, max_duplex: saved.companion?.max_duplex ?? 'small', voice_sample: sample?.id ?? '' })
}

/** The chosen voice's sample (user, 2026-12-13, permission given to clone it): the PC companion sends it here (PUT
 *  {id, title, audio: base64}, DELETE when the built-in voice is back) and a rented machine fetches it
 *  (/api/machine/file/voice-sample) for its live voice's reference clip and its Kokoro clone. Operator only. */
export async function companionVoiceSample(request: Request, env: Env): Promise<Response> {
  if (!isOperator(request, env)) return json({ detail: 'Not allowed' }, 403)
  if (request.method === 'DELETE') {
    await env.DB.prepare("DELETE FROM midsentence_settings WHERE key = 'voice_sample'").run()
    return json({ ok: true })
  }
  if (request.method !== 'PUT') return json({ detail: 'Method not allowed' }, 405)
  const b = (await request.json().catch(() => null)) as { id?: unknown; title?: unknown; audio?: unknown } | null
  const id = typeof b?.id === 'string' ? b.id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) : ''
  const audio = typeof b?.audio === 'string' ? b.audio : ''
  if (!id || !audio || audio.length > 1_400_000 || !/^[A-Za-z0-9+/=]+$/.test(audio)) return json({ detail: 'id and audio (base64, at most about 1 MB) are required' }, 422)
  const value = JSON.stringify({ id, title: String(b?.title ?? '').slice(0, 80), audio })
  await env.DB.prepare("INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES ('voice_sample', ?)").bind(value).run()
  return json({ ok: true })
}

/** health | warm | reply | face/start | face/stop, passed to the PC with its token. The caller has checked who is asking. */
export async function companionRoute(sub: string, request: Request, env: Env, who: Who): Promise<Response> {
  if (sub === 'jobs') return jobsRoute(request, env, who)
  if (sub.startsWith('splat/')) return splatRelay(sub, request, env, who)
  if (!PATHS.has(sub) && !DESCRIBED.test(sub)) return json({ detail: 'Not found' }, 404)
  const isHealth = sub === 'health'
  const reads = READS.has(sub) || DESCRIBED.test(sub)
  if (request.method !== (reads ? 'GET' : 'POST')) return json({ detail: 'Method not allowed' }, 405)
  const writing = sub === 'reply' || sub === 'ask' || sub === 'describe' || DESCRIBED.test(sub)
  // Choosing the voice (the Fish library) needs the Fish key, which only the PC (or a paired companion) has: never the
  // rented machine, even while it gives the face (user, 2026-12-13: the Voice tab answered with the rented machine's 409).
  const voicing = sub === 'voice' || sub.startsWith('voice/')
  const reg = await target(env, who, writing || voicing ? 'write' : 'face')
  if (!reg) return isHealth ? json({ ok: false }) : json({ detail: 'No companion is connected to this device. Start one, or enter its pairing code.' }, 503)
  if (reg.rented && !RENTED_PATHS.has(sub)) return json({ detail: "The rented machine only gives the interviewer a voice and a face: the lines are written by the site's models." }, 409)
  if (reg.rented && sub === 'face/start') await touch(env, reg) // loading her face is use: the idle rule counts from here
  const body = reads ? undefined : await request.text()
  if (body && body.length > MAX_BODY) return json({ detail: 'Too large' }, 413)
  try {
    const r = await reg.fetch(`/${sub}${sub === 'voice/list' ? new URL(request.url).search.slice(0, 400) : ''}`, {
      method: request.method,
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(isHealth ? 6000 : 95000),
    })
    if (isHealth && !r.ok) return json({ ok: false })
    // /speak answers with a WAV file; everything else is JSON.
    const type = sub === 'speak' && r.ok ? 'audio/wav' : 'application/json'
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } })
  } catch {
    return isHealth ? json({ ok: false }) : json({ detail: reg.rented ? 'The rented machine did not answer.' : 'The PC did not answer.' }, 502)
  }
}

/**
 * The splat maker in the Interviewer tab (administrator): Splat Studio on the companion given the splat job, relayed
 * (splatmaker.py there). splat/say is a line for the talking splat; splat/api/... and splat/files/... are the studio's
 * own requests and files (clips, cut-out sheets, the splats themselves, up to about 25 MB).
 */
const SPLAT = /^splat\/(say|api\/[\w./-]{1,160}|files\/[\w./-]{1,200})$/
async function splatRelay(sub: string, request: Request, env: Env, who: Who): Promise<Response> {
  if (!who.isAdmin) return json({ detail: 'Only the administrator makes splats.' }, 403)
  if (!SPLAT.test(sub) || sub.includes('..')) return json({ detail: 'Not found' }, 404)
  if (request.method !== 'GET' && request.method !== 'POST') return json({ detail: 'Method not allowed' }, 405)
  const reg = await target(env, who, 'splat')
  if (!reg) return json({ detail: 'No companion is set to train splats. Start one on a computer with Splat Studio.' }, 503)
  const body = request.method === 'POST' ? await request.text() : undefined
  if (body && body.length > 20_000) return json({ detail: 'Too large' }, 413)
  try {
    const r = await reg.fetch(`/${sub}${new URL(request.url).search.slice(0, 200)}`, {
      method: request.method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body,
      signal: AbortSignal.timeout(120000),
    })
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'application/octet-stream', 'Cache-Control': 'no-store' } })
  } catch {
    return json({ detail: 'The companion training splats did not answer.' }, 502)
  }
}

/** Her voice and frames from the PC, and "say this" / "stop" to it, joined to the page's socket untouched. */
export async function companionFace(request: Request, env: Env, who: Who): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const reg = await target(env, who)
  if (!reg) return json({ detail: 'No companion is connected to this device.' }, 503)
  if (reg.rented) await touch(env, reg)
  return reg.fetch('/face', { headers: { Upgrade: 'websocket' } })
}

/** A full-duplex conversation with the voice model on this device's companion (duplex_live.py), joined untouched. */
export async function companionDuplex(request: Request, env: Env, who: Who): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ detail: 'Expected a WebSocket' }, 426)
  const reg = await target(env, who)
  if (!reg) return json({ detail: 'No companion is connected to this device.' }, 503)
  if (reg.rented) await touch(env, reg)
  return reg.fetch('/duplex/talk', { headers: { Upgrade: 'websocket' } })
}

/**
 * The coach, written by the model on the owner's PC (Claude Code through the companion's /ask), in the shape coach.ts asks
 * its model in. Null when no such companion is registered (none, or a rented machine, which writes nothing). The caller
 * falls back to the free Llama when this one fails, and uses it for the administrator only: it is the owner's own account.
 */
/**
 * Asked now, not assumed: which model on this device's companion would write, or null when it cannot (none tied to the
 * device, a rented machine, one started without replies, or one that does not answer within five seconds).
 */
export async function companionWriter(env: Env, who: Who, model = ''): Promise<string | null> {
  // The first in the member's order that would answer now (user, 2026-12-13): the companion is asked, keys looked up.
  const { steps, pc } = await writerSteps(env, who, model)
  let health: { models?: string[]; replies?: string } | null | undefined
  for (const s of steps) {
    if (s.p === 'codex' || s.p === 'claude_code') {
      if (health === undefined) health = pc ? await pc.fetch('/health', { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null), () => null) as typeof health : null
      if (!health || health.replies !== 'claude') continue
      if (s.p === 'codex' && !(health.models ?? []).some((m) => m.startsWith('codex'))) continue
    }
    return writerLabel(s.p, s.model)
  }
  return null
}

const writerLabel = (p: Provider, model: string) => `${LABEL[p]}${model ? ` (${model.replace(/^codex:?/, '') || 'its default'})` : ''}`

type Step = { p: Provider; model: string }

/** The member's writers in their order, those that could be asked at all: a companion that writes, a stored key. */
async function writerSteps(env: Env, who: Who, model: string): Promise<{ steps: Step[]; pc: Awaited<ReturnType<typeof target>>; keys: { claude: string | null; openai: string | null } }> {
  const [prefs, reg, claude, openai] = await Promise.all([
    loadPrefs(env, who.userId),
    model === 'off' ? null : target(env, who, 'write').catch(() => null), // 'off': the device pressed Disconnect
    apiKey(env, 'claude', who.userId),
    apiKey(env, 'openai', who.userId),
  ])
  const pc = reg && !reg.rented && reg.model ? reg : null // a rented machine writes nothing
  // The page's own choice (the interview's chooser, older pages) when the member has not picked one here.
  const pageCode = /^(sonnet|opus|fable|haiku|claude-[\w.-]+)$/.test(model) ? model : ''
  const pageCodex = /^codex(:[\w.-]+)?$/.test(model) ? model : ''
  const steps = prefs.order
    .filter((p) => !prefs.off.includes(p))
    .flatMap((p): Step[] => {
      if (p === 'codex') return pc ? [{ p, model: prefs.model.codex || pageCodex || 'codex' }] : []
      if (p === 'claude_code') return pc ? [{ p, model: prefs.model.claude_code || pageCode }] : []
      if (p === 'api_claude') return claude ? [{ p, model: prefs.model.api_claude || API_DEFAULT.api_claude! }] : []
      return openai ? [{ p, model: prefs.model.api_openai || API_DEFAULT.api_openai! }] : []
    })
  return { steps, pc, keys: { claude, openai } }
}

/** The companion's /health for this device, or null (none, or no answer within five seconds). For the page's (i). */
export async function companionHealth(env: Env, who: Who, job: Job = 'face'): Promise<{ model?: string | null; replies?: string; where?: string; duplex?: { running?: boolean; chosen?: string | null; stage?: string | null }; voice?: { name?: string; cloned?: boolean }; face?: object | null } | null> {
  const reg = await target(env, who, job).catch(() => null)
  if (!reg) return null
  try {
    const r = await reg.fetch('/health', { signal: AbortSignal.timeout(5000) })
    return r.ok ? ((await r.json()) as never) : null
  } catch {
    return null
  }
}

export type Writer = { run: (model: string, inputs: Record<string, unknown>) => Promise<unknown>; by: string | null }

/**
 * The writer for a job: the member's writers in their order (user, 2026-12-13; writers.ts), each tried in turn, the first
 * usable answer kept (`by` then names it). Null when none is set up; the caller then uses the free Llama, as it also does
 * when every one fails (the error lists what each said). Shaped like Workers AI's run, as coach.ts expects.
 */
export async function companionCoach(env: Env, who: Who, model = '', waitMs = 0): Promise<Writer | null> {
  const { steps, pc, keys } = await writerSteps(env, who, model)
  if (!steps.length) return null
  const w: Writer = {
    by: null,
    run: async (_model, inputs) => {
      const messages = (inputs.messages ?? []) as { role: string; content: string }[]
      const schema = (inputs.response_format as { json_schema?: unknown } | undefined)?.json_schema
      const instructions = `${messages.find((m) => m.role === 'system')?.content ?? ''}\n\nAnswer with one JSON object and nothing else (no code fence, no commentary). It must match this JSON schema:\n${JSON.stringify(schema)}`
      const prompt = messages.find((m) => m.role === 'user')?.content ?? ''
      const failed: string[] = []
      for (const s of steps) {
        const wait = waitMs || (/opus|fable/.test(s.model) ? 90000 : 40000)
        try {
          let reply: string
          if (s.p === 'codex' || s.p === 'claude_code') {
            const r = await pc!.fetch('/ask', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ instructions, prompt, ...(s.model ? { model: s.model } : {}) }),
              signal: AbortSignal.timeout(wait),
            })
            if (r.status === 422) throw new Error('not offered by the companion')
            if (!r.ok) throw new Error(`the companion answered ${r.status}`)
            reply = ((await r.json()) as { reply?: string }).reply ?? ''
          } else if (s.p === 'api_claude') reply = await claudeAnswer(keys.claude!, s.model, instructions, prompt, wait)
          else reply = await openaiAnswer(keys.openai!, s.model, instructions, prompt, wait)
          if (!reply.trim()) throw new Error('an empty answer')
          w.by = writerLabel(s.p, s.model)
          return { response: reply, usage: { neurons: 0 } }
        } catch (e) {
          failed.push(`${LABEL[s.p]}: ${e instanceof Error ? e.message.slice(0, 100) : 'error'}`)
        }
      }
      throw new Error(failed.join('; '))
    },
  }
  return w
}

/**
 * Whisper on the companion (the owner's PC for the administrator; a rented machine for any member), so an answer is heard
 * without spending the site's daily allowance. Null when there is no such companion or it fails: the site's own model
 * then hears it. The audio is passed on and never stored or logged.
 */
export async function companionHear(env: Env, audio: Uint8Array, who: Who): Promise<{ text: string; words: { text: string; start: number; end: number }[] } | null> {
  try {
    const reg = await target(env, who, 'hear')
    if (!reg) return null
    const r = await reg.fetch('/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: audio,
      signal: AbortSignal.timeout(60000), // a --text companion hears on the processor: slower than the card
    })
    if (!r.ok) {
      console.log('companion hearing refused:', r.status, (await r.text().catch(() => '')).slice(0, 160))
      return null
    }
    const d = (await r.json()) as { text?: unknown; words?: { text?: unknown; start?: unknown; end?: unknown }[] }
    if (typeof d.text !== 'string' || !Array.isArray(d.words) || d.words.length > 3000) return null
    const words = d.words.map((w) => ({ text: String(w.text ?? '').slice(0, 60), start: Number(w.start), end: Number(w.end) }))
    return words.every((w) => w.start >= 0 && w.start <= w.end && w.end <= 3600) ? { text: d.text.slice(0, 20000), words } : null
  } catch (e) {
    console.log('companion hearing failed:', e instanceof Error ? `${e.name} ${e.message.slice(0, 160)}` : 'error')
    return null
  }
}
/** Whether an answer from this person would be heard by the companion as things stand (for the page's (i)). */
export async function companionWouldHear(env: Env, who: Who): Promise<'pc' | 'rented' | null> {
  const reg = await target(env, who, 'hear').catch(() => null)
  return reg ? (reg.rented ? 'rented' : 'pc') : null
}
