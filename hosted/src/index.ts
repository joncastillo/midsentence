// MidSentence, hosted: sign-in, the course, each person's resume, job description and progress, on Cloudflare.
// The models (coach, transcription, voice, face) are not here: they run on a rented GPU, started per session.
// Until that part exists, the routes that need them answer 503 with a plain message.
import course from './course.json'

export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  INVITE_CODE?: string // secret; without it nobody can create an account
}

const COOKIE = 'midsentence_session'
const SESSION_DAYS = 30
const MAX_FAILURES = 5
const LOCK_SECONDS = 15 * 60
const MAX_TEXT = 40_000
const ITERATIONS = 100_000 // the most Workers allows for PBKDF2

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })
const fail = (status: number, detail: string) => json({ detail }, status)

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)))
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))

async function pbkdf2(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256))
}
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2$${hex(salt)}$${await pbkdf2(password, salt)}`
}
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split('$')
  if (kind !== 'pbkdf2' || !salt || !hash) return false
  return sameText(await pbkdf2(password, unhex(salt)), hash)
}

type User = { id: number; name: string; is_admin: boolean }

const cookieToken = (request: Request) => /(?:^|;\s*)midsentence_session=([^;]+)/.exec(request.headers.get('Cookie') ?? '')?.[1]

async function sessionUser(request: Request, env: Env): Promise<User | null> {
  const token = cookieToken(request)
  if (!token) return null
  const row = await env.DB.prepare(
    "SELECT u.id, u.name, u.is_admin FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')",
  )
    .bind(await sha256(token))
    .first<{ id: number; name: string; is_admin: number }>()
  return row ? { id: row.id, name: row.name, is_admin: !!row.is_admin } : null
}

async function startSession(env: Env, user: User): Promise<Response> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  await env.DB.batch([
    env.DB.prepare("DELETE FROM user_sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
    env.DB.prepare("INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now', ?))").bind(
      await sha256(token),
      user.id,
      `+${SESSION_DAYS} days`,
    ),
  ])
  return json(user, 200, { 'Set-Cookie': `${COOKIE}=${token}; Max-Age=${SESSION_DAYS * 86400}; Path=/; HttpOnly; Secure; SameSite=Strict` })
}

const now = () => Math.floor(Date.now() / 1000)
async function throttled(env: Env, keys: string[]): Promise<boolean> {
  for (const key of keys) {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_failures WHERE key = ? AND at > ?').bind(key, now() - LOCK_SECONDS).first<{ n: number }>()
    if ((row?.n ?? 0) >= MAX_FAILURES) return true
  }
  return false
}
async function recordFailure(env: Env, keys: string[]): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM auth_failures WHERE at <= ?').bind(now() - LOCK_SECONDS),
    ...keys.map((key) => env.DB.prepare('INSERT INTO auth_failures (key, at) VALUES (?, ?)').bind(key, now())),
  ])
}

type Credentials = { name: string; password: string; invite_code: string }
async function credentials(request: Request): Promise<Credentials | null> {
  const body = (await request.json().catch(() => null)) as Partial<Credentials> | null
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!name || name.length > 60 || password.length < 6 || password.length > 200) return null
  return { name, password, invite_code: typeof body?.invite_code === 'string' ? body.invite_code.slice(0, 200) : '' }
}

async function auth(path: string, request: Request, env: Env): Promise<Response> {
  const ip = `ip:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`
  if (path === 'policy') return json({ can_register: !!env.INVITE_CODE, needs_invite: true })
  if (path === 'me') {
    const user = await sessionUser(request, env)
    return user ? json(user) : fail(401, 'Sign in first')
  }
  if (request.method !== 'POST') return fail(405, 'Method not allowed')
  if (path === 'logout') {
    const token = cookieToken(request)
    if (token) await env.DB.prepare('DELETE FROM user_sessions WHERE token_hash = ?').bind(await sha256(token)).run()
    return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict` })
  }
  const c = await credentials(request)
  if (!c) return fail(422, 'Use a name and a password of at least 6 characters.')
  if (path === 'register') {
    if (!env.INVITE_CODE) return fail(403, 'New accounts are switched off.')
    if (await throttled(env, [ip])) return fail(429, 'Too many tries. Wait a while and try again.')
    if (!sameText(c.invite_code, env.INVITE_CODE)) {
      await recordFailure(env, [ip])
      return fail(403, 'That invite code is not right.')
    }
    const first = ((await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>())?.n ?? 0) === 0
    try {
      const done = await env.DB.prepare('INSERT INTO users (name, password_hash, is_admin) VALUES (?, ?, ?)')
        .bind(c.name, await hashPassword(c.password), first ? 1 : 0)
        .run()
      return startSession(env, { id: Number(done.meta.last_row_id), name: c.name, is_admin: first })
    } catch {
      return fail(409, 'That name is already taken. Sign in, or choose another name.')
    }
  }
  if (path === 'login') {
    const keys = [ip, `name:${c.name.toLowerCase()}`]
    if (await throttled(env, keys)) return fail(429, 'Too many tries. Wait a while and try again.')
    const row = await env.DB.prepare('SELECT id, name, password_hash, is_admin FROM users WHERE name = ? COLLATE NOCASE')
      .bind(c.name)
      .first<{ id: number; name: string; password_hash: string; is_admin: number }>()
    if (!row || !(await verifyPassword(c.password, row.password_hash))) {
      await recordFailure(env, keys)
      return fail(401, 'The name or password is not right.')
    }
    return startSession(env, { id: row.id, name: row.name, is_admin: !!row.is_admin })
  }
  return fail(404, 'Not found')
}

