// Assist's ears and text clean-up (frontend/src/assist): utterances are cut by loudness, noise is dropped, and the same
// line heard by the call and the microphone is kept once.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Segmenter, wavOf } from '../../frontend/src/assist/capture.ts'
import { RecentLines, removeRepeats, tidy } from '../../frontend/src/assist/heard.ts'

import { canAssist } from '../src/assist.ts'

test('Assist requires an explicit account grant even for administrators', () => {
  assert.equal(canAssist({ id: 2, name: 'joncastillo', is_admin: false }), true)
  assert.equal(canAssist({ id: 3, name: 'joncastillo', is_admin: true }), false)
  assert.equal(canAssist({ id: 2, name: 'other' }), false)
  assert.equal(canAssist({ id: 3, name: 'other', can_assist: true }), false)
})

const FRAME = 1600
const frame = (level) => Float32Array.from({ length: FRAME }, (_, i) => level * Math.sin(i / 7))
const feedSeconds = (seg, level, seconds) => { for (let i = 0; i < Math.round(seconds * 10); i++) seg.feed(frame(level)) }

test('speech followed by silence is one utterance, with a little before it', () => {
  const got = []
  let now = 0
  const seg = new Segmenter('speaker', 0.004, (u) => got.push(u), () => now)
  feedSeconds(seg, 0, 1) // silence first
  now = 1
  feedSeconds(seg, 0.1, 2) // two seconds of speech
  feedSeconds(seg, 0, 1) // then the pause that ends it
  assert.equal(got.length, 1)
  assert.equal(got[0].source, 'speaker')
  assert.ok(got[0].seconds >= 2.2 && got[0].seconds <= 3.4, `seconds ${got[0].seconds}`)
  assert.ok(got[0].at >= 0.5 && got[0].at <= 1, `starts ${got[0].at}`)
})

test('a click is not an utterance, and a short pause does not split speech', () => {
  const got = []
  const seg = new Segmenter('mic', 0.012, (u) => got.push(u), () => 0)
  feedSeconds(seg, 0.2, 0.2) // a cough
  feedSeconds(seg, 0, 1)
  assert.equal(got.length, 0)
  feedSeconds(seg, 0.2, 1)
  feedSeconds(seg, 0, 0.4) // a breath, shorter than the 0.7 s that ends an utterance
  feedSeconds(seg, 0.2, 1)
  feedSeconds(seg, 0, 1)
  assert.equal(got.length, 1)
})

test('a long speech is cut and carries on', () => {
  const got = []
  const seg = new Segmenter('speaker', 0.004, (u) => got.push(u), () => 0)
  feedSeconds(seg, 0.1, 30)
  assert.equal(got.length, 1)
  seg.flush()
  assert.equal(got.length, 2)
})

test('the room noise raises the line: a steady hum is not speech', () => {
  const got = []
  const seg = new Segmenter('mic', 0.012, (u) => got.push(u), () => 0)
  feedSeconds(seg, 0.02, 20) // a fan above the quietest line, learnt as the floor
  feedSeconds(seg, 0.02, 3)
  assert.equal(got.length, 0)
  feedSeconds(seg, 0.3, 1.5) // a voice well above it
  feedSeconds(seg, 0.02, 1)
  assert.equal(got.length, 1)
})

test('the WAV is 16 kHz mono 16-bit', async () => {
  const bytes = new DataView(await wavOf([frame(0.5), frame(0.5)]).arrayBuffer())
  assert.equal(String.fromCharCode(bytes.getUint8(0), bytes.getUint8(1), bytes.getUint8(2), bytes.getUint8(3)), 'RIFF')
  assert.equal(bytes.getUint32(24, true), 16000)
  assert.equal(bytes.getUint16(22, true), 1)
  assert.equal(bytes.getUint16(34, true), 16)
  assert.equal(bytes.byteLength, 44 + FRAME * 2 * 2)
})

test('Whisper\'s ghosts over silence are dropped; real speech and repeats are tidied', () => {
  assert.equal(tidy('Thank you.', 0.9), '')
  assert.equal(tidy('Thank you.', 3), 'Thank you.')
  assert.equal(tidy('嗯。', 2), '')
  assert.equal(tidy('Tell me about a time you led a team.', 2), 'Tell me about a time you led a team.')
  assert.equal(removeRepeats('so I led the so I led the migration'), 'so I led the migration')
  assert.equal(removeRepeats('very very good'), 'very very good') // one word repeated is left alone
})

test('the same line heard by the call and the microphone is kept once', () => {
  const r = new RecentLines(8)
  assert.equal(r.isDuplicate('Tell me about a time you led a team through a hard migration.', 'speaker', 100), false)
  assert.equal(r.isDuplicate('tell me about a time you led a team through a hard migration', 'mic', 102), true)
  assert.equal(r.isDuplicate('Tell me about a time you led a team through a hard migration.', 'mic', 120), false) // long after
  assert.equal(r.isDuplicate('What is your experience with distributed systems at scale?', 'mic', 121), false)
})

test('the call\'s copy replaces the microphone\'s when the microphone was read first', () => {
  const r = new RecentLines(8)
  assert.deepEqual(r.check('Tell me about a time you led a team through a hard migration.', 'mic', 100), { dup: false })
  r.tag(7)
  assert.deepEqual(r.check('tell me about a time you led a team through a hard migration', 'speaker', 101), { dup: false, replaces: 7 })
})
