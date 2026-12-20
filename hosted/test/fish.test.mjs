// The member's own Fish Audio key for the live voice (fish.ts): checked with Fish before it is stored, kept sealed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkFishKey, checkFishVoice, fishKey, fishVoice, storeFishKey, storeFishVoice } from '../src/fish.ts'

const answers = (status, body = {}) => async (url, init) => {
  assert.equal(url, 'https://api.fish.audio/apikey/self')
  assert.equal(init.headers.Authorization, 'Bearer the-key')
  return new Response(JSON.stringify(body), { status })
}

test('a key Fish accepts passes; a refused, scoped-out or spent one says why', async () => {
  assert.equal(await checkFishKey('the-key', answers(200, { key_type: 'classic' })), null)
  assert.equal(await checkFishKey('the-key', answers(200, { key_type: 'scoped', effective_scopes: ['tts:write', 'realtime:write'] })), null)
  assert.match(await checkFishKey('the-key', answers(200, { key_type: 'scoped', effective_scopes: ['tts:write'] })), /realtime:write/)
  assert.match(await checkFishKey('the-key', answers(200, { key_type: 'classic', spend_limit_exceeded: true })), /spending limit/)
  assert.match(await checkFishKey('the-key', answers(401)), /refused/)
  assert.match(await checkFishKey('the-key', answers(503)), /try again/)
  assert.match(await checkFishKey('the-key', async () => { throw new Error('offline') }), /try again/)
})

test('the key is stored sealed under the member, read back only for that member, and forgotten', async () => {
  const rows = new Map()
  const DB = {
    prepare: (sql) => ({
      bind: (...a) => ({
        first: async () => (rows.has(a[0]) ? { value: rows.get(a[0]) } : null),
        run: async () => void (sql.startsWith('DELETE') ? rows.delete(a[0]) : rows.set(a[0], a[1])),
      }),
    }),
  }
  const env = { DB, TUNNEL_TOKEN: 'tunnel-secret' }
  await storeFishKey(env, 7, 'fish-key-0123456789abcdef')
  assert.deepEqual([...rows.keys()], ['apikey:fish:7'])
  assert.ok(!rows.get('apikey:fish:7').includes('fish-key'))
  assert.equal(await fishKey(env, 7), 'fish-key-0123456789abcdef')
  assert.equal(await fishKey(env, 8), null)
  await storeFishKey(env, 7, '')
  assert.equal(await fishKey(env, 7), null)
  // The voice id: the member's own, blank meaning Fish's default.
  assert.equal(await fishVoice(env, 7), '')
  await storeFishVoice(env, 7, '1c8ce946e6c847e6a3b32a88cce2a1e4')
  assert.equal(await fishVoice(env, 7), '1c8ce946e6c847e6a3b32a88cce2a1e4')
  assert.equal(await fishVoice(env, 8), '')
  await storeFishVoice(env, 7, '')
  assert.equal(await fishVoice(env, 7), '')
})

test('a voice id is asked of Fish with the member\'s key', async () => {
  const at = (status) => async (url, init) => {
    assert.equal(url, 'https://api.fish.audio/model/abc123')
    assert.equal(init.headers.Authorization, 'Bearer the-key')
    return new Response('{}', { status })
  }
  assert.equal(await checkFishVoice('the-key', 'abc123', at(200)), null)
  assert.match(await checkFishVoice('the-key', 'abc123', at(404)), /no voice/)
  assert.match(await checkFishVoice('the-key', 'abc123', at(500)), /try again/)
})
