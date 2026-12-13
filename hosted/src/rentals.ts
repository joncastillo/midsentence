// Machines rented from the site (user, 2026-12-12): several at once, a shared pool. One row each in midsentence_rentals.
//
//  - Each machine runs the companion (backend/midsentence/companion.py, --rented) on one of the owner's rent tunnels
//    (user, 2026-12-13: `vpc:<n>`, given out by slotOf, reached privately through RENT1..3), or on a throwaway tunnel of its
//    own when all three are taken, and tells us its address and this run's token every minute (PUT /api/machine/companion,
//    with the rental's own key). The owner's PC tunnel is never on a rented machine, so the PC and the rentals run side by side.
//  - A machine is used by one member at a time (`holder`). The renter holds it at first; anyone may connect to one nobody
//    is using, and may take one in use after the page asks "Someone is already using this companion. Evict them?".
//  - At most `vast.max_site_machines` (3) run on the site's Vast key at once (user, 2026-12-12); a member's own key has no
//    such ceiling. Each machine keeps its own budget cap and idle rule, enforced on the schedule.
import type { Env } from './index'
import { IDLE_MINUTES, publicStatus, unseal, type Runtime } from './live'

export type Rental = {
  id: number // the Vast instance
  owner: number // the member who rented it
  own_key: string | null // that member's Vast key, sealed; null when it was rented on the site's key
  report_key: string // the machine's own key, for its reports, files and registration
  dph: number
  budget_usd: number
  started_at: number
  heartbeat_at: number
  last_used_at: number
  details: string // JSON: gpu, location, stage, percent, keep, duplex, price cap, ...
  cf_url: string // its companion's address: a throwaway tunnel, or `vpc:<n>` for one of the owner's rent tunnels
  cf_token: string // that companion's token for this run
  cf_at: number // when it last told us
  holder: string // the member using it (pair.ts holderFor; '' = nobody)
  holder_user: number
  held_at: number
}

const LABEL_PREFIX = 'midsentence' // the only instances this code may destroy
const VAST = 'https://console.vast.ai/api/v0'
const FRESH_S = 150 // a companion that has not told us for this long is not there
const IN_USE_S = 600 // a holder that has not used the machine for this long no longer counts as using it
export const ADDRESS = /^https:\/\/[a-z0-9-]{1,80}\.trycloudflare\.com$/ // the only public address ever fetched for a rented machine or a paired companion

const now = () => Math.floor(Date.now() / 1000)

export const listRentals = async (env: Env) => (await env.DB.prepare('SELECT * FROM midsentence_rentals ORDER BY started_at').all<Rental>()).results ?? []
export const rentalById = (env: Env, id: number) => env.DB.prepare('SELECT * FROM midsentence_rentals WHERE id = ?').bind(id).first<Rental>()
export const clearRental = (env: Env, id: number) => env.DB.prepare('DELETE FROM midsentence_rentals WHERE id = ?').bind(id).run()
export const touchRental = (env: Env, id: number) => env.DB.prepare('UPDATE midsentence_rentals SET last_used_at = ? WHERE id = ?').bind(now(), id).run()
export const siteKeyRentals = async (env: Env) => (await env.DB.prepare('SELECT COUNT(*) AS n FROM midsentence_rentals WHERE own_key IS NULL').first<{ n: number }>())?.n ?? 0

export async function rentalByReportKey(env: Env, key: string | undefined): Promise<Rental | null> {
  if (!key || key.length < 20) return null
  const r = await env.DB.prepare('SELECT * FROM midsentence_rentals WHERE report_key = ?').bind(key).first<Rental>()
  return r && r.report_key === key ? r : null
}

/** The machine this member is using, if any. */
export const rentalHeldBy = async (env: Env, holder: string) =>
  holder ? await env.DB.prepare('SELECT * FROM midsentence_rentals WHERE holder = ? ORDER BY held_at DESC LIMIT 1').bind(holder).first<Rental>() : null

export const SLOT = /^vpc:([1-3])$/ // a machine on one of the owner's own tunnels (slotOf)
export const companionThere = (r: Rental) => !!r.cf_url && (ADDRESS.test(r.cf_url) || SLOT.test(r.cf_url)) && now() - r.cf_at < FRESH_S

const SLOTS = [1, 2, 3] as const
const slotFetcher = (env: Env, n: number) => (n === 1 ? env.RENT1 : n === 2 ? env.RENT2 : n === 3 ? env.RENT3 : undefined)
const slotToken = (env: Env, n: number) => (n === 1 ? env.RENT_TUNNEL_1 : n === 2 ? env.RENT_TUNNEL_2 : n === 3 ? env.RENT_TUNNEL_3 : undefined)
/** The private path to a machine registered on slot tunnel n, if this site has it. */
export const slotPath = (env: Env, url: string) => {
  const m = SLOT.exec(url)
  return m ? slotFetcher(env, Number(m[1])) : undefined
}

