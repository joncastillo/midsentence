// What a rented machine's graphics card is for, and bringing a running machine to the newest code (user, 2026-12-13:
// "enable/disable face/voice in the gpu. disabling frees it for other things ... assign gpu for training splat ... or face
// and duplex voice"; then, with a machine already rented: hand it over to splat work without renting again).
//
//  - purpose: interview (the face, the live voice, Kokoro; the face and the live voice each switch off) or studio (splat
//    training). Kept in the rental's details (`purpose`) and told to the machine, which follows it
//    (backend/midsentence/machine_purpose.py). companion.ts routes each job by it (`fits`).
//  - wish: the (+) panel's "Rent a GPU for splat training" says what the next rental of this member is for; rent() takes it.
//  - update: the machine's companion fetches the newest code and starts again (its /update); a companion too old to have
//    /update (or /purpose) is restarted through Vast instead, which runs the site's newest set-up script again.
import type { Env } from './index'
import { atRental, purposeOf, type Purpose } from './companion'
import { loadSettings } from './rent'
import { companionThere, costSoFar, rentalById, vastKeyOf, type Rental } from './rentals'

const VAST = 'https://console.vast.ai/api/v0'
const LABEL_PREFIX = 'midsentence' // the only instances this code may restart
const WISH_S = 1800 // a wish older than this is forgotten (the dialog was left)

const now = () => Math.floor(Date.now() / 1000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, detail: string) => json({ detail }, status)
type User = { id: number; is_admin: boolean }

const wishKey = (userId: number) => `rentwish:${userId}`

/** What this member's next rental is for, without forgetting it: the offer search sizes the disk by it. */
export async function peekRentWish(env: Env, userId: number): Promise<Purpose> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(wishKey(userId)).first<{ value: string }>()
  const w = row ? (JSON.parse(row.value) as { purpose?: string; at?: number }) : {}
  return row && now() - Number(w.at ?? 0) < WISH_S ? purposeOf({ purpose: { purpose: w.purpose } }) : purposeOf({})
}

/** What this member's next rental is for, taken (and forgotten) by rent(). */
export async function takeRentWish(env: Env, userId: number): Promise<Purpose> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(wishKey(userId)).first<{ value: string }>()
  if (!row) return purposeOf({})
  await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(wishKey(userId)).run()
  const w = JSON.parse(row.value) as { purpose?: string; at?: number }
  return now() - Number(w.at ?? 0) < WISH_S ? purposeOf({ purpose: { purpose: w.purpose } }) : purposeOf({})
}

async function mine(env: Env, user: User, id: unknown): Promise<Rental | Response> {
  const r = Number(id) ? await rentalById(env, Number(id)) : null
  if (!r) return fail(404, 'That machine is no longer rented.')
  if (!user.is_admin && r.owner !== user.id) return fail(403, 'Only the person who rented it, or the administrator, can change what it is used for.')
  return r
}

async function savePurpose(env: Env, r: Rental, p: Purpose): Promise<void> {
  await env.DB.prepare("UPDATE midsentence_rentals SET details = json_set(details, '$.purpose', json(?)) WHERE id = ?").bind(JSON.stringify(p), r.id).run()
}

/**
 * /api/rentals/wish (POST {purpose}), /api/rentals/purpose (POST {id, purpose?, face?, duplex?, force?}),
 * /api/rentals/update (POST {id, force?}). The renter or the administrator.
 */
