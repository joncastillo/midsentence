// A member's own Vast key (and their GitHub token and API keys) is kept sealed. It must come back exactly, and one that
// cannot be read back must give nothing, never a stand-in (rentals.ts's vastKeyOf then refuses to use the site's key).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sealRentalKey, unseal } from '../src/live.ts'

test('a sealed key reads back; an unreadable one means none', async () => {
  const env = { TUNNEL_TOKEN: 'tunnel-secret', VAST_API_KEY: 'site-key' }
  const sealed = await sealRentalKey(env, 'members-own-key-0123456789')
  assert.ok(!sealed.includes('members-own-key'))
  assert.equal(await unseal(env, sealed), 'members-own-key-0123456789')
  assert.equal(await unseal({ ...env, TUNNEL_TOKEN: 'changed' }, sealed), null)
  assert.equal(await unseal(env, 'garbage'), null)
})
