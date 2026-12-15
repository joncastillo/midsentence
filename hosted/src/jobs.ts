// Job search (user, 2026-12-15): each member's tracked companies, the roles their scans found and the jobs they applied
// to. Tables midsentence_companies, midsentence_jobs, midsentence_applications (migrations/jobs_2026-12-15.sql).
// Every query here filters on the member's own user_id: no member sees or changes another member's rows.
// The scanning itself runs on the member's companion (code first, a model only for the fit score of roles that pass the
// rules); it sends what it found through POST /api/jobs/batch and /api/jobs/companies/batch, as the member.
import type { Env } from './index'

export const KEEP_DAYS = 14 // a scanned role leaves the list this many days after it was posted (or found, when undated)
const MAX_BATCH_JOBS = 200
const MAX_BATCH_COMPANIES = 500
const MAX_APPLICATIONS = 500
const JOB_STATUSES = ['new', 'interested', 'applied', 'not_interested'] as const
const APP_STATUSES = ['applied', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const

/** The application the member practises for now (0: none, their earlier single job description). Bespoke Questions,
 *  attempts and advice belong to it (user, 2026-12-15: each applied job has its own Bespoke and Progress). */
export const activeApp = async (env: Env, userId: number): Promise<number> =>
  Number((await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(`activeapp:${userId}`).first<{ value: string }>().catch(() => null))?.value ?? 0) || 0
/** Advice is kept per application: the same question for two jobs gets its own advice. */
export const adviceKey = (app: number, key: string) => (app ? `${app}@${key}` : key)

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } })
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '')
const httpUrl = (v: unknown) => { const s = str(v, 2000); return /^https?:\/\//i.test(s) ? s : '' }

/** The role's address without tracking parameters, case or a trailing slash, so the same role found twice is kept once.
 *  A role with no address is keyed by company and title. */
export function jobKey(url: string, company: string, title: string): string {
  if (url) {
    try {
      const u = new URL(url)
      for (const p of [...u.searchParams.keys()]) if (/^(utm_|ref|refid|trackingid|source|src|gh_src|lever-|ebp)/i.test(p)) u.searchParams.delete(p)
      return `${u.host.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase()
    } catch { /* not an address: fall through */ }
  }
  return `${company.trim()}|${title.trim()}`.toLowerCase().replace(/\s+/g, ' ')
}

export const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)

export type JobIn = {
  key: string; company: string; company_slug: string; title: string; location: string; work_mode: string; employment_type: string
  salary: string; url: string; source: string; posted: string; direct: number; found: string; pre_score: number | null
  fit: number | null; fit_reason: string; description: string
}

/** A role as the scanner sent it, checked and trimmed; null when it lacks a company or a title. */
export function cleanJob(raw: unknown, today: string): JobIn | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const company = str(r.company, 200), title = str(r.title, 300)
  if (!company || !title) return null
  const url = isSearchLink(httpUrl(r.url)) ? '' : httpUrl(r.url)
  const fit = typeof r.fit === 'number' && Number.isFinite(r.fit) ? Math.max(0, Math.min(100, Math.round(r.fit))) : null
  const pre = typeof r.pre_score === 'number' && Number.isFinite(r.pre_score) ? r.pre_score : null
  const mode = str(r.work_mode ?? r.workMode, 20).toLowerCase()
  const type = str(r.employment_type ?? r.employmentType, 20).toLowerCase()
  return {
    key: jobKey(url, company, title), company, company_slug: str(r.company_slug ?? r.companyId, 80) || slugOf(company), title,
    location: str(r.location, 200), work_mode: ['hybrid', 'onsite', 'remote'].includes(mode) ? mode : '',
    employment_type: type === 'contract' ? 'contract' : 'perm', salary: str(r.salary, 120), url, source: str(r.source, 120),
    posted: day(r.posted), direct: r.direct ? 1 : 0, found: day(r.found) || today, pre_score: pre, fit,
    fit_reason: str(r.fit_reason ?? r.fitReason, 1000), description: str(r.description, 2500),
  }
}

/** True when the role is older than `days`: by its posting date, or by the day it was found when the site gave none. */
export function isStale(job: { posted: string; found: string }, today: string, days = KEEP_DAYS): boolean {
  const from = job.posted || job.found
  if (!from) return false
  return (Date.parse(today) - Date.parse(from)) / 864e5 > days
}

export type CompanyIn = {
  slug: string; name: string; sector: string; size: string; sydney: number; remote: number; careers_url: string; ats: string
  ats_slug: string; site_how: string; last_checked: string; site_checked: string; added_on: string; notes: string
}

/** A company as sent, checked and trimmed; null without a name. Accepts the Job Hunt page's field names too (atsSlug...). */
export function cleanCompany(raw: unknown, today: string): CompanyIn | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const name = str(r.name, 200)
  if (!name) return null
  const ats = str(r.ats, 30).toLowerCase()
  return {
    slug: slugOf(str(r.slug ?? r._id ?? r.id, 80) || name), name, sector: str(r.sector, 80),
    size: ['Startup', 'Scale-up', 'Enterprise'].includes(str(r.size, 20)) ? str(r.size, 20) : '',
    sydney: r.sydney ? 1 : 0, remote: r.remote ? 1 : 0, careers_url: httpUrl(r.careers_url ?? r.careersUrl),
    ats: ['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday'].includes(ats) ? ats : '',
    ats_slug: str(r.ats_slug ?? r.atsSlug, 200), site_how: str(r.site_how ?? r.siteHow, 1000),
    last_checked: day(r.last_checked ?? r.lastChecked), site_checked: day(r.site_checked ?? r.siteChecked),
    added_on: day(r.added_on ?? r.addedOn) || today, notes: str(r.notes, 1000),
  }
}

const TRAIL = new Set(['pty', 'ltd', 'limited', 'inc', 'incorporated', 'llc', 'plc', 'corp', 'corporation', 'co', 'company', 'group', 'holdings', 'australia', 'australian', 'anz', 'apac', 'nz', 'pacific', 'technologies'])
/** The same employer under its spellings has one key (legal and country words at the end are dropped). Same rule as company_key in rules.py. */
export function companyKey(name: string): string {
  const toks = name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean)
  while (toks.length > 1 && TRAIL.has(toks[toks.length - 1])) toks.pop()
  return toks.join('')
}
/** A job board's search page, not one posting. */
export const isSearchLink = (u: string) => /linkedin\.com\/jobs\/search|[?&](?:keywords|q)=.*[?&]location=|seek\.com\.au\/[^?]*-jobs(?:\/|\?|$)/i.test(u)

const todayOf = () => new Date().toISOString().slice(0, 10)
const body = async (request: Request) => (await request.json().catch(() => null)) as Record<string, unknown> | null

const listJobs = async (env: Env, userId: number) =>
  (await env.DB.prepare('SELECT * FROM midsentence_jobs WHERE user_id = ? ORDER BY COALESCE(fit, -1) DESC, found DESC').bind(userId).all()).results

/** The member's own rule for how long a role stays: older than `keep_days` (1 to 365, from Search settings) leaves the list. */
export async function keepRules(env: Env, userId: number): Promise<{ days: number; feedDays: number; keepInterested: boolean }> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(`jobsearch:${userId}`).first<{ value: string }>()
  let s: { keep_days?: unknown; keep_interested?: unknown; feed_days?: unknown } = {}
  try {
    s = row ? JSON.parse(row.value) : {}
  } catch {
    s = {}
  }
  const n = Math.round(Number(s.keep_days))
  const days = Number.isFinite(n) && n >= 1 ? Math.min(n, 365) : KEEP_DAYS
  const f = Math.round(Number(s.feed_days))
  // Roles from an employer's own feed are still open, so they stay as long as the feed window the member chose (30 by default)
  return { days, feedDays: Math.max(days, Number.isFinite(f) && f >= 1 ? Math.min(f, 365) : 30), keepInterested: s.keep_interested === true }
}

/** The member's own instructions for writing their cover letters (Search settings), at most 1500 characters. */
export async function coverInstructions(env: Env, userId: number): Promise<string> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(`jobsearch:${userId}`).first<{ value: string }>()
  try {
    const t = row ? (JSON.parse(row.value) as { cover_instructions?: unknown }).cover_instructions : ''
    return typeof t === 'string' ? t.trim().slice(0, 1500) : ''
  } catch {
    return ''
  }
}

/** Drops this member's roles past their keep rule, except ones marked applied (those live on as applications too), and
 * Interested ones when the member chose to keep those. */
async function pruneJobs(env: Env, userId: number) {
  const { days, feedDays, keepInterested } = await keepRules(env, userId)
  const cutoff = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)
  const feedCutoff = new Date(Date.now() - feedDays * 864e5).toISOString().slice(0, 10)
  await env.DB.prepare(`DELETE FROM midsentence_jobs WHERE user_id = ? AND status != 'applied' AND NOT (status = 'interested' AND ?) AND (CASE WHEN posted != '' THEN posted ELSE found END) < (CASE WHEN direct = 1 THEN ? ELSE ? END)`)
    .bind(userId, keepInterested ? 1 : 0, feedCutoff, cutoff).run()
}

/**
 * /api/jobs: GET the member's roles (stale ones are dropped first); POST /batch {jobs: [...]} adds or refreshes roles by
 * key, never touching the member's status, notes or cover letter; PUT /<id> {status, notes, cover_letter}; DELETE /<id>.
 * /api/jobs/companies: GET; POST /batch {companies: [...]} adds or refreshes by slug; DELETE /<id>.
 */
export async function jobsRoute(sub: string, request: Request, env: Env, userId: number): Promise<Response> {
  const m = request.method
  if (sub === '/settings') {
    // The member's search settings (keywords, places, sources, Chrome profile...), kept as one JSON value.
    const key = `jobsearch:${userId}`
    if (m === 'GET') {
      const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(key).first<{ value: string }>()
      return json({ settings: row ? JSON.parse(row.value) : null })
    }
    if (m === 'PUT') {
      const b = await body(request)
      const text = JSON.stringify(b?.settings ?? null)
      if (!b?.settings || typeof b.settings !== 'object' || text.length > 20000) return json({ detail: 'Send {settings: {...}} (at most 20 KB).' }, 422)
      await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(key, text).run()
      return json({ settings: b.settings })
    }
  }
  if (sub === '/progress') {
    // Where a paused scan got to (the units already read this round) and when each search was last read, per member, so any
    // device or a restarted companion carries on, and a search read lately is left alone for a few days.
    const key = `jobscan:${userId}`
    const load = async (): Promise<{ done: string[]; read: Record<string, string> }> => {
      const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(key).first<{ value: string }>()
      try {
        const v = row ? JSON.parse(row.value) : {}
        const done = Array.isArray(v.done) ? v.done.filter((x: unknown): x is string => typeof x === 'string').slice(0, 500) : []
        const read: Record<string, string> = {}
        for (const [k, t] of Object.entries(v.read ?? {})) if (typeof t === 'string' && k.length <= 160 && !Number.isNaN(Date.parse(t))) read[k] = t
        return { done, read }
      } catch {
        return { done: [], read: {} }
      }
    }
    if (m === 'GET') return json(await load())
    if (m === 'PUT') {
      const b = await body(request)
      const done = Array.isArray(b?.done) ? b.done.filter((x: unknown): x is string => typeof x === 'string' && x.length <= 160).slice(0, 500) : null
      if (!done) return json({ detail: 'Send {done: [...], read: {...}}.' }, 422)
      const cur = await load()
      const read = { ...cur.read }
      const cutoff = Date.now() - 30 * 864e5
      for (const [k, t] of Object.entries((b?.read ?? {}) as Record<string, unknown>)) if (typeof t === 'string' && k.length <= 160 && !Number.isNaN(Date.parse(t))) read[k] = t
      const kept = Object.entries(read).filter(([, t]) => Date.parse(t) > cutoff).sort((a, b2) => Date.parse(b2[1]) - Date.parse(a[1])).slice(0, 600)
      const out = { done, read: Object.fromEntries(kept) }
      await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(key, JSON.stringify({ ...out, at: new Date().toISOString() })).run()
      return json(out)
    }
  }
  if (sub === '' && m === 'GET') {
    await pruneJobs(env, userId)
    return json({ jobs: await listJobs(env, userId), keep_days: (await keepRules(env, userId)).days })
  }
  if (sub === '/batch' && m === 'POST') {
    const b = await body(request)
    const list = Array.isArray(b?.jobs) ? b.jobs : null
    if (!list) return json({ detail: 'Send {jobs: [...]}.' }, 422)
    if (list.length > MAX_BATCH_JOBS) return json({ detail: `At most ${MAX_BATCH_JOBS} roles a call.` }, 413)
    const today = todayOf()
    const { days, feedDays } = await keepRules(env, userId)
    const jobs = list.map((j) => cleanJob(j, today)).filter((j): j is JobIn => !!j && !isStale(j, today, j.direct ? feedDays : days))
    // The same role under another address (a search link, another board): merged into the copy already kept, not added again
    const seen = new Set<string>()
    const fresh: JobIn[] = []
    for (const j of jobs) {
      const g = `${companyKey(j.company)}|${j.title.toLowerCase().trim()}|${j.location.toLowerCase().trim()}`
      if (seen.has(g)) continue
      const same = ((await env.DB.prepare('SELECT id, key, company, location, url, fit, salary, work_mode, description FROM midsentence_jobs WHERE user_id = ? AND lower(title) = ?').bind(userId, j.title.toLowerCase().trim()).all()).results as { id: number; key: string; company: string; location: string; url: string; fit: number | null; salary: string; work_mode: string; description: string }[])
        .find((e) => e.key !== j.key && companyKey(e.company) === companyKey(j.company) && e.location.toLowerCase().trim() === j.location.toLowerCase().trim())
      if (same) {
        seen.add(g)
        await env.DB.prepare("UPDATE midsentence_jobs SET url = CASE WHEN ? != '' AND (url = '' OR url LIKE '%linkedin.com/jobs/search%') THEN ? ELSE url END, fit = COALESCE(fit, ?), salary = CASE WHEN salary = '' THEN ? ELSE salary END, work_mode = CASE WHEN work_mode = '' THEN ? ELSE work_mode END, description = CASE WHEN description = '' THEN ? ELSE description END WHERE id = ? AND user_id = ?")
          .bind(j.url, j.url, j.fit, j.salary, j.work_mode, j.description, same.id, userId).run()
        continue
      }
      seen.add(g)
      fresh.push(j)
    }
    if (fresh.length) {
      await env.DB.batch(fresh.map((j) => env.DB.prepare(
        'INSERT INTO midsentence_jobs (user_id, key, company, company_slug, title, location, work_mode, employment_type, salary, url, source, posted, direct, found, pre_score, fit, fit_reason, description) ' +
        'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (user_id, key) DO UPDATE SET company = excluded.company, title = excluded.title, location = excluded.location, ' +
        'work_mode = excluded.work_mode, employment_type = excluded.employment_type, salary = excluded.salary, source = excluded.source, ' +
        "posted = CASE WHEN excluded.posted != '' THEN excluded.posted ELSE midsentence_jobs.posted END, direct = MAX(midsentence_jobs.direct, excluded.direct), " +
        'pre_score = COALESCE(excluded.pre_score, midsentence_jobs.pre_score), fit = COALESCE(excluded.fit, midsentence_jobs.fit), ' +
        "fit_reason = CASE WHEN excluded.fit_reason != '' THEN excluded.fit_reason ELSE midsentence_jobs.fit_reason END, " +
        "description = CASE WHEN excluded.description != '' THEN excluded.description ELSE midsentence_jobs.description END",
      ).bind(userId, j.key, j.company, j.company_slug, j.title, j.location, j.work_mode, j.employment_type, j.salary, j.url, j.source, j.posted, j.direct, j.found, j.pre_score, j.fit, j.fit_reason, j.description)))
    }
    return json({ saved: jobs.length, skipped: list.length - jobs.length })
  }
  const ua = /^\/(\d+)\/unapply$/.exec(sub)?.[1]
  if (ua !== undefined && m === 'POST') {
    const app = await env.DB.prepare('SELECT id FROM midsentence_applications WHERE job_id = ? AND user_id = ? ORDER BY id DESC').bind(Number(ua), userId).first<{ id: number }>()
    if (app) await undoApply(env, userId, app.id)
    else await env.DB.prepare("UPDATE midsentence_jobs SET status = 'interested' WHERE id = ? AND user_id = ? AND status = 'applied'").bind(Number(ua), userId).run()
    return json({ jobs: await listJobs(env, userId) })
  }
  const jid = /^\/(\d+)$/.exec(sub)?.[1]
  if (jid && m === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_jobs WHERE id = ? AND user_id = ?').bind(Number(jid), userId).run()
    return json({ ok: true })
  }
  if (jid && m === 'PUT') {
    const b = await body(request)
    const sets: string[] = [], args: unknown[] = []
    if (b && 'status' in b) {
      if (!JOB_STATUSES.includes(b.status as never)) return json({ detail: 'Unknown status.' }, 422)
      sets.push('status = ?'); args.push(b.status)
    }
    if (b && 'notes' in b) { sets.push('notes = ?'); args.push(str(b.notes, 4000)) }
    if (b && 'cover_letter' in b) { sets.push('cover_letter = ?', 'cover_letter_at = ?'); args.push(str(b.cover_letter, 8000), new Date().toISOString()) }
    if (!sets.length) return json({ detail: 'Nothing to change.' }, 422)
    const r = await env.DB.prepare(`UPDATE midsentence_jobs SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).bind(...args, Number(jid), userId).run()
    if (!r.meta.changes) return json({ detail: 'Not found' }, 404)
    return json({ job: await env.DB.prepare('SELECT * FROM midsentence_jobs WHERE id = ? AND user_id = ?').bind(Number(jid), userId).first() })
  }
  if (sub === '/companies' && m === 'GET') {
    return json({ companies: (await env.DB.prepare('SELECT * FROM midsentence_companies WHERE user_id = ? ORDER BY name').bind(userId).all()).results })
  }
  if (sub === '/companies/batch' && m === 'POST') {
    const b = await body(request)
    const list = Array.isArray(b?.companies) ? b.companies : null
    if (!list) return json({ detail: 'Send {companies: [...]}.' }, 422)
    if (list.length > MAX_BATCH_COMPANIES) return json({ detail: `At most ${MAX_BATCH_COMPANIES} companies a call.` }, 413)
    const today = todayOf()
    const all = list.map((c) => cleanCompany(c, today)).filter((c): c is CompanyIn => !!c)
    // An employer already listed under another spelling ("Fiserv" and "Fiserv Australia") is not added again: what the new copy
    // knows (a job feed, a careers page) goes to the one already there.
    const have = (await env.DB.prepare('SELECT id, slug, name, ats, ats_slug, careers_url FROM midsentence_companies WHERE user_id = ?').bind(userId).all()).results as { id: number; slug: string; name: string; ats: string; ats_slug: string; careers_url: string }[]
    const bySlug = new Set(have.map((h) => h.slug))
    const byKey = new Map(have.map((h) => [companyKey(h.name), h]))
    const cs: CompanyIn[] = []
    const pending = new Map<string, CompanyIn>()
    for (const c of all) {
      const sib = bySlug.has(c.slug) ? undefined : pending.get(companyKey(c.name))
      if (sib) {   // two spellings in one batch: one row, with whatever either knew
        if (!sib.ats && c.ats && c.ats_slug) { sib.ats = c.ats; sib.ats_slug = c.ats_slug }
        if (!sib.careers_url && c.careers_url) sib.careers_url = c.careers_url
        continue
      }
      const twin = bySlug.has(c.slug) ? undefined : byKey.get(companyKey(c.name))
      if (twin) {
        if ((c.ats && c.ats_slug && !twin.ats) || (c.careers_url && !twin.careers_url)) {
          await env.DB.prepare("UPDATE midsentence_companies SET ats = CASE WHEN ats = '' THEN ? ELSE ats END, ats_slug = CASE WHEN ats = '' THEN ? ELSE ats_slug END, careers_url = CASE WHEN careers_url = '' THEN ? ELSE careers_url END WHERE id = ? AND user_id = ?")
            .bind(c.ats, c.ats_slug, c.careers_url, twin.id, userId).run()
        }
        continue
      }
      if (!bySlug.has(c.slug)) pending.set(companyKey(c.name), c)
      cs.push(c)
    }
    if (cs.length) {
      await env.DB.batch(cs.map((c) => env.DB.prepare(
        'INSERT INTO midsentence_companies (user_id, slug, name, sector, size, sydney, remote, careers_url, ats, ats_slug, site_how, last_checked, site_checked, added_on, notes) ' +
        'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (user_id, slug) DO UPDATE SET name = excluded.name, ' +
        "sector = CASE WHEN excluded.sector != '' THEN excluded.sector ELSE midsentence_companies.sector END, " +
        "size = CASE WHEN excluded.size != '' THEN excluded.size ELSE midsentence_companies.size END, sydney = excluded.sydney, remote = excluded.remote, " +
        "careers_url = CASE WHEN excluded.careers_url != '' THEN excluded.careers_url ELSE midsentence_companies.careers_url END, " +
        "ats = excluded.ats, ats_slug = excluded.ats_slug, " +
        "site_how = CASE WHEN excluded.site_how != '' THEN excluded.site_how ELSE midsentence_companies.site_how END, " +
        'last_checked = MAX(midsentence_companies.last_checked, excluded.last_checked), site_checked = MAX(midsentence_companies.site_checked, excluded.site_checked), ' +
        "notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE midsentence_companies.notes END",
      ).bind(userId, c.slug, c.name, c.sector, c.size, c.sydney, c.remote, c.careers_url, c.ats, c.ats_slug, c.site_how, c.last_checked, c.site_checked, c.added_on, c.notes)))
    }
    return json({ saved: cs.length, skipped: list.length - cs.length })
  }
  const cid = /^\/companies\/(\d+)$/.exec(sub)?.[1]
  if (cid && m === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_companies WHERE id = ? AND user_id = ?').bind(Number(cid), userId).run()
    return json({ ok: true })
  }
  return json({ detail: 'Not found' }, 404)
}

const listApps = async (env: Env, userId: number) =>
  (await env.DB.prepare('SELECT id, job_id, company, title, url, status, notes, applied_at, updated_at, resume_name, LENGTH(job_description) AS jd_chars, LENGTH(context) AS context_chars, LENGTH(cover_letter) AS letter_chars, (SELECT name FROM midsentence_job_files f WHERE f.user_id = midsentence_applications.user_id AND f.application_id = midsentence_applications.id AND f.kind = \'context\') AS context_file FROM midsentence_applications WHERE user_id = ? ORDER BY updated_at DESC').bind(userId).all()).results

/**
 * /api/applications: GET the member's list; GET /<id> one in full; POST {job_id} from a scanned role (or {company, title,
 * url, job_description} typed in) keeps copies of the job description and of the resume in use; PUT /<id> {status, notes,
 * cover_letter, job_description, documents}; DELETE /<id>. `profile` reads the member's current resume.
 */
export async function applicationsRoute(sub: string, request: Request, env: Env, userId: number, profile: () => Promise<{ resume: string; resume_name: string }>): Promise<Response> {
  const m = request.method
  if (sub === '' && m === 'GET') return json({ applications: await listApps(env, userId), active: await activeApp(env, userId) })
  const id = /^\/(\d+)$/.exec(sub)?.[1]
  if (id && m === 'GET') {
    const a = await env.DB.prepare('SELECT * FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(Number(id), userId).first()
    return a ? json({ application: a }) : json({ detail: 'Not found' }, 404)
  }
  if (sub === '' && m === 'POST') {
    const b = await body(request)
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM midsentence_applications WHERE user_id = ?').bind(userId).first<{ n: number }>()
    if ((n?.n ?? 0) >= MAX_APPLICATIONS) return json({ detail: `At most ${MAX_APPLICATIONS} applications. Remove an old one first.` }, 409)
    let company = str(b?.company, 200), title = str(b?.title, 300), url = httpUrl(b?.url), jd = str(b?.job_description, 20000), letter = ''
    const context = str(b?.context, 60000)
    let jobId: number | null = null
    if (typeof b?.job_id === 'number') {
      const j = await env.DB.prepare('SELECT * FROM midsentence_jobs WHERE id = ? AND user_id = ?').bind(b.job_id, userId).first<Record<string, string>>()
      if (!j) return json({ detail: 'That role is no longer in your list.' }, 404)
      jobId = b.job_id
      company ||= j.company; title ||= j.title; url ||= j.url; jd ||= j.description; letter = j.cover_letter ?? ''
      await env.DB.prepare("UPDATE midsentence_jobs SET status = 'applied' WHERE id = ? AND user_id = ?").bind(jobId, userId).run()
    }
    if (!company || !title) return json({ detail: 'Give the company and the role.' }, 422)
    const p = await profile()
    const stamp = new Date().toISOString()
    const r = await env.DB.prepare('INSERT INTO midsentence_applications (user_id, job_id, company, title, url, job_description, context, resume_name, resume, cover_letter, applied_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(userId, jobId, company, title, url, jd, context, p.resume_name, p.resume, letter, stamp, stamp).run()
    return json({ id: r.meta.last_row_id, applications: await listApps(env, userId) })
  }
  if (id && m === 'PUT') {
    const b = await body(request)
    const sets: string[] = [], args: unknown[] = []
    if (b && 'status' in b) {
      if (!APP_STATUSES.includes(b.status as never)) return json({ detail: 'Unknown status.' }, 422)
      sets.push('status = ?'); args.push(b.status)
    }
    if (b && 'notes' in b) { sets.push('notes = ?'); args.push(str(b.notes, 8000)) }
    if (b && 'cover_letter' in b) { sets.push('cover_letter = ?'); args.push(str(b.cover_letter, 8000)) }
    if (b && 'context' in b) {
      sets.push('context = ?'); args.push(str(b.context, 60000))
      if ((await activeApp(env, userId)) === Number(id))
        await env.DB.prepare('UPDATE midsentence_profiles SET context = ? WHERE user_id = ?').bind(str(b.context, 60000), userId).run()
    }
    if (b && 'job_description' in b) {
      sets.push('job_description = ?'); args.push(str(b.job_description, 20000))
      // The job practised for now: its description is the one Bespoke Questions are written from, so it changes there too.
      if ((await activeApp(env, userId)) === Number(id))
        await env.DB.prepare('UPDATE midsentence_profiles SET job_description = ? WHERE user_id = ?').bind(str(b.job_description, 20000), userId).run()
    }
    if (b && 'documents' in b) {
      const docs = Array.isArray(b.documents) ? b.documents.slice(0, 20).map((d) => ({ name: str((d as Record<string, unknown>)?.name, 120), text: str((d as Record<string, unknown>)?.text, 20000) })).filter((d) => d.name && d.text) : null
      if (!docs) return json({ detail: 'documents must be a list of {name, text}.' }, 422)
      sets.push('documents_json = ?'); args.push(JSON.stringify(docs))
    }
    if (!sets.length) return json({ detail: 'Nothing to change.' }, 422)
    sets.push('updated_at = ?'); args.push(new Date().toISOString())
    const r = await env.DB.prepare(`UPDATE midsentence_applications SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).bind(...args, Number(id), userId).run()
    if (!r.meta.changes) return json({ detail: 'Not found' }, 404)
    return json({ applications: await listApps(env, userId) })
  }
  if (id && m === 'DELETE') {
    if ((await activeApp(env, userId)) === Number(id)) await practise(env, userId, 0)
    await env.DB.prepare('DELETE FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(Number(id), userId).run()
    await env.DB.prepare('DELETE FROM midsentence_job_files WHERE application_id = ? AND user_id = ?').bind(Number(id), userId).run()
    return json({ applications: await listApps(env, userId), active: await activeApp(env, userId) })
  }
  const un = /^\/(\d+)\/undo$/.exec(sub)?.[1]
  if (un !== undefined && m === 'POST') {
    if (!(await undoApply(env, userId, Number(un)))) return json({ detail: 'Not found' }, 404)
    return json({ applications: await listApps(env, userId), active: await activeApp(env, userId) })
  }
  const pr = /^\/(\d+)\/practise$/.exec(sub)?.[1]
  if (pr !== undefined && m === 'POST') {
    const to = Number(pr)
    if (to && !(await env.DB.prepare('SELECT id FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(to, userId).first())) return json({ detail: 'Not found' }, 404)
    await practise(env, userId, to)
    return json({ active: to, applications: await listApps(env, userId) })
  }
  return json({ detail: 'Not found' }, 404)
}

/** Undo "I've applied" (a click by mistake): the application goes, and the role it came from goes back on the list as
 * Interested (it was worth applying to). If it was the job practised for, practice goes back to the earlier one. */
async function undoApply(env: Env, userId: number, appId: number): Promise<boolean> {
  const a = await env.DB.prepare('SELECT id, job_id FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(appId, userId).first<{ id: number; job_id: number | null }>()
  if (!a) return false
  if ((await activeApp(env, userId)) === appId) await practise(env, userId, 0)
  if (a.job_id) await env.DB.prepare("UPDATE midsentence_jobs SET status = 'interested' WHERE id = ? AND user_id = ? AND status = 'applied'").bind(a.job_id, userId).run()
  await env.DB.prepare('DELETE FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(appId, userId).run()
  await env.DB.prepare('DELETE FROM midsentence_job_files WHERE application_id = ? AND user_id = ?').bind(appId, userId).run()
  return true
}

type Practised = { job_description: string; job_description_name: string; context: string; generated_json: string }

/**
 * Practise for another job: the current one's job description and written questions go back to where they belong (its
 * application, or for 0 the member's earlier single job description, kept in settings), and the chosen one's take their
 * place in the profile, which Bespoke Questions, the coach and the interviewer read. Attempts and advice follow by
 * application_id and adviceKey. The resume, notes, stories and projects stay: they are the person's, not the job's.
 */
export async function practise(env: Env, userId: number, to: number): Promise<void> {
  const from = await activeApp(env, userId)
  if (from === to) return
  const cur = await env.DB.prepare('SELECT job_description, job_description_name, context, generated_json FROM midsentence_profiles WHERE user_id = ?').bind(userId).first<Practised>()
  const here: Practised = cur ?? { job_description: '', job_description_name: '', context: '', generated_json: '{}' }
  if (from) await env.DB.prepare('UPDATE midsentence_applications SET job_description = ?, context = ?, generated_json = ? WHERE id = ? AND user_id = ?').bind(here.job_description, here.context ?? '', here.generated_json, from, userId).run()
  else await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(`app0:${userId}`, JSON.stringify(here)).run()
  let next: Practised = { job_description: '', job_description_name: '', context: '', generated_json: '{}' }
  if (to) {
    const a = await env.DB.prepare('SELECT company, title, job_description, context, generated_json FROM midsentence_applications WHERE id = ? AND user_id = ?').bind(to, userId).first<{ company: string; title: string; job_description: string; context: string; generated_json: string }>()
    if (a) next = { job_description: a.job_description, job_description_name: `${a.company}: ${a.title}`.slice(0, 200), context: a.context ?? '', generated_json: a.generated_json || '{}' }
  } else {
    const kept = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(`app0:${userId}`).first<{ value: string }>()
    if (kept) next = { context: '', ...(JSON.parse(kept.value) as Partial<Practised>) } as Practised
  }
  await env.DB.batch([
    env.DB.prepare("INSERT INTO midsentence_profiles (user_id, job_description, job_description_name, context, generated_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET job_description = excluded.job_description, job_description_name = excluded.job_description_name, context = excluded.context, generated_json = excluded.generated_json, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')")
      .bind(userId, next.job_description, next.job_description_name, next.context, next.generated_json),
    env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(`activeapp:${userId}`, String(to)),
  ])
}
