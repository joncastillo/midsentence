import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePresence } from './Modal'
import { Icon } from './Icons'

/**
 * An (i) that explains something (user, 2026-12-13: long notes in the settings moved behind these). Hover shows it where
 * there is a mouse, a tap shows or hides it anywhere. Drawn on the page itself (a portal, fixed) so a scrolling panel
 * does not cut it off; it stays inside the window.
 */
export function InfoTip({ label, children, wide, size, dot }: { label: string; children: ReactNode; wide?: boolean; size?: 'guide'; dot?: boolean }) {
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  const [at, setAt] = useState<{ top: number; left: number; width: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  // Leaving the (i) for its popup crosses a small gap: hiding waits a moment so the popup can be reached.
  const timer = useRef(0)
  const enter = () => (clearTimeout(timer.current), setHover(true))
  const leave = () => (clearTimeout(timer.current), (timer.current = window.setTimeout(() => setHover(false), 180)))
  const shown = open || hover
  const fade = usePresence(shown, 180) // kept a moment after closing, to fade out

  useLayoutEffect(() => {
    if (!shown || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const vw = window.innerWidth
    const width = Math.min(size === 'guide' ? 520 : wide ? 380 : 300, vw - 16)
    const left = Math.max(8, Math.min(r.left + r.width / 2 - width / 2, vw - width - 8))
    setAt({ top: r.bottom + 6, left, width })
  }, [shown, wide, size])

  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      const t = e.target as Node
      if (!btn.current?.contains(t) && !pop.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', esc)
    return () => (document.removeEventListener('pointerdown', away, true), document.removeEventListener('keydown', esc))
  }, [open])

  // A popup that would run past the foot of the window opens above its (i) instead.
  useLayoutEffect(() => {
    if (!shown || !pop.current || !btn.current || !at) return
    const h = pop.current.offsetHeight
    const r = btn.current.getBoundingClientRect()
    if (at.top + h > window.innerHeight - 8 && r.top - h - 6 > 8) setAt({ ...at, top: r.top - h - 6 })
  }, [shown, at])

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`${dot ? 'info-dot' : 'info-tip'}${open ? ' on' : ''}`} // dot: the round 'i' beside 'Your question'
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => (e.stopPropagation(), e.preventDefault(), setOpen((o) => !o))}
        onPointerEnter={(e) => e.pointerType === 'mouse' && enter()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && leave()}
      >
        {dot ? 'i' : <Icon name="info" />}
      </button>
      {fade.mounted &&
        at &&
        createPortal(
          <div ref={pop} className={`info-pop pop-fades${fade.shown && shown ? ' is-shown' : ''}${size ? ` ${size}` : ''}`} role="tooltip" style={{ top: at.top, left: at.left, width: at.width }} onPointerEnter={(e) => e.pointerType === 'mouse' && enter()} onPointerLeave={(e) => e.pointerType === 'mouse' && leave()}>
            {children}
          </div>,
          document.body,
        )}
    </>
  )
}
