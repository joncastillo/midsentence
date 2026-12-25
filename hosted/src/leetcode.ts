// The LeetCode problems of a job's company (user, 2026-12-25), brought by a member's own Chrome from their own signed-in
// LeetCode (chrome-jobs/leetcode.js) and practised from Bespoke Questions. One copy a company serves every member for three
// months (user, 2026-12-26: "just pull from the db instead", "some form of expiration... like 3 months"); then the next who
// asks collects it again. In midsentence_settings: `leetset:<company>` says what it is, `leetpart:<company>:<n>` are its
// compressed parts in base64, and `leetcode:<user>:<application>` names the company a member's job practises from. Not
// in midsentence_job_files, which takes only the research and the job description. Who brought a copy is kept, never shown.
import type { Env } from './index'

const MOST = 4_000_000
const PART = 1_400_000 // characters a row: D1 takes 2 MB, and whole groups of four
const DAY_MS = 864e5
type Set = { name: string; at: string; by?: number; partial?: boolean } // partial: LeetCode stopped answering before the end
type Kept = { name: string; at: string; company?: string } // no company: its own copy, from the first day of this
const keyOf = (user: number, id: number) => `leetcode:${user}:${id}`
const setKey = (company: string) => `leetset:${company}`
const partsOf = (company: string) => `leetpart:${company}:`
const upTo = (prefix: string) => prefix.slice(0, -1) + ';' // the end of the keys that start so
const read = async <T>(db: Env['DB'], key: string) => {
  const row = await db.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(key).first<{ value: string }>()
  return row ? (JSON.parse(row.value) as T) : null
}
const fresh = (s: Set | null) => !!s && Date.now() - Date.parse(s.at) < (s.partial ? 1 : 90) * DAY_MS

/** What a job practises from, without reading it: the company and how many ("Atlassian, 60 problems"), and when it was collected. */
export async function leetcodeInfo(db: Env['DB'], user: number, id: number): Promise<{ name: string; at: string } | null> {
  const kept = await read<Kept>(db, keyOf(user, id))
  const now = kept?.company ? await read<Set>(db, setKey(kept.company)) : kept // another member may have collected it again since
  return now && { name: now.name, at: now.at }
}
/** Forgets a job's choice when the job goes. The company's copy stays for the others. */
export const dropLeetcode = (db: Env['DB'], user: number, id: number) =>
  db.prepare('DELETE FROM midsentence_settings WHERE key = ? OR (key >= ? AND key < ?)').bind(keyOf(user, id), keyOf(user, id) + ':', keyOf(user, id) + ';')

/** /api/applications/<id>/leetcode: GET ?info=1 (what is kept, and the companies whose copy can be used), GET (the compressed
 *  list), POST ?company= (practise from the copy that is here), PUT ?company=&name= with a compressed list just collected. */
export async function leetcodeSet(db: Env['DB'], user: number, id: number, request: Request): Promise<Response> {
  const app = await db.prepare('SELECT id FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(id, user).first()
  if (!app) return Response.json({ detail: 'That job is no longer in the list.' }, { status: 404 })
  const params = new URL(request.url).searchParams
  if (request.method === 'GET') {
    if (params.get('info')) {
      const { results } = await db.prepare('SELECT key, value FROM midsentence_settings WHERE key >= ? AND key < ?').bind('leetset:', 'leetset;').all<{ key: string; value: string }>()
      return Response.json({ kept: await leetcodeInfo(db, user, id), here: results.filter((r) => fresh(JSON.parse(r.value))).map((r) => r.key.slice(8)) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const kept = await read<Kept>(db, keyOf(user, id))
    const from = kept?.company ? partsOf(kept.company) : keyOf(user, id) + ':'
    const { results } = await db.prepare('SELECT value FROM midsentence_settings WHERE key >= ? AND key < ? ORDER BY key').bind(from, upTo(from)).all<{ value: string }>()
    if (!kept || !results.length) return Response.json({ detail: 'No LeetCode problems are kept for this job.' }, { status: 404 })
    return new Response(Uint8Array.from(atob(results.map((p) => p.value).join('')), (c) => c.charCodeAt(0)), {
      headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  }
  if (request.method !== 'PUT' && request.method !== 'POST') return Response.json({ detail: 'Method not allowed.' }, { status: 405 })
  const company = params.get('company') ?? ''
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(company)) return Response.json({ detail: 'Refresh the page and try again.' }, { status: 422 })
  const add = (key: string, value: string) => db.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(key, value)
  const here = await read<Set>(db, setKey(company))
  const choose = (s: Set) => [dropLeetcode(db, user, id), add(keyOf(user, id), JSON.stringify({ name: s.name, at: s.at, company }))]
  // A copy still fresh is used as it is, also when a list just collected comes with the request
  if (here && fresh(here)) {
    await db.batch(choose(here))
    return Response.json({ ok: true })
  }
  if (request.method === 'POST') return Response.json({ detail: 'These problems are out of date. Collect them again.' }, { status: 409 })
  if (Number(request.headers.get('Content-Length') ?? 0) > MOST) return Response.json({ detail: 'That list of problems is too large.' }, { status: 413 })
  const u = new Uint8Array(await request.arrayBuffer())
  if (u.length > MOST) return Response.json({ detail: 'That list of problems is too large.' }, { status: 413 })
  if (u[0] !== 0x1f || u[1] !== 0x8b) return Response.json({ detail: 'Send the problems compressed.' }, { status: 422 })
  let bin = ''
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000))
  const encoded = btoa(bin)
  const set: Set = { name: (params.get('name') ?? 'LeetCode problems').slice(0, 120), at: new Date().toISOString(), by: user, ...(params.has('partial') && { partial: true }) }
  const rows = [db.prepare('DELETE FROM midsentence_settings WHERE key >= ? AND key < ?').bind(partsOf(company), upTo(partsOf(company))), add(setKey(company), JSON.stringify(set)), ...choose(set)]
  for (let i = 0; i < encoded.length; i += PART) rows.push(add(partsOf(company) + i / PART, encoded.slice(i, i + PART))) // under ten parts, so they sort
  await db.batch(rows)
  return Response.json({ ok: true })
}
