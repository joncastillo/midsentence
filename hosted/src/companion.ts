import { applyBoardCooldown, isSearchLink, lastBoardScan, legacyQueue } from './jobs.ts'
// The companion (backend/midsentence/companion.py), reached through this Worker. Three kinds, all at once (user, 2026-12-12):
//   - the owner's PC, through the private tunnel: her face and voice, and replies written by the owner's Claude Code.
//     Administrator only. It tells us a random token made for that run (PUT /api/companion every minute, RUNTIME_KEY).
//   - a member's own companion, through its throwaway tunnel and pairing code (pair.ts).
//   - machines rented from the site (rentals.ts): her face and voice only, each through one of the owner's rent tunnels
//     (reached privately, slotPath) or a throwaway tunnel of its own. They hold no model key: her lines are written here,
//     by the site's own models. One member at a time uses each.
import type { Env } from './index'
import { isOperator } from './live'
import { heldPairings } from './pair'
import { activeKeyCompanion } from './keyCompanion'
import { jobSteps } from './jobModels'
import { extractPosting } from './extractPosting.ts'
import { updatesBasis } from './researchUpdates.ts'
import { API_DEFAULT, apiKey, claudeAnswer, LABEL, loadPrefs, openaiAnswer, type Picture, type Provider } from './writers'
import { fits, purposeOf, type Purpose } from './purpose'
import { companionThere, listRentals, slotPath, touchRental, type Rental } from './rentals'

const PC = 'http://127.0.0.1:8001' // as seen from the PC, at the far end of the tunnel
const KEY = 'companion'
const FRESH_S = 150
// voice, voice/list, voice/use: the administrator choosing her voice from a phone (her faces stay on the PC's own page).
const PATHS = new Set(['health', 'warm', 'reply', 'ask', 'prepare', 'face/start', 'face/stop', 'voice', 'voice/list', 'voice/use', 'describe', 'speak'])
const DESCRIBED = /^describe\/[0-9a-f]{16}$/ // GET: how a project description from its code is getting on
const READS = new Set(['health', 'voice', 'voice/list'])
const RENTED_PATHS = new Set(['health', 'face/start', 'face/stop']) // a rented machine writes no replies
const MAX_BODY = 200_000

type Registration = { token: string; model: string; at: number }
const touch = (env: Env, reg: Target) => (reg.rentalId ? touchRental(env, reg.rentalId) : Promise.resolve(null))

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function registered(env: Env): Promise<Registration | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(KEY).first<{ value: string }>()
  if (!row) return null
  const r = JSON.parse(row.value) as Registration
  return now() - r.at < FRESH_S ? r : null
}

/** Who is asking: the signed-in member (`holder`, pair.ts holderFor) and whether they are the administrator, or the operator's own test. */
export type Who = { holder: string; isAdmin: boolean; operator?: boolean; userId?: number }
export type Target = { rented: boolean; rentalId?: number; model: string; fetch: (path: string, init?: RequestInit) => Promise<Response> }

const auth = (token: string, init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } })
export const atRental = (env: Env, r: Rental): Target => {
  // On one of the owner's tunnels the machine is reached privately, as the PC is; else through its throwaway address.
  const via = slotPath(env, r.cf_url)
  return { rented: true, rentalId: r.id, model: '', fetch: (path, init) => (via ? via.fetch(PC + path, auth(r.cf_token, init)) : fetch(r.cf_url + path, auth(r.cf_token, init))) }
}

/**
 * Every companion this member may use (user, 2026-12-12: "keep adding even more than two companions"): the rented machine
 * it holds, the companions it paired with by code, and the owner's PC for the administrator. The operator's own tests use
 * the newest rented machine (never a member's private one).
 */
