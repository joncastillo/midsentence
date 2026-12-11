import { useEffect, useRef, useState } from 'react'
import { coachModel } from '../practice/practiceApi'

type Turn = { q: string; a: string; by: string; why?: string }

/**
 * Chat about this (user, 2026-12-12): a chat with the coach about one saved answer or interview, in the same
 * terminal-like box as the advice follow-ups. Claude Code on the companion answers, else the free Llama. The turns live
 * in this page only: Clear chat starts over, and leaving the answer or reloading forgets them.
 */
export function SavedChat({ kind, id }: { kind: 'answer' | 'interview'; id: number }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [ask, setAsk] = useState('')
  const [waiting, setWaiting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const run = useRef(0) // a reply that arrives after Clear chat is dropped
  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, waiting])
  const send = async () => {
    const q = ask.trim()
    if (!q || waiting) return
    const mine = run.current
    setAsk('')
    setError(null)
    setWaiting(q)
    try {
      const r = await fetch('/api/saved/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id, ask: q, history: turns.map(({ q, a }) => ({ q, a })), model: coachModel() }),
      })
      const d = (await r.json().catch(() => null)) as (Turn & { detail?: string }) | null
      if (!r.ok || !d) throw new Error(d?.detail ?? 'The coach did not answer. Ask again.')
      if (mine === run.current) setTurns((all) => [...all, d])
    } catch (e) {
      if (mine === run.current) {
        setError((e as Error).message)
        setAsk(q)
      }
    } finally {
      if (mine === run.current) setWaiting(null)
    }
  }
  const clear = () => {
    run.current++
    setTurns([])
    setWaiting(null)
    setError(null)
    setAsk('')
  }
  return (
    <section className="panel advice-chat saved-chat" aria-label="Chat about this">
      <div className="saved-chat-head">
        <h3>Chat about this</h3>
        <button className="link" onClick={clear} disabled={!turns.length && !waiting && !error}>
          Clear chat
        </button>
      </div>
      <div className="term" ref={log} role="log" aria-live="polite">
        {!turns.length && !waiting && (
          <p className="term-hint">
            # Ask about this {kind === 'answer' ? 'answer, its scores or the advice, e.g. "why did my structure score low?"' : 'interview or its review, e.g. "which answer hurt me most?"'}
          </p>
        )}
        {turns.map((t, i) => (
          <div key={i} className="term-turn">
            <p className="term-q">
              <span aria-hidden="true">&gt; </span>
              {t.q}
            </p>
            <p className="term-a">{t.a}</p>
            <p className="term-by"># {t.by === 'companion' ? 'Claude Code on the companion' : `the free Llama${t.why ? ` (not Claude Code: ${t.why})` : ''}`}</p>
          </div>
        ))}
        {waiting && (
          <div className="term-turn">
            <p className="term-q">
              <span aria-hidden="true">&gt; </span>
              {waiting}
            </p>
            <p className="term-by">
              <span className="spinner" aria-hidden="true" /> thinking...
            </p>
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <form
        className="term-input"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <span aria-hidden="true">&gt;</span>
        <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Type a question and press Enter" aria-label="Question about this" disabled={!!waiting} maxLength={2000} />
        <button type="submit" disabled={!ask.trim() || !!waiting}>
          Ask
        </button>
      </form>
    </section>
  )
}
