// Rented machines fetch model files from R2. kinetic's bucket (SHARED) is read only (user, 2026-12-13): only the keys in
// MACHINE_MODELS are served, any other is refused before a bucket is touched, and nothing can write to it.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { MACHINE_MODELS, modelFile, packFile, readOnly } from '../src/machinefiles.ts'

const WRITES = ['put', 'delete', 'createMultipartUpload', 'resumeMultipartUpload']

/** A stand-in bucket holding one 1000-byte object per key, recording every call. */
function bucket(keys) {
  const calls = []
  const data = new Uint8Array(1000).map((_, i) => i % 251)
  const obj = (key, range) => {
    const off = range?.offset ?? 0, len = range?.length ?? 1000 - off
    return { key, size: 1000, range, body: new Blob([data.slice(off, off + len)]).stream() }
  }
  const b = {
    calls,
    head: async (key) => (calls.push(['head', key]), keys.includes(key) ? { key, size: 1000 } : null),
    get: async (key, opts) => {
      calls.push(['get', key])
      if (!keys.includes(key)) return null
      const m = /bytes=(\d+)-(\d+)/.exec(opts?.range?.get?.('Range') ?? '')
      return obj(key, m ? { offset: +m[1], length: +m[2] - +m[1] + 1 } : undefined)
    },
  }
  for (const w of WRITES) b[w] = async () => { calls.push([w]); throw new Error('write attempted') }
  return b
}
const sharedKey = Object.keys(MACHINE_MODELS).find((k) => MACHINE_MODELS[k] === 'shared')
const bootKey = Object.keys(MACHINE_MODELS).find((k) => MACHINE_MODELS[k] === 'boot')
const get = (headers = {}) => new Request('https://x/', { headers })

test('a key outside the list is refused and no bucket is asked', async () => {
  const SHARED = bucket(['secret/other.safetensors', sharedKey]), BOOT = bucket(['manifest.json'])
  for (const k of ['secret/other.safetensors', '__proto__', 'constructor', 'toString', `${sharedKey}x`, `../${sharedKey}`, '', 'manifest.json']) {
    const r = await modelFile(k, get(), { SHARED, BOOT })
    assert.equal(r.status, 403, k)
  }
  assert.deepEqual(SHARED.calls, []); assert.deepEqual(BOOT.calls, [])
})

test('listed keys come from their own bucket, whole, by range and by HEAD', async () => {
  const SHARED = bucket([sharedKey]), BOOT = bucket([bootKey])
  const whole = await modelFile(sharedKey, get(), { SHARED, BOOT })
  assert.equal(whole.status, 200); assert.equal((await whole.arrayBuffer()).byteLength, 1000)
  const part = await modelFile(sharedKey, get({ Range: 'bytes=100-199' }), { SHARED, BOOT })
  assert.equal(part.status, 206); assert.equal(part.headers.get('Content-Range'), 'bytes 100-199/1000')
  assert.deepEqual(new Uint8Array(await part.arrayBuffer())[0], 100 % 251)
  const head = await modelFile(bootKey, new Request('https://x/', { method: 'HEAD' }), { SHARED, BOOT })
  assert.equal(head.headers.get('Content-Length'), '1000')
  assert.deepEqual(BOOT.calls, [['head', bootKey]])
  assert.ok(SHARED.calls.every(([m]) => m === 'get' || m === 'head'))
  assert.equal((await modelFile(sharedKey, new Request('https://x/', { method: 'PUT', body: 'x' }), { SHARED, BOOT })).status, 405)
  assert.ok(SHARED.calls.every(([m]) => !WRITES.includes(m)))
})

test('the shared bucket as the code holds it has no write method', () => {
  const ro = readOnly(bucket([]))
  assert.deepEqual(Object.keys(ro).sort(), ['get', 'head'])
  for (const w of WRITES) assert.equal(ro[w], undefined, w)
})

test('no source file writes to SHARED', () => {
  const dir = new URL('../src/', import.meta.url)
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(new URL(f, dir), 'utf8')
    for (const w of WRITES) assert.doesNotMatch(src, new RegExp(`SHARED[\\s\\S]{0,40}\\.${w}\\(`), `${f}: SHARED.${w}`)
  }
  assert.doesNotMatch(readFileSync(new URL('machinefiles.ts', dir), 'utf8'), /\.(put|delete|createMultipartUpload|resumeMultipartUpload)\(/)
})

test('pack names cannot leave the pack namespace', async () => {
  const BOOT = bucket(['manifest.json'])
  for (const n of ['../x', 'a/b', '.hidden', '']) assert.equal((await packFile(n, get(), { BOOT })).status, 404, n)
  assert.equal((await packFile('manifest.json', get(), { BOOT })).status, 200)
})
