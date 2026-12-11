// A member's own Vast key is kept sealed while their machine exists. It must come back exactly, and the site's key must
// never stand in for one that cannot be read (the rental would be forgotten while still running on the member's account).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rentalVastKey, sealRentalKey } from '../src/live.ts'

const db = (value) => ({ prepare: () => ({ first: async () => (value === undefined ? null : { value }) }) })

test('a sealed key reads back; nothing stored means the site key; an unreadable one means none', async () => {
  const env = { TUNNEL_TOKEN: 'tunnel-secret', VAST_API_KEY: 'site-key' }
  const sealed = await sealRentalKey(env, 'members-own-key-0123456789')
  assert.ok(!sealed.includes('members-own-key'))
  assert.equal(await rentalVastKey({ ...env, DB: db(sealed) }), 'members-own-key-0123456789')
  assert.equal(await rentalVastKey({ ...env, DB: db(undefined) }), 'site-key')
  assert.equal(await rentalVastKey({ ...env, TUNNEL_TOKEN: 'changed', DB: db(sealed) }), null)
  assert.equal(await rentalVastKey({ ...env, DB: db('garbage') }), null)
})
