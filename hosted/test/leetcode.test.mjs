// LeetCode problems (user, 2026-12-25): what is kept with a job, how a statement becomes tests, when the interviewer cuts in.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dropLeetcode, leetcodeInfo, leetcodeSet } from '../src/leetcode.ts'
import { interviewInstructions } from '../src/technical.ts'
import { callOf, challengeOf, outputsOf, same, textOf } from '../../frontend/src/practice/technical/leetcode.ts'
import { Watch } from '../../frontend/src/practice/technical/mistakes.ts'

function fakeD1() {
  const db = new DatabaseSync(':memory:')
  // The real tables: a copy written here by hand once hid a rule of theirs that refused every save (2026-12-26)
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
  db.exec('PRAGMA foreign_keys = off; INSERT INTO midsentence_applications (id, user_id, company, title, applied_at, updated_at) VALUES (1, 7, \'A\', \'T\', \'\', \'\'), (2, 8, \'A\', \'T\', \'\', \'\')')
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), all: async () => ({ results: db.prepare(sql).all(...args) }), first: async () => db.prepare(sql).get(...args) ?? null })
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.all() } }
}
const put = (body, name = 'Example, 2 problems') => new Request('https://x/api?name=' + encodeURIComponent(name), { method: 'PUT', body })

test('the problems are kept with the job, whole, and only for its member', async () => {
  const db = fakeD1()
  const bytes = new Uint8Array(1_500_000).map((_, i) => (i * 7919) >> 3)
  bytes.set([0x1f, 0x8b])
  assert.equal(await (await leetcodeSet(db, 7, 1, new Request('https://x/api?info=1'))).json(), null)
  assert.equal((await leetcodeSet(db, 7, 1, put(bytes))).status, 200)
  assert.equal((await leetcodeInfo(db, 7, 1)).name, 'Example, 2 problems')
  assert.deepEqual(new Uint8Array(await (await leetcodeSet(db, 7, 1, new Request('https://x/api'))).arrayBuffer()), bytes)
  assert.equal((await leetcodeSet(db, 7, 1, put(bytes.slice(0, 900), 'Example, 1 problem'))).status, 200) // collected again: nothing of the longer one is left
  assert.equal((await (await leetcodeSet(db, 7, 1, new Request('https://x/api'))).arrayBuffer()).byteLength, 900)
  assert.equal((await leetcodeSet(db, 8, 1, new Request('https://x/api'))).status, 404)
  assert.equal((await leetcodeSet(db, 8, 1, put(bytes))).status, 404)
  assert.equal((await leetcodeSet(db, 7, 1, put('plain words'))).status, 422)
  await dropLeetcode(db, 7, 12).all() // another job's number that starts the same
  assert.ok(await leetcodeInfo(db, 7, 1))
  await dropLeetcode(db, 7, 1).all()
  assert.equal(await leetcodeInfo(db, 7, 1), null)
  assert.equal((await leetcodeSet(db, 7, 1, new Request('https://x/api'))).status, 404)
})

const statement = '<p>Return the <em>indices</em>, <code>1 &lt;= n &lt;= 10<sup>4</sup></code>. The answer may come in any order.</p>\n<p><strong>Example 1:</strong></p>\n<pre>\n<strong>Input:</strong> nums = [2,7], target = 9\n<strong>Output:</strong> [0,1]\n<strong>Explanation:</strong> Because.\n</pre>\n<p><strong>Example 2:</strong></p><p><strong>Input:</strong> <code>nums = [3,3], target = 6</code></p><p><strong>Output:</strong> <code>[0,1]</code></p><p><strong>Constraints:</strong></p>'
const problem = { id: '1', title: 'Two', slug: 'two', difficulty: 'Easy', frequency: 1, recent: '', topics: [], hints: ['Try a <code>map</code>.'], html: statement,
  inputs: ['[2,7]\n9', '[3,3]\n6'], meta: JSON.stringify({ name: 'two', params: [{ type: 'integer[]' }, { type: 'integer' }], return: { type: 'integer[]' } }), code: { python3: 'class Solution:', mysql: 'x' } }
test('a statement becomes a challenge with its examples as tests', () => {
  assert.match(textOf(statement), /1 <= n <= 10\^4/)
  assert.deepEqual(outputsOf(statement), ['[0,1]', '[0,1]'])
  const c = challengeOf(problem)
  assert.deepEqual(c.tests, [{ args: [[2, 7], 9], expected: [0, 1] }, { args: [[3, 3], 6], expected: [0, 1] }])
  assert.deepEqual([c.call.anyOrder, c.call.loose, c.starters, c.hints], [true, false, { Python: 'class Solution:' }, ['Try a map.']])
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