/** The owner's tunnel this machine runs (user, 2026-12-13), given out once and kept in its details; null when all are taken
 * (the machine then uses a throwaway tunnel as before). Another machine's slot is never handed out twice. */
export async function slotOf(env: Env, r: Rental): Promise<{ slot: number; token: string } | null> {
  const d = JSON.parse(r.details || '{}') as { slot?: number }
  const ready = (n: number) => !!slotFetcher(env, n) && !!slotToken(env, n)
  let slot = d.slot && ready(d.slot) ? d.slot : 0
  if (!slot) {
    const taken = new Set((await listRentals(env)).filter((o) => o.id !== r.id).map((o) => (JSON.parse(o.details || '{}') as { slot?: number }).slot))
    slot = SLOTS.find((n) => ready(n) && !taken.has(n)) ?? 0
    if (!slot) return null
    await env.DB.prepare("UPDATE midsentence_rentals SET details = json_set(details, '$.slot', ?) WHERE id = ?").bind(slot, r.id).run()
  }
  return { slot, token: slotToken(env, slot)! }
}
/** Someone is using it: held by a member who used it in the last ten minutes. */
export const inUse = (r: Rental) => !!r.holder && now() - Math.max(r.last_used_at, r.held_at) < IN_USE_S
export const kept = (r: Rental) => !!(JSON.parse(r.details || '{}') as { keep?: boolean }).keep
export const costSoFar = (r: Rental) => ((now() - r.started_at) / 3600) * r.dph

/** The Vast key this machine was rented with. Null when a member's sealed key cannot be read back (never the site's then). */
export async function vastKeyOf(env: Env, r: Rental): Promise<string | null> {
  return r.own_key ? await unseal(env, r.own_key) : (env.VAST_API_KEY ?? null)
}

/** The shape live.ts's publicStatus reads, so a rented machine is described to the page as before. */
export function asRuntime(r: Rental): Runtime {
  return {
    url: r.cf_url || 'tunnel', token: companionThere(r) ? r.cf_token : '', model: 'Companion: voice and face', voice: 'emma', instance_id: r.id,
    dph: r.dph, budget_usd: r.budget_usd, started_at: r.started_at, heartbeat_at: r.heartbeat_at, last_used_at: r.last_used_at, details: r.details, report_key: r.report_key,
  }
}

/**
 * Who may use a machine (user, 2026-12-12): one rented on the site's key, anyone; one rented with a member's own Vast key,
 * only that member (they pay for it). The administrator also sees private ones, to destroy them, but does not use them.
 */
const purposeIn = (r: Rental) => {
  const p = ((JSON.parse(r.details || '{}') as { purpose?: Record<string, unknown> }).purpose ?? {}) as Record<string, unknown>
  return { purpose: p.purpose === 'studio' ? 'studio' : 'interview', face: p.face !== false, duplex: p.duplex !== false }
}
export const canUse = (r: Rental, userId: number) => !r.own_key || r.owner === userId
export const visibleTo = (r: Rental, who: { userId: number; isAdmin: boolean }) => who.isAdmin || canUse(r, who.userId)

/**
 * What a page is told about one machine: its status, and where it stands for the person asking. Its price, cost so far
 * and budget go only to the member who rented it and to the administrator (user, 2026-12-12).
 */
export function describe(r: Rental, who: { holder: string; userId: number; isAdmin: boolean }, idleMinutes = IDLE_MINUTES) {
  const status = publicStatus(asRuntime(r), idleMinutes)
  const theirs = who.isAdmin || r.owner === who.userId
  const rental = status.rental && !theirs
    ? { ...status.rental, dph: null, cost_usd: null, budget_usd: null, download_usd_gb: null, upload_usd_gb: null, keep: false }
    : status.rental
  return {
    ...status,
    rental,
    id: r.id,
    mine: r.owner === who.userId, // they rented it
    held_by_me: !!who.holder && r.holder === who.holder,
    in_use: inUse(r) && r.holder !== who.holder && r.holder_user !== who.userId, // another member is using it
    can_destroy: who.isAdmin || r.owner === who.userId,
    site_key: !r.own_key,
    private: !!r.own_key, // rented with that member's own key: nobody else may use it
    size: (JSON.parse(r.details || '{}') as { duplex?: string }).duplex ?? null, // the duplex model chosen when it was rented
    // What its card is for (user, 2026-12-13; machinepurpose.ts): interview with the face and live voice switches, or studio.
    purpose: purposeIn(r),
    busy: (JSON.parse(r.details || '{}') as { busy?: string | null }).busy ?? null, // splat training running there
    updating: now() - Number((JSON.parse(r.details || '{}') as { updating_at?: number }).updating_at ?? 0) < 1800 && (JSON.parse(r.details || '{}') as { stage?: string }).stage !== 'ready',
  }
}

