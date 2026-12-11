// Painted pictures (Krea, cinematic scenes; scripts/paint_art.py) in frontend/public/art: one per section, group and
// question. HAVE (artList.json, written by that script) lists the files that exist; a place whose own picture is not painted yet shows the next id it is given
// (a question falls back to its group, then its section), or nothing.
import list from './artList.json'

const HAVE = new Set<string>(list as string[])

// Until its own picture is painted, a newer place borrows a related one.
const STAND_IN: Record<string, string> = { custom_intro: 'elevator_pitch', custom_ask: 'custom_intro', g_ask_role_and_team: 'custom_intro', g_ask_company_and_next: 'custom_intro', custom_behavioral: 'behavioral', g_classics: 'g_core_pitch', g_reported_behavioral: 'behavioral', g_reported_technical: 'technical' }

export const hasArt = (...ids: string[]) => ids.some((id) => HAVE.has(id))

const pick = (ids: string[]) => ids.find((i) => HAVE.has(i)) ?? ids.map((i) => STAND_IN[i]).find((i) => i && HAVE.has(i))

/** The address of the first picture that exists, for the window's background. */
export const artUrl = (ids: string[]) => {
  const id = pick(ids)
  return id ? `/art/${id}.jpg` : null
}

export function Art({ ids, className }: { ids: string[]; className?: string }) {
  const id = pick(ids)
  return id ? <img className={className ? `art ${className}` : 'art'} src={`/art/${id}.jpg`} alt="" loading="lazy" /> : null
}