type Profile = { resume: string; resume_name: string; job_description: string; job_description_name: string; generated_json: string }
const EMPTY: Profile = { resume: '', resume_name: '', job_description: '', job_description_name: '', generated_json: '{}' }
const loadProfile = async (env: Env, id: number) =>
  (await env.DB.prepare('SELECT resume, resume_name, job_description, job_description_name, generated_json FROM practice_profiles WHERE user_id = ?')
    .bind(id)
    .first<Profile>()) ?? EMPTY
const publicProfile = ({ generated_json: _g, ...rest }: Profile) => rest
async function saveProfile(env: Env, id: number, p: Profile): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO practice_profiles (user_id, resume, resume_name, job_description, job_description_name, generated_json) VALUES (?,?,?,?,?,?) ' +
      'ON CONFLICT(user_id) DO UPDATE SET resume = excluded.resume, resume_name = excluded.resume_name, job_description = excluded.job_description, ' +
      "job_description_name = excluded.job_description_name, generated_json = excluded.generated_json, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')",
  )
    .bind(id, p.resume, p.resume_name, p.job_description, p.job_description_name, p.generated_json)
    .run()
}

const NEEDS_SESSION = 'Your coach is not running yet. Practice sessions on this address are still being set up.'
const BOM = String.fromCharCode(65279)

