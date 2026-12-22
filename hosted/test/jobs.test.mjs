// Job search (jobs.ts): roles kept once, stale ones dropped, and every member sees only their own companies, roles and
// applications. Runs the real SQL on node:sqlite behind a small stand-in for D1.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { applyBoardCooldown, lastBoardScan, legacyQueue, activeApp, adviceKey, applicationsRoute, cleanCompany, cleanJob, coverInstructions, isStale, jobKey, jobsRoute } from '../src/jobs.ts'
import { masterDownload,masterStatements,uploadStatements, currentFiles } from '../src/jobFiles.ts'
import { tailorRoute, uploadResume } from '../src/tailor.ts'

import { letterProblem, LETTER_RULES } from '../src/letterRules.ts'
test('cover letters prefer supported engineering examples and reject evaluation and boilerplate', () => {
  for (const topic of ['embedded software','backend server','low-latency systems at ANZ']) assert.ok(LETTER_RULES.includes(topic))
  assert.equal(letterProblem('I debugged C++ firmware and built backend services. At ANZ I worked around low-latency systems.'), '')
  for (const line of ['I would welcome a call', 'I evaluated LLMs', 'AI model reviewer', 'I worked on coding datasets', 'rating generated answers', 'RLHF']) assert.ok(letterProblem(line))
})

function fakeD1() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../migrations/jobs_2026-12-15.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/return_to_search.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/job_scored_by_2026-12-19.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/job_found_at_2026-12-19.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/company_watch_2026-12-19.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/company_lookups_2026-12-19.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/job_context_2026-12-15.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/tailored_2026-12-16.sql', import.meta.url), 'utf8'))
  db.exec(`CREATE TABLE midsentence_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE midsentence_profiles (user_id INTEGER PRIMARY KEY, resume TEXT NOT NULL DEFAULT '', resume_name TEXT NOT NULL DEFAULT '',
      job_description TEXT NOT NULL DEFAULT '', job_description_name TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '',
      generated_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`)
  db.exec(readFileSync(new URL('../migrations/job_parts_2026-12-16.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/letters_2026-12-16.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/letter_reviews_2026-12-16.sql', import.meta.url), 'utf8'))
  db.exec('CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY); INSERT INTO users(id) VALUES(1)')
  db.exec(readFileSync(new URL('../migrations/resume_files.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/application_uploads.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/application_chat.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/research_versions.sql', import.meta.url), 'utf8'))
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } } },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  })
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map(s => s.all())) }
}
const env = () => ({ DB: fakeD1() })
const req = (method, data) => new Request('https://x/api', { method, headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) })
const call = async (route, ...a) => (await route(...a)).json()
const today = new Date().toISOString().slice(0, 10)
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10)
const profile = async () => ({ resume: 'my resume', resume_name: 'cv.docx' })

test('the same role from two addresses with tracking parameters is one key', () => {
  assert.equal(jobKey('https://www.Example.com/jobs/123/?utm_source=x&gh_src=y', 'A', 'B'), jobKey('https://example.com/jobs/123', 'A', 'B'))
  assert.notEqual(jobKey('https://example.com/jobs/123', 'A', 'B'), jobKey('https://example.com/jobs/124', 'A', 'B'))
  assert.equal(jobKey('https://au.seek.com/job/456', 'A', 'B'), jobKey('https://www.seek.com.au/job/456', 'A', 'B'))
  assert.equal(jobKey('', 'Acme ', ' C++  Engineer'), 'acme|c++ engineer')
})

test('a role needs a company and a title; the fit is clamped and fields are tidied', () => {
  assert.equal(cleanJob({ title: 'x' }, today), null)
  const j = cleanJob({ company: 'Acme', title: 'Engineer', fit: 140, workMode: 'Remote', employmentType: 'Contract', url: 'javascript:alert(1)', posted: 'soon' }, today)
  assert.equal(j.fit, 100); assert.equal(j.work_mode, 'remote'); assert.equal(j.employment_type, 'contract')
  assert.equal(j.url, ''); assert.equal(j.posted, ''); assert.equal(j.found, today)
})

test('an ignored employer is hidden, left out of new saves and scans, and comes back when unignored, for that member only', async () => {
  const e = env()
  const role = (company, n) => ({ company, title: 'Engineer ' + n, url: 'https://jobs.example.com/' + n, posted: today })
  for (const u of [1, 2]) await jobsRoute('/batch', req('POST', { jobs: [role('Arm Ltd', 1), role('Charm', 2)] }), e, u)
  await jobsRoute('/companies/batch', req('POST', { companies: [{ name: 'Arm', ats: 'lever', ats_slug: 'arm' }, { name: 'Charm', ats: 'lever', ats_slug: 'charm' }] }), e, 1)
  assert.equal((await jobsRoute('/ignored', req('POST', { company: 'Arm Ltd' }), e, 1)).status, 422)
  const marks = async (u) => Object.fromEntries((await call(jobsRoute, '', req('GET'), e, u)).jobs.map(j => [j.company, j.ignored]))
  await jobsRoute('/ignored', req('POST', { company: 'Arm Ltd', ignore: true }), e, 1)
  const twice = await call(jobsRoute, '/ignored', req('POST', { company: 'ARM', ignore: true }), e, 1)
  assert.equal(twice.ignored.length, 1)
  assert.deepEqual(await marks(1), { 'Arm Ltd': true, Charm: false })
  assert.deepEqual(await marks(2), { 'Arm Ltd': false, Charm: false })
  assert.deepEqual(await call(jobsRoute, '/batch', req('POST', { jobs: [role('Arm Australia', 3)] }), e, 1), { saved: 0, skipped: 1 })
  const { companies } = await call(jobsRoute, '/companies', req('GET'), e, 1)
  const settings = { keywords: [], sources: { feeds: true, sites: true } }
  assert.deepEqual(scanQueue(companies, settings, 0, {}, Date.now()).pending, ['charm'])
  assert.deepEqual((await call(jobsRoute, '/ignored', req('POST', { company: 'Arm Ltd', ignore: false }), e, 1)).ignored, [])
  assert.deepEqual(await marks(1), { 'Arm Ltd': false, Charm: false })
})

test('stale by posting date, or by the day found when undated', () => {
  assert.equal(isStale({ posted: daysAgo(15), found: today }, today), true)
  assert.equal(isStale({ posted: daysAgo(3), found: today }, today), false)
  assert.equal(isStale({ posted: '', found: daysAgo(20) }, today), true)
  assert.equal(isStale({ posted: '', found: daysAgo(2) }, today), false)
})

test('companies from the Job Hunt page keep their feed and careers address', () => {
  const c = cleanCompany({ _id: 'cba', name: 'Commonwealth Bank', ats: 'Workday', atsSlug: 'cba.wd3.myworkdayjobs.com|cba|CommBank_Careers', careersUrl: 'https://cba.wd3.myworkdayjobs.com/CommBank_Careers', sydney: true, size: 'Enterprise' }, today)
  assert.equal(c.slug, 'cba'); assert.equal(c.ats, 'workday'); assert.equal(c.sydney, 1); assert.ok(c.careers_url.startsWith('https://'))
  assert.equal(cleanCompany({ name: 'X', ats: 'icims' }, today).ats, '')
})

test('a batch adds roles once, keeps the member status on refresh, and drops stale ones', async () => {
  const e = env()
  const role = { company: 'Acme', title: 'C++ Engineer', url: 'https://acme.com/jobs/1', posted: daysAgo(1), fit: 80 }
  let r = await call(jobsRoute, '/batch', req('POST', { jobs: [role, { ...role, url: 'https://acme.com/jobs/1?utm_source=li' }, { company: 'Old', title: 'X', posted: daysAgo(30) }] }), e, 1)
  assert.deepEqual(r, { saved: 2, skipped: 1 })
  let { jobs } = await call(jobsRoute, '', req('GET'), e, 1)
  assert.equal(jobs.length, 1)
  await call(jobsRoute, `/${jobs[0].id}`, req('PUT', { status: 'interested', notes: 'ask Sam' }), e, 1)
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ ...role, fit: 85, posted: '' }] }), e, 1)
  ;({ jobs } = await call(jobsRoute, '', req('GET'), e, 1))
  assert.equal(jobs[0].status, 'interested'); assert.equal(jobs[0].notes, 'ask Sam'); assert.equal(jobs[0].fit, 85)
  assert.equal(jobs[0].posted, daysAgo(1), 'an undated refresh keeps the known posting date')
})

test('an employer keeps when its scans began, how many there were and when it last listed a fitting role', async () => {
  const e = env()
  const co = async () => (await call(jobsRoute, '/companies', req('GET'), e, 1)).companies[0]
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Acme', slug: 'acme' }] }), e, 1)
  assert.deepEqual([(await co()).scans, (await co()).first_scanned, (await co()).last_role], [0, '', ''])
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Acme', slug: 'acme', last_checked: '2026-12-01T01:00:00.000Z' }] }), e, 1)
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Acme', slug: 'acme', last_checked: '2026-12-01T01:00:00.000Z' }] }), e, 1)
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Acme', slug: 'acme', last_checked: '2026-12-05T01:00:00.000Z', last_role: '2026-12-05' }] }), e, 1)
  let c = await co()
  assert.equal(c.scans, 2, 'the same scan sent twice counts once'); assert.ok(c.first_scanned); assert.equal(c.last_role, '2026-12-05')
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', company_slug: 'acme', title: 'Engineer', url: 'https://acme.com/j/9' }] }), e, 1)
  assert.equal((await co()).last_role, new Date().toISOString().slice(0, 10), 'a kept match is a fitting role')
  // a changed search starts every employer's eight weeks again; other settings do not
  await call(jobsRoute, '/settings', req('PUT', { settings: { keywords: ['java'], places: ['sydney'] } }), e, 1)
  await call(jobsRoute, '/settings', req('PUT', { settings: { keywords: ['java'], places: ['sydney'], min_fit: 70 } }), e, 1)
  assert.equal((await co()).scans, 2)
  await call(jobsRoute, '/settings', req('PUT', { settings: { keywords: ['c++'], places: ['sydney'] } }), e, 1)
  c = await co()
  assert.deepEqual([c.scans, c.first_scanned], [0, ''])
  await call(jobsRoute, `/companies/${c.id}/keep`, req('POST', {}), e, 1)
  assert.ok((await co()).first_scanned)
})

