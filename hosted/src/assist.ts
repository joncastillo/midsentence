// Assist sessions (user, 2026-12-14; after Agent_Assist): a live conversation heard on the page, each line of it with the
// answer written for it, kept with the account so it can be read again. Only ever the signed-in person's own rows.
import type { Env } from './index'

// Explicit grants by shared account ID and username, independent of administrator privileges.
const assistMembers = new Map<number, string>([[2, 'joncastillo']])
export function canAssist(user: { id: number; name: string }): boolean {
  return assistMembers.has(user.id) && assistMembers.get(user.id) === user.name
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, detail: string) => json({ detail }, status)
const KEEP = 60 // sessions per person; the oldest go when a new one is saved
const MAX_TURNS = 400
const ROLES = new Set(['interviewer', 'you', 'answer', 'screen'])

type Turn = { role: string; text: string; at: number; by?: string }

/** The turns a page sent, cleaned: known roles, bounded text, bounded count. Null when nothing usable. */
function cleanTurns(raw: unknown): Turn[] | null {
  if (!Array.isArray(raw)) return null
  const turns: Turn[] = []
  for (const t of raw.slice(0, MAX_TURNS)) {
    const r = t as { role?: unknown; text?: unknown; at?: unknown; by?: unknown }
    if (typeof r?.role !== 'string' || !ROLES.has(r.role) || typeof r.text !== 'string' || !r.text.trim()) continue
    turns.push({
      role: r.role,
      text: r.text.slice(0, 6000),
      at: typeof r.at === 'number' && Number.isFinite(r.at) ? Math.max(0, Math.round(r.at)) : 0,
      ...(typeof r.by === 'string' && r.by ? { by: r.by.slice(0, 40) } : {}),
    })
  }
  return turns
}

export async function assistRoute(path: string, request: Request, env: Env, userId: number): Promise<Response> {
  if (path === '/sessions' && request.method === 'GET') {
    const rows = await env.DB.prepare('SELECT id, title, turns_json, created_at, updated_at FROM midsentence_assist WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
      .bind(userId, KEEP)
      .all<{ id: number; title: string; turns_json: string; created_at: string; updated_at: string }>()
    return json({
      sessions: rows.results.map((r) => {
        let turns: Turn[] = []
        try {
          turns = JSON.parse(r.turns_json) as Turn[]
        } catch {
          /* a damaged row lists as empty */
        }
        return {
          id: r.id,
          title: r.title,
          created: r.created_at,
          updated: r.updated_at,
          questions: turns.filter((t) => t.role === 'interviewer').length,
          first: turns.find((t) => t.role === 'interviewer')?.text.slice(0, 120) ?? '',
        }
      }),
    })
  }
  const one = /^\/sessions\/(\d+)$/.exec(path)
  if (one && request.method === 'GET') {
    const r = await env.DB.prepare('SELECT id, title, turns_json, created_at, updated_at FROM midsentence_assist WHERE id = ? AND user_id = ?')
      .bind(Number(one[1]), userId)
      .first<{ id: number; title: string; turns_json: string; created_at: string; updated_at: string }>()
    if (!r) return fail(404, 'That session is not there any more.')
    let turns: Turn[] = []
    try {
      turns = JSON.parse(r.turns_json) as Turn[]
    } catch {
      /* a damaged row reads as empty */
    }
    return json({ id: r.id, title: r.title, created: r.created_at, updated: r.updated_at, turns })
  }
  // Save (the page does this after every line): a new session when `id` is absent, else that session replaced.
  if (path === '/sessions' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { id?: unknown; title?: unknown; turns?: unknown } | null
    const turns = cleanTurns(body?.turns)
    if (!turns || !turns.length) return fail(422, 'There is nothing to save yet.')
    const title = (typeof body?.title === 'string' ? body.title.trim() : '').slice(0, 120) || turns.find((t) => t.role === 'interviewer')?.text.slice(0, 60) || `Session ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`
    const now = new Date().toISOString()
    if (Number.isInteger(body?.id)) {
      const done = await env.DB.prepare('UPDATE midsentence_assist SET title = ?, turns_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .bind(title, JSON.stringify(turns), now, body!.id as number, userId)
        .run()
      if (!done.meta.changes) return fail(404, 'That session is not there any more.')
      return json({ id: body!.id })
    }
    const made = await env.DB.prepare('INSERT INTO midsentence_assist (user_id, title, turns_json, created_at, updated_at) VALUES (?,?,?,?,?) RETURNING id')
      .bind(userId, title, JSON.stringify(turns), now, now)
      .first<{ id: number }>()
    await env.DB.prepare('DELETE FROM midsentence_assist WHERE user_id = ? AND id NOT IN (SELECT id FROM midsentence_assist WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?)')
      .bind(userId, userId, KEEP)
      .run()
    return json({ id: made?.id })
  }
  if (path === '/sessions/delete' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { id?: unknown } | null
    if (!Number.isInteger(body?.id)) return fail(422, 'Say which session to delete.')
    const done = await env.DB.prepare('DELETE FROM midsentence_assist WHERE id = ? AND user_id = ?').bind(body!.id as number, userId).run()
    return done.meta.changes ? json({ ok: true }) : fail(404, 'That session is not there any more.')
  }
  return fail(404, 'Not found')
}
