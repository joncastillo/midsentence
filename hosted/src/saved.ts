// What a person has said or written, kept so they can read it again and delete it: practice answers (already stored with
// each attempt) and finished interviews (stored here when one ends). Only ever the signed-in person's own rows.
import type { Env } from './index'
import { parseTurns } from './talk'
import { activeApp } from './jobs'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, detail: string) => json({ detail }, status)
const KEEP_INTERVIEWS = 40 // per person; the oldest go when a new one is saved

/** A stored JSON column, or null when it is empty or unreadable. */
const parse = (text: string | null): unknown => {
  try {
    return text ? (JSON.parse(text) as unknown) : null
  } catch {
    return null
  }
}

export async function savedRoute(
  path: string,
  request: Request,
  env: Env,
  userId: number,
  stillThere: () => Promise<(section: string, group: string, id: string, text: string) => boolean>,
): Promise<Response> {
  if (path === '' && request.method === 'GET') {
    const there = await stillThere()
    const answers = await env.DB.prepare(
      'SELECT id, section_id, group_id, question_id, question_text, attempt_no, transcript, scores_json, average, passed, feedback_json, delivery_json, face_json, created_at FROM midsentence_attempts WHERE user_id = ? AND application_id = ? ORDER BY id DESC LIMIT 150',
    )
      .bind(userId, await activeApp(env, userId))
      .all<{ id: number; section_id: string; group_id: string; question_id: string; question_text: string; attempt_no: number; transcript: string; scores_json: string; average: number; passed: number; feedback_json: string; delivery_json: string | null; face_json: string | null; created_at: string }>()
    const interviews = await env.DB.prepare('SELECT id, turns_json, review, created_at FROM midsentence_interviews WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .bind(userId, KEEP_INTERVIEWS)
      .all<{ id: number; turns_json: string; review: string; created_at: string }>()
    return json({
      answers: answers.results.map((a) => {
        const scores = JSON.parse(a.scores_json) as { id: string; title: string; score: number }[]
        const feedback = JSON.parse(a.feedback_json) as { improvements?: string[]; strengths?: string[]; example?: string }
        return {
          id: a.id,
          section: a.section_id,
          group: a.group_id, // with question_id: Practise this question opens it (user, 2026-12-13)
          question_id: a.question_id,
          question: a.question_text,
          // True once Regenerate (or an edited course) replaced the question: it can no longer be practised (user, 2026-12-14)
          replaced: !there(a.section_id, a.group_id, a.question_id, a.question_text),
          attempt: a.attempt_no,
          text: a.transcript,
          written: !scores.some((s) => s.id === 'delivery'), // a typed answer has no delivery score
          scores,
          average: a.average,
          passed: !!a.passed,
          strengths: feedback.strengths ?? [],
          improvements: feedback.improvements ?? [],
          example: feedback.example ?? '',
          // For the trackers in Progress (fillers, cadence, eye wander, posture; user, 2026-12-13)
          delivery: parse(a.delivery_json),
          face: parse(a.face_json),
          at: a.created_at,
        }
      }),
      interviews: interviews.results.map((i) => ({ id: i.id, turns: JSON.parse(i.turns_json) as unknown, review: i.review, at: i.created_at })),
    })
  }
  if (path === '/interview' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { history?: unknown; review?: unknown } | null
    const turns = parseTurns(body?.history)
    if (!turns || !turns.some((t) => t.role === 'candidate')) return fail(422, 'There is nothing to save.')
    const review = typeof body?.review === 'string' ? body.review.slice(0, 6000) : ''
    const made = await env.DB.prepare('INSERT INTO midsentence_interviews (user_id, turns_json, review, created_at) VALUES (?,?,?,?) RETURNING id')
      .bind(userId, JSON.stringify(turns), review, new Date().toISOString())
      .first<{ id: number }>()
    await env.DB.prepare('DELETE FROM midsentence_interviews WHERE user_id = ? AND id NOT IN (SELECT id FROM midsentence_interviews WHERE user_id = ? ORDER BY id DESC LIMIT ?)')
      .bind(userId, userId, KEEP_INTERVIEWS)
      .run()
    return json({ id: made?.id })
  }
  if (path === '/delete' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { kind?: unknown; id?: unknown } | null
    if (!Number.isInteger(body?.id) || (body?.kind !== 'answer' && body?.kind !== 'interview')) return fail(422, 'Say what to delete.')
    const table = body.kind === 'answer' ? 'midsentence_attempts' : 'midsentence_interviews'
    const done = await env.DB.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).bind(body.id, userId).run()
    return done.meta.changes ? json({ ok: true }) : fail(404, 'That is not there any more.')
  }
  return fail(404, 'Not found')
}

/**
 * The other attempts at the same question, for "Chat about this" on an answer (user, 2026-12-13: asked "how is attempt 6
 * scoring higher than attempt 8" and the coach could not see attempt 6). Oldest first, the newest 12 at most; each with
 * its scores, what to change and the start of the answer, so the coach can compare them. Empty when there are none.
 */
export async function otherAttempts(env: Env, userId: number, question: string, exceptId: number): Promise<string> {
  const rows = await env.DB.prepare(
    'SELECT attempt_no, transcript, scores_json, average, passed, feedback_json, created_at FROM midsentence_attempts WHERE user_id = ? AND question_text = ? AND id != ? ORDER BY id DESC LIMIT 12',
  )
    .bind(userId, question, exceptId)
    .all<{ attempt_no: number; transcript: string; scores_json: string; average: number; passed: number; feedback_json: string; created_at: string }>()
  if (!rows.results.length) return ''
  const each = rows.results.reverse().map((a) => {
    const scores = (parse(a.scores_json) as { title: string; score: number }[] | null) ?? []
    const f = (parse(a.feedback_json) as { improvements?: string[] } | null) ?? {}
    return `Attempt ${a.attempt_no} (${a.created_at.slice(0, 16)}): average ${a.average.toFixed(1)}, ${a.passed ? 'passed' : 'not passed'}
Scores: ${scores.map((s) => `${s.title} ${s.score}`).join(', ')}
What to change then: ${(f.improvements ?? []).join(' | ').slice(0, 600) || '(none noted)'}
Answer: ${a.transcript.slice(0, 900) || '(nothing)'}${a.transcript.length > 900 ? ' [...]' : ''}`
  })
  return `\n\nThe candidate's other attempts at this same question, oldest first:\n\n${each.join('\n\n')}`
}
