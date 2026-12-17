import type { Provider } from './writers'

type Step = { p: Provider; model: string }

export function jobSteps(available: Step[], selection: string): Step[] {
  if (!selection.startsWith('pick:')) return available
  const match = /^pick:(codex|claude_code|api_claude|api_openai):([\w.:-]{1,100})$/.exec(selection)
  if (!match) return []
  const provider = available.find(s => s.p === match[1])
  if (!provider) return []
  const model = match[2]
  if (provider.p === 'codex' && !/^codex(:[\w.-]+)?$/.test(model)) return []
  if (provider.p === 'claude_code' && !/^(sonnet|opus|fable|haiku|claude-[\w.-]+)$/.test(model)) return []
  return [{ p: provider.p, model }]
}
