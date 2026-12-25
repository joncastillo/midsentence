// LeetCode problems (user, 2026-12-25): what is kept with a job, how a statement becomes tests, when the interviewer cuts in.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dropLeetcode, leetcodeInfo, leetcodeSet } from '../src/leetcode.ts'
import { codingHistory } from '../src/codinghistory.ts'
import { interviewInstructions } from '../src/technical.ts'
import { callOf, challengeOf, outputsOf, same, textOf } from '../../frontend/src/practice/technical/leetcode.ts'
import { languages, plainCall } from '../../frontend/src/practice/technical/exercises.ts'
import { canRun, template } from '../../frontend/src/practice/technical/drivers.ts'
import { readRun } from '../../frontend/src/practice/technical/remote.ts'
import { Watch } from '../../frontend/src/practice/technical/mistakes.ts'

function fakeD1() {
  const db = new DatabaseSync(':memory:')
  // The real tables: a copy written here by hand once hid a rule of theirs that refused every save (2026-12-26)
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
  db.exec('PRAGMA foreign_keys = off; INSERT INTO midsentence_applications (id, user_id, company, title, applied_at, updated_at) VALUES (1, 7, \'A\', \'T\', \'\', \'\'), (2, 8, \'A\', \'T\', \'\', \'\')')
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => db.prepare(sql).run(...args), first: async () => db.prepare(sql).get(...args) ?? null })
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.all() } }
}
const url = (q = '') => 'https://x/api?' + q
const put = (body, name = 'Example, 2 problems', company = 'example') => new Request(url(new URLSearchParams({ name, company })), { method: 'PUT', body })
const take = (company) => new Request(url('company=' + company), { method: 'POST' })
const info = async (db, user, id) => (await leetcodeSet(db, user, id, new Request(url('info=1')))).json()
const bytesOf = async (db, user, id) => new Uint8Array(await (await leetcodeSet(db, user, id, new Request(url()))).arrayBuffer())

test('a company is collected once and serves every member, whole, for three months', async () => {
  const db = fakeD1()
  const bytes = new Uint8Array(1_500_000).map((_, i) => (i * 7919) >> 3)
  bytes.set([0x1f, 0x8b])
  assert.deepEqual(await info(db, 7, 1), { kept: null, here: [] })
  assert.equal((await leetcodeSet(db, 7, 1, take('example'))).status, 409)
  assert.equal((await leetcodeSet(db, 7, 1, put(bytes))).status, 200)
  assert.deepEqual(await bytesOf(db, 7, 1), bytes)
  // Another member: the copy is there to take, and nothing says who brought it
  const other = await info(db, 8, 2)
  assert.deepEqual(other, { kept: null, here: ['example'] })
  assert.equal((await leetcodeSet(db, 8, 2, take('example'))).status, 200)
  assert.deepEqual(await bytesOf(db, 8, 2), bytes)
  assert.deepEqual(Object.keys((await info(db, 8, 2)).kept), ['name', 'at'])
  // While it is fresh nobody replaces it
  const small = bytes.slice(0, 900)
  assert.equal((await leetcodeSet(db, 8, 2, put(small, 'Example, 1 problem'))).status, 200)
  assert.equal((await bytesOf(db, 8, 2)).length, bytes.length)
  // After three months it is no longer offered, still practised from, and the next list collected replaces it for everyone
  const row = await db.prepare("SELECT value FROM midsentence_settings WHERE key = 'leetset:example'").first()
  const old = (days) => db.prepare("UPDATE midsentence_settings SET value = ? WHERE key = 'leetset:example'").bind(JSON.stringify({ ...JSON.parse(row.value), at: new Date(Date.now() - days * 864e5).toISOString() })).all()
  await old(89)
  assert.deepEqual((await info(db, 8, 2)).here, ['example'])
  await old(91)
  assert.deepEqual((await info(db, 8, 2)).here, [])
  assert.equal((await leetcodeSet(db, 8, 2, take('example'))).status, 409)
  assert.equal((await bytesOf(db, 7, 1)).length, bytes.length)
  assert.equal((await leetcodeSet(db, 8, 2, put(small, 'Example, 1 problem'))).status, 200)
  assert.deepEqual([(await bytesOf(db, 7, 1)).length, (await info(db, 7, 1)).kept.name], [900, 'Example, 1 problem'])
})
test('a list LeetCode cut short is shared for a day only', async () => {
  const db = fakeD1()
  await leetcodeSet(db, 7, 1, new Request(url('company=example&name=x&partial=1'), { method: 'PUT', body: new Uint8Array([0x1f, 0x8b]) }))
  assert.deepEqual((await info(db, 8, 2)).here, ['example'])
  await db.prepare("UPDATE midsentence_settings SET value = json_set(value, '$.at', ?) WHERE key = 'leetset:example'").bind(new Date(Date.now() - 2 * 864e5).toISOString()).all()
  assert.deepEqual((await info(db, 8, 2)).here, [])
})
test('a job only its member can touch, and what is not a list of problems is refused', async () => {
  const db = fakeD1(), list = new Uint8Array([0x1f, 0x8b, 1])
  assert.equal((await leetcodeSet(db, 7, 1, put('plain words'))).status, 422)
  assert.equal((await leetcodeSet(db, 7, 1, put(list, 'x', 'a:b'))).status, 422)
  assert.equal((await leetcodeSet(db, 8, 1, put(list))).status, 404)
  await leetcodeSet(db, 7, 1, put(list))
  await leetcodeSet(db, 7, 1, put(list, 'x', 'example-two')) // a name that starts the same is another company
  await dropLeetcode(db, 7, 12).all() // another job's number that starts the same
  assert.equal((await leetcodeInfo(db, 7, 1)).name, 'x')
  await dropLeetcode(db, 7, 1).all()
  assert.deepEqual(await info(db, 7, 1), { kept: null, here: ['example', 'example-two'] })
  assert.equal((await leetcodeSet(db, 7, 1, new Request(url()))).status, 404)
})
test('a list kept with its job on the first day still opens', async () => {
  const db = fakeD1()
  await db.prepare("INSERT INTO midsentence_settings (key, value) VALUES ('leetcode:7:1', ?), ('leetcode:7:1:0', ?)").bind(JSON.stringify({ name: 'Old, 3 problems', at: '2026-12-26' }), btoa('abc')).all()
  assert.equal((await info(db, 7, 1)).kept.name, 'Old, 3 problems')
  assert.equal((await bytesOf(db, 7, 1)).length, 3)
})

