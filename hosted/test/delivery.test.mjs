// The Worker's delivery scoring must agree with the Python original. Cases come from scripts/export_delivery_cases.py.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { analyse, presenceScore } from '../src/delivery.ts'

const cases = JSON.parse(readFileSync(new URL('./delivery_cases.json', import.meta.url), 'utf8'))

test('delivery analysis matches the Python implementation', () => {
  assert.ok(cases.delivery.length >= 100)
  cases.delivery.forEach((c, i) => {
    const got = analyse(c.words, c.target)
    assert.deepEqual(Object.entries(got.fillers), Object.entries(c.expect.fillers), `case ${i}: filler order`)
    assert.deepEqual(got, c.expect, `case ${i}`)
  })
})

test('presence score matches the Python implementation', () => {
  cases.presence.forEach((c, i) => assert.deepEqual(presenceScore(c.face), c.expect, `case ${i}`))
})
