// Run before each deploy (hosted/package.json). Every build renames its files and a deploy removes the ones it does not
// carry, so a page opened before an update could no longer load a part of itself ("Failed to fetch dynamically imported
// module", user, 2026-12-17). Files of earlier builds are kept in git-ignored data/site_assets and go along for 14 days.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DAYS = 14

export function keepAssets(dist, store, now = Date.now()) {
  const assets = join(dist, 'assets')
  const page = readFileSync(join(dist, 'index.html'), 'utf8')
  mkdirSync(store, { recursive: true })
  const list = join(store, 'kept.json')
  const kept = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : { page: '', files: {} }
  // The same build deployed again already holds the earlier files: they are not counted as its own
  if (kept.page !== page)
    for (const name of readdirSync(assets)) {
      if (!existsSync(join(store, name))) copyFileSync(join(assets, name), join(store, name))
      kept.files[name] = now
    }
  kept.page = page
  let added = 0
  for (const [name, last] of Object.entries(kept.files)) {
    const here = existsSync(join(assets, name))
    if (now - last > DAYS * 86400000) {
      if (existsSync(join(store, name))) unlinkSync(join(store, name))
      delete kept.files[name]
    } else if (!here) {
      copyFileSync(join(store, name), join(assets, name))
      added++
    }
  }
  writeFileSync(list, JSON.stringify(kept))
  return added
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  console.log('Files of earlier builds going along: ' + keepAssets(join(root, 'frontend/dist'), join(root, 'data/site_assets')))
}
