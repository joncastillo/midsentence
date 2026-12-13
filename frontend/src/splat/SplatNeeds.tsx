import { useEffect, useState } from 'react'
import { Icon } from '../Icons'
import { splatApi } from './splatApi'

// A pulsing pill in the header while Splat Studio waits for a person (user, 2026-12-13: "when splat is awaiting user
// intervention like that magenta cutouts, we must add a pulsing pill ... it disappears when user resolves the request").
// Splat Studio says each project's next step; the steps that need a person begin "Waiting for" (a description, a picture
// to pick, the cut-outs to check); "waiting for room on the graphics card" is the machine's own wait and is not shown.
// A tap opens Interviewer > Generate (Splat). Asked every 15 s while the page is shown, and at once after a change there.

const ASK_MS = 15000
let wanted = false
/** Interviewer > Generate (Splat) is asked for: InterviewerScreen takes it once when it shows. */
export const takeSplatWanted = () => {
  const w = wanted
  wanted = false
  return w
}
/** Something changed in the splat maker (approved, picked...): the pill asks again now. */
export const splatChanged = () => window.dispatchEvent(new Event('ms:splat-changed'))

const short = (says: string) =>
  /cut-outs/i.test(says) ? 'check the cut-outs' : /picture/i.test(says) ? 'pick a picture' : /description/i.test(says) ? 'describe the face' : 'waiting'

export function SplatNeeds({ open }: { open: () => void }) {
  const [need, setNeed] = useState<{ name: string; says: string }[]>([])
  useEffect(() => {
    let live = true
    const ask = () =>
      document.visibilityState === 'visible' &&
      void splatApi<{ projects?: { slug: string; name: string; says: string }[] }>('api/projects')
        .then((d) => live && setNeed((d.projects ?? []).filter((p) => p.says.startsWith('Waiting for')).map((p) => ({ name: p.name || p.slug, says: p.says }))))
        .catch(() => live && setNeed([]))
    ask()
    const t = setInterval(ask, ASK_MS)
    window.addEventListener('ms:splat-changed', ask)
    window.addEventListener('focus', ask)
    return () => {
      live = false
      clearInterval(t)
      window.removeEventListener('ms:splat-changed', ask)
      window.removeEventListener('focus', ask)
    }
  }, [])
  if (!need.length) return null
  const first = need[0]
  const text = `${first.name}: ${short(first.says)}`
  return (
    <button type="button" className="splat-needs" onClick={() => ((wanted = true), open(), window.dispatchEvent(new Event('ms:splat-open')))} title={need.map((n) => `${n.name}: ${n.says}`).join('\n')} aria-label={`Splat training waits: ${need.map((n) => `${n.name}, ${n.says}`).join('; ')}`}>
      <span className="splat-needs-dot" aria-hidden="true" />
      <Icon name="profile" />
      <span className="splat-needs-text">Splat: {short(first.says)}</span>
      {need.length > 1 && <span className="splat-needs-more">+{need.length - 1}</span>}
      <span className="visually-hidden">{text}</span>
    </button>
  )
}
