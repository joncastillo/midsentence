// Letters and resumes written with no page open (writing.ts), on node:sqlite standing in for D1.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { writeJobDocument } from '../src/coach.ts'
import { runWriting, startWriting, writingRuns } from '../src/writing.ts'

function env(status = 'running') {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE midsentence_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE midsentence_applications (id INTEGER PRIMARY KEY, user_id INTEGER); INSERT INTO midsentence_applications VALUES (1,2),(5,2),(6,3),(7,22)')
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => db.prepare(sql).run(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  })
  const made = []
  return { db, made, DB: { prepare: (sql) => stmt(sql) }, WRITE: { create: async (o) => { made.push(o) }, get: async () => ({ status: async () => ({ status }) }) } }
}
const user = (id) => ({ id, name: 'x', is_admin: false })
const age = (e, minutes) => {
  const row = e.db.prepare('SELECT key, value FROM midsentence_settings').get()
  const at = new Date(Date.now() - minutes * 60000).toISOString()
  const v = JSON.parse(row.value)
  e.db.prepare('UPDATE midsentence_settings SET value = ? WHERE key = ?').run(JSON.stringify({ ...v, updated: at, ended: v.ended && at }), row.key)
}

test('several jobs are written at once, one run for each job and kind', async () => {
  const e = env()
  assert.equal(await startWriting(e, user(2), { kind: 'letter', id: 1, body: {} }), null)
  assert.equal(await startWriting(e, user(2), { kind: 'letter', id: 5, body: {} }), null)
  assert.equal(await startWriting(e, user(2), { kind: 'resume', id: 1, body: {} }), null)
  assert.match(await startWriting(e, user(2), { kind: 'letter', id: 1, body: {} }), /already being written/)
  assert.equal(e.made.length, 3)
  assert.equal((await writingRuns(e, 2)).length, 3)
})

test('a member starts and sees only their own', async () => {
  const e = env()
  assert.match(await startWriting(e, user(2), { kind: 'letter', id: 6, body: {} }), /no longer/)
  assert.equal(await startWriting(e, user(22), { kind: 'letter', id: 7, body: {} }), null)
  assert.deepEqual(await writingRuns(e, 2), [])
  assert.equal(e.made.length, 1)
  for (const bad of [null, {}, { kind: 'other', id: 1, body: {} }, { kind: 'letter', id: 'x', body: {} }, { kind: 'letter', id: 1 }]) assert.ok(await startWriting(e, user(2), bad))
})

test('steps, the end and the reason are kept, never what was asked or written', async () => {
  const e = env()
  await startWriting(e, user(2), { kind: 'letter', id: 1, body: { ask: 'secret words' } })
  const p = e.made[0].params
  await runWriting(e, 2, p, async (report) => {
    report('Writing draft')
    report('Judging draft 1')
    await new Promise((f) => setTimeout(f, 10))
    assert.equal((await writingRuns(e, 2))[0].step, 'Judging draft 1')
    return { ok: true, note: 'Best score 91%' }
  })
  const [done] = await writingRuns(e, 2)
  assert.deepEqual([done.status, done.step, done.note], ['done', '', 'Best score 91%'])
  assert.ok(!e.db.prepare('SELECT value FROM midsentence_settings').get().value.includes('secret'))
  await startWriting(e, user(2), { kind: 'letter', id: 1, body: {} })
  await runWriting(e, 2, e.made[1].params, async () => { throw new Error('inner detail') })
  const [failed] = await writingRuns(e, 2)
  assert.equal(failed.status, 'failed')
  assert.ok(!failed.error.includes('inner detail'))
})

test('an older run never writes over a newer one', async () => {
  const e = env()
  await startWriting(e, user(2), { kind: 'letter', id: 1, body: {} })
  await runWriting(e, 2, { ...e.made[0].params, instance: 'another' }, async () => ({ ok: false, error: 'old' }))
  assert.equal((await writingRuns(e, 2))[0].status, 'running')
})

test('a run that died frees the job; a slow one that still lives does not; an old end is forgotten', async () => {
  const dead = env('errored')
  await startWriting(dead, user(2), { kind: 'resume', id: 1, body: {} })
  age(dead, 6)
  assert.equal((await writingRuns(dead, 2))[0].status, 'failed')
  assert.equal(await startWriting(dead, user(2), { kind: 'resume', id: 1, body: {} }), null)
  const slow = env('running')
  await startWriting(slow, user(2), { kind: 'resume', id: 1, body: {} })
  age(slow, 6)
  assert.equal((await writingRuns(slow, 2))[0].status, 'running')
  age(slow, 40)
  assert.equal((await writingRuns(slow, 2))[0].status, 'failed')
  await startWriting(slow, user(2), { kind: 'resume', id: 1, body: {} })
  await runWriting(slow, 2, slow.made[1].params, async () => ({ ok: true }))
  age(slow, 61)
  assert.deepEqual(await writingRuns(slow, 2), [])
})

test('a Workflow that cannot start is said, and does not block', async () => {
  const e = env()
  e.WRITE.create = async () => { throw new Error('x') }
  await startWriting(e, user(2), { kind: 'letter', id: 1, body: {} })
  assert.match((await writingRuns(e, 2))[0].error, /could not be started/)
})

test('a stray mark is never taken for a letter', async () => {
  const letter = 'Dear Hiring Team, ' + 'I wrote embedded software for controllers. '.repeat(10)
  const ai = (answers) => ({ run: async () => ({ response: JSON.stringify({ text: answers.shift() }), usage: { neurons: 0 } }) })
  const write = (...answers) => writeJobDocument(ai(answers), 'cover_letter', { title: 'Engineer', company: 'Example', description: 'C++' }, { resume: 'C++' }, '', '', '', undefined, { evidence: '' })
  assert.match((await write('.$newline.', letter)).text, /^Dear Hiring Team/)
  await assert.rejects(write('.$newline.', '.'), /did not meet/)
})
