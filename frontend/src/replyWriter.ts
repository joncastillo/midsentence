/** Older turns kept the source but never recorded which provider answered. */
export function replyWriter(turn: { by: string; writer?: string; why?: string }): string {
  if (turn.by === 'llama') return turn.why ? `Free Llama (${turn.why})` : 'Free Llama'
  return turn.writer || 'Writer not recorded'
}