/** Why the last machine ended, kept whatever the reason (user, 2026-12-13: one vanished and nothing said why). */
async function ended(env: Env, r: Rental, reason: string): Promise<void> {
  const value = JSON.stringify({ id: r.id, reason, at: now(), cost_usd: Number(costSoFar(r).toFixed(3)) })
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind('rental_ended', value).run()
}

/** Destroys one machine, after checking with Vast that it carries our label. */
export async function destroyRental(env: Env, r: Rental, reason: string): Promise<{ ok: boolean; detail: string }> {
  const vastKey = await vastKeyOf(env, r)
  if (!vastKey) return { ok: false, detail: 'No Vast key is stored for this machine, so it cannot be destroyed from here.' }
  const auth = { Authorization: `Bearer ${vastKey}` }
  const shown = await fetch(`${VAST}/instances/${r.id}/`, { headers: auth })
  const inst = shown.ok ? ((await shown.json()) as { instances?: { label?: string } | null }).instances : null
  if (shown.ok && !inst) {
    await ended(env, r, `already gone when asked to destroy it (${reason})`)
    await clearRental(env, r.id) // already gone
    return { ok: true, detail: 'The machine was already gone.' }
  }
  if (!inst || !(inst.label ?? '').startsWith(LABEL_PREFIX)) return { ok: false, detail: 'That instance does not carry the MidSentence label; it was not touched.' }
  const gone = await fetch(`${VAST}/instances/${r.id}/`, { method: 'DELETE', headers: auth })
  if (!gone.ok) return { ok: false, detail: `Vast refused the destroy (${gone.status}).` }
  console.log('rental destroyed', r.id, reason, 'cost about', costSoFar(r).toFixed(3))
  await ended(env, r, reason)
  await clearRental(env, r.id)
  return { ok: true, detail: `Destroyed (${reason}).` }
}

/** Runs every five minutes: each machine's budget cap, and its idle rule unless Keep was pressed (the cap always holds). */
export async function enforceRentals(env: Env, idleMinutes = IDLE_MINUTES): Promise<void> {
  for (const r of await listRentals(env)) {
    if (costSoFar(r) >= r.budget_usd) await destroyRental(env, r, 'budget cap')
    else if (!kept(r) && now() - r.last_used_at >= idleMinutes * 60) await destroyRental(env, r, `idle ${idleMinutes} minutes`)
  }
}

/** Keep the machine through idle time, or let the idle rule have it again (counting from now). */
export async function keepRental(env: Env, r: Rental, keep: boolean): Promise<void> {
  const d = JSON.stringify({ ...JSON.parse(r.details || '{}'), keep })
  if (keep) await env.DB.prepare('UPDATE midsentence_rentals SET details = ? WHERE id = ?').bind(d, r.id).run()
  else await env.DB.prepare('UPDATE midsentence_rentals SET details = ?, last_used_at = ? WHERE id = ?').bind(d, now(), r.id).run()
}

/** This member lets go of any machine they hold. */
export const releaseRentals = (env: Env, holder: string) =>
  holder ? env.DB.prepare("UPDATE midsentence_rentals SET holder = '', holder_user = 0 WHERE holder = ?").bind(holder).run() : Promise.resolve(null)

/**
 * This member takes a machine: `in_use` when another member is using it and `evict` was not asked for (the page then asks
 * "Someone is already using this companion. Evict them?"). With evict, the other member loses it at once.
 */
export async function takeRental(env: Env, id: number, holder: string, userId: number, evict: boolean): Promise<'ok' | 'in_use' | 'gone'> {
  const r = await rentalById(env, id)
  if (!r || !canUse(r, userId)) return 'gone' // a member's private machine is not offered to anyone else
  // Only another member is ever evicted (user, 2026-12-12): the same member's other devices simply carry on with it.
  if (r.holder !== holder && r.holder_user !== userId && inUse(r) && !evict) return 'in_use'
  await releaseRentals(env, holder)
  const t = now()
  await env.DB.prepare('UPDATE midsentence_rentals SET holder = ?, holder_user = ?, held_at = ?, last_used_at = ? WHERE id = ?').bind(holder, userId, t, t, id).run()
  return 'ok'
}

/** The machine's companion tells us its tunnel's address and this run's token (the caller checked the rental's key). */
export async function registerCompanion(env: Env, r: Rental, url: unknown, token: unknown): Promise<string | null> {
  if (typeof token !== 'string' || token.length < 24 || token.length > 200) return 'a token of at least 24 characters is required'
  if (typeof url !== 'string') return 'an address is required'
  const slot = SLOT.exec(url)
  if (slot) {
    if ((JSON.parse(r.details || '{}') as { slot?: number }).slot !== Number(slot[1])) return 'that tunnel was not given to this machine'
  } else if (!ADDRESS.test(url)) return 'the address must be a trycloudflare.com tunnel'
  await env.DB.prepare('UPDATE midsentence_rentals SET cf_url = ?, cf_token = ?, cf_at = ? WHERE id = ?').bind(url, token, now(), r.id).run()
  return null
}