test('an employer leaves the list after three lookups found no careers page, and a scan does not add it again', async () => {
  const e = env()
  const names = async () => (await call(jobsRoute, '/companies', req('GET'), e, 1)).companies.map(c => c.name + ':' + c.lookups)
  const looked = d => call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Ghost', site_checked: d }, { name: 'Real', site_checked: d, careers_url: 'https://real.example/careers' }] }), e, 1)
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Ghost' }, { name: 'Real' }] }), e, 1)
  await looked('2026-10-01'); await looked('2026-10-01')
  assert.deepEqual(await names(), ['Ghost:1', 'Real:0'], 'the same lookup saved twice counts once; one that found a page counts none')
  await looked('2026-11-01')
  const third = await looked('2026-12-01')
  assert.deepEqual(third.removed, ['Ghost']); assert.deepEqual(await names(), ['Real:0'])
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Ghost', notes: 'Found in a scan' }] }), e, 1)
  assert.deepEqual(await names(), ['Real:0'], 'not added again by a scan')
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Ghost' }], manual: true }), e, 1)
  assert.equal((await names()).length, 2, 'typed in by the member, it is')
  assert.equal((await call(jobsRoute, '/companies', req('GET'), e, 2)).companies.length, 0)
})

test('no member sees or changes another member\'s roles, companies or applications', async () => {
  const e = env()
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/j/1' }] }), e, 1)
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Acme' }] }), e, 1)
  const mine = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  assert.equal((await call(jobsRoute, '', req('GET'), e, 2)).jobs.length, 0)
  assert.equal((await call(jobsRoute, '/companies', req('GET'), e, 2)).companies.length, 0)
  assert.equal((await jobsRoute(`/${mine[0].id}`, req('PUT', { status: 'applied' }), e, 2)).status, 404)
  await jobsRoute(`/${mine[0].id}`, req('DELETE'), e, 2)
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs.length, 1, 'member 2 could not delete it')
  assert.equal((await applicationsRoute('', req('POST', { job_id: mine[0].id }), e, 2, profile)).status, 404)
  const made = await call(applicationsRoute, '', req('POST', { job_id: mine[0].id }), e, 1, profile)
  assert.equal(made.applications.length, 1)
  assert.equal((await applicationsRoute(`/${made.id}`, req('GET'), e, 2, profile)).status, 404)
  assert.equal((await call(applicationsRoute, '', req('GET'), e, 2, profile)).applications.length, 0)
})

test('returning a shortlist entry restores a search match and preserves work until deletion', async () => {
  const e = env()
  const app = (path, method, body) => call(applicationsRoute, path, req(method, body), e, 1, profile)
  const {id} = await app('', 'POST', {shortlist:true, title:'Engineer', company:'Acme', job_description:'Build things'})
  await app('/'+id, 'PUT', {notes:'Keep this'})
  assert.equal((await applicationsRoute('/'+id+'/return', req('POST'), e, 2, profile)).status,404)
  const back = await app('/'+id+'/return', 'POST')
  assert.equal(back.applications.length,0)
  const [job] = back.jobs
  assert.equal(job.status,'new')
  assert.equal(job.description,'Build things')
  const restored = await app('', 'POST', {shortlist:true, job_id:job.id})
  assert.equal(restored.id,id)
  assert.equal(restored.applications[0].notes,'Keep this')
  await app('/'+id+'/return','POST')
  await call(jobsRoute,'/'+job.id,req('PUT',{status:'not_interested'}),e,1)
  await call(jobsRoute,'/'+job.id,req('DELETE'),e,1)
  assert.equal((await call(jobsRoute,'',req('GET'),e,1)).jobs.length,0)
  assert.equal((await applicationsRoute('/'+id,req('GET'),e,1,profile)).status,404)
})

test('the shortlist carries the match score from the job search, and none for a role added by hand', async () => {
  const e = env()
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/jobs/7', posted: daysAgo(1), fit: 82, pre_score: 9 }] }), e, 1)
  const [job] = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  await call(applicationsRoute, '', req('POST', { job_id: job.id, shortlist: true }), e, 1, profile)
  await call(applicationsRoute, '', req('POST', { company: 'Other', title: 'Developer', shortlist: true }), e, 1, profile)
  const { applications } = await call(applicationsRoute, '', req('GET'), e, 1, profile)
  const of = company => applications.find(a => a.company === company)
  assert.deepEqual([of('Acme').fit, of('Acme').pre_score], [82, 9])
  assert.deepEqual([of('Other').fit, of('Other').pre_score], [null, null])
})

test('a later scan fills an empty shortlist description and preserves edits', async () => {
  const e = env()
  const scan = description => call(jobsRoute, '/batch', req('POST', { jobs: [
    { company: 'Acme', title: 'Engineer', url: 'https://acme.com/j/1', description }
  ] }), e, 1)
  await scan('')
  const [job] = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  const { id } = await call(applicationsRoute, '', req('POST', { job_id: job.id, shortlist: true }), e, 1, profile)
  await scan('Build things.')
  const list = await call(applicationsRoute, '', req('GET'), e, 1, profile)
  assert.equal(list.applications[0].jd_preview, 'Build things.')
  await call(applicationsRoute, '/'+id, req('PUT', {job_description:'Edited'}), e, 1, profile)
  await scan('Build things in C++.')
  assert.equal((await call(applicationsRoute, '/'+id, req('GET'), e, 1, profile)).application.job_description, 'Edited')
})

test('applying keeps copies of the job description and resume, and marks the role applied', async () => {
  const e = env()
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/j/1', description: 'Build things in C++.' }] }), e, 1)
  const [job] = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  await call(jobsRoute, `/${job.id}`, req('PUT', { cover_letter: 'Dear Hiring Team' }), e, 1)
  const { id } = await call(applicationsRoute, '', req('POST', { job_id: job.id }), e, 1, profile)
  const { application } = await call(applicationsRoute, `/${id}`, req('GET'), e, 1, profile)
  assert.equal(application.job_description, 'Build things in C++.'); assert.equal(application.resume, 'my resume')
  assert.equal(application.cover_letter, 'Dear Hiring Team')
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs[0].status, 'applied')
  assert.equal((await applicationsRoute(`/${id}`, req('PUT', { status: 'hired' }), e, 1, profile)).status, 422)
  await call(applicationsRoute, `/${id}`, req('PUT', { status: 'interviewing', documents: [{ name: 'Selection criteria', text: 'My answers' }] }), e, 1, profile)
  const again = (await call(applicationsRoute, `/${id}`, req('GET'), e, 1, profile)).application
  assert.equal(again.status, 'interviewing'); assert.deepEqual(JSON.parse(again.documents_json), [{ name: 'Selection criteria', text: 'My answers' }])
})

test('practising for a job swaps in its description and questions, and swaps the earlier ones back', async () => {
  const e = env()
  const db = e.DB
  await db.prepare("INSERT INTO midsentence_profiles (user_id, resume, job_description, job_description_name, context, generated_json) VALUES (1, 'cv', 'Old JD', 'old.pdf', 'Old research', '{\"old\":1}')").run()
  const a = await call(applicationsRoute, '', req('POST', { company: 'Acme', title: 'C++ Engineer', job_description: 'Acme JD', context: 'Acme research' }), e, 1, profile)
  const b = await call(applicationsRoute, '', req('POST', { company: 'Beta', title: 'Java Developer', job_description: 'Beta JD' }), e, 1, profile)
  assert.equal(await activeApp(e, 1), 0)
  await call(applicationsRoute, `/${a.id}/practise`, req('POST', {}), e, 1, profile)
  let p = await db.prepare('SELECT * FROM midsentence_profiles WHERE user_id = 1').first()
  assert.equal(p.job_description, 'Acme JD'); assert.equal(p.job_description_name, 'Acme: C++ Engineer'); assert.equal(p.resume, 'cv')
  assert.equal(p.context, 'Acme research', 'the research belongs to the job')
  await db.prepare('UPDATE midsentence_profiles SET generated_json = \'{"acme":1}\' WHERE user_id = 1').run() // questions written for Acme
  await call(applicationsRoute, `/${b.id}/practise`, req('POST', {}), e, 1, profile)
  p = await db.prepare('SELECT * FROM midsentence_profiles WHERE user_id = 1').first()
  assert.equal(p.job_description, 'Beta JD'); assert.equal(p.generated_json, '{}'); assert.equal(p.context, '')
  await call(applicationsRoute, `/${a.id}/practise`, req('POST', {}), e, 1, profile)
  p = await db.prepare('SELECT * FROM midsentence_profiles WHERE user_id = 1').first()
  assert.equal(p.generated_json, '{"acme":1}', 'Acme\'s questions came back')
  await call(applicationsRoute, `/${a.id}`, req('PUT', { job_description: 'Acme JD, edited' }), e, 1, profile)
  assert.equal((await db.prepare('SELECT job_description FROM midsentence_profiles WHERE user_id = 1').first()).job_description, 'Acme JD, edited')
  await call(applicationsRoute, '/0/practise', req('POST', {}), e, 1, profile)
  p = await db.prepare('SELECT * FROM midsentence_profiles WHERE user_id = 1').first()
  assert.equal(p.job_description, 'Old JD'); assert.equal(p.generated_json, '{"old":1}'); assert.equal(p.context, 'Old research')
  assert.equal((await db.prepare('SELECT context FROM midsentence_applications WHERE id = ?').bind(a.id).first()).context, 'Acme research')
  await call(applicationsRoute, `/${b.id}/practise`, req('POST', {}), e, 1, profile)
  await call(applicationsRoute, `/${b.id}`, req('DELETE'), e, 1, profile)
  assert.equal(await activeApp(e, 1), 0, 'deleting the job practised for goes back to the earlier one')
  assert.equal((await db.prepare('SELECT job_description FROM midsentence_profiles WHERE user_id = 1').first()).job_description, 'Old JD')
  assert.equal((await applicationsRoute(`/${a.id}/practise`, req('POST', {}), e, 2, profile)).status, 404, 'another member cannot practise for it')
  assert.equal(adviceKey(0, 's/g/q'), 's/g/q'); assert.equal(adviceKey(7, 's/g/q'), '7@s/g/q')
})

