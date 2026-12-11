import { useLayoutEffect, useRef, type ReactNode } from 'react'

/**
 * Text that does not fit its row (cut by an ellipsis or a line clamp) slides slowly to its end and back, so all of it can
 * be read (user, 2026-12-12). Text that fits stays still, and so does all of it when the device asks for less motion.
 * Measured when the text changes and when the window is resized, never from its own changes.
 */
export function Marquee({ className = '', children }: { className?: string; children: ReactNode }) {
  const outer = useRef<HTMLSpanElement>(null)
  const inner = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = outer.current
    const text = inner.current
    if (!el || !text) return
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      el.classList.remove('marquee-on')
      el.style.removeProperty('--shift')
      const cut = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
      if (!cut || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      el.classList.add('marquee-on')
      frame = requestAnimationFrame(() => {
        const shift = text.scrollWidth - el.clientWidth
        if (shift <= 2) return el.classList.remove('marquee-on')
        el.style.setProperty('--shift', `${-shift - 8}px`)
        el.style.setProperty('--marquee-s', `${Math.max(6, shift / 45 + 3)}s`) // about 45 px a second, with pauses
      })
    }
    measure()
    let last = innerWidth
    const resized = () => innerWidth !== last && ((last = innerWidth), measure())
    addEventListener('resize', resized)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('resize', resized)
    }
  }, [children])
  return (
    <span ref={outer} className={`marquee ${className}`}>
      <span ref={inner} className="marquee-text">
        {children}
      </span>
    </span>
  )
}
