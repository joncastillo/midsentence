import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Kept on the page for `ms` after `open` turns false, so it can fade out; `shown` turns true a frame after it is added,
 * so it can fade in (user, 2026-12-13: dialogs cross-fade, opening and closing).
 */
export function usePresence(open: boolean, ms = 240): { mounted: boolean; shown: boolean } {
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      let second = 0
      const first = requestAnimationFrame(() => (second = requestAnimationFrame(() => setShown(true))))
      return () => (cancelAnimationFrame(first), cancelAnimationFrame(second))
    }
    setShown(false)
    const t = setTimeout(() => setMounted(false), ms)
    return () => clearTimeout(t)
  }, [open, ms])
  return { mounted, shown }
}

/**
 * A dialog over the page. Drawn on the page itself, not where it is written (user, 2026-12-13: on an iPhone the advice
 * ran past its card and would not scroll: the swiped question panels held it, `position: fixed` and all). A tap on the
 * shade around it calls `onClose`.
 */
export function Modal({
  open,
  onClose,
  className = '',
  label,
  labelledBy,
  children,
}: {
  open: boolean
  onClose?: () => void
  className?: string
  label?: string
  labelledBy?: string
  children: ReactNode
}) {
  const { mounted, shown } = usePresence(open)
  useEffect(() => {
    if (!open || !onClose) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [open, onClose])
  if (!mounted) return null
  return createPortal(
    <div
      className={`modal fades ${shown ? 'is-shown' : ''} ${className}`}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      aria-labelledby={labelledBy}
      onClick={(e) => onClose && e.target === e.currentTarget && onClose()}
    >
      {children}
    </div>,
    document.body,
  )
}
