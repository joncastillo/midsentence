// The LeetCode problems of a job's company (user, 2026-12-25), brought by the member's own Chrome from their own signed-in
// LeetCode (chrome-jobs/leetcode.js) and practised from Bespoke Questions. Kept as one compressed file with the job, like
// its research (kind 'leetcode'), so a thousand problems cost a few rows and go when the job goes. Only the page reads it.
import type { Env } from './index'
import { fileParts, storeFile } from './jobFiles.ts'

const MOST = 4_000_000
/** What is kept, without reading it: its name says the company and how many ("Atlassian, 60 problems"). */
export const leetcodeInfo = (db: Env['DB'], user: number, id: number) =>
  db.prepare("SELECT name, created_at AS at FROM midsentence_job_files WHERE user_id = ? AND application_id = ? AND kind = 'leetcode'").bind(user, id).first<{ name: string; at: string }>()

/** /api/applications/<id>/leetcode: GET (?info=1: what is kept, or null), PUT ?name= with the compressed list. */
export async function leetcodeSet(db: Env['DB'], user: number, id: number, request: Request): Promise<Response> {
  const app = await db.prepare('SELECT id FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(id, user).first()
  if (!app) return Response.json({ detail: 'That job is no longer in the list.' }, { status: 404 })
  const params = new URL(request.url).searchParams
  if (request.method === 'GET') {
    if (params.get('info')) return Response.json(await leetcodeInfo(db, user, id), { headers: { 'Cache-Control': 'no-store' } })
    const { results } = await fileParts(db, user, id, 'leetcode')
    if (!results.length) return Response.json({ detail: 'No LeetCode problems are kept for this job.' }, { status: 404 })
    return new Response(Uint8Array.from(atob(results.map((p) => p.data_b64).join('')), (c) => c.charCodeAt(0)), {
      headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  }
  if (request.method !== 'PUT') return Response.json({ detail: 'Method not allowed.' }, { status: 405 })
  if (Number(request.headers.get('Content-Length') ?? 0) > MOST) return Response.json({ detail: 'That list of problems is too large.' }, { status: 413 })
  const bytes = await request.arrayBuffer()
  const head = new Uint8Array(bytes.slice(0, 2))
  if (bytes.byteLength > MOST) return Response.json({ detail: 'That list of problems is too large.' }, { status: 413 })
  if (head[0] !== 0x1f || head[1] !== 0x8b) return Response.json({ detail: 'Send the problems compressed.' }, { status: 422 })
  const file = new File([], (params.get('name') ?? 'LeetCode problems').slice(0, 120), { type: 'application/gzip' })
  await db.batch(storeFile(db, user, id, 'leetcode', file, bytes, new Date().toISOString()))
  return Response.json({ ok: true })
}
