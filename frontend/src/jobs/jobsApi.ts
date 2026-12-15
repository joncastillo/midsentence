// Job search (user, 2026-12-15): the member's roles, companies, applications and search settings (hosted/src/jobs.ts),
// and the scan on their own companion (/api/companion/jobsearch/*, backend/midsentence/jobsearch).
export type Job = {
  id: number; key: string; company: string; company_slug: string; title: string; location: string; work_mode: string
  employment_type: string; salary: string; url: string; source: string; posted: string; direct: number; found: string
  pre_score: number | null; fit: number | null; fit_reason: string; description: string
  status: 'new' | 'interested' | 'applied' | 'not_interested'; notes: string; cover_letter: string; cover_letter_at: string
}
export type Company = { id: number; slug: string; name: string; careers_url: string; ats: string; ats_slug: string; site_how: string; last_checked: string; site_checked: string; sydney: number; sector: string; size: string; remote: number; notes: string }
export type Application = {
  id: number; job_id: number | null; company: string; title: string; url: string; status: 'applied' | 'interviewing' | 'offer' | 'rejected' | 'withdrawn'
  notes: string; applied_at: string; updated_at: string; resume_name: string; jd_chars: number; context_chars: number; letter_chars: number; context_file: string | null
}
export type ApplicationFull = Application & { job_description: string; context: string; cover_letter: string; documents_json: string; resume: string }
export type Settings = {
  keywords: string[]; places: string[]; country: string[]; remote_ok: boolean; exclude: string[]; exclude_employers: string[]; days: number
  sources: { feeds: boolean; seek: boolean; linkedin: boolean; iworkfornsw: boolean; apsjobs: boolean; sites: boolean }
  area?: string; seek_where: string; linkedin_where: string; sites_per_scan: number; min_fit: number; max_ai: number; profile: string; headless: boolean; my_chrome?: boolean; my_chrome_profile?: string; keep_days?: number; keep_interested?: boolean; pause_items?: number; pause_minutes?: number; reread_days?: number; companies_per_scan?: number; feed_days?: number; cover_instructions?: string
}
export const DEFAULT_SETTINGS: Settings = {
  keywords: ['software engineer', 'senior software engineer', 'c++ developer', 'java developer', 'python developer', 'embedded software engineer'],
  places: ['sydney', 'nsw'], country: ['australia', 'apac', 'anz'], remote_ok: true, exclude: [], exclude_employers: [], days: 7,
  sources: { feeds: true, seek: true, linkedin: true, iworkfornsw: true, apsjobs: true, sites: true },
  area: 'Sydney, NSW', seek_where: 'All Sydney NSW', linkedin_where: 'Sydney, New South Wales, Australia', sites_per_scan: 40, min_fit: 60, max_ai: 25,
  profile: 'Default', headless: true,
}
export type ScanState = {
  id: string; status: 'running' | 'done' | 'failed' | 'stopped'; step: string; done?: number; total?: number; log: string[]; seconds: number; error: string
  result: { jobs: Record<string, unknown>[]; companies: Record<string, unknown>[]; stats: Record<string, unknown>; progress?: { done: string[]; total: number; ran: number; remaining: number; skipped: number; read: Record<string, string> } } | null
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(path, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'That did not work.')
  return r.json() as Promise<T>
}

