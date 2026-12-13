// A rented machine's purpose (user, 2026-12-13): Interview (face, live voice) or Studio (splat training). Jobs follow it,
// and a splat project transfer lets each side do only its own part.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fits, purposeOf, xferRefusal } from '../src/purpose.ts'

test('a rental without a purpose is for interviews with everything on; junk is ignored', () => {
  assert.deepEqual(purposeOf({}), { purpose: 'interview', face: true, duplex: true })
  assert.deepEqual(purposeOf({ purpose: { purpose: 'studio', face: false } }), { purpose: 'studio', face: false, duplex: true })
  assert.deepEqual(purposeOf({ purpose: { purpose: 'rm -rf', duplex: 0 } }), { purpose: 'interview', face: true, duplex: true })
})

test('jobs follow the purpose', () => {
  const pc = { rented: false }
  const interview = { rented: true, purpose: purposeOf({}) }
  const noFace = { rented: true, purpose: purposeOf({ purpose: { face: false } }) }
  const studio = { rented: true, purpose: purposeOf({ purpose: { purpose: 'studio' } }) }
  for (const job of ['face', 'write', 'hear', 'splat']) assert.equal(fits(pc, job), true, job)
  assert.equal(fits(pc, 'duplex'), false)
  assert.deepEqual(['face', 'write', 'hear', 'splat', 'duplex'].map((j) => fits(interview, j)), [true, false, true, false, true])
  assert.deepEqual(['face', 'write', 'hear', 'splat', 'duplex'].map((j) => fits(noFace, j)), [false, false, true, false, true])
  assert.deepEqual(['face', 'write', 'hear', 'splat', 'duplex'].map((j) => fits(studio, j)), [false, false, false, true, false])
})

test('each side of a transfer uploads only what it sends and downloads only what it receives', () => {
  // send: the PC uploads the project, the machine downloads it
  assert.equal(xferRefusal('send', false, 'upload'), null)
  assert.equal(xferRefusal('send', false, 'sent'), null)
  assert.notEqual(xferRefusal('send', false, 'download'), null)
  assert.notEqual(xferRefusal('send', false, 'received'), null)
  assert.equal(xferRefusal('send', true, 'download'), null)
  assert.equal(xferRefusal('send', true, 'received'), null)
  assert.notEqual(xferRefusal('send', true, 'upload'), null)
  // fetch: the machine uploads its results, the PC downloads them
  assert.equal(xferRefusal('fetch', true, 'upload'), null)
  assert.notEqual(xferRefusal('fetch', true, 'download'), null)
  assert.equal(xferRefusal('fetch', false, 'download'), null)
  assert.notEqual(xferRefusal('fetch', false, 'upload'), null)
  for (const m of [true, false]) for (const w of ['send', 'fetch']) assert.equal(xferRefusal(w, m, 'progress'), null)
})