async function heldAll(env: Env, who: Who): Promise<Held[]> {
  const out: Held[] = []
  // Every rented machine this member holds (user, 2026-12-13: with two rented, only the newest one held was shown, and
  // no pill at all while that one was not answering).
  const mine = who.holder ? (await listRentals(env)).filter((r) => r.holder === who.holder && companionThere(r)) : []
  const rentals = mine.length ? mine : who.operator ? (await listRentals(env)).filter((r) => !r.own_key && companionThere(r)).slice(-1) : []
  for (const rental of rentals) {
    const d = JSON.parse(rental.details || '{}') as { gpu?: string; location?: string; purpose?: unknown }
    const slot = /^vpc:(\d)$/.exec(rental.cf_url)?.[1]
    const via = slot ? `private tunnel midsentence-rent-${slot}, this machine's alone` : `temporary tunnel ${hostOf(rental.cf_url)}, this machine's alone`
    // Named by its card, place and instance (user, 2026-12-13: "PC and GPU should have identifiers since there could be more than 1").
    const tag = `#${String(rental.id).slice(-4)}`
    const place = (d.location ?? '').replace(/,\s*[A-Z]{2}$/, '').trim()
    const card = d.gpu ?? 'GPU'
    out.push({ ...atRental(env, rental), id: `rental:${rental.id}`, kind: 'rented', name: `${card}${place ? `, ${place}` : ''} (${tag})`, short: `${/\d{3,5}\w*/.exec(card)?.[0] ?? card} ${tag}`, via, purpose: purposeOf(d) })
  }
  const keyed = who.userId == null ? null : await activeKeyCompanion(env, who.userId)
  if (keyed) out.push({ ...keyed, rented: false, id: 'keyed', kind: 'keyed', name: 'Keyed companion', via: 'Account key and this computer’s temporary tunnel' })
  ;(await heldPairings(env, who.holder)).forEach((p, i, all) =>
    out.push({ rented: false, model: p.model, fetch: (path, init) => fetch(p.url + path, auth(p.token, init)), id: `pair:${p.id}`, kind: 'paired', name: `Paired #${p.id.slice(0, 4)}`, short: `Paired #${p.id.slice(0, 4)}`, via: `temporary tunnel ${hostOf(p.url)}, opened by that computer` }),
  )
  const reg = await registered(env)
  if (reg && (who.isAdmin || who.operator) && !(await pcLetGo(env, who.holder))) out.push({ rented: false, model: reg.model, fetch: (path, init) => env.GPU.fetch(PC + path, auth(reg.token, init)), id: 'pc', kind: 'pc', name: 'This PC', short: 'PC', via: 'tunnel midsentence-gpu, one for this PC, shared by every device signed in to the administrator account; on the PC itself the page uses 127.0.0.1:8766' })
  return out
}

/** The owner's PC companion, when it is running (for splat projects carried to and from a rented machine). */
export async function pcCompanion(env: Env): Promise<Target | null> {
  const reg = await registered(env)
  return reg ? { rented: false, model: reg.model, fetch: (path, init) => env.GPU.fetch(PC + path, auth(reg.token, init)) } : null
}

/** The member pressed the PC's own disconnect (user, 2026-12-12: each companion has its own): it is not used until added again. */
const pcOffKey = (holder: string) => `pcoff:${holder}`
const pcLetGo = async (env: Env, holder: string) => !!holder && !!(await env.DB.prepare('SELECT 1 FROM midsentence_settings WHERE key = ?').bind(pcOffKey(holder)).first())

/**
 * Jobs are split between companions (user, 2026-12-12). Each job goes to the companion the member chose for it, when that
 * one is still there and may do it; else: the face, its voice and the live voice to the rented machine first (the live
 * voice feeds the face there), the lines to the first companion that is not rented (Claude Code never goes to a rented
 * machine), hearing to a rented machine first, splat training to the PC.
 */
type Job = import('./purpose').Job
const JOBS: Job[] = ['write', 'hear', 'face', 'splat']
type Kind = 'pc' | 'paired' | 'rented' | 'keyed'
/** `via`: how the site reaches it, for its details (user, 2026-12-13: say when a tunnel is shared). */
type Held = Target & { id: string; kind: Kind; name: string; short?: string; via?: string; purpose?: Purpose; passthrough?: boolean }

/**
 * Each companion's name (user, 2026-12-13): a rented machine by its card, place and instance; a computer by its host name
 * (its /health `host`); else "Paired #<code>". A member may rename one (POST /api/companion/name), kept per member as
 * `cname:<holder>:<id>` with ids `pc`, `rent:<instance>`, `pair:<id>`.
 */
