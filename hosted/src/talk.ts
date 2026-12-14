// The turn-based interview: the candidate's words in, the interviewer's next line out, from the language model the
// person picked. No GPU involved. Cloudflare's model is free inside the daily allowance; Claude and OpenAI are billed to
// the owner's API keys, so those are capped per day.
import Anthropic from '@anthropic-ai/sdk'
import { COACH_MODEL } from './coach'
import type { Env } from './index'
import { chatModels } from './openaimodels'

export type Turn = { role: 'candidate' | 'interviewer'; text: string }
type Provider = 'cloudflare' | 'anthropic' | 'openai'
type Model = { id: string; label: string; provider: Provider }

export const TALK_MODELS: Model[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic' },
  // OpenAI's are asked of OpenAI (openaiModels below); these two are what is offered when it cannot be asked.
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', provider: 'openai' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', provider: 'openai' },
  { id: 'llama', label: 'Llama 3.3 70B (free)', provider: 'cloudflare' },
]

let openaiSeen: { at: number; models: Model[]; failed: boolean } | null = null
const OPENAI_LIST_S = 600 // asked at most every ten minutes by one running copy of the Worker
const OPENAI_FAILED_S = 60 // after a failure, the fixed list is used for a minute before asking again

/**
 * The chat models OpenAI offers the site's key now (user, 2026-12-14: new ones such as GPT-6.3 Luna did not show), newest
 * first, as the list a person picks from. Not audio, speech, realtime, pictures, embeddings, search or dated snapshots.
 * When OpenAI cannot be asked, or lists none, the two fixed ones stand in.
 */
export async function openaiModels(env: Env): Promise<Model[]> {
  const fixed = TALK_MODELS.filter((m) => m.provider === 'openai')
  if (!env.OPENAI_API_KEY) return fixed
  const now = Date.now() / 1000
  if (openaiSeen && now - openaiSeen.at < (openaiSeen.failed ? OPENAI_FAILED_S : OPENAI_LIST_S)) return openaiSeen.models
  let models = fixed
  let failed = true
  try {
    const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, signal: AbortSignal.timeout(8_000) })
    if (r.ok) {
      const d = (await r.json()) as { data?: { id: string; created?: number }[] }
      const found = chatModels(d.data ?? []).map((m): Model => ({ ...m, provider: 'openai' }))
      if (found.length) (models = found), (failed = false)
    } else console.error('openai models', r.status)
  } catch (e) {
    console.error('openai models', (e as Error).message)
  }
  openaiSeen = { at: now, models, failed }
  return models
}

/** Every model a person may pick: Claude, then OpenAI's as listed now, then the free Llama. */
async function allModels(env: Env): Promise<Model[]> {
  return [...TALK_MODELS.filter((m) => m.provider === 'anthropic'), ...(await openaiModels(env)), ...TALK_MODELS.filter((m) => m.provider === 'cloudflare')]
}
/** Replies a day, all members together, from the models that cost money. */
export const DAILY_PAID_REPLIES = 400
const MAX_TURNS = 80
const MAX_TURN_CHARS = 4000
const FIRST = '(The candidate has just joined the call. Greet them in one sentence and ask your first question.)'

const hasKey = (env: Env, p: Provider) => p === 'cloudflare' || !!(p === 'anthropic' ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY)

export async function modelList(env: Env) {
  const models = (await allModels(env)).map((m) => ({ id: m.id, label: m.label, provider: m.provider, available: hasKey(env, m.provider) }))
  // Her lines come from the companion when it offers a model (the page decides that), else from the free Llama. The paid
  // models are there to be chosen, never the default.
  return { models, default: 'llama' }
}

export function parseTurns(raw: unknown): Turn[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_TURNS) return null
  const out: Turn[] = []
  for (const t of raw as { role?: unknown; text?: unknown }[]) {
    if ((t?.role !== 'candidate' && t?.role !== 'interviewer') || typeof t.text !== 'string' || !t.text.trim()) return null
    out.push({ role: t.role, text: t.text.slice(0, MAX_TURN_CHARS) })
  }
  return out
}

