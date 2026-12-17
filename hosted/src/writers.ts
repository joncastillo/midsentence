/**
 * Who writes (user, 2026-12-13): a member's own order of four writers, dragged in the companion settings, each with the
 * model it uses: OpenAI Codex and Claude Code on the member's companion, then Claude and OpenAI through the member's own
 * API keys. The free Llama always comes last (the callers fall back to it). Stored in midsentence_settings as
 * `writers:<user id>`; the keys sealed (live.ts) as `apikey:claude:<user id>` and `apikey:openai:<user id>`, never logged
 * and never sent back to a page.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { Env } from './index'
import { sealRentalKey, unseal } from './live'

export type Provider = 'codex' | 'claude_code' | 'api_claude' | 'api_openai'
export const PROVIDERS: Provider[] = ['codex', 'claude_code', 'api_claude', 'api_openai']
export type Prefs = { order: Provider[]; off: Provider[]; model: Partial<Record<Provider, string>> }
export const LABEL: Record<Provider, string> = { codex: 'OpenAI Codex', claude_code: 'Claude Code', api_claude: 'Claude API', api_openai: 'OpenAI API' }
const DEFAULTS: Prefs = { order: [...PROVIDERS], off: [], model: {} }
export const API_DEFAULT: Partial<Record<Provider, string>> = { api_claude: 'claude-opus-5-5', api_openai: 'gpt-6.1-sol' }

const prefsKey = (userId: number) => `writers:${userId}`
const apiKeyName = (kind: 'claude' | 'openai', userId: number) => `apikey:${kind}:${userId}`

async function setting(env: Env, key: string): Promise<string | null> {
  return (await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null
}

/** A member's order, with anything missing or unknown put right (a provider added later joins at the end). */
export function cleanPrefs(raw: unknown): Prefs {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Prefs>
  const order = (Array.isArray(p.order) ? p.order : []).filter((x, i, a): x is Provider => PROVIDERS.includes(x as Provider) && a.indexOf(x) === i)
  const off = (Array.isArray(p.off) ? p.off : []).filter((x): x is Provider => PROVIDERS.includes(x as Provider))
  const model: Prefs['model'] = {}
  for (const k of PROVIDERS) {
    const m = (p.model as Record<string, unknown> | undefined)?.[k]
    if (typeof m === 'string' && /^[\w.:-]{1,80}$/.test(m)) model[k] = m
  }
  return { order: [...order, ...PROVIDERS.filter((x) => !order.includes(x))], off: [...new Set(off)], model }
}

export async function loadPrefs(env: Env, userId?: number): Promise<Prefs> {
  if (!userId) return { ...DEFAULTS, order: [...DEFAULTS.order] }
  const raw = await setting(env, prefsKey(userId))
  try {
    return cleanPrefs(raw ? JSON.parse(raw) : {})
  } catch {
    return cleanPrefs({})
  }
}

export async function savePrefs(env: Env, userId: number, prefs: Prefs): Promise<void> {
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(prefsKey(userId), JSON.stringify(prefs)).run()
}

export async function apiKey(env: Env, kind: 'claude' | 'openai', userId?: number): Promise<string | null> {
  if (!userId) return null
  const sealed = await setting(env, apiKeyName(kind, userId))
  return sealed ? unseal(env, sealed) : null
}

/** Keeps a member's key sealed, or forgets it when `key` is empty. */
export async function storeApiKey(env: Env, kind: 'claude' | 'openai', userId: number, key: string): Promise<void> {
  if (!key) {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(apiKeyName(kind, userId)).run()
    return
  }
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(apiKeyName(kind, userId), await sealRentalKey(env, key)).run()
}

export type ModelChoice = { id: string; label: string }

/** The models a key may use, asked of the service itself. Throws 'refused' when the key is not accepted. */
export async function listApiModels(kind: 'claude' | 'openai', key: string): Promise<ModelChoice[]> {
  if (kind === 'claude') {
    const client = new Anthropic({ apiKey: key, maxRetries: 0, timeout: 15_000 })
    try {
      const out: ModelChoice[] = []
      for await (const m of client.models.list({ limit: 100 })) out.push({ id: m.id, label: m.display_name || m.id })
      return out
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new Error('refused')
      throw e
    }
  }
  const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
  if (r.status === 401 || r.status === 403) throw new Error('refused')
  if (!r.ok) throw new Error(`OpenAI answered ${r.status}`)
  const d = (await r.json()) as { data?: { id: string; created?: number }[] }
  // Chat models only: no audio, speech, pictures, embeddings or moderation.
  return (d.data ?? [])
    .filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/(audio|realtime|tts|transcribe|image|embedding|moderation|search|instruct)/.test(m.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((m) => ({ id: m.id, label: m.id }))
}

/** One answer from Claude with the member's key. JSON is asked for in the instructions, as with the companion. */
export type Picture = { type: string; data: string } // a screenshot: media type and base64

export async function claudeAnswer(key: string, model: string, instructions: string, prompt: string, waitMs: number, picture?: Picture, exact = false): Promise<string> {
  const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: waitMs })
  const content = picture
    ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: picture.type as 'image/jpeg', data: picture.data } }, { type: 'text' as const, text: prompt }]
    : prompt
  const base = { model, max_tokens: 8000, system: instructions, messages: [{ role: 'user' as const, content }] }
  // The newest models can decline on a safety classifier; the service then answers with another model of its choosing.
  const fallback = !exact && /^claude-(fable-5|opus-5|sonnet-5-5)/.test(model)
  let r: Anthropic.Message
  try {
    r = (fallback
      ? await client.beta.messages.create({ ...base, output_config: { effort: 'low' }, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as never)
      : await client.messages.create({ ...base, ...(/^claude-(opus|sonnet|haiku)-5|fable/.test(model) ? { output_config: { effort: 'low' as const } } : {}) })) as Anthropic.Message
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('the Claude key was refused')
    if (e instanceof Anthropic.RateLimitError) throw new Error('Claude is rate-limited or out of credit')
    if (e instanceof Anthropic.APIError) throw new Error(`Claude answered ${e.status ?? 'with an error'}`)
    throw e
  }
  if (r.stop_reason === 'refusal') throw new Error('Claude declined')
  const text = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim()
  if (!text) throw new Error('Claude gave an empty answer')
  return text
}

/** One answer from OpenAI with the member's key (Responses API, nothing stored there). */
export async function openaiAnswer(key: string, model: string, instructions: string, prompt: string, waitMs: number, picture?: Picture): Promise<string> {
  const r = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      instructions,
      input: picture ? [{ role: 'user', content: [{ type: 'input_image', image_url: `data:${picture.type};base64,${picture.data}` }, { type: 'input_text', text: prompt }] }] : prompt,
      max_output_tokens: 8000,
      store: false,
    }),
    signal: AbortSignal.timeout(waitMs),
  })
  if (r.status === 401) throw new Error('the OpenAI key was refused')
  if (r.status === 429) throw new Error('OpenAI is rate-limited or out of credit')
  if (!r.ok) throw new Error(`OpenAI answered ${r.status}`)
  const d = (await r.json()) as { output_text?: string; output?: { type?: string; content?: { text?: string }[] }[] }
  const text = (d.output_text ?? (d.output ?? []).flatMap((o) => (o.type === 'message' ? (o.content ?? []).map((c) => c.text ?? '') : [])).join('')).trim()
  if (!text) throw new Error('OpenAI gave an empty answer')
  return text
}
