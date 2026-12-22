/** What a check for updates found (backend/midsentence/jobsearch/updates.py). `complete` is false when a search did not finish. */
export type UpdateItem = { kind: 'hired' | 'offer' | 'rejected' | 'interview' | 'salary' | 'news'; date: string; what: string; comment: string; role: string; url: string }
export type Updates = {
  since: string; checked: string; complete: boolean; items: UpdateItem[]; seen: string[]; coverage: string[]
  questions: { kind: string; text: string; where: string; url: string }[]
}
export const UPDATE_KINDS: [UpdateItem['kind'], string][] = [
  ['hired', 'Hired'], ['offer', 'Offers'], ['rejected', 'Rejected'], ['interview', 'New interview accounts'], ['salary', 'Pay'], ['news', 'Company news'],
]
export const isEmpty = (u: Updates) => !u.items.length && !u.questions.length
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
export const updatesTitle = (u: Updates) => [u.items.length ? count(u.items.length, 'new report') : '', u.questions.length ? count(u.questions.length, 'new question') : ''].filter(Boolean).join(' and ')

const MOST = 200_000 // the site keeps no more of one job's research
/** The research with the updates in it: before the updates added earlier, else before its part on offers and rejections, else
 *  at the end. Not at the start, which is what letters and the coach read first. */
export function withUpdates(research: string, section: string): string {
  const lines = research.replace(/\r\n?/g, '\n').split('\n')
  const find = (re: RegExp) => lines.findIndex((l) => re.test(l.trim()))
  const earlier = find(/^#\s+Updates since\b/i)
  const offers = earlier >= 0 ? earlier : find(/^#\s+Offers, rejections/i)
  const at = offers >= 0 ? offers : lines.length
  const text = [lines.slice(0, at).join('\n').trimEnd(), section.trim(), lines.slice(at).join('\n').trimStart()].filter(Boolean).join('\n\n')
  if (text.length > MOST) throw new Error('The research has no room for more updates. Search interview reports again for a fresh report, or shorten it in the chat.')
  return text
}
