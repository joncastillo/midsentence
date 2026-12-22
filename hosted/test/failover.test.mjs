// The standby database: the real failover/server.py with two made-up databases, node:sqlite standing in for D1.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { forget, guarded, moveBack } from '../src/failover.ts'

const TOKEN = 't'.repeat(40)
const PORT = 18790 + Math.floor(Math.random() * 1000)
const ACCOUNTS = `CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE);
  CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE);
  INSERT INTO users VALUES (1, 'a'); INSERT INTO sessions VALUES ('old', 1);`
const MAIN = `CREATE TABLE apps (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, file BLOB);
  CREATE TABLE midsentence_letters (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TRIGGER gone AFTER DELETE ON apps BEGIN DELETE FROM midsentence_letters WHERE owner = 'app:' || old.id; END;
  INSERT INTO apps VALUES (1, 'one', NULL), (2, 'two', X'0001ff'); INSERT INTO midsentence_letters VALUES (1, 'app:1'), (2, 'app:2');
  INSERT INTO settings VALUES ('k', 'v');`

function d1(sql) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys=ON;' + sql)
  const me = { off: false, db }
  const go = (s, args) => {
    if (me.off) throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.")
    const st = db.prepare(s)
    if (/^\s*(SELECT|PRAGMA)/i.test(s)) return { results: st.all(...args), meta: { changes: 0, last_row_id: 0 } }
    const r = st.run(...args)
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }
  }
  const stmt = (s, args = []) => ({ bind: (...a) => stmt(s, a), all: async () => go(s, args), first: async () => go(s, args).results[0] ?? null, now: () => go(s, args) })
  return Object.assign(me, { prepare: (s) => stmt(s), batch: async (l) => { db.exec('BEGIN'); try { const r = l.map((x) => x.now()); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e } } })
}

