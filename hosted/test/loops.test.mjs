import { dropLoops } from '../src/coach.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
const words = (t) => t.split(' ').map((w, i) => ({ text: ' ' + w, start: i * 0.3, end: i * 0.3 + 0.2 }))
const said = (ws) => ws.map((w) => w.text.trim()).join(' ')
test('a phrase stuck on repeat is kept once, ordinary repeats stay', () => {
  assert.equal(said(dropLoops(words('so we shipped it thank you for watching thank you for watching thank you for watching and then'))), 'so we shipped it thank you for watching and then')
  for (const t of ['I I think that we we should', 'it was really really good', 'I think so I think so yes', 'a b']) assert.equal(dropLoops(words(t)).length, t.split(' ').length)
})
