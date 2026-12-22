// Check updates (user, 2026-12-22): what a job's research already holds and since when, for the companion's search for news
// (backend/midsentence/jobsearch/updates.py). When it was last checked, and the reports shown then, are kept in
// midsentence_settings as `updates:<user>:<application>`, so a check that found nothing still counts.
import type { Env } from './index'
import { reportedQuestions } from './reported.ts'

type Kept = { at: string; seen: string[] }
const SEEN = 80
const keyOf = (user: number, id: number) => `updates:${user}:${id}`
const isDate = (s: unknown): s is string => typeof s === 'string' && /^20\d\d-\d\d-\d\dT/.test(s) && !Number.isNaN(Date.parse(s))

async function kept(db: Env['DB'], user: number, id: number): Promise<Kept> {
  const row = await db.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(keyOf(user, id)).first<{ value: string }>()
  const v = row ? (JSON.parse(row.value) as Partial<Kept>) : {}
  return { at: v.at ?? '', seen: v.seen ?? [] }
}

/** null when the member has no such job; `since` is '' while it has no research. */
export async function updatesBasis(db: Env['DB'], user: number, id: number) {
  // The last research saved. An edit in the chat, a restored version or added updates are not new research. Research from
  // before versions were kept has the date of its first version, its file or the job.
  const app = await db.prepare(`SELECT a.context, a.updated_at,
      (SELECT MAX(created_at) FROM midsentence_research_versions v WHERE v.user_id=a.user_id AND v.application_id=a.id AND v.question='' AND v.reply='Saved research') AS saved,
      (SELECT created_at FROM midsentence_research_versions v WHERE v.user_id=a.user_id AND v.application_id=a.id ORDER BY id LIMIT 1) AS first,
      (SELECT created_at FROM midsentence_job_files f WHERE f.user_id=a.user_id AND f.application_id=a.id AND f.kind='context') AS filed
    FROM midsentence_applications a WHERE a.user_id=? AND a.id=?`).bind(user, id)
    .first<{ context: string; updated_at: string; saved: string | null; first: string | null; filed: string | null }>()
  if (!app) return null
  const { at, seen } = await kept(db, user, id)
  if (!app.context.trim()) return { since: '', from: 'research' as const, seen, urls: [], questions: [] }
  const research = [app.saved, app.first, app.filed, app.updated_at].find(isDate) ?? new Date().toISOString()
  const checked = isDate(at) && Date.parse(at) > Date.parse(research)
  return {
    since: checked ? at : research, from: checked ? ('check' as const) : ('research' as const), seen,
    urls: [...new Set(app.context.match(/https?:\/\/[^\s|)\]>"']+/g) ?? [])].slice(0, 3000),
    questions: reportedQuestions(app.context).map((q) => q.text).slice(0, 2000),
  }
}

/** /api/applications/<id>/research-updates: GET since when; POST {at, seen} once a check has been looked at. `at` is left
 *  out for a check that did not finish: its reports are remembered, its date is not. */
export async function researchUpdates(db: Env['DB'], user: number, id: number, request: Request): Promise<Response> {
  const basis = await updatesBasis(db, user, id)
  if (!basis) return Response.json({ detail: 'Role not found.' }, { status: 404 })
  if (request.method === 'GET') return Response.json({ since: basis.since, from: basis.from })
  if (request.method !== 'POST') return Response.json({ detail: 'Method not allowed.' }, { status: 405 })
  const b = await request.json<{ at?: unknown; seen?: unknown }>().catch(() => null)
  if (!b || (b.at && (!isDate(b.at) || Date.parse(b.at) > Date.now() + 300_000))) return Response.json({ detail: 'Send when the check was made.' }, { status: 422 })
  const old = await kept(db, user, id)
  const at = isDate(b.at) && !(isDate(old.at) && Date.parse(old.at) > Date.parse(b.at)) ? b.at : old.at
  const seen = [...new Set([...old.seen, ...(Array.isArray(b.seen) ? b.seen : []).filter((s): s is string => typeof s === 'string').map((s) => s.slice(0, 900))])].slice(-SEEN)
  await db.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(keyOf(user, id), JSON.stringify({ at, seen })).run()
  return Response.json({ ok: true })
}
