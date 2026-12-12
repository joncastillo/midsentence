// Pairing codes (user, 2026-12-11): which companion a signed-in device uses.
//
//  - A member's own companion (backend/midsentence/companion.py in pairing mode) opens a throwaway tunnel of its own, makes
//    a code and tells us here (PUT /api/pair, every minute: the code, the tunnel's address, a token made for that run).
//    Whoever enters the code on the site (POST /api/pair/claim) holds that companion: only their device is relayed to it.
//  - Machines rented from the site need no code (user, 2026-12-12): rentals.ts lets any member connect to one nobody is
//    using, or take one over after being asked. Letting go here lets go of those too.
//
// "Device" is the signed-in session (the hash of its cookie), not the account: the same person on a second phone enters
// the code to take over. We keep a member's code only as a hash.
// Everything lives in midsentence_settings: `pair:<hash>` per companion.
import type { Env } from './index'
import { ADDRESS, releaseRentals, rentalHeldBy } from './rentals'

export type Paired = { url: string; token: string; model: string; at: number; holder: string; user: number }

const FRESH_S = 150
const MAX_ROWS = 100 // companions told to us at once; more are refused
const TRIES_A_DAY = 10
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789' // no 0/O, 1/I/L, U

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const sha = async (text: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
const tidy = (code: unknown) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
const get = async (env: Env, key: string) => (await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null
const put = (env: Env, key: string, value: unknown) => env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(key, JSON.stringify(value)).run()
const drop = (env: Env, key: string) => env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(key).run()

export function newCode(): string {
  const r = crypto.getRandomValues(new Uint8Array(8))
  return [...r].map((x) => LETTERS[x % LETTERS.length]).join('')
}

/**
 * Who holds companions: the member, not the device (user, 2026-12-12: "if i close my browser here, and i open my phone,
 * those servers must remain connected"). Every device signed in to the account uses the same ones.
 */
export const holderFor = (userId: number) => sha('pair holder user:' + userId)

async function rows(env: Env): Promise<{ key: string; pair: Paired }[]> {
  const got = await env.DB.prepare("SELECT key, value FROM midsentence_settings WHERE key LIKE 'pair:%'").all<{ key: string; value: string }>()
  return (got.results ?? []).map((r) => ({ key: r.key, pair: JSON.parse(r.value) as Paired }))
}

/** The members' companions this device holds and that are still telling us they are there; `id` names each to the page. */
export async function heldPairings(env: Env, holder: string): Promise<(Paired & { id: string })[]> {
  if (!holder) return []
  return (await rows(env))
    .filter((r) => r.pair.holder === holder && now() - r.pair.at < FRESH_S && ADDRESS.test(r.pair.url))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((r) => ({ ...r.pair, id: r.key.slice(5, 17) }))
}
export const heldPairing = async (env: Env, holder: string): Promise<Paired | null> => (await heldPairings(env, holder))[0] ?? null
const MAX_HELD = 4 // paired companions one device may use at once

/** This device lets go of its paired companions (only the one named by `id`, when given), and of its rented machine too unless `pairOnly`. */
async function release(env: Env, holder: string, pairOnly = false, id = ''): Promise<void> {
  if (!holder) return
  for (const r of await rows(env)) if (r.pair.holder === holder && (!id || r.key.slice(5, 17) === id)) await put(env, r.key, { ...r.pair, holder: '', user: 0 })
  if (!pairOnly) await releaseRentals(env, holder)
}

/** PUT and DELETE /api/pair: a member's companion telling us it is there (no account: the code is what it has). */
export async function pairAnnounce(request: Request, env: Env): Promise<Response> {
  const b = (await request.json().catch(() => null)) as { code?: unknown; url?: unknown; token?: unknown; model?: unknown } | null
  const code = tidy(b?.code)
  if (!b || code.length !== 8 || typeof b.token !== 'string' || b.token.length < 24 || b.token.length > 200) return json({ detail: 'a code of 8 letters and a token are required' }, 422)
  const key = 'pair:' + (await sha(code))
  const old = JSON.parse((await get(env, key)) ?? 'null') as Paired | null
  if (request.method === 'DELETE') {
    if (old && old.token === b.token) await drop(env, key)
    return json({ ok: true })
  }
  if (typeof b.url !== 'string' || !ADDRESS.test(b.url)) return json({ detail: 'the address must be a trycloudflare.com tunnel' }, 422)
  if (!old) {
    const all = await rows(env)
    for (const r of all) if (now() - r.pair.at > 86400) await drop(env, r.key) // long gone
    if (all.filter((r) => now() - r.pair.at <= 86400).length >= MAX_ROWS) return json({ detail: 'Too many companions are paired with the site just now.' }, 429)
  }
  // A new run of the same companion (another token) keeps its code but not its holder.
  const same = !!old && old.token === b.token
  await put(env, key, { url: b.url, token: b.token, model: String(b.model ?? '').slice(0, 40), at: now(), holder: same ? old.holder : '', user: same ? old.user : 0 } satisfies Paired)
  return json({ ok: true, claimed: same && !!old.holder })
}

/** /api/pair for a signed-in device: what it holds, entering a code, letting go. */
export async function pairRoute(sub: string, request: Request, env: Env, user: { id: number; is_admin: boolean }): Promise<Response> {
  const holder = await holderFor(user.id)
  if (sub === '' && request.method === 'GET') {
    const mine = await heldPairing(env, holder)
    // rental_code and rental_in_use stay for pages loaded before rented machines lost their codes (2026-12-12).
    // paired: a companion entered by code, which may run beside a rented machine (user, 2026-12-12: its Claude Code writes
    // the lines while the rented machine gives the face).
    return json({ holding: (await rentalHeldBy(env, holder)) ? 'vast' : mine ? 'pc' : null, paired: !!mine, rental_code: null, rental_in_use: false })
  }
  if (sub === '/release' && request.method === 'POST') {
    const b = (await request.json().catch(() => null)) as { only?: unknown; id?: unknown } | null
    await release(env, holder, b?.only === 'pair', typeof b?.id === 'string' ? b.id.slice(0, 12) : '')
    return json({ ok: true })
  }
  if (sub === '/claim' && request.method === 'POST') {
    const code = tidy(((await request.json().catch(() => null)) as { code?: unknown } | null)?.code)
    const tries = `pairtries:${user.id}:${new Date().toISOString().slice(0, 10)}`
    const used = Number((await get(env, tries)) ?? 0)
    if (used >= TRIES_A_DAY) return json({ detail: 'Too many wrong codes today. Try again tomorrow.' }, 429)
    const key = 'pair:' + (await sha(code))
    const found = code.length === 8 ? (JSON.parse((await get(env, key)) ?? 'null') as Paired | null) : null
    if (!found || now() - found.at >= FRESH_S) {
      await put(env, tries, used + 1)
      return json({ detail: 'No companion is showing that code. Check it, and that the companion is still running.' }, 404)
    }
    // Companions are added, not swapped (user, 2026-12-12: "we can also keep adding even more"): a rented machine and the
    // other paired companions this device holds stay. The oldest paired one goes past MAX_HELD.
    const held = (await rows(env)).filter((r) => r.pair.holder === holder && r.key !== key).sort((a, b) => a.pair.at - b.pair.at)
    for (const r of held.slice(0, Math.max(0, held.length - (MAX_HELD - 1)))) await put(env, r.key, { ...r.pair, holder: '', user: 0 })
    await put(env, key, { ...found, holder, user: user.id })
    return json({ ok: true, holding: 'pc' })
  }
  return json({ detail: 'Not found' }, 404)
}