const statement = '<p>Return the <em>indices</em>, <code>1 &lt;= n &lt;= 10<sup>4</sup></code>. The answer may come in any order.</p>\n<p><strong>Example 1:</strong></p>\n<pre>\n<strong>Input:</strong> nums = [2,7], target = 9\n<strong>Output:</strong> [0,1]\n<strong>Explanation:</strong> Because.\n</pre>\n<p><strong>Example 2:</strong></p><p><strong>Input:</strong> <code>nums = [3,3], target = 6</code></p><p><strong>Output:</strong> <code>[0,1]</code></p><p><strong>Constraints:</strong></p>'
const problem = { id: '1', title: 'Two', slug: 'two', difficulty: 'Easy', frequency: 1, recent: '', topics: [], hints: ['Try a <code>map</code>.'], html: statement,
  inputs: ['[2,7]\n9', '[3,3]\n6'], meta: JSON.stringify({ name: 'two', params: [{ type: 'integer[]' }, { type: 'integer' }], return: { type: 'integer[]' } }), code: { python3: 'class Solution:', mysql: 'x' } }
test('coding submissions are kept a problem, only for the member who made them', async () => {
  const db = fakeD1()
  const send = async (user, body) => { const r = await codingHistory(db, user, new Request('https://x/api', { method: 'POST', body: JSON.stringify({ problem: 'two-sum', name: '1. Two Sum', language: 'Go', company: 'A', ...body }) })); return { status: r.status, ...(await r.json()) } }
  const get = async (user, q = '') => (await codingHistory(db, user, new Request('https://x/api' + q))).json()
  await send(7, { code: 'a', passed: 1, total: 3, kind: 'wrong', text: '1 / 3 examples passed' })
  await send(7, { code: 'b', passed: 3, total: 3, kind: '', text: 'ok' })
  // The round ends with the same code, assessed: one entry, which keeps its result
  const { items } = await send(7, { code: 'b', passed: 0, total: 0, kind: '', review: { score: 14, summary: 'Good', next: 'More tests' } })
  assert.deepEqual(items.map((i) => [i.code, i.passed, i.total, i.review?.score]), [['b', 3, 3, 14], ['a', 1, 3, undefined]])
  // Run once more: the assessment stays with it
  assert.equal((await send(7, { code: 'b', passed: 3, total: 3, kind: '' })).items[0].review.score, 14)
  assert.deepEqual(await get(7), { problems: { 'two-sum': { tries: 2, solved: true } } })
  // Taken back from further down the list: moved to the front with its result, not added again
  assert.deepEqual((await send(7, { code: 'a' })).items.map((i) => [i.code, i.passed, i.total]), [['a', 1, 3], ['b', 3, 3]])
  await send(7, { code: 'b' })
  // Nobody else sees, changes or deletes them; member 70 starts with the same digit
  assert.deepEqual([await get(8), await get(70), await get(8, '?problem=two-sum')], [{ problems: {} }, { problems: {} }, { items: [] }])
  await codingHistory(db, 8, new Request('https://x/api?problem=two-sum&at=' + encodeURIComponent(items[0].at), { method: 'DELETE' }))
  assert.equal((await get(7, '?problem=two-sum')).items.length, 2)
  // They stay when the job goes
  await dropLeetcode(db, 7, 1).run()
  assert.equal((await get(7, '?problem=two-sum')).items.length, 2)
  const del = async (at) => (await codingHistory(db, 7, new Request('https://x/api?problem=two-sum&at=' + encodeURIComponent(at), { method: 'DELETE' }))).json()
  await del((await get(7, '?problem=two-sum')).items[0].at)
  assert.deepEqual(await get(7), { problems: { 'two-sum': { tries: 1, solved: false } } })
  await del((await get(7, '?problem=two-sum')).items[0].at)
  assert.deepEqual(await get(7), { problems: {} })
  // Thirty at most, the newest, each with a time of its own; no code, a huge one or a strange name is refused
  for (let i = 0; i < 35; i++) await send(7, { code: 'v' + i, passed: 0, total: 3, kind: 'wrong' })
  const many = (await get(7, '?problem=two-sum')).items
  assert.deepEqual([many.length, many[0].code, new Set(many.map((i) => i.at)).size], [30, 'v34', 30])
  assert.deepEqual([(await send(7, { code: ' ' })).status, (await send(7, { code: 'x'.repeat(50_001) })).status, (await send(7, { code: 'x', problem: 'a:b' })).status], [422, 413, 422])
})
test('a statement becomes a challenge with its examples as tests', () => {
  assert.match(textOf(statement), /1 <= n <= 10\^4/)
  assert.deepEqual(outputsOf(statement), ['[0,1]', '[0,1]'])
  const c = challengeOf(problem)
  assert.deepEqual(c.tests, [{ args: [[2, 7], 9], expected: [0, 1] }, { args: [[3, 3], 6], expected: [0, 1] }])
  assert.deepEqual([c.call.anyOrder, c.call.loose, c.starters.Python, c.hints], [true, false, 'class Solution:', ['Try a map.']])
  // Every other language has starting code too, made from the signature
  for (const l of languages.filter((x) => x !== 'Other')) assert.ok(c.starters[l].includes(l === 'Python' ? 'Solution' : /^(C#)$/.test(l) ? 'Two' : 'two'), l)
  assert.equal(challengeOf({ ...problem, inputs: ['[2,7]\n9'] }).tests, undefined) // examples that do not pair up are not guessed at
})
test('what needs the judge of LeetCode itself is not run', () => {
  assert.equal(callOf(JSON.stringify({ name: 'f', manual: true, params: [{ type: 'Node' }], return: { type: 'Node' } })), null)
  assert.equal(callOf(JSON.stringify({ name: 'f', params: [{ type: 'NestedInteger[]' }], return: { type: 'integer' } })), null)
  assert.equal(callOf('{"mysql":["x"],"database":true,"name":"t"}'), null)
  assert.equal(callOf(''), null)
  const manual = JSON.stringify({ ...JSON.parse(problem.meta), manual: true })
  assert.equal(callOf(manual, '', '# Definition for Employee.\nclass Solution:'), null)
  assert.equal(callOf(manual, '', 'class Solution:').name, 'two')
  assert.equal(callOf(problem.meta, 'Return any of them.').loose, true)
  assert.equal(callOf(problem.meta, 'Answers within 10-5 of the actual answer will be accepted.').loose, false)
  assert.equal(callOf(problem.meta, 'Notice that the order of the output and the order of the triplets does not matter.').anyOrder, true)
})
test('what a compiled language prints comes back as answers, mistakes with the solution\'s own line, or a stop', () => {
  const ran = (x) => ({ built: true, build: '', out: '', err: '', code: 0, slow: false, ...x })
  const code = 'class Solution {\n  int f() { return nope; }\n}'
  assert.deepEqual(readRun(ran({ out: 'looking\n@@ms 0 [1,2]\n\n@@ms 1! 12 IndexError: too far\n' }), 10, code, 2), { cases: [{ value: [1, 2] }, { error: 'IndexError: too far', line: 2, kind: 'runtime' }], printed: 'looking' })
  const wrong = readRun(ran({ built: false, build: '<source>:12: error: cannot find symbol\n  symbol:   variable nope\n' }), 10, code, 2)
  assert.deepEqual([wrong.kind, wrong.line, wrong.error], ['syntax', 2, 'error: cannot find symbol (symbol:   variable nope)'])
  // An error in the tests themselves means the template's name or types were changed
  assert.match(readRun(ran({ built: false, build: '<source>:40: error: cannot find symbol' }), 10, code, 2).error, /must keep the name/)
  const stopped = readRun(ran({ out: '@@ms 0 1', code: 124 }), 0, code, 3).cases
  assert.deepEqual(stopped.map((c) => c.kind), [undefined, 'timeout', 'runtime'])
})
test('every language has starting code and can run a problem, or says it cannot', () => {
  const call = { name: 'pickOne', names: ['nums', 'k'], params: ['integer[]', 'integer'], returns: 'list<integer>' }
  const tests = [{ args: [[1, 2], 1], expected: [1] }]
  for (const l of languages.filter((x) => x !== 'Other')) {
    assert.match(template(l, call), /pick_?one/i, l)
    assert.ok(canRun(l, call, tests), l)
    assert.match(template(l, plainCall), /solve/i, l)
  }
  assert.equal(canRun('Other', call, tests), false)
  assert.equal(canRun('Go', call, undefined), false)
})
test('answers are compared as LeetCode does', () => {
  const call = (returns, more = {}) => ({ name: 'f', params: [], returns, ...more })
  assert.ok(same(2.000001, 2, call('double')))
  assert.ok(!same(2.000001, 2, call('integer')))
  assert.ok(!same([1, 0], [0, 1], call('integer[]')))
  assert.ok(same([[2, 1], [3]], [[3], [1, 2]], call('x', { anyOrder: true })))
  assert.ok(!same([[2, 1], [4]], [[3], [1, 2]], call('x', { anyOrder: true })))
})

const miss = (kind, passed = 0) => ({ kind, passed, total: 3, text: kind + ' ' + passed })
test('mistakes pile up before the interviewer cuts in, and half a line is not one', () => {
  const w = new Watch(0)
  assert.equal(w.note(miss('syntax'), 3, 1000), '') // still typing
  assert.equal(w.note({ ...miss('wrong'), blank: true }, 3, 2000), '')
  assert.equal(w.note(miss('wrong'), 3, 3000), '')
  assert.equal(w.note(miss('wrong'), 3, 4000), '')
  assert.equal(w.note(miss('runtime'), 3, 5000), 'runtime 0')
  for (let i = 0; i < 5; i++) assert.equal(w.note(miss('wrong'), 3, 6000 + i), '') // not again so soon
  assert.equal(w.note(miss('wrong'), 3, 60_000), 'wrong 0')
})
test('getting further clears the count, breaking what worked counts twice, and never means never', () => {
  const w = new Watch(0)
  w.note(miss('wrong'), 3, 1); w.note(miss('wrong'), 3, 2)
  assert.equal(w.note(miss('wrong', 2), 3, 3), '')
  assert.equal(w.note(miss('wrong', 1), 3, 4), 'wrong 1')
  const never = new Watch(0)
  for (let i = 0; i < 20; i++) assert.equal(never.note(miss('wrong'), 0, i * 60_000), '')
  assert.equal(new Watch(0).note({ ...miss('wrong'), soft: true }, 1, 1), '')
})
test('clues are held back at first and grow with being stuck', () => {
  const w = new Watch(0)
  assert.equal(w.stuck(60_000).level, 0)
  w.heard('Can you give me a hint?')
  assert.equal(w.stuck(60_000).level, 0)
  w.heard('I am still stuck on this.')
  assert.equal(w.stuck(60_000).level, 1)
  w.heard('I use a stack here')
  assert.equal(w.stuck(9 * 60_000).level, 3)
  w.note(miss('wrong', 1), 0, 9 * 60_000) // one more example passes
  assert.deepEqual(w.stuck(9 * 60_000), { level: 0, minutes: 0, failed: 1, asked: 0 })
})
test('the interviewer is told how much of a clue is earned, and why it cuts in', () => {
  const say = (live, clue) => interviewInstructions('coding', false, false, false, live, clue)
  assert.match(say('', 0), /None yet.*hesitate/)
  assert.match(say('reply', 3), /too stuck/)
  assert.doesNotMatch(say(''), /Clues:/)
  assert.match(say('mistake', 1), /Do you think/)
  assert.doesNotMatch(say('mistake', 1), /pressured live interview/)
  assert.match(say('watch', 0), /empty string/)
  assert.doesNotMatch(interviewInstructions('coding', true, false, false, 'mistake', 2), /Clues:|Do you think/)
})