test('search settings are kept per member', async () => {
  const e = env()
  await call(jobsRoute, '/settings', req('PUT', { settings: { keywords: ['c++'] } }), e, 1)
  assert.deepEqual((await call(jobsRoute, '/settings', req('GET'), e, 1)).settings, { keywords: ['c++'] })
  assert.equal((await call(jobsRoute, '/settings', req('GET'), e, 2)).settings, null)
})

test('the member chooses how many days a role stays, and may keep the ones marked Interested', async () => {
  const e = env()
  const old = { company: 'Old', title: 'Engineer', url: 'https://old.com/1', posted: daysAgo(10), fit: 70 }
  const older = { company: 'Older', title: 'Engineer', url: 'https://older.com/1', posted: daysAgo(10), fit: 60 }
  await call(jobsRoute, '/batch', req('POST', { jobs: [old, older] }), e, 1)
  let { jobs } = await call(jobsRoute, '', req('GET'), e, 1)
  assert.equal(jobs.length, 2, 'the default of 14 days keeps both')
  await call(jobsRoute, `/${jobs.find((j) => j.company === 'Old').id}`, req('PUT', { status: 'interested' }), e, 1)
  await call(jobsRoute, '/settings', req('PUT', { settings: { keep_days: 7 } }), e, 1)
  ;({ jobs } = await call(jobsRoute, '', req('GET'), e, 1))
  assert.equal(jobs.length, 0, '7 days drops a role posted 10 days ago, interested or not')
  await call(jobsRoute, '/batch', req('POST', { jobs: [old] }), e, 1)
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs.length, 0, 'and a stale role is not added again')
  await call(jobsRoute, '/settings', req('PUT', { settings: { keep_days: 30 } }), e, 1)
  await call(jobsRoute, '/batch', req('POST', { jobs: [old] }), e, 1)
  const kept = (await call(jobsRoute, '', req('GET'), e, 1)).jobs[0]
  await call(jobsRoute, `/${kept.id}`, req('PUT', { status: 'interested' }), e, 1)
  await call(jobsRoute, '/settings', req('PUT', { settings: { keep_days: 7, keep_interested: true } }), e, 1)
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs.length, 1, 'an Interested role stays when the member keeps those')
  assert.equal((await call(jobsRoute, '', req('GET'), e, 2)).jobs.length, 0, 'another member has their own rule and roles')
})

test('a paused scan keeps where it got to for the member alone', async () => {
  const e = env()
  assert.deepEqual(await call(jobsRoute, '/progress', req('GET'), e, 1), { done: [], read: {} })
  await call(jobsRoute, '/progress', req('PUT', { done: ['seek:a', 'seek:b', 3, 'x'.repeat(200)] }), e, 1)
  assert.deepEqual(await call(jobsRoute, '/progress', req('GET'), e, 1), { done: ['seek:a', 'seek:b'], read: {} })
  assert.deepEqual(await call(jobsRoute, '/progress', req('GET'), e, 2), { done: [], read: {} })
  await call(jobsRoute, '/progress', req('PUT', { done: [] }), e, 1)
  assert.deepEqual(await call(jobsRoute, '/progress', req('GET'), e, 1), { done: [], read: {} })
  assert.equal((await jobsRoute('/progress', req('PUT', { done: 'no' }), e, 1)).status, 422)
})

test('undo apply removes the application and puts the role back as Interested', async () => {
  const e = env()
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/jobs/9', posted: daysAgo(1), fit: 70 }] }), e, 1)
  const job = (await call(jobsRoute, '', req('GET'), e, 1)).jobs[0]
  const a = await call(applicationsRoute, '', req('POST', { job_id: job.id }), e, 1, profile)
  await call(applicationsRoute, `/${a.id}/practise`, req('POST', {}), e, 1, profile)
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs[0].status, 'applied')
  assert.equal((await call(jobsRoute, `/${job.id}/unapply`, req('POST', {}), e, 2)).jobs.length, 0, 'another member cannot undo it')
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs[0].status, 'applied')
  const r = await call(jobsRoute, `/${job.id}/unapply`, req('POST', {}), e, 1)
  assert.equal(r.jobs[0].status, 'interested')
  const list = await call(applicationsRoute, '', req('GET'), e, 1, profile)
  assert.equal(list.applications.length, 0); assert.equal(list.active, 0, 'practice went back to the earlier job')
  const b = await call(applicationsRoute, '', req('POST', { job_id: job.id }), e, 1, profile)
  const u = await call(applicationsRoute, `/${b.id}/undo`, req('POST', {}), e, 1, profile)
  assert.equal(u.applications.length, 0)
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs[0].status, 'interested')
})

test("the member's cover letter instructions are read back, trimmed and capped", async () => {
  const e = env()
  assert.equal(await coverInstructions(e, 1), '')
  await call(jobsRoute, '/settings', req('PUT', { settings: { cover_instructions: '  Do not describe my projects at length.  ' } }), e, 1)
  assert.equal(await coverInstructions(e, 1), 'Do not describe my projects at length.')
  assert.equal(await coverInstructions(e, 2), '', 'another member has their own')
  await call(jobsRoute, '/settings', req('PUT', { settings: { cover_instructions: 'x'.repeat(5000) } }), e, 1)
  assert.equal((await coverInstructions(e, 1)).length, 1500)
})

test('when each search was last read is kept, merged, and old entries drop out', async () => {
  const e = env()
  const now = new Date().toISOString()
  const old = new Date(Date.now() - 40 * 864e5).toISOString()
  await call(jobsRoute, '/progress', req('PUT', { done: [], read: { 'seek:a': now, 'seek:b': old, 'bad:c': 'yesterday' } }), e, 1)
  let r = await call(jobsRoute, '/progress', req('GET'), e, 1)
  assert.deepEqual(Object.keys(r.read), ['seek:a', 'boards'], 'a 40 day old entry and a bad date are dropped')
  await call(jobsRoute, '/progress', req('PUT', { done: [], read: { 'linkedin:a': now } }), e, 1)
  r = await call(jobsRoute, '/progress', req('GET'), e, 1)
  assert.deepEqual(Object.keys(r.read).sort(), ['boards', 'linkedin:a', 'seek:a'], 'a later scan adds to what was read')
  assert.deepEqual((await call(jobsRoute, '/progress', req('GET'), e, 2)).read, {}, 'another member has their own')
})

test('roles from an employer feed stay as long as the feed window, boards by the keep rule', async () => {
  const e = env()
  const board = { company: 'Board Co', title: 'Engineer', url: 'https://b.test/1', posted: daysAgo(20), direct: false }
  const feed = { company: 'Feed Co', title: 'Engineer', url: 'https://f.test/1', posted: daysAgo(20), direct: true }
  await call(jobsRoute, '/batch', req('POST', { jobs: [board, feed] }), e, 1)
  assert.deepEqual((await call(jobsRoute, '', req('GET'), e, 1)).jobs.map((j) => j.company), ['Feed Co'], 'a 20 day old board role is past the 14 day keep rule, a feed role is inside the 30 day feed window')
  await call(jobsRoute, '/settings', req('PUT', { settings: { feed_days: 10 } }), e, 1)
  assert.equal((await call(jobsRoute, '', req('GET'), e, 1)).jobs.length, 0, 'a feed window shorter than the keep rule is the keep rule (14 days): the 20 day old feed role goes')
  await call(jobsRoute, '/settings', req('PUT', { settings: { keep_days: 14, feed_days: 30 } }), e, 1)
  await call(jobsRoute, '/batch', req('POST', { jobs: [feed, { ...feed, url: 'https://f.test/2', posted: daysAgo(50) }] }), e, 1)
  assert.deepEqual((await call(jobsRoute, '', req('GET'), e, 1)).jobs.map((j) => j.url), ['https://f.test/1'], 'a 50 day old feed role is not added')
})

test('the same role and the same employer under other addresses and spellings are kept once', async () => {
  const e = env()
  const base = { company: 'Nasdaq', title: 'Senior Core Java Developer - Trading', location: 'Sydney, NSW', posted: daysAgo(2), fit: 85, direct: false }
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ ...base, url: 'https://www.linkedin.com/jobs/search/?keywords=java&location=Sydney' }, { ...base, company: 'Nasdaq Inc', url: 'https://www.linkedin.com/jobs/view/4499366135', fit: 88 }] }), e, 1)
  let jobs = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  assert.equal(jobs.length, 1, 'two copies in one batch are one role')
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ ...base, url: 'https://www.linkedin.com/jobs/search/?keywords=other&location=Sydney', salary: '$200k - $220k' }] }), e, 1)
  jobs = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  assert.equal(jobs.length, 1, 'a later search finding it again adds nothing')
  assert.equal(jobs[0].salary, '$200k - $220k', 'but what it knows fills a gap')
  assert.ok(!jobs[0].url.includes('/jobs/search'), 'a search link is never the role address')
  await call(jobsRoute, '/companies/batch', req('POST', { companies: [{ name: 'Fiserv', ats: '', careers_url: '' }, { name: 'Fiserv Australia', ats: 'workday', ats_slug: 'fiserv.wd5.myworkdayjobs.com|fiserv|EXT' }, { name: 'Macquarie Group' }, { name: 'Macquarie Technology Group' }] }), e, 1)
  const cos = (await call(jobsRoute, '/companies', req('GET'), e, 1)).companies
  assert.deepEqual(cos.map((c) => c.name).sort(), ['Fiserv', 'Macquarie Group', 'Macquarie Technology Group'], 'Fiserv Australia is Fiserv; Macquarie Technology Group is another employer')
  assert.equal(cos.find((c) => c.name === 'Fiserv').ats, 'workday', 'the feed the new spelling knew went to the one already there')
})