test('the TX2 takes over at the limit and gives every change back', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'standby-'))
  writeFileSync(join(dir, 'midsentence.sql'), MAIN)
  writeFileSync(join(dir, 'shared-accounts.sql'), ACCOUNTS)
  const server = spawn(process.platform === 'win32' ? 'python' : 'python3', [new URL('../../failover/server.py', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')],
    { env: { ...process.env, FAILOVER_TOKEN: TOKEN, FAILOVER_DATA: join(dir, 'data'), FAILOVER_PORT: String(PORT), FAILOVER_HOST: '127.0.0.1' }, stdio: 'inherit' })
  t.after(async () => { const ended = new Promise((r) => server.once('exit', r)); server.kill(); await ended; rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) })
  const post = (path, body = {}, token = TOKEN) => fetch('http://127.0.0.1:' + PORT + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body) })
  for (let i = 0; ; i++) { try { await post('/state'); break } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)) } }
  assert.equal((await post('/state', {}, 'wrong')).status, 401)
  assert.deepEqual((await (await post('/load', { folder: dir })).json()).rows.midsentence, { apps: 2, midsentence_letters: 2, settings: 1 })

  const kept = new Map(), later = []
  let up = true
  const plain = {
    DB: d1(MAIN), ACCOUNTS: d1(ACCOUNTS), FAILOVER_TOKEN: TOKEN,
    BOOT: { get: async (k) => (kept.has(k) ? { json: async () => JSON.parse(kept.get(k)) } : null), put: async (k, v) => { kept.set(k, v) } },
    STANDBY: { fetch: (u, init) => { if (!up) throw new Error('no route'); return fetch(u.replace('http://midsentence-db', 'http://127.0.0.1:' + PORT), init) } },
  }
  const env = guarded(plain, (p) => later.push(p))
  const state = async () => (await post('/state')).json()
  const same = async (sql) => { const r = (await (await post('/run', { db: 'midsentence', statements: [{ sql }] })).json()).results[0].rows; return JSON.stringify(r) }

  // D1 in charge: its answer is used and the write is repeated
  const made = await env.DB.prepare('INSERT INTO apps (name) VALUES (?)').bind('three').run()
  assert.equal(made.meta.last_row_id, 3)
  await Promise.all(later)
  assert.deepEqual([(await state()).mode, (await state()).stale], ['mirror', ''])
  assert.equal((await post('/run', { db: 'midsentence', statements: [] })).status, 409)

  // The limit, with the TX2 off: D1's own error stands. A statement's own error never moves anything.
  await assert.rejects(env.DB.prepare('SELECT * FROM absent').all(), /no such table/)
  plain.DB.off = plain.ACCOUNTS.off = true
  up = false
  await assert.rejects(env.DB.prepare('SELECT 1').all(), /daily row read limit/)
  up = true

  // A row D1 took that never reached the copy must survive the way back
  plain.DB.db.exec("INSERT INTO apps (name) VALUES ('missed')")
  assert.deepEqual((await env.DB.prepare('SELECT id, name, file FROM apps WHERE id <= 3 ORDER BY id').all()).results, [{ id: 1, name: 'one', file: null }, { id: 2, name: 'two', file: [0, 1, 255] }, { id: 3, name: 'three', file: null }])
  assert.equal(await env.DB.prepare('SELECT name FROM apps WHERE id = ?').bind(99).first(), null)
  assert.equal(await env.DB.prepare('SELECT name FROM apps WHERE id = ?').bind(1).first('name'), 'one')
  const added = await env.DB.prepare('INSERT INTO apps (name, file) VALUES (?, ?)').bind('four', new Uint8Array([9, 0, 200])).run()
  assert.equal(added.meta.last_row_id, 1004)
  assert.equal(added.meta.changes, 1)
  assert.deepEqual((await env.DB.prepare("UPDATE settings SET value = 'w' WHERE key = 'k' RETURNING value").first()), { value: 'w' })
  await env.DB.prepare('DELETE FROM apps WHERE id = 1').run()
  await assert.rejects(env.DB.batch([env.DB.prepare("INSERT INTO settings VALUES ('half', 'x')"), env.DB.prepare("INSERT INTO settings VALUES ('k', 'x')")]), /UNIQUE/)
  assert.equal(await env.DB.prepare("SELECT 1 FROM settings WHERE key = 'half'").first(), null)
  await env.ACCOUNTS.prepare("INSERT INTO users (username) VALUES ('new')").run()
  await env.ACCOUNTS.prepare("INSERT INTO sessions VALUES ('s', 1002)").run() // 1001 would be 1 + the gap
    .catch(() => env.ACCOUNTS.prepare("INSERT INTO sessions VALUES ('s', (SELECT id FROM users WHERE username = 'new'))").run())

  // The same day: stays. The next day while D1 still refuses: stays. Then it goes back.
  await moveBack(plain)
  assert.equal((await state()).mode, 'active')
  kept.set('failover/state.json', JSON.stringify({ where: 'tx2', since: '2026-01-01T00:00:00Z' }))
  forget()
  await assert.rejects(moveBack(plain), /daily row read limit/)
  assert.equal((await state()).mode, 'active')
  plain.DB.off = plain.ACCOUNTS.off = false
  const want = await same("SELECT id, name, hex(file) FROM apps ORDER BY id")
  await moveBack(plain)
  assert.equal((await state()).mode, 'mirror')
  assert.equal(JSON.parse(kept.get('failover/state.json')).where, 'd1')
  const got = plain.DB.db.prepare("SELECT id, name, hex(file) h FROM apps ORDER BY id").all().map((r) => [r.id, r.name, r.h])
  assert.deepEqual(got.filter((r) => r[1] !== 'missed'), JSON.parse(want))
  assert.equal(got.length, JSON.parse(want).length + 1)
  assert.deepEqual(plain.DB.db.prepare('SELECT owner FROM midsentence_letters').all().map((r) => r.owner), ['app:2'])
  assert.equal(plain.DB.db.prepare('SELECT value FROM settings').get().value, 'w')
  assert.equal(plain.ACCOUNTS.db.prepare("SELECT COUNT(*) n FROM sessions JOIN users ON users.id = user_id WHERE token_hash = 's'").get().n, 1)

  // D1 in charge again, and a copy that has drifted says so
  later.length = 0
  await env.DB.prepare("INSERT INTO settings VALUES ('after', '1')").run()
  await Promise.all(later)
  assert.equal((await state()).stale, '')
  await env.DB.prepare("INSERT INTO midsentence_letters (owner) VALUES ('x')").run()
  await env.DB.prepare("UPDATE apps SET name = 'm' WHERE name = 'missed'").run()
  await env.DB.prepare("INSERT INTO apps (id, name) VALUES (2000, 'z')").run()
  await Promise.all(later)
  assert.equal((await state()).stale, '')
})
