import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keepAssets } from '../../scripts/keep_assets.mjs'

test('a deploy carries the files of earlier builds for two weeks', () => {
  const at = mkdtempSync(join(tmpdir(), 'ms-assets-'))
  const dist = join(at, 'dist'), store = join(at, 'store'), day = 86400000
  const build = (...names) => {
    rmSync(dist, { recursive: true, force: true })
    mkdirSync(join(dist, 'assets'), { recursive: true })
    writeFileSync(join(dist, 'index.html'), names.join())
    for (const n of names) writeFileSync(join(dist, 'assets', n), n)
  }
  const has = (n) => existsSync(join(dist, 'assets', n))
  build('zip-1.js', 'same.js')
  assert.equal(keepAssets(dist, store, 0), 0)
  build('zip-2.js', 'same.js')
  assert.equal(keepAssets(dist, store, day), 1)
  assert.ok(has('zip-1.js') && has('zip-2.js'))
  keepAssets(dist, store, 10 * day) // the same build again does not make the old file young
  build('zip-3.js', 'same.js')
  keepAssets(dist, store, 14.5 * day)
  assert.ok(!has('zip-1.js') && has('zip-2.js') && has('same.js'))
  assert.ok(!existsSync(join(store, 'zip-1.js')))
  rmSync(at, { recursive: true })
})