export async function purposeRoute(sub: string, request: Request, env: Env, user: User): Promise<Response> {
  if (request.method !== 'POST') return fail(405, 'Method not allowed')
  const b = ((await request.json().catch(() => null)) ?? {}) as { id?: unknown; purpose?: unknown; face?: unknown; duplex?: unknown; force?: unknown }
  if (sub === 'wish') {
    const purpose = b.purpose === 'studio' ? 'studio' : 'interview'
    await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(wishKey(user.id), JSON.stringify({ purpose, at: now() })).run()
    return json({ ok: true, purpose })
  }
  const r = await mine(env, user, b.id)
  if (r instanceof Response) return r
  if (sub === 'update') return updateMachine(env, r, b.force === true)
  if (sub !== 'purpose') return fail(404, 'Not found')
  const was = purposeOf(JSON.parse(r.details || '{}') as { purpose?: unknown })
  const next: Purpose = {
    purpose: b.purpose === 'studio' || b.purpose === 'interview' ? b.purpose : was.purpose,
    face: typeof b.face === 'boolean' ? b.face : was.face,
    duplex: typeof b.duplex === 'boolean' ? b.duplex : was.duplex,
  }
  if (!companionThere(r)) {
    // Not reachable now: kept, and the machine follows it when its companion registers again.
    await savePurpose(env, r, next)
    return json({ ok: true, purpose: next, pending: true })
  }
  let answer: Response
  try {
    answer = await atRental(env, r).fetch('/purpose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...next, force: b.force === true }), signal: AbortSignal.timeout(60000),
    })
  } catch {
    return fail(502, 'The rented machine did not answer.')
  }
  if (answer.status === 409) return new Response(answer.body, { status: 409, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) // training runs: the page asks first
  if (answer.status === 404 || answer.status === 405 || answer.status === 426) {
    // A companion from before purposes, or (426) a machine set up for splat training only that has no face yet: kept, and
    // the machine is restarted with the newest set-up, which follows the purpose (and sets up the face for Interview).
    await savePurpose(env, r, next)
    const up = await updateMachine(env, r, true)
    const said = (await up.json().catch(() => ({}))) as Record<string, unknown>
    return json({ ok: up.ok, purpose: next, old: true, update: said }, up.ok ? 200 : up.status)
  }
  if (!answer.ok) return fail(502, `The rented machine answered ${answer.status}.`)
  await savePurpose(env, r, next)
  const state = (await answer.json().catch(() => ({}))) as Record<string, unknown>
  return json({ ok: true, purpose: next, state })
}

/**
 * Brings the machine to the newest code. Its companion's /update (fetch, refresh, start again; the tunnel stays), else a
 * restart through Vast, after the same checks as renting: our label, the budget cap and the price cap.
 */
async function updateMachine(env: Env, r: Rental, force: boolean): Promise<Response> {
  if (companionThere(r)) {
    try {
      const a = await atRental(env, r).fetch('/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force }), signal: AbortSignal.timeout(20000) })
      if (a.status === 409) return new Response(a.body, { status: 409, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      if (a.ok) {
        await markUpdating(env, r)
        return json({ ok: true, how: 'companion', detail: 'The machine is fetching the newest code and starting its companion again (about a minute).' })
      }
      if (a.status !== 404 && a.status !== 405) return fail(502, `The rented machine answered ${a.status}.`)
    } catch {
      // not answering: restarted through Vast below
    }
  }
  return restartThroughVast(env, r)
}

async function markUpdating(env: Env, r: Rental): Promise<void> {
  // A restart is not a failed set-up: rent.ts gives an updating machine longer to be ready again, and Vast's brief
  // "exited" during a restart does not count.
  await env.DB.prepare("UPDATE midsentence_rentals SET details = json_set(details, '$.updating_at', ?), last_used_at = ? WHERE id = ?").bind(now(), now(), r.id).run()
}

async function restartThroughVast(env: Env, r: Rental): Promise<Response> {
  const vastKey = await vastKeyOf(env, r)
  if (!vastKey) return fail(409, 'No Vast key is stored for this machine, so it cannot be restarted from here.')
  const settings = await loadSettings(env)
  const d = JSON.parse(r.details || '{}') as { price_cap?: number }
  // The limits first, as for renting: a machine past its budget, or billed above its cap, is not restarted.
  if (costSoFar(r) >= Math.min(r.budget_usd, settings.lifecycle.budget_cap_usd)) return fail(409, 'This machine has used its budget; it is not restarted.')
  const auth = { Authorization: `Bearer ${vastKey}` }
  const shown = await fetch(`${VAST}/instances/${r.id}/`, { headers: auth })
  const inst = shown.ok ? ((await shown.json()) as { instances?: { label?: string; dph_total?: number } | null }).instances : null
  if (!inst) return fail(404, 'Vast no longer lists this machine.')
  if (!(inst.label ?? '').startsWith(LABEL_PREFIX)) return fail(409, 'That instance does not carry the MidSentence label; it was not touched.')
  const cap = Math.min(d.price_cap ?? settings.vast.max_dph_total, settings.vast.max_dph_total)
  if (Number(inst.dph_total) > cap * 1.001) return fail(409, `Vast bills $${inst.dph_total}/h for it, above the cap of $${cap}; it is not restarted.`)
  const done = await fetch(`${VAST}/instances/reboot/${r.id}/`, { method: 'PUT', headers: auth })
  if (!done.ok) return fail(502, `Vast refused the restart (${done.status}).`)
  await markUpdating(env, r)
  console.log('rental restarted for an update', r.id)
  return json({ ok: true, how: 'restart', detail: 'The machine is restarting with the newest set-up (a few minutes; its downloads are kept where they were unpacked).' })
}