// Tailored resumes (tailor.ts) with stand-in writers: what each step keeps, and that it stays with the member and the job.
const MASTER = 'Jane Doe\n\nExperience\n- Built trading systems in C++ at Acme, 2019-2023.\n'.padEnd(400, '.')
const tailorDeps = (calls = []) => ({
  master: async () => ({ resume: MASTER, resume_name: 'cv.docx' }),
  projects: async () => '',
  gaps: async (master, job) => (calls.push(['gaps', job.title]), { questions: [{ id: 'k8s', need: 'Kubernetes', ask: 'Have you run Kubernetes?' }, { id: 'lead', need: 'Leading a team', ask: 'Have you led a team?' }], summary: 'Close fit.', by: 'Claude Code' }),
  write: async (master, job, projects, answers, revise) => {
    calls.push(['write', answers.map((a) => a.answer), revise?.request ?? null])
    return { resume: `${revise ? revise.current : master}\n${revise ? revise.request : 'Profile for ' + job.title}`.padEnd(250, ' '), changes: [{ kind: 'added', what: 'Kubernetes at Acme', why: 'The job asks for it', from: 'answers' }], reply: 'Done.', questions: revise ? [{ id: 'aws', need: 'AWS', ask: 'Have you used AWS?' }] : [], by: 'Claude Code' }
  },
})
const tailor = async (kind, id, sub, method, body, e, user, deps = tailorDeps()) => (await tailorRoute(kind, id, sub, req(method, body), e, user, deps)).json()

test('a tailored resume: questions, answers, a first version, a revision, a hand edit and undo', async () => {
  const e = env(), calls = []
  const deps = tailorDeps(calls)
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', title: 'Platform Engineer', url: 'https://acme.com/j/1', description: 'Kubernetes and C++.' }] }), e, 1)
  const [job] = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  assert.equal((await tailor('job', job.id, '', 'GET', undefined, e, 1, deps)).tailored, null)
  const q = await tailor('job', job.id, '/questions', 'POST', {}, e, 1, deps)
  assert.equal(q.tailored.questions.length, 2); assert.equal(q.tailored.summary, 'Close fit.')
  await tailor('job', job.id, '/answers', 'PUT', { answers: { k8s: 'Yes, at Acme for two years', nope: 'x' } }, e, 1, deps)
  const w = await tailor('job', job.id, '/write', 'POST', { answers: { lead: 'No' } }, e, 1, deps)
  assert.deepEqual(calls.at(-1), ['write', ['Yes, at Acme for two years', 'No'], null], 'only answers to listed questions are sent')
  assert.equal(w.tailored.versions.length, 1); assert.equal(w.tailored.versions[0].note, 'First draft'); assert.equal(w.by, 'Claude Code')
  const c = await tailor('job', job.id, '/chat', 'POST', { ask: 'Lead with C++' }, e, 1, deps)
  assert.equal(c.tailored.versions.length, 2); assert.equal(c.tailored.chat[0].q, 'Lead with C++')
  assert.ok(c.tailored.questions.some((x) => x.id === 'aws'), 'a new question from the revision joins the list')
  const h = await tailor('job', job.id, '/resume', 'PUT', { resume: 'My own edit' }, e, 1, deps)
  assert.equal(h.tailored.versions.at(-1).by, 'you')
  const u = await tailor('job', job.id, '/undo', 'POST', {}, e, 1, deps)
  assert.equal(u.tailored.versions.length, 2); assert.match(u.tailored.versions.at(-1).resume, /Lead with C\+\+/)
  assert.equal(u.master_changed, false)
  const changed = { ...deps, master: async () => ({ resume: MASTER + ' more', resume_name: 'cv.docx' }) }
  assert.equal((await tailor('job', job.id, '', 'GET', undefined, e, 1, changed)).master_changed, true)
})

test('a tailored resume belongs to its member, goes with the role into the application and back on undo', async () => {
  const e = env(), deps = tailorDeps()
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/j/2', description: 'C++.' }] }), e, 1)
  const [job] = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  assert.equal((await tailorRoute('job', job.id, '', req('GET'), e, 2, deps)).status, 404, 'another member cannot see it')
  assert.equal((await tailorRoute('job', job.id, '/write', req('POST', {}), e, 2, deps)).status, 404)
  await tailor('job', job.id, '/write', 'POST', {}, e, 1, deps)
  const { id } = await call(applicationsRoute, '', req('POST', { job_id: job.id }), e, 1, profile)
  const app = (await call(applicationsRoute, `/${id}`, req('GET'), e, 1, profile)).application
  assert.match(app.resume, /Profile for Engineer/, 'the tailored copy is the resume sent'); assert.equal(app.resume_name, 'Tailored for Acme')
  assert.equal((await tailor('job', job.id, '', 'GET', undefined, e, 1, deps)).tailored, null, 'it moved to the application')
  assert.equal((await tailor('app', id, '', 'GET', undefined, e, 1, deps)).tailored.versions.length, 1)
  await tailor('app', id, '/chat', 'POST', { ask: 'Shorter' }, e, 1, deps)
  assert.match((await call(applicationsRoute, `/${id}`, req('GET'), e, 1, profile)).application.resume, /Shorter/, 'the copy sent follows the current version')
  await call(applicationsRoute, `/${id}/undo`, req('POST', {}), e, 1, profile)
  assert.equal((await tailor('job', job.id, '', 'GET', undefined, e, 1, deps)).tailored.versions.length, 2, 'back with the role')
  await jobsRoute(`/${job.id}`, req('DELETE'), e, 1)
  assert.equal((await tailorRoute('job', job.id, '', req('GET'), e, 1, deps)).status, 404)
})

test('tailoring needs a master resume and a job description', async () => {
  const e = env()
  await call(jobsRoute, '/batch', req('POST', { jobs: [{ company: 'Acme', title: 'Engineer', url: 'https://acme.com/j/3' }] }), e, 1)
  const [job] = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  assert.equal((await tailorRoute('job', job.id, '/write', req('POST', {}), e, 1, tailorDeps())).status, 409)
  const none = { ...tailorDeps(), master: async () => ({ resume: '', resume_name: '' }) }
  assert.equal((await tailorRoute('job', job.id, '/questions', req('POST', {}), e, 1, none)).status, 409)
})

test('one board scan pauses every board across profiles, leaving direct companies available', async () => {
  const e = env()
  const now = Date.now()
  const stamp = new Date(now - 864e5).toISOString()
  await call(jobsRoute, '/progress', req('PUT', { done: [], read: { 'chrome:Default:seek:engineer': stamp } }), e, 1)
  const last = await lastBoardScan(e, 1)
  assert.equal(last, Date.parse(stamp))
  assert.equal(await lastBoardScan(e, 2), 0)
  const scan = { my_chrome: true, my_chrome_profile: 'Profile 2', sources: { feeds: true, sites: true, glassdoor: true } }
  applyBoardCooldown(scan, last, now)
  assert.deepEqual(scan.sources, { feeds: true, sites: true, seek: false, linkedin: false, glassdoor: false, apsjobs: false, iworkfornsw: false })
  assert.equal(scan.my_chrome, false)
  for (const days of [0, 3]) {
    const due = { reread_days: days, sources: { glassdoor: true } }
    applyBoardCooldown(due, last, days ? last + 3 * 864e5 : now)
    assert.equal(due.sources.glassdoor, true)
  }
  const pages = Object.fromEntries(Array.from({ length: 620 }, (_, i) => ['site:' + i, new Date(now).toISOString()]))
  await call(jobsRoute, '/progress', req('PUT', { done: [], read: pages }), e, 1)
  assert.equal(await lastBoardScan(e, 1), last)
})

test('legacy board matches count, direct employer results do not extend the cooldown', async () => {
  const e = env()
  const save = async job => call(jobsRoute, '/batch', req('POST', { jobs: [job] }), e, 1)
  await save({ company: 'A', title: 'Software Engineer', direct: true, found: today })
  assert.equal(await lastBoardScan(e, 1), 0)
  await save({ company: 'B', title: 'Developer', direct: false, found: daysAgo(1), source: 'Your Chrome' })
  assert.equal(await lastBoardScan(e, 1), Date.parse(daysAgo(1)))
})

import { scanQueue } from '../../frontend/src/jobs/queue.ts'

test('scan queue rotates pending companies and uses separate board and employer clocks', () => {
  const now = Date.now(), hour = 3600000
  const settings = { sources: { seek: true, feeds: true, sites: true }, keywords: ['dev'], companies_per_scan: 2 }
  const companies = ['a','b','c','d'].map((slug,i) => ({ name: slug, slug, ats: 'lever', ats_slug: slug,
    last_checked: i === 0 ? '' : new Date(now - [0, 72, 71, 96][i] * hour).toISOString() }))
  const plan = scanQueue(companies, settings, now - 71 * hour, {}, now)
  assert.deepEqual(plan.pending, ['a','d'])
  assert.equal(plan.boardPending, false)
  assert.equal(plan.rows.find(r=>r.c.slug==='c').due, now+hour)
  assert.deepEqual(scanQueue(companies,{...settings,employer_days:1,companies_per_scan:0},now,{},now).pending,['a','d','b','c'])
  assert.deepEqual(plan.rows.map(r => r.state), ['Pending', 'Pending', 'Queued', 'Waiting'])
  companies[0].last_checked = new Date(now).toISOString()
  const next = scanQueue(companies, settings, now - 71 * hour, {}, now + hour)
  assert.equal(next.boardPending, true)
  assert.equal(next.rows.at(-1).c.slug, 'a')
  assert.deepEqual(next.pending, ['d', 'b'])
})

