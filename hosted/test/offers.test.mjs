// The Worker's rental limits must agree with the Python original. Cases come from scripts/export_offer_cases.py.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { annotate, estimatedSessionCost, evaluate, hourlyRate, offerKey, rank } from '../src/offers.ts'

const cases = JSON.parse(readFileSync(new URL('./offer_cases.json', import.meta.url), 'utf8'))

test('limits, cost and ranking match the Python implementation', () => {
  assert.ok(cases.length >= 30)
  let checked = 0
  cases.forEach((c, n) => {
    const block = new Set(c.blocklist)
    c.offers.forEach((o, i) => {
      assert.deepEqual(evaluate(o, c.limits, block).map((r) => r.limit), c.rejections[i], `set ${n} offer ${i}: which limits exclude it`)
      if (c.cost[i] !== null) assert.ok(Math.abs(estimatedSessionCost(o, c.limits) - c.cost[i]) < 1e-8, `set ${n} offer ${i}: cost`)
      else assert.equal(hourlyRate(o), Infinity)
      const a = annotate(o, c.limits, block)
      assert.deepEqual({ key: a.key, type: a.type, country: a.country, eligible: a.eligible, reliability: a.reliability }, c.annotated[i], `set ${n} offer ${i}: annotation`)
      checked++
    })
    assert.deepEqual(rank(c.offers, c.limits).map((o) => offerKey(o) + '/' + o.machine_id), c.order, `set ${n}: ranking`)
  })
  assert.ok(checked >= 1000)
})