const nameKey = (holder: string, id: string) => `cname:${holder}:${id.replace(/^rental:/, 'rent:')}`
const NAME_MAX = 40
const cleanName = (v: unknown) => (typeof v === 'string' ? v.replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '')
async function namesOf(env: Env, holder: string): Promise<Map<string, string>> {
  if (!holder) return new Map()
  // A range, not LIKE: D1 refuses a LIKE pattern over 50 bytes, and the holder alone is 64 (2026-12-13: every pill vanished).
  // ';' is the character after ':', so this is every key starting `cname:<holder>:`.
  const rows = (await env.DB.prepare('SELECT key, value FROM midsentence_settings WHERE key >= ? AND key < ?').bind(`cname:${holder}:`, `cname:${holder};`).all<{ key: string; value: string }>()).results ?? []
  return new Map(rows.map((r) => [r.key, r.value]))
}
/** The name and short form a companion is shown with: the member's own, else the host's, else the default. */
function named(c: Held, host: string | null, names: Map<string, string>, holder: string): { name: string; short: string; custom: boolean } {
  const kept = names.get(nameKey(holder, c.id))
  if (kept) return { name: kept, short: kept.length > 14 ? `${kept.slice(0, 13)}.` : kept, custom: true }
  const h = c.kind !== 'rented' && host ? host.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 30).toUpperCase() : ''
  if (h) return { name: `PC ${h}`, short: h.length > 12 ? `${h.slice(0, 11)}.` : h, custom: false }
  return { name: c.name, short: c.short ?? c.name, custom: false }
}

export { fits, purposeOf, type Purpose } from './purpose'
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
  const eligible = all.filter(c => !c.passthrough || job === 'write')
  if (chosen && eligible.includes(chosen) && fits(chosen, job)) return chosen
  if (job === 'write') return all.find((c) => !c.rented) ?? null
  // Hearing: a rented GPU first when one is held (user, 2026-12-13: "listening back takes a long time": a text companion
  // hears on the PC's processor, a whole answer again at every pause); else the PC. A choice made in the companion box
  // wins; when the machine fails, the site's own Whisper hears it.
  if (job === 'hear') return eligible.find((c) => c.rented && fits(c, 'hear')) ?? eligible.find((c) => !c.rented) ?? null
  // Splat training (user, 2026-12-13: "borrow a companion and assign it to splat training"; "id like to rent one for
  // training splat"): the one chosen for it, else a rented machine set to Studio, else the PC.
  if (job === 'splat') return eligible.find((c) => c.rented && fits(c, 'splat')) ?? eligible.find((c) => c.kind === 'pc') ?? eligible.find((c) => !c.rented) ?? null
  // The face: a rented machine only while it gives one (Interview with the face on), else the next companion.
  return eligible.find((c) => fits(c, 'face')) ?? null
}

const jobsKey = (holder: string) => `jobs:${holder}`
async function chosenJobs(env: Env, holder: string): Promise<Partial<Record<Job, string>>> {
  if (!holder) return {}
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(jobsKey(holder)).first<{ value: string }>()
  return row ? (JSON.parse(row.value) as Partial<Record<Job, string>>) : {}
}

