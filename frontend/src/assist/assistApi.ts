import { coachModel } from '../practice/practiceApi'

export type Role = 'interviewer' | 'you' | 'answer' | 'screen'
/** One line of a session. `at` is seconds from the start. `by` (answers) is who wrote it; `pending` and `failed` are the page's own. */
export type Turn = { id: number; role: Role; text: string; at: number; by?: string; pending?: boolean; failed?: string }
export type SessionInfo = { id: number; title: string; created: string; updated: string; questions: number; first: string }
export type Session = { id: number; title: string; created: string; updated: string; turns: Omit<Turn, 'id'>[] }

class AssistError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { credentials: 'same-origin', ...init })
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { detail?: string } | null
    throw new AssistError(body?.detail ?? (r.status === 404 ? 'Assist is on the website only.' : `The request failed (${r.status}).`), r.status)
  }
  return (await r.json()) as T
}
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const assistApi = {
  /** Speech to words on the member's companion (Whisper), else the site's own model. Nothing is stored. */
  hear: (wav: Blob, signal?: AbortSignal) => {
    const form = new FormData()
    form.set('audio', wav, 'speech.wav')
    return call<{ text: string }>('/api/practice/transcribe', { method: 'POST', body: form, signal })
  },
  /** The answer to a question heard live: Claude Code on the companion first, else the free Llama. */
  answer: (question: string, said: string, history: { q: string; a: string }[], signal?: AbortSignal) =>
    call<{ answer: string; by: string; why?: string }>('/api/assist/answer', { ...post({ question, said, history, model: coachModel() }), signal }),
  /** A screenshot explained by a writer that can see it (Claude Code on the companion, or the member's own Claude or OpenAI key). */
  explain: async (shot: Blob, note: string, said: string) => {
    const bytes = new Uint8Array(await shot.arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return call<{ answer: string; writer?: string }>('/api/assist/explain', post({ image: btoa(text), type: 'image/jpeg', note, said, model: coachModel() }))
  },
  sessions: () => call<{ sessions: SessionInfo[] }>('/api/assist/sessions'),
  session: (id: number) => call<Session>(`/api/assist/sessions/${id}`),
  /** Keeps the session (a new one when `id` is null) and says its id. */
  save: (id: number | null, title: string, turns: Turn[]) =>
    call<{ id: number }>('/api/assist/sessions', post({ id, title, turns: turns.map((t) => ({ role: t.role, text: t.text, at: t.at, by: t.by })) })),
  remove: (id: number) => call<{ ok: true }>('/api/assist/sessions/delete', post({ id })),
}
