import { useEffect, useRef, useState } from 'react'
import { practiceApi, type FollowUp } from './practiceApi'

/**
 * Follow-up questions about the advice, in a terminal-like box (user, 2026-12-12). Claude Code on the companion answers,
 * else the free Llama; every turn is kept with the advice on the site.
 */
export function AdviceChat({ sectionId, groupId, questionId, initial }: { sectionId: string; groupId: string; questionId: string; initial: FollowUp[] }) {
  const [turns, setTurns] = useState<FollowUp[]>(initial)
  const [ask, setAsk] = useState('')
  const [waiting, setWaiting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => setTurns(initial), [initial])
  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, waiting])
  const send = async () => {
    const q = ask.trim()
    if (!q || waiting) return
    setAsk('')
    setError(null)
    setWaiting(q)
    try {
      const t = await practiceApi.adviceAsk(sectionId, groupId, questionId, q)
      setTurns((all) => [...all, t])
    } catch (e) {
      setError((e as Error).message)
      setAsk(q)
    } finally {
      setWaiting(null)
    }
  }
  return (
    <section className="advice-chat" aria-label="Ask the coach about this advice">
      <h3>Ask a follow-up</h3>
      <div className="term" ref={log} role="log" aria-live="polite">
        {!turns.length && !waiting && <p className="term-hint"># Ask anything about this question or the advice, e.g. "make the model answer shorter" or "what if they ask about [x]?"</p>}
        {turns.map((t, i) => (
          <div key={i} className="term-turn">
            <p className="term-q">
              <span aria-hidden="true">&gt; </span>
              {t.q}
            </p>
            <p className="term-a">{t.a}</p>
            <p className="term-by">
              # {t.by === 'companion' ? 'Claude Code on the companion' : `the free Llama${t.why ? ` (not Claude Code: ${t.why})` : ''}`}
            </p>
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
        <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Type a question and press Enter" aria-label="Follow-up question" disabled={!!waiting} maxLength={2000} />
        <button type="submit" disabled={!ask.trim() || !!waiting}>
          Ask
        </button>
      </form>
    </section>
  )
}