test('discovery never overwrites saved feeds or site recipes', async () => {
  const e = env()
  const save = (companies, discovery) => call(jobsRoute, '/companies/batch', req('POST', {companies, discovery}), e, 1)
  await save([{name:'Acme', ats:'lever', ats_slug:'acme',site_how:'recipe',last_checked:'2026-12-16T06:01:02.123Z'}])
  await save([{name:'Acme', careers_url:'https://other.example'}, {name:'Acme Pty Ltd'}],true)
  const {companies} = await call(jobsRoute, '/companies',req('GET'),e,1)
  assert.equal(companies.length,1)
  assert.equal(companies[0].ats_slug,'acme')
  assert.equal(companies[0].site_how,'recipe')
  assert.equal(companies[0].last_checked,'2026-12-16T06:01:02.123Z')
})

import { profileBackup } from '../src/profileBackup.ts'
import { emptyBackup, fingerprint } from '../../frontend/src/profile/backup.ts'

test('profile JSON round trip is private, additive and rejects stale or invalid imports', async () => {
  const e = env()
  for (const sql of [
    "CREATE TABLE midsentence_stories (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, story TEXT, advice TEXT, updated_at TEXT, included INTEGER DEFAULT 1)",
    "CREATE TABLE midsentence_projects (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, url TEXT, description TEXT, readme TEXT, updated_at TEXT)",
    "CREATE TABLE midsentence_documents (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, text TEXT, kind TEXT, updated_at TEXT)",
    "CREATE TABLE midsentence_advice (user_id INTEGER, body_json TEXT)",
    "INSERT INTO midsentence_profiles (user_id,resume,job_description,context) VALUES (1,'Current','Existing role','Context')",
    "INSERT INTO midsentence_advice VALUES (1,'cached')",
  ]) await e.DB.prepare(sql).run()
  const read = async (id = 1) => call(profileBackup, req('GET'), e, id)
  const post = async (profile, useResume, before, id = 1) => profileBackup(req('POST', { profile, useResume, before }), e, id)
  const before = await fingerprint(await read())
  const part = {ok:true,note:'Example'}
  const advice = {parts:{situation:part,task:part,action:part,result:part},score:4,better:'Example',fits:[],tips:[],for:'hash'}
  const incoming = { ...emptyBackup('New', 'new.txt'), versions:[{name:'One',text:'Saved'}],
    stories:[{title:'One',story:'Fixture',advice,included:false}], projects:[{name:'Tool',url:'',description:'Example',readme:'README'}] }
  assert.equal((await post({...incoming, projects:[{...incoming.projects[0],url:'javascript:void(0)'}]},true,before)).status,422)
  assert.equal(await fingerprint(await read()),before)
  assert.equal((await post(incoming,false,before)).status,200)
  assert.equal((await read()).resume,'Current')
  assert.equal((await post(incoming,true,before)).status,409)
  assert.equal((await post(incoming,true,await fingerprint(await read()))).status,200)
  assert.deepEqual(await read(),incoming)
  assert.deepEqual(await read(2),emptyBackup())
  assert.equal((await post(await read(),true,await fingerprint(await read(2)),2)).status,200)
  assert.deepEqual(await read(2), incoming)
  assert.equal((await e.DB.prepare('SELECT job_description FROM midsentence_profiles WHERE user_id=1').first()).job_description,'Existing role')
  assert.equal(await e.DB.prepare('SELECT 1 FROM midsentence_advice WHERE user_id=1').first(),null)
})

test('older PC companions receive only pending scan targets and retain known employer names', () => {
  const a = {name:'A',slug:'a',ats:'lever',ats_slug:'a'}
  const b = {name:'B',slug:'b',careers_url:'https://b.example'}
  const scan = { companies:[a,b], pending_employers:['a'], done:['site:a'], read:{'site:a':'2026-12-16'} }
  legacyQueue(scan)
  assert.deepEqual(scan.companies, [a,{name:'B',slug:'b'}])
  assert.deepEqual(scan.done,[])
  assert.deepEqual(scan.read,{})
})

import { jobSteps } from '../src/jobModels.ts'

test('one job model overrides order and refuses unavailable or mismatched providers', () => {
  const steps = [{p:'codex',model:'codex'}, {p:'claude_code',model:'sonnet'}]
  assert.deepEqual(jobSteps(steps,'pick:claude_code:opus'), [{p:'claude_code',model:'opus'}])
  assert.deepEqual(jobSteps(steps,'pick:codex:codex:gpt-5'), [{p:'codex',model:'codex:gpt-5'}])
  assert.deepEqual(jobSteps(steps,'pick:api_openai:gpt-5'), [])
  assert.deepEqual(jobSteps(steps,'pick:claude_code:codex'), [])
  assert.equal(jobSteps(steps,''), steps)
})

test('shortlist preserves a complete posting, practice and letter through promotion', async () => {
  const e = env()
  const role = {company:'Example', title:'Developer',url:'https://example.org/jobs/1'}
  const description = 'Complete posting '.repeat(500)
  for (const text of ['Summary', description, 'Short']) {
    await call(jobsRoute,'/batch',req('POST',{jobs:[{...role,description:text}]}),e,1)
  }
  const job = async () => (await call(jobsRoute,'',req('GET'),e,1)).jobs[0]
  const job_id = (await job()).id
  const save = () => call(applicationsRoute,'',req('POST',{job_id,shortlist:true}),e,1,profile)
  const {id,applications} = await save()
  assert.equal(applications[0].applied_at,'')
  assert.equal(applications[0].status,'shortlisted')
  assert.equal((await job()).status,'interested')
  assert.equal((await save()).id,id)
  const update = data => call(applicationsRoute,'/'+id,req('PUT',data),e,1,profile)
  await update({cover_letter:'Example letter'})
  await call(applicationsRoute,'/'+id+'/practise',req('POST',{}),e,1,profile)
  await update({markApplied:true})
  const {application} = await call(applicationsRoute,'/'+id,req('GET'),e,1,profile)
  assert.equal(application.job_description,description.trim())
  assert.equal(application.cover_letter,'Example letter')
  assert.ok(application.applied_at)
  assert.equal((await job()).status,'applied')
  assert.equal(await activeApp(e,1),id)
})

import { fileParts, storeFile } from '../src/jobFiles.ts'
test('original file bytes stay private and survive multipart storage and replacement', async () => {
  const db = fakeD1()
  for (const size of [4000000, 321]) {
    const bytes = Uint8Array.from({length:size}, (_,i)=>i%251)
    const file = new File([bytes], 'Original.pdf')
    await db.batch(storeFile(db, 12, 2, 'context', file, bytes.buffer, today))
    assert.equal((await fileParts(db, 13, 2, 'context')).results.length, 0)
    const {results} = await fileParts(db, 12, 2, 'context')
    assert.equal(results[0].name, file.name)
    assert.ok(Buffer.from(results.map(r => r.data_b64).join(''), 'base64').equals(bytes))
  }
})

import { writeJobDocument } from '../src/coach.ts'
test('a cover letter gets one rewrite and repeated violations are refused', async () => {
  const generate = (kind, ask, run) => writeJobDocument({run}, kind, {title:'Developer',company:'Fixture',description:''}, {resume:'Firmware'}, '', ask)
  let calls = 0
  const written = await generate('cover_letter', '', async (_, input) => {
    assert.ok(input.messages[0].content.includes(LETTER_RULES))
    return {response:{text: ++calls === 1 ? 'I evaluated AI models.' : 'I debugged firmware.'}}
  })
  assert.equal(written.text, 'I debugged firmware.')
  assert.equal(calls, 2)
  await assert.rejects(generate('document','Write a cover letter',async () => ({response:{text:'I would welcome a chat.'}})), /previous letter is unchanged/)
})

import { writingJob } from '../src/jobs.ts'
test('letters use the job revision and only its own research and examples', async () => {
  const e = env()
  await call(jobsRoute, '/batch', req('POST', { jobs: [{company:'Fixture', title:'Engineer', description:'Firmware',url:'https://example.org/j'}] }), e, 1)
  const [job] = (await call(jobsRoute, '', req('GET'), e, 1)).jobs
  const revise = (owner,resume) => e.DB.prepare('INSERT INTO midsentence_tailored (user_id,owner,state_json,updated_at) VALUES (1,?,?,?)').bind(owner, JSON.stringify({versions:[{resume}]}),today).run()
  await revise('job:'+job.id,'First revision')
  assert.equal((await writingJob(e,1,'job',job.id)).resume,'First revision')
  const {id} = await call(applicationsRoute,'',req('POST',{job_id:job.id,shortlist:true}),e,1,profile)
  await e.DB.prepare('UPDATE midsentence_applications SET context=?, job_description=? WHERE id=?').bind('x'.repeat(17000)+'PDF finding','Edited vacancy',id).run()
  await e.DB.prepare('UPDATE midsentence_tailored SET state_json=? WHERE owner=?').bind(JSON.stringify({versions:[{resume:'Newest revision'}]}),'app:'+id).run()
  assert.equal(await writingJob(e,2,'application',id),null)
  for (const [kind,key] of [['job',job.id],['application',id]]) {
    const row = await writingJob(e,1,kind,key)
    await writeJobDocument({run: async (_,input) => {
      const prompt=input.messages[1].content
      for (const term of ['Newest revision','PDF finding','Edited vacancy','Story one','Project two']) assert.ok(prompt.includes(term), term)
      assert.ok(!prompt.includes('First revision'))
      return {response:{text:'I built firmware.'}}
    }},'cover_letter',row,row,'Story one and Project two','')
  }
})

