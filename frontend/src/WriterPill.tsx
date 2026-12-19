/**
 * Who wrote it, as a pill coloured by model (user, 2026-12-13: Llama dark red): "Llama", "Claude Code (Opus)", "Codex (gpt-5)".
 * `by` is the server's writer label ("Claude Code (opus)", "OpenAI Codex (...)", "Claude API (...)") or 'llama'.
 */
export function WriterPill({ by, verb = 'by' }: { by: string; verb?: string }) {
  const low = by.toLowerCase()
  const tone = low === 'llama' || low.startsWith('ollama') ? 'llama' : /codex/.test(low) ? 'codex' : /openai/.test(low) ? 'openai' : (['opus', 'sonnet', 'haiku', 'fable'].find((m) => low.includes(m)) ?? 'claude')
  const name = low === 'llama' ? 'Llama' : by.replace(/\(([a-z])/, (_, c: string) => `(${c.toUpperCase()}`)
  return <span className={`writer-pill by-${tone}`}>{verb} {name}</span>
}
