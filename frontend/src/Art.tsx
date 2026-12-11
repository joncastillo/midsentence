// Painted pictures (Krea, cinematic scenes; scripts/paint_art.py) in frontend/public/art: one per section, group and
// question. HAVE (artList.json, written by that script) lists the files that exist; a place whose own picture is not painted yet shows the next id it is given
// (a question falls back to its group, then its section), or nothing.
import { useEffect, useState } from 'react'
import dark from './artDark.json'
import list from './artList.json'

const HAVE = new Set<string>(list as string[])
// The same pictures painted for the dark theme (art/dark/, same names); one not painted yet shows the light picture.
const DARK = new Set<string>(dark as string[])

// Until its own picture is painted, a newer place borrows a related one.
const STAND_IN: Record<string, string> = { custom_intro: 'elevator_pitch', custom_ask: 'custom_intro', g_ask_role_and_team: 'custom_intro', g_ask_company_and_next: 'custom_intro', custom_behavioral: 'behavioral', g_classics: 'g_core_pitch', g_reported_behavioral: 'behavioral', g_reported_technical: 'technical' }

export const hasArt = (...ids: string[]) => ids.some((id) => HAVE.has(id))

const pick = (ids: string[]) => ids.find((i) => HAVE.has(i)) ?? ids.map((i) => STAND_IN[i]).find((i) => i && HAVE.has(i))

/** True while the dark theme is on; follows the header's switch. */
export function useDark() {
  const [isDark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark')
  useEffect(() => {
    const root = document.documentElement
    const watch = new MutationObserver(() => setDark(root.dataset.theme === 'dark'))
    watch.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    return () => watch.disconnect()
  }, [])
  return isDark
}

const address = (id: string, isDark: boolean) => (isDark && DARK.has(id) ? `/art/dark/${id}.jpg` : `/art/${id}.jpg`)

/** The address of the first picture that exists, for the window's background; `pale` says a light picture stands in under the dark theme. */
export const artUrl = (ids: string[], isDark = false) => {
  const id = pick(ids)
  return id ? { url: address(id, isDark), pale: isDark && !DARK.has(id) } : null
}

export function Art({ ids, className }: { ids: string[]; className?: string }) {
  const isDark = useDark()
  const id = pick(ids)
  return id ? <img className={className ? `art ${className}` : 'art'} src={address(id, isDark)} alt="" loading="lazy" /> : null
}
