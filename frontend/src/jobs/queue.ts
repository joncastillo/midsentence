import type { Company, Settings } from './jobsApi.ts'

const DAY = 86400000
/** An employer no scan can read yet: neither a job feed nor a careers page, and not searched for in the last 30 days. */
export const needsLookup = (c: Company, now = Date.now()) => !c.ignored && !c.ats && !c.careers_url && (!c.site_checked || now - (Date.parse(c.site_checked) || 0) > 30 * DAY)
/** Scanned for eight weeks, at least four times, and never a role past the title and place rules in that time (user,
 * 2026-12-19: "flag the company for potential removal from our list"). Flagged, it is read every 90 days, not every few. */
export const WATCH_DAYS = 56, WATCH_SCANS = 4, REST_DAYS = 90
export const flagged = (c: Company, now = Date.now()) => {
  const since = new Date(now - WATCH_DAYS * DAY).toISOString().slice(0, 10)
  return !!c.first_scanned && c.first_scanned <= since && (c.scans ?? 0) >= WATCH_SCANS && (!c.last_role || c.last_role < since)
}
export function scanQueue(companies: Company[], settings: Settings, lastBoard: number, read: Record<string, string>, now: number) {
  const s = settings.sources
  const boards = [
    s.seek && 'SEEK', s.linkedin && 'LinkedIn', s.glassdoor && settings.my_chrome && 'Glassdoor',
    s.iworkfornsw && 'I Work for NSW', s.apsjobs && 'APSJobs',
  ].filter(Boolean)
  const boardDue = lastBoard ? lastBoard + (settings.reread_days ?? 3) * DAY : 0
  const boardPending = boards.length > 0 && boardDue <= now
  let slots = (settings.pause_items ?? 12) || Infinity
  if (boardPending) slots -= boards.reduce<number>((n, b) => n + (b === 'APSJobs' || b === 'I Work for NSW' ? 1 : Math.min(settings.keywords.length || 6, 10)), 0)
  let places = (settings.companies_per_scan ?? 150) || Infinity
  const rows = companies.map(c => {
    const feed = !!(c.ats && c.ats_slug)
    const method = feed ? c.ats : c.careers_url ? (c.site_how ? 'Saved search' : 'Careers page') : ''
    const last = Math.max(Date.parse(c.last_checked) || 0, Date.parse(read['site:' + c.slug]) || 0)
    const due = last ? last + (flagged(c, now) ? REST_DAYS : settings.employer_days ?? 3) * DAY : 0
    const state = c.ignored ? 'Ignored' : !method ? 'Needs lookup' : !(feed ? s.feeds : s.sites) ? 'Off' : due > now ? 'Waiting' : 'Pending'
    return { c, method, feed, last, due, state: String(state) }
  }).sort((a,b) => a.last - b.last || a.c.name.localeCompare(b.c.name))
  for (const row of rows) {
    if (row.state !== 'Pending') continue
    if (places <= 0 || (!row.feed && slots <= 0)) row.state = 'Queued'
    else {
      places--
      if (!row.feed) slots--
    }
  }
  return { rows, boards, boardDue, boardPending, pending: rows.filter(r => r.state === 'Pending').map(r => r.c.slug) }
}
