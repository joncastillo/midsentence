// Pairing codes (user, 2026-12-11): which companion a signed-in device uses.
//
//  - A member's own companion (backend/midsentence/companion.py in pairing mode) opens a throwaway tunnel of its own, makes
//    a code and tells us here (PUT /api/pair, every minute: the code, the tunnel's address, a token made for that run).
//    Whoever enters the code on the site (POST /api/pair/claim) holds that companion: only their device is relayed to it.
//  - A machine rented from the site gets a code when it is rented. The renting device holds it from the start, and the
//    machine is used by the holder alone. Entering the code on another device moves the use there.
//
// "Device" is the signed-in session (the hash of its cookie), not the account: the same person on a second phone enters
// the code to take over. We keep a member's code only as a hash; a rental's own code is kept so its page can show it.
// Everything lives in midsentence_settings: `pair:<hash>` per companion, `rental_pair` for the rented machine.
import type { Env } from './index'

export type Paired = { url: string; token: string; model: string; at: number; holder: string; user: number }
type RentalPair = { code: string; holder: string; user: number }

const FRESH_S = 150
const MAX_ROWS = 100 // companions told to us at once; more are refused
const TRIES_A_DAY = 10
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789' // no 0/O, 1/I/L, U
const ADDRESS = /^https:\/\/[a-z0-9-]{1,80}\.trycloudflare\.com$/ // nothing else is ever fetched for a member's companion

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

/** The signed-in device: the hash of its session cookie ('' when there is none). */
export async function holderOf(request: Request): Promise<string> {
  const token = /(?:^|;\s*)midsentence_session=([^;]+)/.exec(request.headers.get('Cookie') ?? '')?.[1]
  return token ? sha('pair holder:' + token) : ''
}

const rentalPair = async (env: Env) => JSON.parse((await get(env, 'rental_pair')) ?? 'null') as RentalPair | null

/** A machine was rented: it gets a code, and the device that rented it holds it. (clearRuntime removes it.) */
export async function startRentalPair(env: Env, request: Request, userId: number): Promise<void> {
  await put(env, 'rental_pair', { code: newCode(), holder: await holderOf(request), user: userId } satisfies RentalPair)
}

/** Whether this device is the one using the rented machine. */
export async function holdsRental(env: Env, holder: string): Promise<boolean> {
  const p = await rentalPair(env)
  return !!p && !!holder && p.holder === holder
}

async function rows(env: Env): Promise<{ key: string; pair: Paired }[]> {
  const got = await env.DB.prepare("SELECT key, value FROM midsentence_settings WHERE key LIKE 'pair:%'").all<{ key: string; value: string }>()
  return (got.results ?? []).map((r) => ({ key: r.key, pair: JSON.parse(r.value) as Paired }))
}

/** The member's companion this device holds, if it is still telling us it is there. */
export async function heldPairing(env: Env, holder: string): Promise<Paired | null> {
  if (!holder) return null
  const mine = (await rows(env)).find((r) => r.pair.holder === holder && now() - r.pair.at < FRESH_S)
  return mine && ADDRESS.test(mine.pair.url) ? mine.pair : null
}

async function release(env: Env, holder: string): Promise<void> {
  if (!holder) return
  for (const r of await rows(env)) if (r.pair.holder === holder) await put(env, r.key, { ...r.pair, holder: '', user: 0 })
  const rental = await rentalPair(env)
  if (rental && rental.holder === holder) await put(env, 'rental_pair', { ...rental, holder: '', user: 0 })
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
export async function pairRoute(sub: string, request: Request, env: Env, user: { id: number; is_admin: boolean }, rentalOwner: number): Promise<Response> {
  const holder = await holderOf(request)
  const rental = await rentalPair(env)
  if (sub === '' && request.method === 'GET') {
    const mine = await heldPairing(env, holder)
    return json({
      holding: rental && rental.holder === holder ? 'vast' : mine ? 'pc' : null,
      // The rented machine's code, for the device using it and for whoever may destroy it (the renter, the administrator).
      rental_code: rental && (rental.holder === holder || user.is_admin || rentalOwner === user.id) ? rental.code : null,
      rental_in_use: !!rental?.holder,
    })
  }
  if (sub === '/release' && request.method === 'POST') {
    await release(env, holder)
    return json({ ok: true })
  }
  if (sub === '/claim' && request.method === 'POST') {
    const code = tidy(((await request.json().catch(() => null)) as { code?: unknown } | null)?.code)
    const tries = `pairtries:${user.id}:${new Date().toISOString().slice(0, 10)}`
    const used = Number((await get(env, tries)) ?? 0)
    if (used >= TRIES_A_DAY) return json({ detail: 'Too many wrong codes today. Try again tomorrow.' }, 429)
    if (rental && code === rental.code) {
      await release(env, holder)
      await put(env, 'rental_pair', { ...rental, holder, user: user.id })
      return json({ ok: true, holding: 'vast' })
    }
    const key = 'pair:' + (await sha(code))
    const found = code.length === 8 ? (JSON.parse((await get(env, key)) ?? 'null') as Paired | null) : null
    if (!found || now() - found.at >= FRESH_S) {
      await put(env, tries, used + 1)
      return json({ detail: 'No companion is showing that code. Check it, and that the companion is still running.' }, 404)
    }
    await release(env, holder)
    await put(env, key, { ...found, holder, user: user.id })
    return json({ ok: true, holding: 'pc' })
  }
  return json({ detail: 'Not found' }, 404)
}
