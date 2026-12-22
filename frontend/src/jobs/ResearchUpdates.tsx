import { isEmpty, UPDATE_KINDS, updatesTitle, type Updates } from './updates'

const day = (d: string) => {
  if (!d) return 'Date not shown'
  const month = d.length === 7
  return new Date(`${month ? d + '-01' : d.slice(0, 10)}T12:00:00`).toLocaleDateString('en-AU', { ...(month ? {} : { day: 'numeric' }), month: 'short', year: 'numeric' })
}
const site = (url: string) => {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return 'source' }
}

/** What a check for updates found (user, 2026-12-22): who was hired, offers and pay, rejections and what they said, new
 *  accounts and questions, to add to the research or leave out. */
export function ResearchUpdates({ found, by, busy, add, drop }: { found: Updates; by: string; busy: boolean; add: () => void; drop: () => void }) {
  const looked = !!found.coverage.length && (
    <details open={isEmpty(found) || !found.complete}>
      <summary>Where it looked</summary>
      <ul className="update-coverage">{found.coverage.map((c, i) => <li key={i}>{c}</li>)}</ul>
    </details>
  )
  if (isEmpty(found)) return (
    <section className="research-updates" aria-label="Updates">
      <p role="status"><strong>{found.complete ? 'Nothing new found' : 'The check did not finish'}</strong> since {day(found.since)}. {!found.complete && 'The next check covers the same time again.'}</p>
      {looked}
      <div className="controls"><button disabled={busy} onClick={drop}>Close</button></div>
    </section>
  )
  return (
    <section className="research-updates" aria-label="Updates">
      <div className="controls">
        <strong>{updatesTitle(found)} since {day(found.since)}</strong> <small className="muted">{by}</small>
        <button className="primary" disabled={busy} onClick={add}>Add to research</button>
        <button disabled={busy} onClick={drop}>Discard</button>
      </div>
      {!found.complete && <p className="muted small-text">One search did not finish. The next check covers the same time again.</p>}
      {UPDATE_KINDS.map(([kind, title]) => {
        const mine = found.items.filter((i) => i.kind === kind)
        return mine.length > 0 && (
          <div key={kind} className="update-group" data-kind={kind}>
            <h4>{title} <span className="chip-n">{mine.length}</span></h4>
            <ul>
              {mine.map((i, n) => (
                <li key={n}>
                  <p>{i.what}</p>
                  {i.comment && <blockquote>{i.comment}</blockquote>}
                  <small className="muted">{[day(i.date), i.role].filter(Boolean).join(', ')}, <a href={i.url} target="_blank" rel="noopener noreferrer">{site(i.url)}</a></small>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {found.questions.length > 0 && (
        <div className="update-group">
          <h4>New questions <span className="chip-n">{found.questions.length}</span></h4>
          <ul>
            {found.questions.map((q, n) => (
              <li key={n}><p>{q.text}</p><small className="muted">{[q.kind, q.where].filter(Boolean).join(', ')}{/^https?:/.test(q.url) && <>, <a href={q.url} target="_blank" rel="noopener noreferrer">{site(q.url)}</a></>}</small></li>
            ))}
          </ul>
        </div>
      )}
      {looked}
    </section>
  )
}