import { letterState } from '../src/letters.ts'
test('letter history preserves old drafts, questions and revisions across shortlist and undo', async () => {
  const e=env()
  await call(jobsRoute,'/batch',req('POST',{jobs:[{company:'Test',title:'Engineer',url:'https://example.org/job',source:'SEEK'}]}),e,1)
  const [job]=(await call(jobsRoute,'',req('GET'),e,1)).jobs
  await call(jobsRoute,'/'+job.id,req('PUT',{cover_letter:'Legacy'}),e,1)
  const state=()=>letterState(e,1,'job',job.id)
  assert.equal(await letterState(e,2,'job',job.id),null)
  await (await state()).save('Second','','','Fixture')
  await (await state()).save('','Why?','Explanation','Fixture')
  assert.equal((await state()).previous,'Second')
  const {id}=await call(applicationsRoute,'',req('POST',{job_id:job.id,shortlist:true}),e,1,profile)
  const app=await letterState(e,1,'application',id)
  assert.deepEqual(app.entries.map(x=>x.draft),['Legacy','Second',''])
  assert.equal((await writingJob(e,1,'application',id)).source,'SEEK')
  await app.save('Third','Shorten','Done','Fixture')
  await call(applicationsRoute,'/'+id+'/undo',req('POST',{}),e,1,profile)
  assert.equal((await state()).previous,'Third')
  assert.equal((await state()).entries.length,4)
  await call(jobsRoute,'/'+job.id,req('DELETE'),e,1)
  assert.equal((await e.DB.prepare('SELECT COUNT(*) AS n FROM midsentence_letters').first()).n,0)
})
test('a letter written by hand or kept from before is graded in place, never reworded, and only by its owner', async () => {
  const e=env()
  const saved=await call(jobsRoute,'/batch',req('POST',{jobs:[{company:'A',title:'B',url:'https://x.test/own'}]}),e,1)
  const job=(await call(jobsRoute,'',new Request('https://x/api'),e,1)).jobs[0]
  assert.ok(saved)
  const state=(u=1)=>letterState(e,u,'job',job.id)
  await call(jobsRoute,'/'+job.id,req('PUT',{cover_letter:'From before'}),e,1)
  let s=await state()
  assert.equal(s.entries[0].id,0)
  assert.equal(await s.review(s.entries[0],'{"score":70}'),true)
  s=await state()
  assert.deepEqual(s.entries.map(x=>[x.draft,x.review_json,x.id>0]),[['From before','{"score":70}',true]])
  assert.ok(await s.save('My own words  -  as typed','','Written by hand.','Written by hand'))
  s=await state()
  assert.equal(s.previous,'My own words  -  as typed')
  assert.equal(await s.review({...s.entries[1],draft:'other'},'{"score":1}'),false)
  assert.equal(await s.review(s.entries[1],'{"score":88}'),true)
  s=await state()
  assert.deepEqual(s.entries.map(x=>[x.draft,x.review_json]),[['From before','{"score":70}'],['My own words  -  as typed','{"score":88}']])
  assert.equal(await state(2),null)
})

test('letter questions can return advice alone, with source, draft and prior chat in context', async () => {
  const r=await writeJobDocument({run:async (_,input)=>{
    const [system,user]=input.messages
    assert.ok(system.content.includes('forward-looking'))
    for (const term of ['SEEK','Earlier discussion','Current draft','Why this example?']) assert.ok(user.content.includes(term))
    return {response:{reply:'It demonstrates debugging.',text:''}}
  }},'cover_letter',{title:'Engineer',company:'Fixture',description:'Firmware',source:'SEEK'},{resume:'Firmware'},'','Why this example?','',{draft:'Current draft',conversation:'Earlier discussion'})
  assert.equal(r.text,'')
  assert.equal(r.reply,'It demonstrates debugging.')
})

import { coachStory } from '../src/coach.ts'
test('story retelling retries blanks once and never returns a template', async () => {
  const run = (...drafts) => coachStory({run:async()=>({response:{score:5,parts:{situation:{ok:true},task:{ok:true},action:{ok:true},result:{ok:false}},better:drafts.shift(),tips:['Add the outcome if known']},usage:{neurons:2}})}, {title:'Debugging',story:'I traced the fault.'},{resume:'',job_description:''})
  const star={situation:'A service failed.',task:'I had to diagnose it.',action:'I traced the fault.',result:'I found the cause.'}
  const fixed=await run({...star,result:'I saved [number] hours.'},star)
  assert.equal(fixed.better,'Situation\nA service failed.\n\nTask\nI had to diagnose it.\n\nAction\nI traced the fault.\n\nResult\nI found the cause.')
  assert.equal((await run({...star,result:''})).better,'')
  assert.equal(fixed.neurons,4)
  assert.equal(fixed.score,3)
  for (const bad of ['[insert result]','It took ___ hours','It took X minutes','<outcome>','TBD','{metric}'])
    await assert.rejects(run({...star,result:bad},{...star,result:bad}),/complete telling/)
})

import { storiesRoute } from '../src/stories.ts'
test('saving promotes a STAR rescore only for the exact revised text', async ()=>{
  const e=env()
  await e.DB.prepare('CREATE TABLE midsentence_stories (id INTEGER PRIMARY KEY,user_id INTEGER,title TEXT,story TEXT,advice TEXT,updated_at TEXT,included INTEGER DEFAULT 1)').run()
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('New telling'))).toString('hex')
  const advice=JSON.stringify({score:3,pending:{for:hash,score:4}})
  for (const [id,story,score] of [[1,'New telling',4],[2,'Changed telling',3]]) {
    await e.DB.prepare('INSERT INTO midsentence_stories VALUES (?,1,?,?,?,?,1)').bind(id,'Test','Old',advice,today).run()
    const result=await call(storiesRoute,'/'+id,req('PUT',{story}),e,1)
    const saved=result.stories.find(s=>s.id===id)
    assert.equal(saved.advice.score,score)
    assert.equal(saved.advice.pending,undefined)
  }
})

import { storiesContext } from '../src/stories.ts'
import { parseBackup } from '../../frontend/src/profile/backup.ts'
test('story inclusion filters prompt data, preserves saved text and remains private',async()=>{
  const e=env()
  await e.DB.prepare("CREATE TABLE midsentence_stories (id INTEGER PRIMARY KEY,user_id INTEGER,title TEXT,story TEXT,advice TEXT DEFAULT '',updated_at TEXT)").run()
  await e.DB.prepare("INSERT INTO midsentence_stories (user_id,title,story) VALUES (1,'Original','Example')").run()
  await e.DB.prepare(readFileSync(new URL('../migrations/story_inclusion_2026-12-16.sql',import.meta.url),'utf8')).run()
  const prompt=()=>storiesContext(e,1,3000)
  const hidden=await call(storiesRoute,'',req('POST',{story:'Hidden',title:'Excluded',included:false}),e,1)
  assert.deepEqual(hidden.stories.map(s=>s.included),[true,false])
  assert.match(await prompt(),/Example/)
  assert.doesNotMatch(await prompt(),/Hidden|Excluded/)
  assert.equal((await storiesRoute('/1',req('PATCH',{included:false}),e,2)).status,404)
  assert.match(await prompt(),/Example/)
  await call(storiesRoute,'/1',req('PATCH',{included:false}),e,1)
  assert.equal(await prompt(),'')
  const backup=parseBackup({...emptyBackup('',''),stories:hidden.stories})
  assert.equal(backup.stories[1].included,false)
  assert.equal(parseBackup({...backup,stories:[{title:'Legacy',story:'Example'}]}).stories[0].included,true)
  await call(storiesRoute,'/1',req('PATCH',{included:true}),e,1)
  assert.match(await prompt(),/Example/)
})

import { letterLimits } from '../src/jobs.ts'
test('letter review preferences persist per account and reject invalid ranges',async()=>{
  const e=env()
  const put=(target,revisions)=>jobsRoute('/letter-limits',req('PUT',{target,revisions}),e,1)
  for(const [t,n] of [[79,0],[101,1],[95,-1],[95,11],[95,1.5]]) assert.equal((await put(t,n)).status,422)
  assert.equal((await put(80,0)).status,200)
  assert.deepEqual(await letterLimits(e,1),{target:80,revisions:0})
  assert.deepEqual(await letterLimits(e,2),{target:95,revisions:5})
  await put(100,10)
  assert.deepEqual((await call(jobsRoute,'/settings',req('GET'),e,1)).limits,{target:100,revisions:10})
})

test('cover chat retries unchanged edits and advice-only never applies an unsolicited rewrite', async()=>{
  const run=(mode,outputs)=>writeJobDocument({run:async()=>({response:outputs.shift()})},'cover_letter',
    {title:'Developer',company:'Fixture',description:'Firmware'},{resume:'Firmware'},'','Shorten the letter','',
    {draft:'Original letter',conversation:'',mode})
  for(const text of ['','Original letter']){
    const revised=await run('edit',[{text,reply:'Advice'},{text:'Updated letter',reply:'Shortened'}])
    assert.equal(revised.text,'Updated letter')
  }
  const answer=await run('ask',[{text:'Unwanted rewrite',reply:'Advice only'}])
  assert.equal(answer.text,'')
  assert.equal(answer.reply,'Advice only')
})