export const jobsApi = {
  jobs: () => call<{ jobs: Job[]; keep_days: number }>('/api/jobs'),
  saveJobs: (jobs: Record<string, unknown>[]) => call<{ saved: number; skipped: number }>('/api/jobs/batch', 'POST', { jobs }),
  setJob: (id: number, change: Partial<Pick<Job, 'status' | 'notes' | 'cover_letter'>>) => call<{ job: Job }>(`/api/jobs/${id}`, 'PUT', change),
  removeJob: (id: number) => call<{ ok: boolean }>(`/api/jobs/${id}`, 'DELETE'),
  write: (where: 'jobs' | 'applications', id: number, kind: 'cover_letter' | 'document', ask: string, model: string) =>
    call<{ text: string; by: string; why?: string }>(`/api/${where}/${id}/write`, 'POST', { kind, ask, model }),
  companies: () => call<{ companies: Company[] }>('/api/jobs/companies'),
  saveCompanies: (companies: Record<string, unknown>[]) => call<{ saved: number }>('/api/jobs/companies/batch', 'POST', { companies }),
  removeCompany: (id: number) => call<{ ok: boolean }>(`/api/jobs/companies/${id}`, 'DELETE'),
  settings: () => call<{ settings: Partial<Settings> | null }>('/api/jobs/settings'),
  saveSettings: (settings: Settings) => call<{ settings: Settings }>('/api/jobs/settings', 'PUT', { settings }),
  applications: () => call<{ applications: Application[]; active: number }>('/api/applications'),
  application: (id: number) => call<{ application: ApplicationFull }>(`/api/applications/${id}`),
  apply: (body: { job_id: number } | { company: string; title: string; url?: string; job_description?: string }) =>
    call<{ id: number; applications: Application[] }>('/api/applications', 'POST', body),
  setApplication: (id: number, change: Record<string, unknown>) => call<{ applications: Application[] }>(`/api/applications/${id}`, 'PUT', change),
  unapplyJob: (jobId: number) => call<{ jobs: Job[] }>(`/api/jobs/${jobId}/unapply`, 'POST', {}),
  undoApplication: (id: number) => call<{ applications: Application[]; active: number }>(`/api/applications/${id}/undo`, 'POST', {}),
  removeApplication: (id: number) => call<{ applications: Application[]; active: number }>(`/api/applications/${id}`, 'DELETE'),
  upload: async (id: number, kind: 'context' | 'job_description', file: File) => {
    const form = new FormData()
    form.append('kind', kind)
    form.append('file', file)
    const r = await fetch(`/api/applications/${id}/file`, { method: 'POST', body: form })
    if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'The file could not be read.')
    return r.json() as Promise<{ ok: boolean; chars: number; file_kept: boolean }>
  },
  fileUrl: (id: number, kind: 'context' | 'job_description') => `/api/applications/${id}/file?kind=${kind}`,
  practise: (id: number) => call<{ active: number; applications: Application[] }>(`/api/applications/${id}/practise`, 'POST', {}),
  profiles: () => call<{ profiles: string[]; missing: string | null; chrome_profiles?: { dir: string; name: string; email: string; claude?: boolean }[] }>('/api/companion/jobsearch/profiles'),
  addProfile: (name: string) => call<{ profiles: string[]; missing: string | null }>('/api/companion/jobsearch/profiles', 'POST', { name }),
  signIn: (name: string) => call<{ ok: boolean; detail: string }>('/api/companion/jobsearch/signin', 'POST', { name }),
  scan: (payload: Record<string, unknown>) => call<ScanState>('/api/companion/jobsearch/scan', 'POST', payload),
  progress: () => call<{ done: string[]; read: Record<string, string> }>('/api/jobs/progress'),
  saveProgress: (done: string[], read: Record<string, string> = {}) => call<{ done: string[]; read: Record<string, string> }>('/api/jobs/progress', 'PUT', { done, read }),
  findCompanies: (payload: Record<string, unknown>) => call<ScanState>('/api/companion/jobsearch/find', 'POST', payload),
  findState: (id: string) => call<ScanState>(`/api/companion/jobsearch/find/${id}`),
  latestFind: () => call<{ find: ScanState | null }>('/api/companion/jobsearch/find/latest'),
  stopFind: (id: string) => call<ScanState>(`/api/companion/jobsearch/find/${id}/stop`, 'POST', {}),
  latestScan: () => call<{ scan: ScanState | null }>('/api/companion/jobsearch/scan/latest'),
  stopScan: (id: string) => call<ScanState>(`/api/companion/jobsearch/scan/${id}/stop`, 'POST', {}),
  scanState: (id: string) => call<ScanState>(`/api/companion/jobsearch/scan/${id}`),
}

/** The role as the site stores it, from what the scanner found. */
export const toJobRow = (r: Record<string, unknown>) => ({
  company: r.company, company_slug: r.company_slug, title: r.title, location: r.location, work_mode: r.work_mode, url: r.url, source: r.source, posted: r.posted,
  direct: r.direct, salary: r.salary, employment_type: r.employment_type ?? (/contract|temporary|fixed/i.test(String(r.commitment ?? '')) ? 'contract' : 'perm'),
  pre_score: r.pre_score, fit: r.fit, fit_reason: r.fit_reason, description: r.description,
})

export const words = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean)

/** The most a pay range reaches, as dollars a year: "$150k - $180k + super" is 180000, "$90 - $110 per hour" about 214500, "" is 0.
 * Free text, so this is a rough reading for filtering only. */
export function salaryCeiling(text: string): number {
  const nums = [...text.replace(/,/g, '').matchAll(/(\d+(?:\.\d+)?)\s?([kK])?/g)].map((m) => Number(m[1]) * (m[2] ? 1000 : 1)).filter((n) => n > 0)
  if (!nums.length) return 0
  const top = Math.max(...nums)
  if (/hr|hour/i.test(text)) return top * 1950
  if (/day/i.test(text)) return top * 230
  return top
}

export type MatchFilters = { mode: string; minFit: number; salary: boolean; minSalary: number; type: string; direct: boolean; days: number }
export const NO_FILTERS: MatchFilters = { mode: '', minFit: 0, salary: false, minSalary: 0, type: '', direct: false, days: 0 }