/** The conversation as alternating user/assistant messages starting with the user, which every provider accepts. */
function messages(turns: Turn[]): { role: 'user' | 'assistant'; content: string }[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = []
  for (const t of turns) {
    const role = t.role === 'candidate' ? 'user' : 'assistant'
    const last = out[out.length - 1]
    if (last?.role === role) last.content += '\n' + t.text
    else out.push({ role, content: t.text })
  }
  if (out[0]?.role !== 'user') out.unshift({ role: 'user', content: FIRST })
  if (out[out.length - 1].role !== 'user') out.push({ role: 'user', content: '(The candidate is silent. Go on.)' })
  return out
}

export class TalkError extends Error {}

async function claude(env: Env, model: string, system: string, turns: Turn[]): Promise<string> {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 60_000 })
  const base = { model, max_tokens: 4000, system, messages: messages(turns), output_config: { effort: 'low' as const } }
  let r
  try {
    // A safety classifier can decline a request on the larger models; the service then answers with another model.
    r =
      model === 'claude-haiku-5-5'
        ? await client.messages.create(base)
        : await client.beta.messages.create({ ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as never)
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new TalkError('The Claude key was refused. Check ANTHROPIC_API_KEY on the site.')
    if (e instanceof Anthropic.RateLimitError) throw new TalkError('Claude is rate-limited right now. Try again in a moment, or pick another model.')
    if (e instanceof Anthropic.APIError) throw new TalkError(`Claude answered with an error (${e.status ?? 'no status'}). Pick another model or try again.`)
    throw e
  }
  const msg = r as Anthropic.Message
  if (msg.stop_reason === 'refusal') throw new TalkError('Claude declined to answer that. Pick another model or rephrase.')
  return msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim()
}

async function openai(env: Env, model: string, system: string, turns: Turn[]): Promise<string> {
  const r = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, instructions: system, input: messages(turns), max_output_tokens: 4000, store: false }),
    signal: AbortSignal.timeout(60_000),
  })
  if (r.status === 401) throw new TalkError('The OpenAI key was refused. Check OPENAI_API_KEY on the site.')
  if (r.status === 429) throw new TalkError('OpenAI is rate-limited or out of credit right now. Pick another model.')
  if (!r.ok) {
    console.error('openai', r.status, (await r.text()).slice(0, 300))
    throw new TalkError(`OpenAI answered with an error (${r.status}). Pick another model or try again.`)
  }
  const d = (await r.json()) as { output_text?: string; output?: { type?: string; content?: { type?: string; text?: string }[] }[] }
  const text = d.output_text ?? (d.output ?? []).flatMap((o) => (o.type === 'message' ? (o.content ?? []).map((c) => c.text ?? '') : [])).join('')
  return text.trim()
}

async function llama(env: Env, system: string, turns: Turn[], maxTokens: number): Promise<{ text: string; neurons: number }> {
  const out = (await (env.AI as unknown as { run: (m: string, i: unknown) => Promise<unknown> }).run(COACH_MODEL, {
    messages: [{ role: 'system', content: system }, ...messages(turns)],
    max_tokens: maxTokens,
    temperature: 0.6,
  })) as { response?: string; choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }
  const text = (out.choices?.[0]?.message?.content ?? out.response ?? '').trim()
  // Cloudflare's price list for this model: about 26,668 neurons per million tokens in, 204,805 per million out.
  const neurons = ((out.usage?.prompt_tokens ?? 1500) * 26668 + (out.usage?.completion_tokens ?? 80) * 204805) / 1e6
  return { text, neurons }
}

/** Her next line. `neurons` is what the free allowance was charged; `paid` says an API key was billed. */
export async function reply(env: Env, modelId: string, system: string, turns: Turn[], maxTokens = 300): Promise<{ text: string; neurons: number; paid: boolean }> {
  const m = (await allModels(env)).find((x) => x.id === modelId)
  if (!m || !hasKey(env, m.provider)) throw new TalkError('That model is not available here. Pick another.')
  const t0 = Date.now()
  let text: string
  let neurons = 0
  if (m.provider === 'anthropic') text = await claude(env, m.id, system, turns)
  else if (m.provider === 'openai') text = await openai(env, m.id, system, turns)
  else ({ text, neurons } = await llama(env, system, turns, maxTokens))
  console.log('talk', m.id, Date.now() - t0, 'ms', text.length, 'chars')
  if (!text) throw new TalkError('The model gave an empty answer. Try again.')
  return { text, neurons, paid: m.provider !== 'cloudflare' }
}