/**
 * GET /api/companion/jobs: the companions this member uses, what each can do (asked now) and which does each job.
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
  if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/name')) {
    // Rename one of this member's companions ({id, name}; an empty name brings back the default).
    const b = (await request.json().catch(() => null)) as { id?: unknown; name?: unknown } | null
    const to = all.find((c) => c.id === b?.id)
    if (!to || !who.holder) return json({ detail: 'Unknown companion.' }, 422)
    const name = cleanName(b?.name)
    if (name) await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(nameKey(who.holder, to.id), name).run()
    else await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(nameKey(who.holder, to.id)).run()
    request = new Request(request.url, { method: 'GET' })
  }
  if (request.method === 'POST') {
    const b = (await request.json().catch(() => null)) as { job?: unknown; id?: unknown } | null
    const job = JOBS.find((j) => j === b?.job)
    const to = all.find((c) => c.id === b?.id)
    if (!job || !to) return json({ detail: 'Unknown job or companion.' }, 422)
    if (to.passthrough && job !== 'write') return json({ detail: 'PassThrough only provides a writer.' }, 409)
    if (job === 'write' && to.rented) return json({ detail: 'A rented machine does not write the lines.' }, 409)
    if (job === 'splat' && to.rented && !fits(to, 'splat')) return json({ detail: 'That rented GPU is used for interviews. Switch it to Studio in its details first.' }, 409)
    if (to.rented && !fits(to, job)) return json({ detail: 'That rented GPU is used for splat training, or that part of it is switched off.' }, 409)
    if (!who.holder) return json({ detail: 'Sign in on this device first.' }, 403)
    if (job === 'splat') {
      const h = (await to.fetch('/health', { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null), () => null)) as { splat?: unknown } | null
      if (!h?.splat) return json({ detail: 'That companion cannot train splats (Splat Studio is not set up there).' }, 409)
    }
    const jobs = { ...(await chosenJobs(env, who.holder)), [job]: to.id }
    await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(jobsKey(who.holder), JSON.stringify(jobs)).run()
  } else if (request.method !== 'GET') return json({ detail: 'Method not allowed' }, 405)
  const names = await namesOf(env, who.holder)
  const companions = await Promise.all(
    all.map(async (c) => {
      const h = await c
        .fetch('/health', { signal: AbortSignal.timeout(4000) })
        .then((r) => (r.ok ? (r.json() as Promise<{ face?: unknown; replies?: string; model?: string | null; duplex?: unknown; voice?: unknown; splat?: unknown }>) : null))
        .catch(() => null)
      // duplex and voice: each companion's own live voice and voice, so a pill shows its machine's state whichever
      // companion the page itself talks to (user, 2026-12-13: hovering the GPU should state the GPU's status).
      // purpose: what a rented machine's card is for, as kept here, with what the machine says is loaded and free.
      const hp = (h as { purpose?: Record<string, unknown> } | null)?.purpose
      const purpose = c.purpose ? { ...(hp ?? {}), ...c.purpose, reported: !!hp } : null
      const n = named(c, (h as { host?: string } | null)?.host ?? null, names, who.holder)
      return { id: c.id, kind: c.kind, name: n.name, short: n.short, custom: n.custom, passthrough: !!c.passthrough, via: c.kind === 'pc' && c.via ? c.via.replace('one for this PC', `one for ${n.name}`) : c.via ?? null, online: !!h, face: h ? h.face !== null && h.face !== undefined : null, writes: h ? h.replies === 'claude' && !!h.model : null, model: h?.model ?? null, duplex: h?.duplex ?? null, voice: h?.voice ?? null, splat: h?.splat ?? null, purpose }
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

/** The paths in PATHS, passed to this member's companion for that job with its token. The caller has checked who is asking. */
export async function companionRoute(sub: string, request: Request, env: Env, who: Who): Promise<Response> {
  if (sub === 'jobs' || sub === 'name') return jobsRoute(request, env, who)
  if (sub.startsWith('splat/')) return splatRelay(sub, request, env, who)
  if (sub.startsWith('jobsearch/')) return jobSearchRelay(sub, request, env, who)
  if (!PATHS.has(sub) && !DESCRIBED.test(sub)) return json({ detail: 'Not found' }, 404)
  const isHealth = sub === 'health'
  const reads = READS.has(sub) || DESCRIBED.test(sub)
  if (request.method !== (reads ? 'GET' : 'POST')) return json({ detail: 'Method not allowed' }, 405)
  const writing = sub === 'warm' || sub === 'reply' || sub === 'ask' || sub === 'describe' || DESCRIBED.test(sub)
  // Choosing the voice (the Fish library) needs the Fish key, which only the PC (or a paired companion) has: never the
  // rented machine, even while it gives the face (user, 2026-12-13: the Voice tab answered with the rented machine's 409).
  const voicing = sub === 'voice' || sub.startsWith('voice/')
  const candidates = voicing ? (await heldAll(env, who)).filter(c => !c.passthrough) : undefined
  const reg = (await target(env, who, writing || voicing ? 'write' : 'face', candidates))
    ?? (isHealth ? await target(env, who, 'write') : null)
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
 * Job search (user, 2026-12-15): the member's own companion scans for them (backend/midsentence/jobsearch). Never a rented
 * machine. The page sends what to look for with its resume and companies, then asks how the scan is going and stores what
 * it found through /api/jobs (jobs.ts), so every row lands under the member who asked.
 */
/** A companion model as the page names writers: "Claude Code (sonnet)", "Codex (gpt-5)" (scored_by in jobsearch/runner.py). */
export function modelLabel(model: string): string {
  const [kind, ...rest] = model.split(':'), name = rest.join(':')
  if (kind === 'ollama') return name ? `Ollama (${name})` : 'Ollama'
  if (kind === 'codex') return name ? `Codex (${name})` : 'Codex'
  const n = kind === 'code' ? name : kind
  return n ? `Claude Code (${n})` : 'Claude Code'
}

/** A match's job description read again from its posting (user, 2026-12-19: "a button to re-read JD"; roles had been kept
 * with only their title). The companion opens the page in a browser, so sites drawn by script are read too; with no
 * companion, or one that reads nothing, the Worker's own plain request is tried. Code only: no model touches the words.
 * Only the member's own row, and only the address kept with it. */
const POSTING_LEAST = 200
/** A site's refusal standing in for the posting (SEEK's "you have been blocked" page was saved as a description); as REFUSED in jobsearch/sites.py */
const REFUSED = /you have been blocked|cloudflare ray id|verify(ing)? (that )?you are (a )?human|are you a robot|access denied|unusual (activity|traffic)|enable javascript and cookies|checking your browser|captcha|pardon our interruption|sign in to (view|see|continue|create)|join linkedin|page (was )?not found|no longer (available|accepting)/i
const posting = (text: string) => text.length >= POSTING_LEAST && !REFUSED.test(text.slice(0, 1500))
async function rereadPosting(request: Request, env: Env, who: Who, reg: { fetch: (path: string, init?: RequestInit) => Promise<Response> } | null): Promise<Response> {
  if (who.userId == null) return json({ detail: 'Sign in first.' }, 401)
  const input = await request.json<{ id?: number }>().catch(() => null)
  if (!input || !Number.isInteger(input.id)) return json({ detail: 'Choose a role.' }, 422)
  const row = await env.DB.prepare('SELECT url FROM midsentence_jobs WHERE id = ? AND user_id = ?').bind(input.id, who.userId).first<{ url: string }>()
  if (!row) return json({ detail: 'Not found' }, 404)
  if (!/^https?:\/\//i.test(row.url)) return json({ detail: 'This role has no link to read.' }, 422)
  // a search link lists other jobs: read "again", it was saved as the description (user, 2026-12-19: Audinate on LinkedIn)
  if (isSearchLink(row.url)) return json({ detail: 'This role was kept with a search link, not its posting, so there is no posting to read. Its title opens the search.' }, 422)
  const linkedin = /linkedin\.com\//i.test(row.url), board = linkedin || /seek\.com|glassdoor\.com/i.test(row.url)
  // a job board's posting is read in the member's own signed-in Chrome, the profile chosen in Search settings (user,
  // 2026-12-19: SEEK blocks every other reader)
  let profile = ''
  if (board) {
    const kept = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(`jobsearch:${who.userId}`).first<{ value: string }>()
    try { profile = String((JSON.parse(kept?.value ?? '{}') as { my_chrome_profile?: unknown })?.my_chrome_profile ?? '').slice(0, 120) } catch { /* no settings kept */ }
  }
  let text = ''
  if (reg) {
    const r = await reg.fetch('/jobsearch/posting', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: row.url, profile }), signal: AbortSignal.timeout(110000) }).catch(() => null)
    if (r?.ok) text = String((await r.json<{ description?: string }>().catch(() => null))?.description ?? '')
  }
  // LinkedIn's own page is a sign-in wall to a plain request: only the companion reads it (its public posting address)
  if (!posting(text) && !board) text = await extractPosting(row.url).catch(() => '')
  if (!posting(text)) return json({ detail: linkedin ? (reg ? 'LinkedIn did not give the posting. If the companion was started before this evening, restart it and try again.' : 'A LinkedIn posting is read by the companion. Start it on the PC and try again.')
    : board ? (!reg ? 'A job board posting is read in Chrome on the PC. Start the companion there and try again.'
      : !profile ? 'A job board posting is read in the signed-in Chrome on the PC. Choose a Chrome profile in Job Search first, then try again.'
      : 'Chrome on the PC did not give the posting. Check that the companion was restarted this evening, that the MidSentence Jobs extension is loaded in the chosen Chrome profile and that the profile is signed in to the job board. The description is unchanged.') : reg ? 'The posting could not be read: the page gave no description (it may be closed, or ask for a sign-in). If the companion was started before today, restart it.' : 'The posting could not be read from here. Start the companion on the PC and try again: it opens the page in a browser.' }, 422)
  await env.DB.prepare('UPDATE midsentence_jobs SET description = ? WHERE id = ? AND user_id = ?').bind(text.slice(0, 200000), input.id, who.userId).run()
  return json({ job: await env.DB.prepare('SELECT * FROM midsentence_jobs WHERE id = ? AND user_id = ?').bind(input.id, who.userId).first() })
}

