// What a member submitted in the coding room (user, 2026-12-26: "save bespoke coding submission history"): the code, its
// language, what the examples said and the assessment of a finished round. Kept a problem, not a job: the same problem may be
// tagged with another company, and a job that goes takes no work with it. One row a problem in midsentence_settings,
// `coding:<user>:<problem>`. Only ever the signed-in member's own rows; never logged.
import type { Env } from './index'

const KEEP = 30 // submissions a problem; the oldest go
const MOST = 600_000 // characters a row: D1 takes 2 MB
const PROBLEMS = 2000 // a member
type Item = { at: string; language: string; code: string; passed: number; total: number; kind: string; text: string; company: string; review?: { score: number; summary: string; next: string } }
type Row = { name: string; tries: number; solved: boolean; at: string; items: Item[] }
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1000 ? (v as number) : 0)
const passes = (i: Item) => i.total > 0 && i.passed === i.total

/** /api/practice/coding: GET (each problem tried: how often, and solved or not), GET ?problem= (its submissions, newest
 *  first), POST one submission, DELETE ?problem=&at=. */
export async function codingHistory(db: Env['DB'], user: number, request: Request): Promise<Response> {
  const mine = `coding:${user}:`
  const params = new URL(request.url).searchParams
  if (request.method === 'GET' && !params.has('problem')) {
    const { results } = await db.prepare("SELECT key, json_extract(value, '$.tries') AS tries, json_extract(value, '$.solved') AS solved FROM midsentence_settings WHERE key >= ? AND key < ?")
      .bind(mine, mine.slice(0, -1) + ';').all<{ key: string; tries: number; solved: number }>()
    return json({ problems: Object.fromEntries(results.map((r) => [r.key.slice(mine.length), { tries: r.tries, solved: !!r.solved }])) })
  }
  const b = request.method === 'POST' ? ((await request.json().catch(() => null)) as Record<string, unknown> | null) : null
  const problem = b ? b.problem : params.get('problem')
  if (typeof problem !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(problem)) return json({ detail: 'Say which problem.' }, 422)
  const kept = await db.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(mine + problem).first<{ value: string }>()
  const row: Row = kept ? (JSON.parse(kept.value) as Row) : { name: '', tries: 0, solved: false, at: '', items: [] }
  if (request.method === 'GET') return json({ items: row.items })
  if (request.method === 'DELETE') {
    row.items = row.items.filter((i) => i.at !== params.get('at'))
    if (!row.items.length) {
      await db.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(mine + problem).run()
      return json({ items: [] })
    }
  } else if (b) {
    if (typeof b.code !== 'string' || !b.code.trim()) return json({ detail: 'There is no code to save.' }, 422)
    if (b.code.length > 50_000) return json({ detail: 'This code is too long to save.' }, 413)
    if (!kept) {
      const n = await db.prepare('SELECT COUNT(*) AS n FROM midsentence_settings WHERE key >= ? AND key < ?').bind(mine, mine.slice(0, -1) + ';').first<{ n: number }>()
      if ((n?.n ?? 0) >= PROBLEMS) return json({ detail: 'No more problems can be saved. Delete some submissions first.' }, 409)
    }
    const r = b.review as Record<string, unknown> | undefined
    const item: Item = {
      at: new Date().toISOString(), language: text(b.language, 20), code: b.code, passed: count(b.passed), total: count(b.total), kind: text(b.kind, 20), text: text(b.text, 1500), company: text(b.company, 120),
      ...(r && typeof r === 'object' && { review: { score: Math.min(20, count(r.score)), summary: text(r.summary, 3000), next: text(r.next, 3000) } }),
    }
    // The same code again (run once more, taken back from the list, assessed) is one submission, now the newest, which keeps
    // what was already known of it
    const same = row.items.findIndex((i) => i.code === item.code && i.language === item.language)
    if (same >= 0) {
      const [last] = row.items.splice(same, 1)
      if (!item.total) Object.assign(item, { passed: last.passed, total: last.total, kind: last.kind, text: last.text })
      if (!item.review && last.review) item.review = last.review
    }
    if (item.at <= (row.items[0]?.at ?? '')) item.at = new Date(Date.parse(row.items[0].at) + 1).toISOString() // two in one millisecond: the time names a submission
    row.name = text(b.name, 200) || row.name
    row.items = [item, ...row.items].slice(0, KEEP)
    while (row.items.length > 1 && JSON.stringify(row.items).length > MOST) row.items.pop()
  } else return json({ detail: 'Method not allowed.' }, 405)
  // Solved stays once it was: the submission that passed may be the one that made room
  const next: Row = { name: row.name, tries: row.items.length, solved: row.items.some(passes) || (request.method === 'POST' && row.solved), at: row.items[0].at, items: row.items }
  await db.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(mine + problem, JSON.stringify(next)).run()
  return json({ items: next.items })
}
