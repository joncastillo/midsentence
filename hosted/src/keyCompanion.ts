import type { Env } from './index'
import { sealRentalKey, unseal } from './live'
import { ADDRESS } from './rentals'

const endpoint = '/api/companion/key'
const FRESH_S = 150
const setting = (id: number) => `companion-key:${id}`
const now = () => Math.floor(Date.now() / 1000)
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const hash = async (key: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))))
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

type Connection = { url: string; sealed: string; run: string; model: string; passthrough: boolean; at: number }
type RecordValue = { hash: string; connection?: Connection }

async function entry(env: Env, userId: number): Promise<RecordValue | null> {
  const row = await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(setting(userId)).first<{ value: string }>()
  return row ? JSON.parse(row.value) as RecordValue : null
}

export async function memberCompanionKey(request: Request, env: Env, userId: number): Promise<Response> {
  const name = setting(userId)
  switch (request.method) {
    case 'GET':
      return json({ issued: !!await entry(env, userId) })
    case 'DELETE':
      await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(name).run()
      return json({ issued: false })
    case 'POST': {
      const key = `msk_${userId}_${hex(crypto.getRandomValues(new Uint8Array(32)))}`
      await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)')
        .bind(name, JSON.stringify({ hash: await hash(key) })).run()
      return json({ issued: true, key }, 201)
    }
    default:
      return json({ detail: 'Method not allowed.' }, 405)
  }
}

export async function announceKeyCompanion(request: Request, env: Env): Promise<Response> {
  const match = /^Bearer (msk_([1-9][0-9]{0,14})_[a-f0-9]{64})$/.exec(request.headers.get('Authorization') ?? '')
  if (!match) return json({ detail: 'Invalid companion key.' }, 401)
  const name = setting(Number(match[2]))
  const digest = await hash(match[1])
  const issued = await env.DB.prepare("SELECT json_extract(value, '$.connection.at') AS connected_at FROM midsentence_settings WHERE key = ? AND json_extract(value, '$.hash') = ?")
    .bind(name, digest).first<{ connected_at: number | null }>()
  if (!issued) return json({ detail: 'The companion key is invalid or was revoked.' }, 401)
  if (request.method === 'HEAD') {
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    if (issued.connected_at !== null && now() - issued.connected_at < FRESH_S) headers.set('X-MidSentence-Companion', 'active')
    return new Response(null, { headers })
  }

  if (request.method !== 'PUT' && request.method !== 'DELETE') return json({ detail: 'Method not allowed.' }, 405)
  const b = await request.json<{ url?: unknown; token?: unknown; model?: unknown; passthrough?: unknown; run?: unknown }>().catch(() => null)
  if (!b || typeof b.run !== 'string' || !/^[a-f0-9]{32}$/.test(b.run)) return json({ detail: 'Invalid companion run.' }, 422)
  if (request.method === 'DELETE') {
    await env.DB.prepare("UPDATE midsentence_settings SET value = json_remove(value, '$.connection') WHERE key = ? AND json_extract(value, '$.hash') = ? AND json_extract(value, '$.connection.run') = ?")
      .bind(name, digest, b.run).run()
    return json({ ok: true })
  }
  if (typeof b.url !== 'string' || !ADDRESS.test(b.url) ||
      typeof b.token !== 'string' || !/^[\w-]{43}$/.test(b.token) ||
      typeof b.model !== 'string' || !/^(sonnet|codex:gpt-6\.2-sol)$/.test(b.model) ||
      typeof b.passthrough !== 'boolean') return json({ detail: 'Invalid companion registration.' }, 422)

  const connection: Connection = { url: b.url, sealed: await sealRentalKey(env, b.token), run: b.run, model: b.model, passthrough: b.passthrough, at: now() }
  const saved = await env.DB.prepare(
    "UPDATE midsentence_settings SET value = json_set(value, '$.connection', json(?)) WHERE key = ? AND json_extract(value, '$.hash') = ? AND (json_extract(value, '$.connection.run') IS NULL OR json_extract(value, '$.connection.run') = ? OR json_extract(value, '$.connection.at') <= ?)",
  ).bind(JSON.stringify(connection), name, digest, b.run, now() - FRESH_S).run()
  if (saved.meta.changes) return json({ ok: true })
  const current = await entry(env, Number(match[2]))
  return current?.hash === digest
    ? json({ detail: 'This key is already connected on another run.' }, 409)
    : json({ detail: 'The companion key was revoked.' }, 401)
}

export async function activeKeyCompanion(env: Env, userId: number) {
  const c = (await entry(env, userId))?.connection
  if (!c || now() - c.at >= FRESH_S || !ADDRESS.test(c.url)) return null
  const token = await unseal(env, c.sealed)
  if (!token) return null
  return {
    model: c.model,
    passthrough: c.passthrough,
    fetch(path: string, init?: RequestInit) {
      const headers = new Headers(init?.headers)
      headers.set('Authorization', `Bearer ${token}`)
      return fetch(c.url + path, { ...init, headers, redirect: 'manual' })
    },
  }
}

export const keyCompanionPath = endpoint
export const keyCompanionConnectPath = endpoint + '/connect'
