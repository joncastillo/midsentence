// Painted pictures (Krea, cinematic scenes; scripts/paint_art.py) in frontend/public/art: one per section, group and
// question. HAVE (artList.json, written by that script) lists the files that exist; a place whose own picture is not painted yet shows the next id it is given
// (a question falls back to its group, then its section), or nothing.
import list from './artList.json'

const HAVE = new Set<string>(list as string[])

export const hasArt = (...ids: string[]) => ids.some((id) => HAVE.has(id))

export function Art({ ids, className }: { ids: string[]; className?: string }) {
  const id = ids.find((i) => HAVE.has(i))
  return id ? <img className={className ? `art ${className}` : 'art'} src={`/art/${id}.jpg`} alt="" loading="lazy" /> : null
}