test('resume replacements keep the original only for matching text and owner, including after restore', async () => {
  const e = env()
  const { id } = await call(applicationsRoute, '', req('POST', { title:'Developer', company:'Test', job_description:'Develop software', shortlist:true }), e, 1, profile)
  const app = async () => (await call(applicationsRoute, '/'+id, req('GET'), e, 1, profile)).application
  for (const text of ['First upload','Replacement']) {
    const file = new File([text],text+'.txt')
    const stmts = await uploadStatements(e.DB,1,id,'resume',text,file,await file.arrayBuffer())
    await uploadResume(e,1,id,text,stmts)
    assert.equal((await app()).originals.resume.name,file.name)
    assert.deepEqual(await currentFiles(e.DB,2,id,text,''),{})
  }
  const st = await tailor('app',id,'','GET',undefined,e,1)
  const versions = st.tailored.versions
  const index = versions.length-2
  await tailor('app',id,'/restore','POST',{index,at:versions[index].at},e,1)
  assert.equal((await app()).originals.resume.name,'First upload.txt')
  assert.equal((await app()).resume,'First upload')
  assert.deepEqual(await currentFiles(e.DB,1,id,'Edited',''),{})
})

test('master resume bytes survive multi-part storage and inherited application download',async()=>{
  const {DB}=env()
  const bytes=Uint8Array.from({length:1300000},(_,i)=>i%256)
  const file=new File([bytes],'CV original.doc')
  await DB.batch(await masterStatements(DB,1,'Sample CV',file))
  const {resume}=await currentFiles(DB,1,9,'Sample CV','')
  const result=await masterDownload(DB,1,resume.digest)
  assert.match(result.headers.get('Content-Disposition'),/CV%20original.doc/)
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()),bytes)
  assert.equal((await masterDownload(DB,2,resume.digest)).status,404)
})

import * as CFB from 'cfb'
import { legacyWord } from '../src/legacyWord.ts'
test('legacy Word text reads compressed and Unicode pieces and refuses encrypted files',()=>{
  for(const ansi of [true,false]) {
    const word=Buffer.alloc(1024), table=Buffer.alloc(21)
    const text=ansi?'Engineering':'RÃƒÂ©sumÃƒÂ©'
    word.writeUInt16LE(0xa5ec,0)
    word.writeUInt32LE(text.length,76)
    word.writeUInt32LE(21,422)
    word.write(text,512,ansi?'latin1':'utf16le')
    table[0]=2
    table.writeUInt32LE(16,1)
    table.writeUInt32LE(text.length,9)
    table.writeUInt32LE(ansi?0x40000400:512,15)
    for(const encrypted of [false,true]){
      const doc=CFB.utils.cfb_new()
      word.writeUInt16LE(encrypted?256:0,10)
      CFB.utils.cfb_add(doc,'WordDocument',word)
      CFB.utils.cfb_add(doc,'0Table',table)
      assert.equal(legacyWord(Uint8Array.from(CFB.write(doc,{type:'buffer'})).buffer),encrypted?'':text)
    }
  }
})

import {applicationChat} from '../src/applicationChat.ts'
test('application conversation reads complete current sources, respects exclusions and isolates roles and members', async()=>{
  const e=env(),db=e.DB
  db.prepare('CREATE TABLE midsentence_stories(user_id,id,title,story,included)').run()
  db.prepare('CREATE TABLE midsentence_projects(user_id,id,name,url,description,readme)').run()
  await db.prepare("INSERT INTO midsentence_profiles(user_id,resume,context) VALUES(1,'master marker','unrelated practice')").run()
  await db.prepare("INSERT INTO midsentence_projects VALUES(1,1,'project marker','','','readme marker')").run()
  await db.prepare("INSERT INTO midsentence_stories VALUES(1,1,'A','included marker',1),(1,2,'B','excluded marker',0),(2,3,'C','other member',1)").run()
  await db.prepare("INSERT INTO midsentence_settings VALUES('contact:1',?)").bind(JSON.stringify({Phone:'phone marker'})).run()
  const make=async company=>(await call(applicationsRoute,'',req('POST',{company,title:'Role',shortlist:true}),e,1,profile)).id
  const id=await make('One'),other=await make('Two')
  await db.prepare("UPDATE midsentence_applications SET resume='job marker',cover_letter='letter marker',context='research marker',notes='notes marker',documents_json=?,job_description=? WHERE id=?")
    .bind(JSON.stringify([{name:'extra',text:'extra marker'}]),'x'.repeat(85000)+'end marker',id).run()
  const prompts=[]
  const ask=async(model,sys,prompt)=>{
    assert.equal(model,'pick:codex:test')
    assert.ok(prompt.length<80000)
    prompts.push(prompt)
    return {writer:'Example',answer:'sample response'}
  }
  const send=(previous,question)=>applicationChat(db,1,id,req('POST',{model:'pick:codex:test',previous,question}),ask)
  assert.equal((await applicationChat(db,2,id,req('GET'),ask)).status,404)
  const {turns}=await (await send(0,'first question')).json()
  for(const m of ['master','project','readme','included','phone','job','letter','research','notes','extra','end'])assert.ok(prompts.join('').includes(m+' marker'),m)
  assert.doesNotMatch(prompts.join(''),/excluded marker|other member|unrelated practice/)
  assert.equal((await send(0,'duplicate')).status,409)
  prompts.length=0
  await db.prepare("UPDATE midsentence_applications SET job_description='new posting' WHERE id=?").bind(id).run()
  assert.equal((await (await send(turns[0].id,'follow up')).json()).turns.length,2)
  for(const m of ['first question','sample response','new posting'])assert.ok(prompts.join('').includes(m))
  assert.deepEqual((await (await applicationChat(db,1,other,req('GET'),ask)).json()).turns,[])
})

import { offers as technicalOffers, practiceRounds, interviewInstructions, interviewSchema } from '../src/technical.ts'
import { Ear } from '../../frontend/src/practice/technical/ear.ts'
import { exercise, preferredLanguage } from '../../frontend/src/practice/technical/exercises.ts'
test('Live Interviews requires affirmative research for the active role', () => {
  for (const text of ['', 'System design skills required', 'The job includes system design skills.',
    'No coding interview reported', 'Candidates may have a coding round',
    'Rumour: confirmed live coding interview', 'Other roles\nSystem design 45 min',
    'Practice plan\nLive coding 60 min', 'Take-home coding exercise confirmed',
    'Was a system design interview confirmed?']) assert.deepEqual(technicalOffers(text), [], text)
  assert.deepEqual(technicalOffers('AI-assisted build\n60 min\nSystem design 45 min').map(o=>[o.kind,o.minutes]), [['coding',60],['design',45]])
  assert.deepEqual(technicalOffers('@round | coding | reported | Live coding interview [1]').map(o=>o.kind), ['coding'])
})
test('both technical rounds can be practised, and only researched ones count as the real interview',()=>{
  assert.deepEqual(practiceRounds('',false).map(r=>[r.kind,r.general]),[['coding',true],['design',true]])
  assert.deepEqual(practiceRounds('System design 45 min interview confirmed',true).map(r=>[r.kind,!!r.general]),[['coding',true],['design',false]])
})
test('turn by turn adds a written coaching note, live and the final review do not',()=>{
  assert.match(interviewInstructions('coding',false,false,true),/return coach/)
  assert.doesNotMatch(interviewInstructions('coding',false,false),/return coach/)
  assert.doesNotMatch(interviewInstructions('coding',true,false,true),/return coach/)
  assert.deepEqual(interviewSchema(false,true).required,['speech','advance','coach'])
  assert.deepEqual(interviewSchema(false).required,['speech','advance'])
})
test('the live voice presses and cuts in unasked; without it the interviewer leaves quiet time',()=>{
  assert.match(interviewInstructions('coding',false,false),/hints only when asked/)
  assert.doesNotMatch(interviewInstructions('coding',false,false),/Cut in unasked|pressured/)
  assert.match(interviewInstructions('coding',false,false,false,'reply'),/pressured live interview/)
  assert.doesNotMatch(interviewInstructions('coding',false,false,false,'reply'),/hints only when asked|Cut in unasked/)
  assert.match(interviewInstructions('design',false,false,false,'nudge'),/Cut in unasked/)
  assert.match(interviewInstructions('coding',false,false,false,'nudge'),/never the solution/)
  assert.doesNotMatch(interviewInstructions('coding',true,false,false,'nudge'),/Cut in unasked|pressured/)
})
test('the ear hears speech, not key presses or a steady fan',()=>{
  const ear=new Ear(), frame=level=>Int16Array.from({length:960},(_,i)=>(i%2?1:-1)*level*32768)
  const run=levels=>levels.map(l=>ear.feed(frame(l))).filter(Boolean)
  assert.deepEqual(run(Array(40).fill(.002)),[])
  assert.deepEqual(run(Array.from({length:60},(_,i)=>i%6===0?.2:.002)),[]) // typing
  assert.deepEqual(run([...Array(20).fill(.1),...Array(6).fill(.002),...Array(20).fill(.1)]),['started']) // a breath
  assert.deepEqual(run(Array(14).fill(.002)),['stopped'])
  assert.deepEqual(run(Array(600).fill(.02)),['started','stopped']) // a fan switched on is learnt
  run(Array(10).fill(.1))
  assert.equal(ear.hush(),'stopped')
})
test('Coding exercises follow the required language and work independently of the C++ source',()=>{
  for(const [jd,lang] of [['Python optional, Java required','Java'],['TypeScript required, JavaScript preferred','TypeScript'],['Go engineer','Go'],['C++ required','C++'],['Strong experience in C#','C#'],['Go to our site. Rust required','Rust']])assert.equal(preferredLanguage(jd),lang)
  for(let i=0;i<8;i++)assert.ok(exercise('coding','Python',i).tests.length>=5)
  assert.equal(new Set(Array.from({length:8},(_,i)=>exercise('coding','Python',i).name)).size,8)
})

import { resumeTemplate } from '../src/resumeTemplate.ts'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { structuredDescription, postingUrl } from '../src/extractPosting.ts'

