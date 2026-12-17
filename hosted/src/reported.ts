// Questions candidates report being asked, taken out of a job's research (user, 2026-12-18: "extract as much leaked
// interview questions as it possibly can because they will be used in the bespoke questions"). The research runs to 35,000
// characters and more, and the question writer used to read only its first 9,000, which end before those questions start.
export type Reported = { kind: string; text: string; where: string; url: string }
export const REPORTED_MAX = 40 // a group's most
export const REPORTED_FREE = 10 // and with the free model, whose daily allowance is small

const BEHAVIOURAL = new Set(['behavioural', 'motivation'])
/** The @question lines (config/interview-research.txt). One broken over several lines, as text out of a PDF is, is joined again. */
export function reportedQuestions(research: string): Reported[] {
  const out: Reported[] = []
  const lines = research.split(/\r\n?|\n/).map((l) => l.trim())
  for (let i = 0; i < lines.length; i++) {
    if (!/^(?:[-*>]\s*)?@question\s*\|/i.test(lines[i])) continue
    let line = lines[i]
    while (line.split('|').length < 5 && i + 1 < lines.length && lines[i + 1] && !/^[@#>]|^[-*]\s/.test(lines[i + 1])) line += ' ' + lines[++i]
    const parts = line.split('|').slice(1).map((p) => p.trim())
    const kind = (parts[0] ?? '').toLowerCase()
    const text = (parts[1] ?? '').replace(/\s+/g, ' ').slice(0, 1200)
    if (text.length < 8 || out.some((q) => q.text.toLowerCase() === text.toLowerCase())) continue
    out.push({ kind: /^behav/.test(kind) ? 'behavioural' : kind || 'technical', text, where: (parts[2] ?? '').slice(0, 200), url: /https?:\/\/\S+/.exec(parts.slice(3).join(' '))?.[0] ?? '' })
  }
  return out
}

const GROUP: Record<string, (kind: string) => boolean> = {
  reported_behavioral: (k) => BEHAVIOURAL.has(k),
  reported_coding: (k) => k === 'coding',
  reported_design: (k) => k === 'design',
  reported_technical: (k) => !BEHAVIOURAL.has(k) && k !== 'coding' && k !== 'design',
}
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9+#]{2,}/g) ?? [])
const alike = (a: Set<string>, b: Set<string>) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n / (a.size + b.size - n || 1) }
const OTHER_ROLES = /\b(intern(?:ship)?|campus|graduate|front-?end|manager|data (?:scientist|engineer|analyst)|designer|qa|support|sales|marketing)\b/gi

/**
 * The ones that belong in a group, the most useful first: reported by several sources, for this job's title, lately, and as a
 * real question rather than a bare topic. A large employer's research holds hundreds, so near repeats go to the end.
 */
export function reportedFor(groupId: string, research: string, title = ''): Reported[] {
  const fits = GROUP[groupId]
  if (!fits) return []
  const job = words(title)
  const named = (where: string) => (where.match(OTHER_ROLES) ?? []).some((r) => ![...words(r)].every((w) => job.has(w)))
  const scored = reportedQuestions(research).filter((q) => fits(q.kind)).map((q) => {
    const sources = Number(/reported by (\d+) sources/.exec(q.where)?.[1] ?? 1)
    const year = Math.max(0, ...(q.where.match(/\b20\d\d\b/g) ?? []).map(Number))
    const score = Math.min(sources, 4) * 2 + [...words(q.where)].filter((w) => job.has(w)).length + (year >= 2024 ? 2 : year >= 2022 ? 1 : 0) -
      (/^topic only/i.test(q.text) ? 6 : 0) - (title && named(q.where) ? 3 : 0)
    return { q, score, set: words(q.text) }
  }).sort((a, b) => b.score - a.score)
  const first: typeof scored = [], repeats: typeof scored = []
  for (const s of scored) (first.some((f) => alike(f.set, s.set) >= 0.6) ? repeats : first).push(s)
  return [...first, ...repeats].map((s) => s.q)
}

/** The research without its @question lines, for work that has no use for them (letters, resumes), or with only those that fit. */
export function withoutQuestions(research: string, keep = 0): string {
  if (!/@question/i.test(research)) return research
  let room = keep, hidden = 0
  const lines = research.split('\n').filter((l) => {
    if (!/^\s*(?:[-*>]\s*)?@question\s*\|/i.test(l)) return true
    if ((room -= l.length + 1) >= 0) return true
    hidden++
    return false
  })
  return lines.join('\n') + (keep && hidden ? `\n[${hidden} more question lines are not shown here]` : '')
}

const START = /^(?:#+\s*)?(?:\d+[.)]\s*)?(?:(?:commonly |publicly )?(?:reported|leaked)\b.{0,40}\bquestions?\b.{0,30}|(?:interview )?questions (?:candidates|people) (?:report|were asked).{0,40})$/i
const END = /^(?:#\s+\S|(?:offers, rejections|practice plan|evidence ledger|sources and coverage|patterns across roles|pay and scope|format and likely interviewers|company and customers)\b)/i
/** The part of research without @question lines (made earlier, or elsewhere) that reports questions; '' when it has none. */
export function reportedSection(research: string): string {
  const lines = research.split(/\r\n?|\n/)
  const start = lines.findIndex((l) => START.test(l.trim()))
  if (start < 0) return ''
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => END.test(l.trim()) && !START.test(l.trim()))
  return rest.slice(0, end < 0 ? undefined : end).join('\n').trim()
}

/** What a model is given of the research: the reported questions first, then the report from its start, within `max`. */
export function researchExcerpt(research: string, max: number): string {
  if (research.length <= max) return research
  const found = reportedQuestions(research)
  const bank = (found.length ? found.map((q) => `- ${q.text}${q.where ? ` (${q.where})` : ''}`).join('\n') : reportedSection(research)).slice(0, Math.floor(max * 0.6))
  const rest = research.split(/\r\n?|\n/).filter((l) => !/^(?:[-*>]\s*)?@question\s*\|/i.test(l.trim())).join('\n')
  return (bank ? `Questions candidates report being asked:\n${bank}\n\nThe rest of the notes, from the start:\n` : '') + rest.slice(0, max - bank.length)
}
