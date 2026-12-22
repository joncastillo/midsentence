// The standby database on the TX2 (user, 2026-12-22; failover/server.py there). D1 is in charge and every write it takes is
// repeated on the TX2. When D1 refuses for its daily limit the TX2 takes over, reads and writes; after the limit's reset the
// cron moves the changed rows back. R2 (failover/state.json) says who is in charge, so all copies of the Worker agree; the
// TX2 itself refuses reads and writes when it is not, so two databases never take writes at once.
export interface FailoverEnv {
  DB: D1Database
  ACCOUNTS: D1Database
  BOOT?: R2Bucket
  STANDBY?: Fetcher // the TX2, through its private tunnel midsentence-db
  FAILOVER_TOKEN?: string
}
type Statement = { sql: string; params: unknown[]; id?: number }
type Where = { where: 'd1' | 'tx2'; since: string }
type Answer = { columns: string[]; rows: unknown[][]; changes: number; last_row_id: number }

const KEY = 'failover/state.json'
const FRESH_MS = 10_000
const ON_D1: Where = { where: 'd1', since: '' }
let known: { at: number; state: Where } | null = null // what this copy of the Worker last read
export const forget = () => { known = null }

/** Only D1's own daily limit: any other failure is the statement's, and moving would hide it. */
export const usedUp = (e: unknown) => /daily row (read|write)s? limit|exceeded D1'?s? free tier/i.test(e instanceof Error ? e.message : String(e))
const isRead = (sql: string) => /^\s*(SELECT|EXPLAIN)\b/i.test(sql)

function pack(v: unknown): unknown {
  if (v === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'")
  const bytes = v instanceof ArrayBuffer ? new Uint8Array(v) : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : Array.isArray(v) ? Uint8Array.from(v as number[]) : null
  if (!bytes) return v
  let s = ''
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return { b64: btoa(s) }
}
const unpack = (v: unknown) => (v && typeof v === 'object' ? Uint8Array.from(atob((v as { b64: string }).b64), (c) => c.charCodeAt(0)) : v)

async function ask<T>(env: FailoverEnv, path: string, body: unknown = {}): Promise<{ status: number; data: T & { detail?: string } }> {
  const r = await env.STANDBY!.fetch('http://midsentence-db' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.FAILOVER_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  })
  return { status: r.status, data: (await r.json()) as T & { detail?: string } }
}
async function must<T>(env: FailoverEnv, path: string, body?: unknown): Promise<T> {
  const { status, data } = await ask<T>(env, path, body)
  if (status !== 200) throw new Error('standby ' + path + ' answered ' + status + ': ' + (data.detail ?? ''))
  return data
}

async function read(env: FailoverEnv, fresh = false): Promise<Where> {
  if (!fresh && known && Date.now() - known.at < FRESH_MS) return known.state
  const kept = await env.BOOT!.get(KEY)
  const state = kept ? await kept.json<Where>() : ON_D1
  known = { at: Date.now(), state }
  return state
}
async function put(env: FailoverEnv, state: Where) {
  await env.BOOT!.put(KEY, JSON.stringify(state))
  known = { at: Date.now(), state }
}
async function takeOver(env: FailoverEnv) {
  const { since } = await must<{ since: string }>(env, '/start')
  await put(env, { where: 'tx2', since })
  console.warn('D1 daily limit reached: the standby database has taken over')
}

const real = (db: D1Database, s: Statement) => db.prepare(s.sql).bind(...s.params)