test('Word tailoring preserves run properties, tables, headers and media across revisions', () => {
  const xml = '<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Skills</w:t></w:r><w:r><w:t xml:space="preserve"> Build systems</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'
  const parts = {'word/document.xml':strToU8(xml),'word/header1.xml':strToU8('<w:hdr/>'),'word/media/image1.png':new Uint8Array([1,2,3])}
  const bytes = zipSync(parts).buffer
  const first = resumeTemplate(bytes,'source').apply([{id:1,text:'Build C++ & Go systems',why:'Relevant skills'}])
  const result = unzipSync(new Uint8Array(first.buffer))
  assert.equal(strFromU8(result['word/document.xml']),xml.replace('Build systems','Build C++ &amp; Go systems'))
  for (const part of ['word/header1.xml','word/media/image1.png']) assert.deepEqual(result[part],parts[part])
  const next = resumeTemplate(bytes,'source',first.layout).apply([{id:1,text:'Build Go services'}])
  assert.equal(next.changes.length,1)
  assert.match(next.changes[0].what,/Build systems.*Build Go services/)
  assert.throws(()=>resumeTemplate(bytes,'other',first.layout))
  const none = resumeTemplate(bytes,'source').apply([{id:999,text:'Invalid'}])
  assert.equal(none.changes.length,0)
  assert.equal(none.skipped.length,1)
})

test('split Word runs are edited as one piece, and an edit that does not fit costs only itself', () => {
  const run = (text,bold='',space='') => '<w:r w:rsidR="1">'+(bold&&'<w:rPr><w:b/></w:rPr>')+'<w:t'+(space&&' xml:space="preserve"')+'>'+text+'</w:t></w:r>'
  const xml = '<w:document><w:body><w:p>'+run('T')+'<w:proofErr w:type="spellStart"/>'+run('urn')+run('ing lyrics ','','1')+run('Bold','1')+'<w:r><w:tab/></w:r>'+run('2020')+'</w:p><w:p>'+run('Next')+'</w:p></w:body></w:document>'
  const bytes = zipSync({'word/document.xml':strToU8(xml)}).buffer
  const t = resumeTemplate(bytes,'source')
  assert.deepEqual(t.input,[[0,'Turning lyrics '],[3,'Bold'],[4,'2020'],[5,'Next']])
  const out = t.apply([{id:0,text:'Making lyric videos',why:'Clearer'},{id:3,text:'x'.repeat(500)},{id:1,text:'inside'},{id:5,text:' '}])
  assert.equal(out.skipped.length,3)
  assert.equal(out.resume,'Making lyric videos Bold2020\nNext')
  assert.deepEqual(out.changes.map(c=>[c.what,c.why]),[['Turning lyrics → Making lyric videos','Clearer']])
  assert.match(strFromU8(unzipSync(new Uint8Array(out.buffer))['word/document.xml']),/<w:t xml:space="preserve">Making lyric videos <\/w:t>/)
  // Versions kept from before hold edits inside a piece: they still show, and the next edit replaces them
  const old = {source:'source',edits:[{id:1,text:'est',why:''}]}
  assert.equal(resumeTemplate(bytes,'source',old).input[0][1],'Testing lyrics ')
  assert.equal(resumeTemplate(bytes,'source',old).apply([{id:0,text:'Turning lyrics'}]).changes.length,0)
})

test('posting metadata selects a JobPosting and rejects local or insecure links', () => {
  assert.equal(structuredDescription({'@graph':[{description:'other'},{'@type':'JobPosting',description:'Job details'}]}),'Job details')
  for (const url of ['https://127.0.0.1','https://[::1]','http://example.com','https://localhost','https://user@example.com']) assert.throws(()=>postingUrl(url))
})

import {snapshot, researchHistory, applyResearchEdits} from '../src/researchHistory.ts'
test('research edits and restores keep original bytes, versions and member isolation',async()=>{
  const e=env(), db=e.DB
  const {id}=await call(applicationsRoute,'',req('POST',{shortlist:true,company:'Example',title:'Engineer',context:'First text'}),e,1,profile)
  const writer=async()=>({reply:'Updated',edits:[{before:'First',after:'New'}]})
  const history=(body,user=1)=>researchHistory(e,user,id,body?req('POST',body):req('GET'),writer)
  await db.prepare("INSERT INTO midsentence_job_files(user_id,application_id,kind,name,type,data_b64,created_at) VALUES(1,?,'context','A.pdf','application/pdf','YWJj','date')").bind(id).run()
  await db.prepare("INSERT INTO midsentence_job_file_parts VALUES(1,?,'context',1,'ZGVm')").bind(id).run()
  const edit=await (await history({question:'Revise',version:0})).json()
  assert.equal(edit.body,'New text')
  assert.throws(()=>applyResearchEdits('abc abc',[{before:'abc',after:'def'}]))
  await db.batch([...snapshot(db,1,id,'','Original',true),
    db.prepare('UPDATE midsentence_applications SET context=? WHERE id=?').bind(edit.body,id),
    db.prepare("DELETE FROM midsentence_job_file_parts WHERE application_id=?").bind(id),
    db.prepare("UPDATE midsentence_job_files SET data_b64='dGVz' WHERE application_id=?").bind(id),
    ...snapshot(db,1,id,'Revise',edit.reply)])
  const {versions}=await (await history()).json()
  assert.equal(versions.length,2)
  assert.equal(versions[1].question,'Revise')
  const old=(user,file='')=>researchHistory(e,user,id,new Request('https://x/api?version='+versions[0].id+file),writer)
  assert.deepEqual(await (await old(1)).json(),{body:'First text',pdf:true})
  const kept=await old(1,'&file=1')
  assert.equal(kept.headers.get('Content-Type'),'application/pdf')
  assert.equal(await kept.text(),'abcdef')
  assert.equal((await old(2,'&file=1')).status,404)
  const restore={version:versions[1].id,restore:versions[0].id}
  assert.equal((await history(restore,2)).status,404)
  assert.equal((await history(restore)).status,200)
  assert.equal((await history(restore)).status,409)
  assert.equal((await (await history()).json()).versions.length,3)
  assert.equal((await db.prepare('SELECT context FROM midsentence_applications WHERE id=?').bind(id).first()).context,'First text')
  assert.equal((await db.prepare('SELECT data_b64 FROM midsentence_job_files WHERE application_id=?').bind(id).first()).data_b64,'YWJjZGVm')
})

import { researchUpdates, updatesBasis } from '../src/researchUpdates.ts'
import { withUpdates } from '../../frontend/src/jobs/updates.ts'
test('a check for updates starts from the last research or the last check, for the member only', async () => {
  const e = env(), db = e.DB
  await db.prepare('CREATE TABLE IF NOT EXISTS midsentence_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run()
  const { id } = await call(applicationsRoute, '', req('POST', { shortlist: true, company: 'Example', title: 'Engineer' }), e, 1, profile)
  const route = (body, user = 1) => researchUpdates(db, user, id, body ? req('POST', body) : req('GET'))
  assert.equal((await (await route()).json()).since, '', 'no research yet')
  const save = async (at, reply, context) => {
    await db.prepare('UPDATE midsentence_applications SET context=?, updated_at=? WHERE id=?').bind(context, at, id).run()
    await db.batch(snapshot(db, 1, id, '', reply))
  }
  const research = '# Format\nSee https://a.example/x).\n@question | coding | Reverse a linked list | OA | https://b.example/y'
  await save('2026-12-08T00:00:00.000Z', 'Saved research', research)
  await save('2026-12-12T00:00:00.000Z', 'Added updates: 1 new report', research)
  const basis = await updatesBasis(db, 1, id)
  assert.equal(basis.since, '2026-12-08T00:00:00.000Z', 'an edit is not new research')
  assert.equal(basis.from, 'research')
  assert.deepEqual(basis.urls, ['https://a.example/x', 'https://b.example/y'])
  assert.deepEqual(basis.questions, ['Reverse a linked list'])
  assert.equal((await route(null, 2)).status, 404)
  assert.equal((await route({ at: '2026-12-15T00:00:00Z', seen: [] }, 2)).status, 404)
  assert.equal((await route({ at: '2099-01-01T00:00:00Z' })).status, 422)
  // A check that did not finish: what it showed is remembered, its date is not
  assert.equal((await route({ seen: ['one'] })).status, 200)
  assert.equal((await updatesBasis(db, 1, id)).since, '2026-12-08T00:00:00.000Z')
  await route({ at: '2026-12-15T00:00:00Z', seen: ['one', 'two'] })
  await route({ at: '2026-12-10T00:00:00Z', seen: [] })
  const later = await updatesBasis(db, 1, id)
  assert.deepEqual([later.since, later.from, later.seen], ['2026-12-15T00:00:00Z', 'check', ['one', 'two']])
  await save('2026-12-18T00:00:00.000Z', 'Saved research', 'New report')
  assert.deepEqual((({ since, from }) => [since, from])(await updatesBasis(db, 1, id)), ['2026-12-18T00:00:00.000Z', 'research'])
})

test('updates go before the ones added earlier, else before offers and rejections, else at the end', () => {
  assert.equal(withUpdates('# A\none\n# Offers, rejections and feedback\ntwo', '# Updates since 1 Dec 2026\nx'), '# A\none\n\n# Updates since 1 Dec 2026\nx\n\n# Offers, rejections and feedback\ntwo')
  assert.ok(withUpdates('# A\n# Updates since 1 Dec 2026\nx\n# Offers, rejections and feedback', '# Updates since 9 Dec 2026').indexOf('9 Dec') < 60)
  assert.equal(withUpdates('Notes', '# Updates since 1 Dec 2026'), 'Notes\n\n# Updates since 1 Dec 2026')
  assert.throws(() => withUpdates('x'.repeat(199990), '# Updates since 1 Dec 2026'), /no room/)
})
