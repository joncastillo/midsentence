// The OpenAI models the Interview chooser offers (user, 2026-12-14: new ones such as GPT-6.3 Luna did not show because the
// list was typed by hand). Pure: talk.ts asks OpenAI and hands the answer here.

/** 'gpt-6.3-luna' as 'GPT-6.3 Luna', 'gpt-6-luna' as 'GPT-6 Luna'; any other shape is capitalised word by word. */
export function openaiLabel(id: string): string {
  const [head, ...rest] = id.split('-')
  const version = rest[0] && /^\d/.test(rest[0]) ? rest.shift() : ''
  const words = rest.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  return `${head.toUpperCase()}${version ? `-${version}` : ''}${words ? ` ${words}` : ''}`
}

/**
 * The chat models in OpenAI's answer, newest first: GPT models with a version, not audio, speech, realtime, live, pictures,
 * embeddings, moderation, search, instruct, healthcare or dated snapshots. At most `limit`.
 */
export function chatModels(listed: { id: string; created?: number }[], limit = 12): { id: string; label: string }[] {
  return listed
    .filter((m) => /^gpt-\d/.test(m.id) && !/(audio|realtime|tts|transcribe|image|embedding|moderation|search|instruct|live|healthcare|\d{4}-\d\d-\d\d)/.test(m.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .slice(0, limit)
    .map((m) => ({ id: m.id, label: openaiLabel(m.id) }))
}
