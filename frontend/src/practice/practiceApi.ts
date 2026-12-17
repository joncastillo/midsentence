import type { FaceSummary } from './useFaceSignals'

export type Question = { id: string; text: string; target_seconds: [number, number]; listen_for: string[]; tip: string; reported?: string; code?: string } // code: shown, never read aloud
export type Group = { id: string; title: string; summary: string; questions: Question[]; count: number | null; guidance: string }
export type Section = { id: string; title: string; summary: string; kind: 'fixed' | 'generated'; rubric: string; groups: Group[] }
export type Course = { pass_average: number; max_attempts: number; sections: Section[] }
export type Progress = Record<string, { attempts: number; best: number; passed: boolean }>
export type Profile = { resume: string; resume_name: string; job_description: string; job_description_name: string; context?: string }
export type CourseResponse = { technical?:import('./technical/exercises').TechnicalJob; course: Course; progress: Progress; profile: Profile; stale?: string[] } // stale: 'section/group' whose questions predate the profile (website only)

export type TimedWord = { text: string; start: number; end: number }
export type Score = { id: string; title: string; score: number }
export type AttemptResult = {
  repeat?: 'repeat' | 'rephrase' // the answer only asked to hear the question again: nothing else is filled in
  attempt: number
  max_attempts: number
  pass_average: number
  transcript: string
  scores: Score[]
  average: number
  passed: boolean
  previous_average: number | null
  strengths: string[]
  improvements: string[]
  example: string
  spoken: string
  delivery: {
    words: number
    seconds: number
    words_per_minute: number
    fillers: Record<string, number>
    filler_total: number
    fillers_per_minute?: number
    long_pauses?: number
    longest_pause_seconds?: number
    length?: 'ok' | 'short' | 'long'
    cadence?: number[] // words a minute in 5 s steps (answers scored before 2026-12-13 have none)
    filler_times?: number[] // seconds from the first word
    notes: string[]
  }
  presence_notes: string[]
  written?: boolean // typed, not spoken: no delivery score
  coached_by?: 'companion' | 'llama'
  writer?: string // which writer scored it, e.g. "Claude Code (opus)"
  fallback_reason?: string // why the free model scored it and not Claude Code
}
export type ModelsInfo = Record<'conversation' | 'coach' | 'transcription' | 'interviewer' | 'voice' | 'speech', { model: string | null; where: string }>

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init)
  if (!r.ok) {
    let detail = await r.text()
    try {
      const d = JSON.parse(detail).detail
      detail = typeof d === 'string' ? d : JSON.stringify(d)
    } catch {
      /* keep raw text */
    }
    throw new Error(detail)
  }
  return r.json() as Promise<T>
}

const jsonBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export type FollowTurn = { q: string; a: string; score?: number | null; note?: string }
export type FollowUp = { q: string; a: string; by: string; writer?: string; at: string; why?: string }

export type RegenState = {
  selection?: string
  status: 'idle' | 'running' | 'done' | 'failed'
  step: string
  done: number
  total: number
  by: Record<string, number>
  why: string
  caps: string[]
  error: string
  updated: string
  removed: { title: string; text: string; why: string }[]
  pruned_by: string
}