const JOBSEARCH = /^jobsearch\/(profiles|signin|posting|research|research\/[0-9a-f]{16}|scan|scan\/latest|scan\/[0-9a-f]{16}|scan\/[0-9a-f]{16}\/stop|find|find\/latest|find\/[0-9a-f]{16}|find\/[0-9a-f]{16}\/stop)$/
async function jobSearchRelay(sub: string, request: Request, env: Env, who: Who): Promise<Response> {
  if (!JOBSEARCH.test(sub)) return json({ detail: 'Not found' }, 404)
  const reads = request.method === 'GET'
  if (!reads && request.method !== 'POST') return json({ detail: 'Method not allowed' }, 405)
  const readRoute = sub === 'jobsearch/profiles' || sub === 'jobsearch/scan/latest' || sub === 'jobsearch/find/latest' || /^jobsearch\/(scan|find|research)\/[0-9a-f]{16}$/.test(sub)
  if (reads !== readRoute && !(sub === 'jobsearch/profiles' && request.method === 'POST')) return json({ detail: 'Method not allowed' }, 405)
  const reg = await target(env, who, 'write')
  if (sub === 'jobsearch/posting') return rereadPosting(request, env, who, reg && !reg.rented ? reg : null)
  if (!reg || reg.rented) return json({ detail: 'Job scans run on your own companion. Start it on your computer (or pair one), then scan.' }, 503)
  let body = reads ? undefined : await request.text()
  if (body && body.length > 4_000_000) return json({ detail: 'Too large' }, 413)
  if (sub === 'jobsearch/research') {
    if (who.userId == null) return json({ detail: 'Sign in to search.' }, 401)
    const input = await new Response(body).json<{ id: number; model: string; updates?: boolean }>().catch(() => null)
    if (!input || !Number.isInteger(input.id) || typeof input.model !== 'string') return json({ detail: 'Choose an application.' }, 422)
    const row = await env.DB.prepare('SELECT company, title FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(input.id, who.userId).first()
    if (!row) return json({ detail: 'Application unavailable.' }, 404)
    const health = await reg.fetch('/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json<{ interview_research?: boolean | number; models?: string[] }>()).catch(() => null)
    // 2: searches for reported questions beside the briefing (user, 2026-12-18)
    if (!health || !(Number(health.interview_research) >= 2)) return json({ detail: 'Restart the companion to search interview reports: its research was updated to collect more reported questions.' }, 409)
    // Check updates (user, 2026-12-22): only what is new since the research, or since the last check
    const basis = input.updates ? await updatesBasis(env.DB, who.userId, input.id) : null
    if (input.updates && !basis?.since) return json({ detail: 'There is no research to update yet. Search interview reports first.' }, 409)
    if (basis && !(Number(health.interview_research) >= 3)) return json({ detail: 'Restart the companion to check updates: the check is new in it.' }, 409)
    const prefs = await loadPrefs(env, who.userId)
    const web = prefs.order.filter(p => !prefs.off.includes(p) && (p === 'codex' || p === 'claude_code'))
      .filter(p => health.models?.some(m => m.startsWith('codex') === (p === 'codex')))
      .map(p => ({ p, model: prefs.model[p] || (p === 'codex' ? 'codex' : 'sonnet') }))
    const selected = jobSteps(web, input.model)[0]
    if (!selected) return json({ detail: 'Choose an enabled Codex or Claude Code model for web research.' }, 409)
    body = JSON.stringify({ ...row, model: selected.model, ...(basis && { since: basis.since.slice(0, 10), seen: basis.seen, urls: basis.urls, questions: basis.questions }) })
  }
  if (sub === 'jobsearch/scan' || sub === 'jobsearch/find') {
    const scan = await new Response(body).json<Record<string, unknown>>().catch(() => null)
    if (!scan || typeof scan !== 'object' || Array.isArray(scan)) return json({ detail: 'Send job settings.' }, 422)
    if (sub === 'jobsearch/find' && scan.discover) {
      const health = await reg.fetch('/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json<{ company_discovery?: boolean }>()).catch(() => null)
      if (!health?.company_discovery) return json({ detail: 'Restart your updated PC companion to use company discovery.' }, 409)
    }
    const requested = typeof scan.model === 'string' ? scan.model : ''
    const prefs = await loadPrefs(env, who.userId)
    const keyedWriter = reg.kind === 'keyed' ? (reg.model.startsWith('codex:') ? 'codex' : 'claude_code') : null
    const preferred = prefs.order.find(p => (p === 'codex' || p === 'claude_code') && (!keyedWriter || p === keyedWriter) && !prefs.off.includes(p))
    if (!preferred) return json({ detail: 'Enable a companion writer in Companion settings to scan.' }, 409)
    // Older pages send the interview's Claude model even after the writer changes.
    if (preferred === 'codex' || (!keyedWriter && /^codex(:|$)/.test(requested))) {
      if (prefs.off.includes('codex')) return json({ detail: 'Codex is disabled. Refresh your writer selection.' }, 409)
      if (sub === 'jobsearch/find') {
        const h = await reg.fetch('/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json<{ codex_job_search?: boolean }>()).catch(() => null)
        if (!h?.codex_job_search) return json({ detail: 'Restart your updated PC companion to find careers pages with Codex.' }, 409)
      }
      const chosen = prefs.model.codex || (keyedWriter ? reg.model : requested)
      scan.model = /^codex(:[\w.-]+)?$/.test(chosen) ? chosen : 'codex'
    } else {
      scan.model = prefs.model.claude_code || (keyedWriter ? reg.model : requested) || 'sonnet'
    }
    if (sub === 'jobsearch/scan') {
      if (who.userId == null) return json({ detail: 'Sign in to scan jobs.' }, 401)
      applyBoardCooldown(scan, await lastBoardScan(env, who.userId))
      if (scan.legacy_queue) legacyQueue(scan)
    }
    if (sub === 'jobsearch/scan' && scan.my_chrome) {
      if (!scan.my_chrome_profile) return json({ detail: 'Choose a Chrome profile in Jobs.' }, 409)
      const h = await reg.fetch('/health', { signal: AbortSignal.timeout(5000) }).then(r => r.json<{ shared_profile_scan?: boolean }>()).catch(() => null)
      if (!h?.shared_profile_scan) return json({ detail: 'Restart your updated PC companion on port 8766 to scan in your Chrome profile.' }, 409)
    }
    body = JSON.stringify(scan)
  }
  try {
    const r = await reg.fetch(`/${sub}`, { method: request.method, headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(30000) })
    // The model the site chose for this job, for the page's pill (user, 2026-12-19); a companion started since says it itself
    if (r.ok && (sub === 'jobsearch/scan' || sub === 'jobsearch/find')) {
      const started = await r.json<Record<string, unknown>>().catch(() => null)
      const sent = JSON.parse(String(body)) as { model?: unknown; scan_model?: unknown }
      const open = sub === 'jobsearch/scan' && typeof sent.scan_model === 'string' && sent.scan_model.startsWith('ollama:') ? sent.scan_model : ''
      if (started && typeof started === 'object') return json({ by: modelLabel(open || String(sent.model ?? '')), ...started })
      return json({ detail: 'Your companion did not answer.' }, 502)
    }
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  } catch {
    return json({ detail: 'Your companion did not answer.' }, 502)
  }
}

/**
 * The splat maker in the Interviewer tab (administrator): Splat Studio on the companion given the splat job, relayed
 * (splatmaker.py there). splat/say is a line for the talking splat; splat/api/... and splat/files/... are the studio's
 * own requests and files (clips, cut-out sheets, the splats themselves, up to about 25 MB).
 */
const SPLAT = /^splat\/(say|clips|api\/[\w./-]{1,160}|files\/[\w./-]{1,200})$/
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
  // The live voice: a rented machine for interviews with it switched on (also with its face off), else the face's companion.
  const all = await heldAll(env, who)
  const reg = all.find((c) => c.rented && fits(c, 'duplex')) ?? (await target(env, who, 'face', all))
  if (!reg) return json({ detail: 'No companion is connected to this device.' }, 503)
  if (reg.rented) await touch(env, reg)
  return reg.fetch('/duplex/talk', { headers: { Upgrade: 'websocket' } })
}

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
  const keyed = pc?.kind === 'keyed' ? pc.model : ''
  const pageCode = /^(sonnet|opus|fable|haiku|claude-[\w.-]+)$/.test(model) ? model : ''
  const pageCodex = /^codex(:[\w.-]+)?$/.test(model) ? model : ''
  const steps = prefs.order
    .filter((p) => !prefs.off.includes(p))
    .flatMap((p): Step[] => {
      if (p === 'codex') return pc && (!keyed || keyed.startsWith('codex:')) ? [{ p, model: prefs.model.codex || keyed || pageCodex || 'codex' }] : []
      if (p === 'claude_code') return pc && (!keyed || keyed === 'sonnet') ? [{ p, model: prefs.model.claude_code || keyed || pageCode }] : []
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
export async function companionCoach(env: Env, who: Who, model = '', waitMs = 0, jobChoice = false): Promise<Writer | null> {
  const { steps: available, pc, keys } = await writerSteps(env, who, model)
  const steps = jobChoice ? jobSteps(available, model) : available
  if (!steps.length) return null
  const w: Writer = {
    by: null,
    run: async (_model, inputs) => {
      const messages = (inputs.messages ?? []) as { role: string; content: string }[]
      const schema = (inputs.response_format as { json_schema?: unknown } | undefined)?.json_schema
      const instructions = `${messages.find((m) => m.role === 'system')?.content ?? ''}\n\nAnswer with one JSON object and nothing else (no code fence, no commentary). It must match this JSON schema:\n${JSON.stringify(schema)}`
      const prompt = messages.find((m) => m.role === 'user')?.content ?? ''
      const picture = inputs.image as Picture | undefined // a screenshot to look at (Assist): Codex cannot, the others can
      const failed: string[] = []
      for (const s of steps) {
        if (picture && s.p === 'codex') {
          failed.push(`${LABEL[s.p]}: cannot look at a picture`)
          continue
        }
        const wait = waitMs || (/opus|fable/.test(s.model) ? 90000 : 40000)
        try {
          let reply: string
          if (s.p === 'codex' || s.p === 'claude_code') {
            const r = await pc!.fetch('/ask', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ instructions, prompt, ...(s.model ? { model: s.model } : {}), ...(picture ? { image: picture.data, image_type: picture.type } : {}) }),
              signal: AbortSignal.timeout(wait),
            })
            if (r.status === 422) throw new Error('not offered by the companion')
            if (!r.ok) throw new Error(`the companion answered ${r.status}`)
            reply = ((await r.json()) as { reply?: string }).reply ?? ''
          } else if (s.p === 'api_claude') reply = await claudeAnswer(keys.claude!, s.model, instructions, prompt, wait, picture, jobChoice)
          else reply = await openaiAnswer(keys.openai!, s.model, instructions, prompt, wait, picture)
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
 * Whisper on the companion given the hearing job (target 'hear': a rented machine first, else the PC or a paired one),
 * so an answer is heard without spending the site's daily allowance. Null when there is no such companion or it fails:
 * the site's own model then hears it. The audio is passed on and never stored or logged.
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
