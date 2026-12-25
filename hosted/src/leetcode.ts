// The LeetCode problems of a job's company (user, 2026-12-25), brought by the member's own Chrome from their own signed-in
// LeetCode (chrome-jobs/leetcode.js) and practised from Bespoke Questions. Kept as one compressed file in midsentence_settings:
// `leetcode:<user>:<application>` says what it is, `...:<n>` are its parts in base64. Not with the job's other files, whose
// table takes only the research and the job description (that refused every save on 2026-12-26). Only the page reads it.
import type { Env } from './index'

const MOST = 4_000_000
const PART = 1_400_000 // characters a row: D1 takes 2 MB, and whole groups of four
const keyOf = (user: number, id: number) => `leetcode:${user}:${id}`
/** What is kept, without reading it: its name says the company and how many ("Atlassian, 60 problems"). */
export async function leetcodeInfo(db: Env['DB'], user: number, id: number): Promise<{ name: string; at: string } | null> {
  const row = await db.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(keyOf(user, id)).first<{ value: string }>()
  return row ? JSON.parse(row.value) : null
}
/** Forgets them, when the job goes or before a new list is kept. */
export const dropLeetcode = (db: Env['DB'], user: number, id: number) =>
  db.prepare('DELETE FROM midsentence_settings WHERE key = ? OR (key >= ? AND key < ?)').bind(keyOf(user, id), keyOf(user, id) + ':', keyOf(user, id) + ';')

/** /api/applications/<id>/leetcode: GET (?info=1: what is kept, or null), PUT ?name= with the compressed list. */
export async function leetcodeSet(db: Env['DB'], user: number, id: number, request: Request): Promise<Response> {
  const app = await db.prepare('SELECT id FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(id, user).first()
  if (!app) return Response.json({ detail: 'That job is no longer in the list.' }, { status: 404 })
  const params = new URL(request.url).searchParams
  if (request.method === 'GET') {
    if (params.get('info')) return Response.json(await leetcodeInfo(db, user, id), { headers: { 'Cache-Control': 'no-store' } })
    const { results } = await db.prepare('SELECT value FROM midsentence_settings WHERE key >= ? AND key < ? ORDER BY key').bind(keyOf(user, id) + ':', keyOf(user, id) + ';').all<{ value: string }>()
    if (!results.length) return Response.json({ detail: 'No LeetCode problems are kept for this job.' }, { status: 404 })
    return new Response(Uint8Array.from(atob(results.map((p) => p.value).join('')), (c) => c.charCodeAt(0)), {
      headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  }
  if (request.method !== 'PUT') return Response.json({ detail: 'Method not allowed.' }, { status: 405 })
  if (Number(request.headers.get('Content-Length') ?? 0) > MOST) return Response.json({ detail: 'That list of problems is too large.' }, { status: 413 })
  const bytes = await request.arrayBuffer()
  const head = new Uint8Array(bytes.slice(0, 2))
  if (bytes.byteLength > MOST) return Response.json({ detail: 'That list of problems is too large.' }, { status: 413 })
  if (head[0] !== 0x1f || head[1] !== 0x8b) return Response.json({ detail: 'Send the problems compressed.' }, { status: 422 })
  const u = new Uint8Array(bytes)
  let bin = ''
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000))
  const encoded = btoa(bin)
  const add = (key: string, value: string) => db.prepare('INSERT INTO midsentence_settings (key, value) VALUES (?, ?)').bind(key, value)
  const rows = [dropLeetcode(db, user, id), add(keyOf(user, id), JSON.stringify({ name: (params.get('name') ?? 'LeetCode problems').slice(0, 120), at: new Date().toISOString() }))]
  for (let i = 0; i < encoded.length; i += PART) rows.push(add(`${keyOf(user, id)}:${i / PART}`, encoded.slice(i, i + PART))) // under ten parts, so they sort
  await db.batch(rows)
  return Response.json({ ok: true })
}
