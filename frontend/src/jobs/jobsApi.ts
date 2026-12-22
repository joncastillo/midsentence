// Job search (user, 2026-12-15): the member's roles, companies, applications and search settings (hosted/src/jobs.ts),
// and the scan on their own companion (/api/companion/jobsearch/*, backend/midsentence/jobsearch).
export type Job = {
  id: number; key: string; company: string; company_slug: string; title: string; location: string; work_mode: string
  employment_type: string; salary: string; url: string; source: string; posted: string; direct: number; found: string; found_at?: string
  pre_score: number | null; fit: number | null; fit_reason: string; description: string; scored_by?: string
  status: 'new' | 'interested' | 'applied' | 'not_interested'; notes: string; cover_letter: string; cover_letter_at: string
  ignored?: boolean // its employer is on the ignore list
}
export type Ignored = { key: string; name: string; at: string }
export type Company = { id: number; slug: string; name: string; careers_url: string; ats: string; ats_slug: string; site_how: string; last_checked: string; site_checked: string; sydney: number; sector: string; size: string; remote: number; notes: string; first_scanned?: string; scans?: number; last_role?: string; lookups?: number; ignored?: boolean }
type Report = { id: string; status: string; result?: { text: string; by: string; updates?: import('./updates').Updates }; error?: string }
/** A cover letter or custom resume being written on the site, or finished within the hour (hosted/src/writing.ts). */
export type WritingRun = { kind: 'letter' | 'resume'; id: number; at: string; status: 'running' | 'done' | 'failed'; step: string; ended: string; error: string; note: string }
export type Application = {
  id: number; job_id: number | null; company: string; title: string; url: string; status: 'shortlisted' | 'applied' | 'interviewing' | 'offer' | 'rejected' | 'withdrawn'
  notes: string; applied_at: string; updated_at: string; resume_name: string; jd_chars: number; jd_preview?: string; context_chars: number; letter_chars: number; context_file: string | null
  fit: number | null; pre_score: number | null // the job search's match score; null when the role was added by hand
}
export type ApplicationFull = Application & { originals?: Partial<Record<'resume'|'cover_letter',{name:string;digest:string}>>; jd_file?: string; job_description: string; context: string; cover_letter: string; documents_json: string; resume: string }
export type Settings = {
  keywords: string[]; places: string[]; country: string[]; remote_ok: boolean; exclude: string[]; exclude_employers: string[]; days: number
  sources: { feeds: boolean; seek: boolean; linkedin: boolean; glassdoor: boolean; iworkfornsw: boolean; apsjobs: boolean; sites: boolean }
  employer_days?: number; area?: string; seek_where: string; linkedin_where: string; sites_per_scan: number; min_fit: number; max_ai: number; profile: string; headless: boolean; my_chrome?: boolean; my_chrome_profile?: string; keep_days?: number; keep_interested?: boolean; pause_items?: number; pause_minutes?: number; reread_days?: number; companies_per_scan?: number; scan_model?: string; scan_threads?: number; feed_days?: number; cover_instructions?: string
}
export const DEFAULT_SETTINGS: Settings = {
  keywords: ['software engineer', 'senior software engineer', 'c++ developer', 'java developer', 'python developer', 'embedded software engineer'],
  places: ['sydney', 'nsw'], country: ['australia', 'apac', 'anz'], remote_ok: true, exclude: [], exclude_employers: [], days: 7,
  sources: { feeds: true, seek: true, linkedin: true, glassdoor: true, iworkfornsw: true, apsjobs: true, sites: true },
  area: 'Sydney, NSW', seek_where: 'All Sydney NSW', linkedin_where: 'Sydney, New South Wales, Australia', sites_per_scan: 40, min_fit: 60, max_ai: 25,
  profile: 'Default', headless: true,
}
/** What a scan's model calls used so far (the companion's meter): exact from Claude Code and Ollama, else about four characters a token. */
export type ScanUsage = { calls: number; tokens_in: number; tokens_out: number; usd: number; estimated: boolean }
const short = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n))
/** "12 model calls, 84k tokens in, 3k out, about $0.42": '' while nothing was asked. */
export const usageText = (u?: Partial<ScanUsage> | null): string => {
  if (!u || !u.calls) return ''
  const cost = u.usd ? ', about $' + (u.usd < 0.01 ? u.usd.toFixed(4) : u.usd.toFixed(2)) : ''
  return u.calls + (u.calls === 1 ? ' model call, ' : ' model calls, ') + (u.estimated ? 'about ' : '') + short(u.tokens_in ?? 0) + ' tokens in, ' + short(u.tokens_out ?? 0) + ' out' + cost
}
export type ScanState = {
  id: string; status: 'running' | 'done' | 'failed' | 'stopped'; step: string; done?: number; total?: number; log: string[]; seconds: number; error: string
  by?: string // the model the job runs with ("Claude Code (sonnet)")
  usage?: ScanUsage
  result: { jobs: Record<string, unknown>[]; companies: Record<string, unknown>[]; stats: Record<string, unknown>; progress?: { done: string[]; total: number; ran: number; remaining: number; skipped: number; read: Record<string, string> } } | null
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(path, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  // the status goes with the error: a scan the companion no longer knows (404, after a restart) is not a busy tunnel
  if (!r.ok) throw Object.assign(new Error(((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'That did not work.'), { status: r.status })
  return r.json() as Promise<T>
}

/** A resume tailored to one job from the master resume (hosted/src/tailor.ts). */
export type ResumeQuestion = { id: string; need: string; ask: string }
export type ResumeChange = { kind: 'added' | 'reworded' | 'moved' | 'removed' | 'cut'; what: string; why: string; from: 'resume' | 'answers' | 'stories' | 'projects' | 'request' }
export type ResumeVersion = { layout?: {digest?:string}; resume: string; changes: ResumeChange[]; note: string; reply: string; by: string; at: string }
export type Tailored = { master_hash: string; summary: string; questions: ResumeQuestion[]; answers: Record<string, string>; used?: Record<string, string>; versions: ResumeVersion[]; chat: { q: string; a: string; by: string }[] }
export type TailorState = { tailored: Tailored | null; master_changed: boolean; master_name: string; master?: string; by?: string; why?: string }
const tailorPath = (kind: 'job' | 'app', id: number, sub = '', model = '') => `/api/tailor/${kind}/${id}${sub}${model ? `?model=${encodeURIComponent(model)}` : ''}`

type LetterResult = {text:string;by:string;summary?:string;detail?:string}
export type ApplicationTurn={id:number;question:string;answer:string;writer:string;created_at:string}
type Conversation={turns:ApplicationTurn[]}
async function jobStream<T>(url:string,body:object,progress:(s:string)=>void):Promise<T> {
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify(body)})
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/x-ndjson')) {
    const data=await response.json()
    if (!response.ok) throw new Error(data.detail || 'Request failed.')
    return data
  }
  const reader=response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer=''
  for (;;) {
    const {value,done}=await reader.read()
    if (done) throw new Error('Request interrupted. Check history before retrying.')
    buffer+=value
    const lines=buffer.split('\n')
    buffer=lines.pop() || ''
    for (const line of lines) {
      if (!line) continue
      const {status,result,ok}=JSON.parse(line)
      if (status) progress(status)
      if (result) {
        if (!ok) throw new Error(result.detail)
        if (result.summary) progress(result.summary)
        return result
      }
    }
  }
}
export type LetterEntry = {review_json?:string;id:number; draft:string; ask:string; reply:string; writer:string; created_at:string}
export const jobsApi = {
  conversation:(id:number)=>call<Conversation>('/api/applications/'+id+'/chat'),
  ask:(id:number,question:string,previous:number,model:string,progress:(s:string)=>void)=>
    jobStream<Conversation>('/api/applications/'+id+'/chat',{question,previous,model},progress),
  contact:()=>call<{contact:Record<string,string>|null}>('/api/profile/contact'),
  saveContact:(fields:Record<string,string>)=>call<{contact:Record<string,string>}>('/api/profile/contact','PUT',fields),
  letters: (where:'jobs'|'applications',id:number)=>call<{entries:LetterEntry[]}>('/api/'+where+'/'+id+'/write'),
  jobs: () => call<{ jobs: Job[]; ignored?: Ignored[]; keep_days: number }>('/api/jobs'),
  ignoredCompanies: () => call<{ ignored: Ignored[] }>('/api/jobs/ignored'),
  ignoreCompany: (company: string, ignore: boolean) => call<{ ignored: Ignored[] }>('/api/jobs/ignored', 'POST', { company, ignore }),
  saveJobs: (jobs: Record<string, unknown>[]) => call<{ saved: number; skipped: number }>('/api/jobs/batch', 'POST', { jobs }),
  /** The description read again from the posting itself, by the companion's browser, else the site's plain request. */
  rereadJob: (id: number) => call<{ job: Job }>('/api/companion/jobsearch/posting', 'POST', { id }),
  setJob: (id: number, change: Partial<Pick<Job, 'status' | 'notes' | 'cover_letter'>>) => call<{ job: Job }>(`/api/jobs/${id}`, 'PUT', change),
  removeJob: (id: number) => call<{ ok: boolean }>(`/api/jobs/${id}`, 'DELETE'),
  writing: () => call<{ runs: WritingRun[] }>('/api/writing'),
  startWriting: (kind: WritingRun['kind'], id: number, body: Record<string, unknown>) => call<{ runs: WritingRun[] }>('/api/writing', 'POST', { kind, id, body }),
  /** Keeps a letter written or pasted by hand as the newest version; grading is a run of its own. */
  ownLetter: (id:number,text:string)=>call<{text:string;id:number}>('/api/applications/'+id+'/write','POST',{kind:'cover_letter',own:true,text}),
  restoreLetter: (where:'jobs'|'applications',id:number,version:number)=>
    call<LetterResult>('/api/'+where+'/'+id+'/write','POST',{kind:'cover_letter',version,restore:true}),
  tailor: {
    get: (kind: 'job' | 'app', id: number) => call<TailorState>(tailorPath(kind, id)),
    questions: (kind: 'job' | 'app', id: number, model: string) => call<TailorState>(tailorPath(kind, id, '/questions', model), 'POST', {}),
    answers: (kind: 'job' | 'app', id: number, answers: Record<string, string>) => call<TailorState>(tailorPath(kind, id, '/answers'), 'PUT', { answers }),
    write: (kind: 'job' | 'app', id: number, answers: Record<string, string>, model: string) => call<TailorState>(tailorPath(kind, id, '/write', model), 'POST', { answers }),
    chat: (kind: 'job' | 'app', id: number, ask: string, answers: Record<string, string>, model: string) => call<TailorState>(tailorPath(kind, id, '/chat', model), 'POST', { ask, answers }),
    edit: (kind: 'job' | 'app', id: number, resume: string) => call<TailorState>(tailorPath(kind, id, '/resume'), 'PUT', { resume }),
    restore: (kind:'job'|'app',id:number,index:number,at:string)=>call<TailorState>(tailorPath(kind,id,'/restore'),'POST',{index,at}),
    undo: (kind: 'job' | 'app', id: number) => call<TailorState>(tailorPath(kind, id, '/undo'), 'POST', {}),
    remove: (kind: 'job' | 'app', id: number) => call<TailorState>(tailorPath(kind, id), 'DELETE'),
  },
  write: (where: 'jobs' | 'applications', id: number, kind: 'cover_letter' | 'document', ask: string, model: string) =>
    call<{ text: string; by: string; why?: string }>(`/api/${where}/${id}/write`, 'POST', { kind, ask, model }),
  companies: () => call<{ companies: Company[] }>('/api/jobs/companies'),
  discovery: (change?: { weekly?: boolean; last?: number }) => call<{ weekly: boolean; last: number }>('/api/jobs/discovery', change ? 'PUT' : 'GET', change),
  saveCompanies: (companies: Record<string, unknown>[], discovery = false, manual = false) => call<{ saved: number; removed?: string[] }>('/api/jobs/companies/batch', 'POST', { companies, discovery, manual }),
  keepCompany: (id: number) => call<{ ok: boolean }>(`/api/jobs/companies/${id}/keep`, 'POST', {}),
  removeCompany: (id: number) => call<{ ok: boolean }>(`/api/jobs/companies/${id}`, 'DELETE'),
  saveLetterLimits: (limits: import('./letterLimits').LetterLimits) => call<import('./letterLimits').LetterLimits>('/api/jobs/letter-limits','PUT',limits),
  settings: () => call<{ limits?: import('./letterLimits').LetterLimits; settings: Partial<Settings> | null; lastBoardScan: number }>('/api/jobs/settings'),
  saveSettings: (settings: Settings) => call<{ settings: Settings }>('/api/jobs/settings', 'PUT', { settings }),
  applications: () => call<{ applications: Application[]; active: number }>('/api/applications'),
  application: (id: number) => call<{ application: ApplicationFull }>(`/api/applications/${id}`),
  apply: (body: { job_id: number; shortlist?: boolean } | { shortlist?: boolean; company: string; title: string; url?: string; job_description?: string }) =>
    call<{ id: number; applications: Application[] }>('/api/applications', 'POST', body),
  setApplication: (id: number, change: Record<string, unknown>) => call<{ applications: Application[] }>(`/api/applications/${id}`, 'PUT', change),
  unapplyJob: (jobId: number) => call<{ jobs: Job[] }>(`/api/jobs/${jobId}/unapply`, 'POST', {}),
  extractDescription: (id: number) => call<{description:string}>(`/api/applications/${id}/extract-description`, 'POST', {}),
  returnToSearch: (id: number) => call<{ applications: Application[]; active: number; jobs: Job[] }>(`/api/applications/${id}/return`, 'POST', {}),
  undoApplication: (id: number) => call<{ applications: Application[]; active: number }>(`/api/applications/${id}/undo`, 'POST', {}),
  removeApplication: (id: number) => call<{ applications: Application[]; active: number }>(`/api/applications/${id}`, 'DELETE'),
  researchVersions: (id:number) => call<{versions:{id:number;created_at:string;question:string;reply:string}[]}>(`/api/applications/${id}/research-history`),
  researchPreview: (id:number,version:number) => call<{body:string;pdf?:boolean}>(`/api/applications/${id}/research-history?version=${version}`),
  researchVersionUrl: (id:number,version:number) => `/api/applications/${id}/research-history?version=${version}&file=1`,
  editResearch: (id:number,version:number,question:string,model:string) => call<{body:string;reply:string;stamp:string}>(`/api/applications/${id}/research-history`,'POST',{version,question,model}),
  restoreResearch: (id:number,version:number,restore:number) => call(`/api/applications/${id}/research-history`,'POST',{version,restore}),
  upload: async (id: number, kind: 'context' | 'job_description' | 'resume' | 'cover_letter', file: File, text = '', edit?:{question:string;reply:string;stamp:string}) => {
    const form = new FormData()
    if(edit) {
      form.append('researchEdit','1')
      for(const [key,value] of Object.entries(edit)) form.append(key,value)
    }
    form.append('kind', kind)
    form.append('file', file)
    if (text) form.append('text', text)
    const r = await fetch(`/api/applications/${id}/file`, { method: 'POST', body: form })
    if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'The file could not be read.')
    return r.json() as Promise<{ ok: boolean; chars: number; file_kept: boolean; text?: string }>
  },
  fileUrl: (id: number, kind: 'context' | 'job_description', inline = false) => `/api/applications/${id}/file?kind=${kind}${inline ? '&inline=1' : ''}`,
  practise: (id: number) => call<{ active: number; applications: Application[] }>(`/api/applications/${id}/practise`, 'POST', {}),
  profiles: () => call<{ scan_queue?: boolean; profiles: string[]; missing: string | null; chrome_profiles?: { dir: string; name: string; email: string }[]; open_models?: string[] }>('/api/companion/jobsearch/profiles'),
  addProfile: (name: string) => call<{ profiles: string[]; missing: string | null }>('/api/companion/jobsearch/profiles', 'POST', { name }),
  signIn: (name: string) => call<{ ok: boolean; detail: string }>('/api/companion/jobsearch/signin', 'POST', { name }),
  scan: (payload: Record<string, unknown>) => call<ScanState>('/api/companion/jobsearch/scan', 'POST', payload),
  progress: () => call<{ done: string[]; read: Record<string, string> }>('/api/jobs/progress'),
  saveProgress: (done: string[], read: Record<string, string> = {}) => call<{ done: string[]; read: Record<string, string> }>('/api/jobs/progress', 'PUT', { done, read }),
  research: (id: number, model: string, updates = false) => call<Report>('/api/companion/jobsearch/research', 'POST', { id, model, ...(updates && { updates }) }),
  /** Since when a check for updates looks: the last research, or the last check. '' without research. */
  updatesSince: (id: number) => call<{ since: string; from: 'research' | 'check' }>(`/api/applications/${id}/research-updates`),
  /** A check has been looked at: its reports are not shown again, and the next one starts from it if it was complete. */
  updatesSeen: (id: number, u: import('./updates').Updates) => call<{ ok: boolean }>(`/api/applications/${id}/research-updates`, 'POST', { seen: u.seen, ...(u.complete && { at: u.checked }) }),
  report: (id: string) => call<Report>('/api/companion/jobsearch/research/' + id),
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
  pre_score: r.pre_score, fit: r.fit, fit_reason: r.fit_reason, description: r.description, scored_by: r.scored_by,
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

/** A role's fit note as its two halves (user, 2026-12-19): why it matches, and the gap. Scans since then keep the gap
 *  after a line "Gap: "; an older note is one text, cut at its first sentence about a gap. */
export function fitParts(text: string): { match: string; gap: string } {
  const at = text.indexOf('\nGap: ')
  if (at >= 0) return { match: text.slice(0, at).trim(), gap: text.slice(at + 6).trim() }
  const sentences = text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [text]
  const i = sentences.findIndex((s, n) => n > 0 && /\bgaps?\b|does not show|shows no|not shown|would be stronger|no description|limited evidence/i.test(s))
  return i < 0 ? { match: text.trim(), gap: '' } : { match: sentences.slice(0, i).join('').trim(), gap: sentences.slice(i).join('').trim() }
}

export type MatchFilters = { mode: string; minFit: number; salary: boolean; minSalary: number; type: string; direct: boolean; days: number }
export const NO_FILTERS: MatchFilters = { mode: '', minFit: 0, salary: false, minSalary: 0, type: '', direct: false, days: 0 }