/** The Worker's environment with both databases guarded. Made anew for each request: a promise of one request may not be awaited in another. */
export function guarded<E extends FailoverEnv>(env: E, waitUntil: (p: Promise<unknown>) => void): E {
  if (!env.STANDBY || !env.FAILOVER_TOKEN || !env.BOOT) return env
  let waiting: { db: string; statements: Statement[] }[] = []
  let sending: Promise<void> | null = null
  const send = async () => {
    while (waiting.length) {
      const groups = waiting
      waiting = []
      const { status, data } = await ask<{ stale?: string }>(env, '/mirror', { groups })
      if (status !== 200 || data.stale) console.error('standby copy is behind D1', status)
    }
  }
  const mirror = (db: string, statements: Statement[]) => {
    waiting.push({ db, statements: statements.map((s) => ({ ...s, params: s.params.map(pack) })) })
    if (sending) return
    sending = send().catch((e) => console.error('standby copy missed a write', e instanceof Error ? e.message : e)).finally(() => { sending = null })
    waitUntil(sending)
  }

  const run = async (name: string, db: D1Database, statements: Statement[]): Promise<D1Result[]> => {
    for (let go = 0; go < 12; go++) {
      if ((await read(env)).where === 'd1') {
        let done: D1Result[]
        try {
          done = statements.length === 1 ? [await real(db, statements[0]).all()] : await db.batch(statements.map((s) => real(db, s)))
        } catch (e) {
          if (!usedUp(e)) throw e
          try {
            await takeOver(env)
          } catch (f) {
            console.error('standby database could not take over', f instanceof Error ? f.message : f)
            throw e
          }
          continue
        }
        const wrote = statements.flatMap((s, i) => (isRead(s.sql) || !done[i].meta?.changes ? [] : [{ ...s, ...(done[i].meta.changes === 1 && { id: done[i].meta.last_row_id }) }]))
        if (wrote.length) mirror(name, wrote)
        return done
      }
      const { status, data } = await ask<{ results: Answer[] }>(env, '/run', { db: name, statements: statements.map((s) => ({ sql: s.sql, params: s.params.map(pack) })) })
      if (status === 200)
        return data.results.map((r) => ({
          success: true,
          // D1 gives a blob back as a list of numbers
          results: r.rows.map((row) => Object.fromEntries(row.map((v, i) => { const x = unpack(v); return [r.columns[i], x instanceof Uint8Array ? Array.from(x) : x] }))),
          meta: { changes: r.changes, last_row_id: r.last_row_id, changed_db: r.changes > 0, duration: 0, rows_read: 0, rows_written: 0, size_after: 0 },
        })) as D1Result[]
      if (status === 409) { if ((await read(env, true)).where === 'tx2') throw new Error('standby: ' + data.detail) }
      else if (status === 423) await new Promise((r) => setTimeout(r, 500)) // its changes are moving back to D1
      else throw new Error('D1_ERROR: ' + data.detail)
    }
    throw new Error('The database is changing over. Try again in a moment.')
  }

  const wrap = (name: string, db: D1Database) => {
    const own = new WeakMap<object, Statement>()
    const statement = (s: Statement): D1PreparedStatement => {
      const one = async () => (await run(name, db, [s]))[0]
      const made = {
        bind: (...params: unknown[]) => statement({ sql: s.sql, params }),
        all: one,
        run: one,
        first: async (column?: string) => {
          const row = (await one()).results[0] as Record<string, unknown> | undefined
          return row ? (column === undefined ? row : row[column]) : null
        },
      }
      own.set(made, s)
      return made as unknown as D1PreparedStatement
    }
    return {
      prepare: (sql: string) => statement({ sql, params: [] }),
      batch: async (list: D1PreparedStatement[]) => (list.length ? run(name, db, list.map((x) => own.get(x)!)) : []),
    } as unknown as D1Database
  }
  return { ...env, DB: wrap('midsentence', env.DB), ACCOUNTS: wrap('shared-accounts', env.ACCOUNTS) }
}

/** Every five minutes (cron), with the plain environment: once D1's limit has reset, move what changed on the TX2 back. A failure leaves the TX2 in charge, to be tried again. */
export async function moveBack(env: FailoverEnv): Promise<void> {
  if (!env.STANDBY || !env.FAILOVER_TOKEN || !env.BOOT) return
  const state = await read(env, true)
  if (state.where !== 'tx2' || new Date().toISOString().slice(0, 10) <= state.since.slice(0, 10)) return // the limit resets at midnight UTC
  if ((await must<{ mode: string }>(env, '/state')).mode === 'mirror') return put(env, ON_D1) // moved back last time, only the note was not written
  await env.ACCOUNTS.prepare('SELECT COUNT(*) FROM users').first() // throws while D1 still refuses
  await must(env, '/freeze')
  try {
    let moved = 0
    for (const [name, db] of [['shared-accounts', env.ACCOUNTS], ['midsentence', env.DB]] as const) {
      const { statements } = await must<{ statements: Statement[] }>(env, '/delta', { db: name })
      moved += statements.length
      if (statements.length) await db.batch([db.prepare('PRAGMA defer_foreign_keys = on'), ...statements.map((s) => real(db, { sql: s.sql, params: s.params.map(unpack) }))])
    }
    await must(env, '/done')
    await put(env, ON_D1)
    console.log('D1 is in charge again; rows moved back:', moved)
  } catch (e) {
    await ask(env, '/resume').catch(() => null)
    throw e
  }
}
