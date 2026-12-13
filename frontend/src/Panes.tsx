import { Marquee } from './Marquee'
import { useEffect, useState, type ReactNode } from 'react'

export type Pane = { id: string; label: string; count?: string; node: ReactNode }

/**
 * One part of a screen at a time, so the page itself never scrolls (user, 2026-12-11): a strip of tabs and the chosen
 * part underneath, which takes the room that is left and scrolls inside itself only when its own text is longer than that.
 * `side`: the tabs are a list down the left on a wide screen and a drop-down on a phone (for many parts).
 * `keep`: every part stays mounted (hidden), for parts that hold what the person typed.
 */
// `open`: a part to show, e.g. from a link elsewhere (the header's splat pill); each new `ask` number shows it again.
export function Panes({ items, side = false, keep = false, className = '', label, open, ask }: { items: (Pane | false | null | undefined)[]; side?: boolean; keep?: boolean; className?: string; label: string; open?: string; ask?: number }) {
  const shown = items.filter(Boolean) as Pane[]
  const [at, setAt] = useState(open ?? shown[0]?.id)
  useEffect(() => {
    if (open) setAt(open)
  }, [open, ask])
  const now = shown.find((i) => i.id === at) ?? shown[0]
  if (!now) return null
  return (
    <div className={`panes ${side ? 'side' : ''} ${className}`}>
      <div className="pane-tabs" role="tablist" aria-label={label}>
        {shown.map((i) => (
          <button key={i.id} role="tab" aria-selected={i.id === now.id} className={i.id === now.id ? 'pane-tab on' : 'pane-tab'} onClick={() => setAt(i.id)}>
            <Marquee>{i.label}</Marquee>
            {i.count && <small>{i.count}</small>}
          </button>
        ))}
      </div>
      {side && (
        <select className="pane-select" aria-label={label} value={now.id} onChange={(e) => setAt(e.target.value)}>
          {shown.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
              {i.count ? ` (${i.count})` : ''}
            </option>
          ))}
        </select>
      )}
      {keep ? (
        shown.map((i) => (
          <div key={i.id} className="pane-body" role="tabpanel" hidden={i.id !== now.id}>
            {i.node}
          </div>
        ))
      ) : (
        <div className="pane-body" role="tabpanel" key={now.id}>
          {now.node}
        </div>
      )}
    </div>
  )
}