async function practice(path: string, request: Request, env: Env, user: User): Promise<Response> {
  if (path === 'course' && request.method === 'GET') {
    const profile = await loadProfile(env, user.id)
    const generated = JSON.parse(profile.generated_json) as Record<string, unknown>
    const data = structuredClone(course) as unknown as { sections: { id: string; kind: string; groups: { id: string; questions: unknown }[] }[] }
    for (const s of data.sections) if (s.kind === 'generated') for (const g of s.groups) g.questions = generated[`${s.id}/${g.id}`] ?? []
    const rows = await env.DB.prepare(
      'SELECT section_id AS s, group_id AS g, question_id AS q, COUNT(*) AS n, MAX(average) AS best, MAX(passed) AS passed FROM practice_attempts WHERE user_id = ? GROUP BY section_id, group_id, question_id',
    )
      .bind(user.id)
      .all<{ s: string; g: string; q: string; n: number; best: number; passed: number }>()
    const progress = Object.fromEntries(
      rows.results.map((r) => [`${r.s}/${r.g}/${r.q}`, { attempts: r.n, best: Math.round(r.best * 100) / 100, passed: !!r.passed }]),
    )
    return json({ course: data, progress, profile: publicProfile(profile) })
  }
  if (path === 'profile' && request.method === 'PUT') {
    const body = (await request.json().catch(() => null)) as { resume?: unknown; job_description?: unknown } | null
    const resume = typeof body?.resume === 'string' ? body.resume : ''
    const jd = typeof body?.job_description === 'string' ? body.job_description : ''
    if (resume.length > MAX_TEXT || jd.length > MAX_TEXT) return fail(422, 'That text is too long.')
    const old = await loadProfile(env, user.id)
    const next = {
      ...old,
      resume,
      job_description: jd,
      resume_name: resume === old.resume ? old.resume_name : '',
      job_description_name: jd === old.job_description ? old.job_description_name : '',
    }
    await saveProfile(env, user.id, next)
    return json(publicProfile(next))
  }
  if (path === 'document' && request.method === 'POST') {
    const form = await request.formData().catch(() => null)
    const kind = form?.get('kind')
    const file = form?.get('file') as unknown
    if ((kind !== 'resume' && kind !== 'job_description') || !(file instanceof File)) return fail(422, 'Choose a file.')
    if (!/\.(txt|md|text)$/i.test(file.name)) return fail(422, 'Only plain text files can be read here for now. Paste the text into the box instead.')
    if (file.size > 1_000_000) return fail(422, 'That file is too large.')
    let text = await file.text()
    if (text.startsWith(BOM)) text = text.slice(1)
    text = text.trim().slice(0, MAX_TEXT)
    if (!text) return fail(422, 'No text was found in that file.')
    const next = { ...(await loadProfile(env, user.id)), [kind]: text, [`${kind}_name`]: file.name.slice(0, 120) } as Profile
    await saveProfile(env, user.id, next)
    return json(publicProfile(next))
  }
  if (path === 'models' && request.method === 'GET') return json({})
  if (path === 'attempt' || path === 'say' || path.startsWith('generate/')) return fail(503, NEEDS_SESSION)
  return fail(404, 'Not found')
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    if (url.protocol === 'http:' && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      url.protocol = 'https:'
      return Response.redirect(url.toString(), 308) // passwords and the session cookie never travel unencrypted
    }
    if (path.startsWith('/ws/')) return fail(503, NEEDS_SESSION)
    if (!path.startsWith('/api/')) {
      const page = await env.ASSETS.fetch(request)
      const out = new Response(page.body, page)
      out.headers.set('Strict-Transport-Security', 'max-age=31536000')
      out.headers.set('X-Content-Type-Options', 'nosniff')
      out.headers.set('X-Frame-Options', 'DENY')
      out.headers.set('Referrer-Policy', 'no-referrer')
      return out
    }
    // Cookies are SameSite=Strict; this refuses cross-site writes as a second check.
    const origin = request.headers.get('Origin')
    if (request.method !== 'GET' && origin && origin !== url.origin) return fail(403, 'Wrong origin')
    try {
      if (path.startsWith('/api/auth/')) return await auth(path.slice(10), request, env)
      const user = await sessionUser(request, env)
      if (path === '/api/health') return json(user ? { ok: true, version: 'hosted', hosted: true } : { ok: true })
      if (!user) return fail(401, 'Sign in first')
      if (path.startsWith('/api/practice/')) return await practice(path.slice(14), request, env, user)
      if (path === '/api/avatar/status') return json({ engine: 'neural', neural: { connected: false, running: false, error: null } })
      if (path.startsWith('/api/avatar/')) return fail(503, NEEDS_SESSION)
      return fail(user.is_admin ? 404 : 403, user.is_admin ? 'Not available on the hosted address yet.' : 'Only the administrator can do this.')
    } catch (e) {
      console.error('request failed', path, e instanceof Error ? e.message : e)
      return fail(500, 'Something went wrong.')
    }
  },
} satisfies ExportedHandler<Env>
