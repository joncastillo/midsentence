// Job search (jobs.ts): roles kept once, stale ones dropped, and every member sees only their own companies, roles and
// applications. Runs the real SQL on node:sqlite behind a small stand-in for D1.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { activeApp, adviceKey, applicationsRoute, cleanCompany, cleanJob, coverInstructions, isStale, jobKey, jobsRoute } from '../src/jobs.ts'

function fakeD1() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../migrations/jobs_2026-12-15.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/job_context_2026-12-15.sql', import.meta.url), 'utf8'))
  db.exec(`CREATE TABLE midsentence_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE midsentence_profiles (user_id INTEGER PRIMARY KEY, resume TEXT NOT NULL DEFAULT '', resume_name TEXT NOT NULL DEFAULT '',
      job_description TEXT NOT NULL DEFAULT '', job_description_name TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '',
      generated_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`)
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } } },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  })
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run() } }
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
  assert.equal(jobKey('', 'Acme ', ' C++  Engineer'), 'acme|c++ engineer')
})

test('a role needs a company and a title; the fit is clamped and fields are tidied', () => {
  assert.equal(cleanJob({ title: 'x' }, today), null)
  const j = cleanJob({ company: 'Acme', title: 'Engineer', fit: 140, workMode: 'Remote', employmentType: 'Contract', url: 'javascript:alert(1)', posted: 'soon' }, today)
  assert.equal(j.fit, 100); assert.equal(j.work_mode, 'remote'); assert.equal(j.employment_type, 'contract')
  assert.equal(j.url, ''); assert.equal(j.posted, ''); assert.equal(j.found, today)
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
  assert.deepEqual(Object.keys(r.read), ['seek:a'], 'a 40 day old entry and a bad date are dropped')
  await call(jobsRoute, '/progress', req('PUT', { done: [], read: { 'linkedin:a': now } }), e, 1)
  r = await call(jobsRoute, '/progress', req('GET'), e, 1)
  assert.deepEqual(Object.keys(r.read).sort(), ['linkedin:a', 'seek:a'], 'a later scan adds to what was read')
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
