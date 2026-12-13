import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wantsRepeat } from '../src/repeat.ts'

test('a request to hear the question again is not an answer', () => {
  for (const t of ["Sorry, I didn't hear the question, could you repeat that?", 'Could you say that again?', 'Pardon?', 'Come again?',
    'Sorry, what was the question?', 'I missed that, can you ask it again', 'One more time please', 'Can you repeat the question?'])
    assert.equal(wantsRepeat(t), 'repeat', t)
  for (const t of ['Could you rephrase that?', 'What do you mean by that?', 'Can you put it another way?']) assert.equal(wantsRepeat(t), 'rephrase', t)
})

test('answers stay answers', () => {
  for (const t of ['In my last role I led the migration of our billing system to a new platform, and we had to repeat the load tests three times before the numbers held up under peak traffic.',
    'I would start by understanding what the stakeholders need.', 'Sorry, let me think. I would split the work into two parts.', 'Yes.'])
    assert.equal(wantsRepeat(t), null, t)
})
