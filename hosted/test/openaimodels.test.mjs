// The Interview chooser's OpenAI list: what is kept from OpenAI's answer, and how a model is named.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chatModels, openaiLabel } from '../src/openaimodels.ts'

test('model ids become readable labels', () => {
  assert.equal(openaiLabel('gpt-6.3-luna'), 'GPT-6.3 Luna')
  assert.equal(openaiLabel('gpt-6-luna'), 'GPT-6 Luna')
  assert.equal(openaiLabel('gpt-6.1-sol'), 'GPT-6.1 Sol')
  assert.equal(openaiLabel('gpt-6.3-terra'), 'GPT-6.3 Terra')
  assert.equal(openaiLabel('gpt-6'), 'GPT-6')
})

test('only chat models are kept, newest first, without dated snapshots', () => {
  const listed = [
    { id: 'gpt-6.1-sol', created: 200 },
    { id: 'gpt-6.3-luna', created: 400 },
    { id: 'gpt-6.3-terra', created: 390 },
    { id: 'gpt-6.3-sol', created: 380 },
    { id: 'gpt-6.3-luna-2026-12-01', created: 399 },
    { id: 'gpt-6-realtime', created: 500 },
    { id: 'gpt-transcribe', created: 450 },
    { id: 'gpt-live-1', created: 460 },
    { id: 'gpt-image-2', created: 470 },
    { id: 'text-embedding-4', created: 480 },
    { id: 'whisper-2', created: 490 },
    { id: 'gpt-6-luna', created: 100 },
    { id: 'gpt-6.3-astra-healthcare', created: 410 },
  ]
  assert.deepEqual(chatModels(listed).map((m) => m.id), ['gpt-6.3-luna', 'gpt-6.3-terra', 'gpt-6.3-sol', 'gpt-6.1-sol', 'gpt-6-luna'])
  assert.equal(chatModels(listed)[0].label, 'GPT-6.3 Luna')
})

test('the list is capped', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `gpt-7.${i}-sol`, created: i }))
  assert.equal(chatModels(many).length, 12)
  assert.equal(chatModels(many, 3).length, 3)
})