export const practiceApi = {
  course: () => call<CourseResponse>('/api/practice/course'),
  saveProfile: (text: { resume: string; job_description: string; context?: string }) => call<Profile>('/api/practice/profile', jsonBody('PUT', text)),
  documents: () => call<SavedDocument[]>('/api/practice/documents'),
  saveDocument: (kind: 'resume' | 'job_description', name: string, text: string) => call<SavedDocument>('/api/practice/documents', jsonBody('POST', { kind, name, text })),
  updateDocument: (id: number, name: string, text: string) => call<SavedDocument>(`/api/practice/documents/${id}`, jsonBody('PUT', { name, text })),
  deleteDocument: (id: number) => call<{ ok: boolean }>(`/api/practice/documents/${id}`, { method: 'DELETE' }),
  uploadDocument: (kind: 'resume' | 'job_description' | 'context', file: File) => {
    const form = new FormData()
    form.set('kind', kind)
    form.set('file', file)
    return call<Profile>('/api/practice/document', { method: 'POST', body: form })
  },
  /** "Regenerate all questions" on the server (hosted only): start it, or read how far it has got. */
  regenerate: (model='') => call<RegenState>(`/api/practice/regenerate?model=${encodeURIComponent(model || coachModel())}`, { method: 'POST' }),
  regenState: () => call<RegenState>('/api/practice/regenerate'),
  /** Claude Code on the companion lays out the uploaded text now saved for this kind (hosted only; can take a minute or more). */
  layoutDocument: (kind: 'resume' | 'job_description' | 'context') =>
    call<Profile & { formatted_by?: string; chars_kept?: number }>('/api/practice/document/layout', jsonBody('POST', { kind, model: coachModel() })),
  questionModels:()=>call<{models:string[]}>('/api/practice/question-models'),
  generate: (sectionId: string, groupId: string, model='') =>
    call<{ questions: Question[]; written_by?: string; fallback_reason?: string }>(`/api/practice/generate/${sectionId}/${groupId}?model=${encodeURIComponent(model)}`, { method: 'POST' }),
  /** Speech to timed words, nothing stored. Called while you pause, so scoring can start the moment you have finished. */
  transcribe: (audio: Blob, signal?: AbortSignal) => {
    const form = new FormData()
    form.set('audio', audio, audio.type==='audio/wav'?'answer.wav':'answer.webm')
    return call<{ text: string; words: TimedWord[] }>('/api/practice/transcribe', { method: 'POST', body: form, signal })
  },
  /** Scores an answer from the words /transcribe already made, or from the recording when there are none. */
  attempt: (sectionId: string, groupId: string, questionId: string, audio: Blob, face: FaceSummary | null, words?: TimedWord[] | null) => {
    const form = new FormData()
    form.set('section_id', sectionId)
    form.set('group_id', groupId)
    form.set('question_id', questionId)
    form.set('face', face ? JSON.stringify(face) : '')
    if (words?.length) form.set('words', JSON.stringify(words))
    else form.set('audio', audio, audio.type==='audio/wav'?'answer.wav':'answer.webm')
    form.append('coach_model', coachModel())
    return call<AttemptResult>('/api/practice/attempt', { method: 'POST', body: form })
  },
  /** Scores a typed answer (the hosted address): the same coach, no voice and no delivery score. */
  /** The interviewer's follow-ups after an answer (hosted only): judges the last follow-up answer and asks the next. */
  followUp: (sectionId: string, groupId: string, questionId: string, answer: string, turns: FollowTurn[]) =>
    call<{ judged: { score: number; note: string } | null; next: string; total: number; written_by: string; writer?: string; fallback_reason?: string }>(
      '/api/practice/followup',
      jsonBody('POST', { section: sectionId, group: groupId, question: questionId, answer, turns, model: coachModel() }),
    ),
  attemptWritten: (sectionId: string, groupId: string, questionId: string, text: string) => {
    const form = new FormData()
    form.set('section_id', sectionId)
    form.set('group_id', groupId)
    form.set('question_id', questionId)
    form.set('face', '')
    form.set('written', text)
    form.append('coach_model', coachModel())
    return call<AttemptResult>('/api/practice/attempt', { method: 'POST', body: form })
  },
  say: (text: string) => call<{ ok: boolean; seconds: number }>('/api/practice/say', jsonBody('POST', { text })),
  models: () => call<ModelsInfo>(`/api/practice/models?model=${encodeURIComponent(coachModel())}`),
  /** How to approach this question and a model answer from your own profile. Hosted site only. */
  // `follow`: advice for a follow-up the interviewer asked, with the answer it digs into (user, 2026-12-13).
  advice: (sectionId: string, groupId: string, questionId: string, again = false, follow?: { followup: string; answer: string }) =>
    call<{ advice: string[]; ideal: string; map?: import('./AdviceVisual').AdviceMap; written_by: string; writer?: string; fallback_reason?: string }>('/api/practice/advice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: sectionId, group: groupId, question: questionId, model: coachModel(), again, ...(follow ?? {}) }),
    }),
  /** The capabilities the job description or notes say are assessed (the behavioural groups follow them). Hosted only. */
  capabilities: () => call<{ names: string[]; fresh: boolean }>(`/api/practice/capabilities?model=${encodeURIComponent(coachModel())}`, { method: 'POST' }),
  /** The advice already kept for this question, if any. */
  /** A follow-up question about the kept advice; the answer is kept with it. */
  adviceAsk: (sectionId: string, groupId: string, questionId: string, ask: string) =>
    call<FollowUp>('/api/practice/advice/ask', jsonBody('POST', { section: sectionId, group: groupId, question: questionId, ask, model: coachModel() })),
  keptAdvice: (sectionId: string, groupId: string, questionId: string) =>
    call<{ saved: boolean; advice?: string[]; ideal?: string; map?: import('./AdviceVisual').AdviceMap; written_by?: string; writer?: string; fallback_reason?: string; followups?: FollowUp[] }>(`/api/practice/advice?key=${encodeURIComponent(`${sectionId}/${groupId}/${questionId}`)}`),
  /** Who would write the customized questions right now (the site asks the companion). */
  writer: () => call<{ by: 'companion' | 'llama'; model: string }>(`/api/practice/writer?model=${encodeURIComponent(coachModel())}`),
}

export const key = (s: string, g: string, q: string) => `${s}/${g}/${q}`

/** A saved version of a resume or job description. */
export type SavedDocument = { id: number; kind: 'resume' | 'job_description'; name: string; text: string; updated_at: string }


/** The Claude Code model chosen in the companion box (shared with the interview's own choice), or '' for the companion's usual one. */
export const coachModel = () => {
  if (localStorage.getItem('midsentence_companion_off') === '1') return 'off' // disconnected on this device: the site does not ask the companion
  const saved = localStorage.getItem('ms.talk.model') ?? ''
  return saved.startsWith('code:') ? saved.slice(5) : ''
}
