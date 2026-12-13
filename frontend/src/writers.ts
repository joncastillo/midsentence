import { useEffect, useState } from 'react'

/**
 * Who writes (user, 2026-12-13): the member's writers in their order, kept on the site (`/api/writers`), shared by the
 * companion settings (dragged order, model per writer, API keys) and each pill's "Writes with".
 */
export type Provider = 'codex' | 'claude_code' | 'api_claude' | 'api_openai'
export type ModelChoice = { id: string; label: string }
export type ProviderState = { ready: boolean; models: ModelChoice[]; default?: string; why?: string }
export type Writers = {
  order: Provider[]
  off: Provider[]
  model: Partial<Record<Provider, string>>
  providers: Record<Provider, ProviderState>
  keys: { claude: boolean; openai: boolean }
}

export const LABEL: Record<Provider, string> = { codex: 'OpenAI Codex', claude_code: 'Claude Code', api_claude: 'Claude API', api_openai: 'OpenAI API' }
export const BLURB: Record<Provider, string> = {
  codex: 'Codex on the companion, signed in with a ChatGPT account',
  claude_code: 'Claude Code on the companion, signed in with a Claude account',
  api_claude: 'Anthropic with an API key (billed per use to that key)',
  api_openai: 'OpenAI with an API key (billed per use to that key)',
}

let current: Writers | null = null
let loading: Promise<void> | null = null
const listeners = new Set<(w: Writers | null) => void>()
const tell = () => listeners.forEach((f) => f(current))

export function refreshWriters(): Promise<void> {
  loading ??= fetch('/api/writers', { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<Writers>) : null))
    .then((w) => {
      current = w
      tell()
    })
    .catch(() => {})
    .finally(() => (loading = null))
  return loading
}

export function useWriters(): Writers | null {
  const [w, setW] = useState(current)
  useEffect(() => {
    listeners.add(setW)
    if (!current) void refreshWriters()
    return () => void listeners.delete(setW)
  }, [])
  return w
}

/** The model a writer uses: the member's choice, else its own default. */
export const modelOf = (w: Writers, p: Provider) => w.model[p] || w.providers[p].default || ''

export const modelLabel = (w: Writers, p: Provider) => {
  const id = modelOf(w, p)
  return w.providers[p].models.find((m) => m.id === id)?.label ?? (id ? id : 'its default')
}

/** The first writer in the order that would answer now; null when only the free Llama would. */
export const firstReady = (w: Writers): Provider | null => w.order.find((p) => !w.off.includes(p) && w.providers[p].ready) ?? null

export async function saveWriters(next: Pick<Writers, 'order' | 'off' | 'model'>): Promise<void> {
  if (current) {
    current = { ...current, ...next }
    tell()
  }
  // The interview's own chooser and older paths read this: keep it in step with Claude Code's model.
  if (next.model.claude_code) localStorage.setItem('ms.talk.model', `code:${next.model.claude_code}`)
  await fetch('/api/writers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order: next.order, off: next.off, model: next.model }) })
}

/** Stores (or with '' forgets) an API key; the site checks it with the service first. Returns an error to show, or null. */
export async function saveApiKey(kind: 'claude' | 'openai', key: string): Promise<string | null> {
  const r = await fetch('/api/writers/key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, key }) })
  if (!r.ok) return ((await r.json().catch(() => ({}))) as { detail?: string }).detail ?? 'The key was not saved.'
  await refreshWriters()
  return null
}
