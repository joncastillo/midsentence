// MidSentence, hosted: sign-in, the course, each person's resume, job description and progress, on Cloudflare.
// The models (coach, transcription, voice, face) are not here: they run on a rented GPU, started per session.
// Until that part exists, the routes that need them answer 503 with a plain message.
import course from './course.json'

export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  INVITE_CODE?: string // secret; without it nobody can create an account
  LOCAL_DEV?: string // set only in .dev.vars: wrangler dev serves plain http under the production host name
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
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))

// Accounts are shared with the user's other sites (Utility Forge, Anzan): the `users`, `sessions` and `attempts` tables of
// the `utility-forge` database, in exactly their format (PBKDF2-SHA256, base64 salt and hash, epoch-second expiry).
// Never change those tables from here. MidSentence's own data lives in `midsentence_*` tables beside them.
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)))
const unb64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0))
async function pbkdf2(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256))
}
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}

type User = { id: number; name: string; is_admin: boolean }

const cookieToken = (request: Request) => /(?:^|;\s*)midsentence_session=([^;]+)/.exec(request.headers.get('Cookie') ?? '')?.[1]

async function sessionUser(request: Request, env: Env): Promise<User | null> {
  const token = cookieToken(request)
  if (!token) return null
  // Only people who have joined MidSentence (with the invite code) count as signed in here.
  const row = await env.DB.prepare(
    'SELECT u.id, u.username, m.is_admin FROM sessions s JOIN users u ON u.id = s.user_id JOIN midsentence_members m ON m.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ?',
  )
    .bind(await sha256(token), now())
    .first<{ id: number; username: string; is_admin: number }>()
  return row ? { id: row.id, name: row.username, is_admin: !!row.is_admin } : null
}

async function startSession(env: Env, user: User): Promise<Response> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), user.id, now() + SESSION_DAYS * 86400)
    .run()
  return json(user, 200, { 'Set-Cookie': `${COOKIE}=${token}; Max-Age=${SESSION_DAYS * 86400}; Path=/; HttpOnly; Secure; SameSite=Strict` })
}

const now = () => Math.floor(Date.now() / 1000)
// Failed tries are counted in the shared `attempts` table under keys of our own ("ms:..."), so the other sites' counts are not touched.
async function throttled(env: Env, keys: string[]): Promise<boolean> {
  for (const key of keys) {
    const row = await env.DB.prepare('SELECT count FROM attempts WHERE key = ? AND window_start > ?').bind(key, now() - LOCK_SECONDS).first<{ count: number }>()
    if ((row?.count ?? 0) >= MAX_FAILURES) return true
  }
  return false
}
async function recordFailure(env: Env, keys: string[]): Promise<void> {
  const start = now() - LOCK_SECONDS
  await env.DB.batch(
    keys.map((key) =>
      env.DB.prepare(
        'INSERT INTO attempts (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET ' +
          'count = CASE WHEN attempts.window_start <= ? THEN 1 ELSE attempts.count + 1 END, ' +
          'window_start = CASE WHEN attempts.window_start <= ? THEN excluded.window_start ELSE attempts.window_start END',
      ).bind(key, now(), start, start),
    ),
  )
}

/** Adds the account to MidSentence. The first member is the administrator. */
async function join(env: Env, userId: number): Promise<boolean> {
  await env.DB.prepare(
    'INSERT INTO midsentence_members (user_id, is_admin, joined_at) VALUES (?, (SELECT COUNT(*) = 0 FROM midsentence_members), ?) ON CONFLICT(user_id) DO NOTHING',
  )
    .bind(userId, now())
    .run()
  return !!(await env.DB.prepare('SELECT is_admin FROM midsentence_members WHERE user_id = ?').bind(userId).first<{ is_admin: number }>())?.is_admin
}

type Credentials = { name: string; password: string; invite_code: string }
const NAME_RULE = /^[A-Za-z0-9_-]{3,20}$/ // the shared accounts' rule
async function credentials(request: Request): Promise<Credentials | null> {
  const body = (await request.json().catch(() => null)) as Partial<Credentials> | null
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!name || password.length > 200) return null
  return { name, password, invite_code: typeof body?.invite_code === 'string' ? body.invite_code.slice(0, 200) : '' }
}

async function auth(path: string, request: Request, env: Env): Promise<Response> {
  const ip = `ms:ip:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`
  if (path === 'policy') return json({ can_register: !!env.INVITE_CODE, needs_invite: true })
  if (path === 'me') {
    const user = await sessionUser(request, env)
    return user ? json(user) : fail(401, 'Sign in first')
  }
  if (request.method !== 'POST') return fail(405, 'Method not allowed')
  if (path === 'logout') {
    const token = cookieToken(request)
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
    return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict` })
  }
  const c = await credentials(request)
  if (!c) return fail(422, 'Enter a name and a password.')
  const inviteOk = async (): Promise<Response | null> => {
    if (!env.INVITE_CODE) return fail(403, 'Joining MidSentence is switched off.')
    if (sameText(c.invite_code, env.INVITE_CODE)) return null
    await recordFailure(env, [ip])
    return fail(403, c.invite_code ? 'That invite code is not right.' : 'Enter your invite code to join MidSentence.')
  }
  if (path === 'register') {
    if (await throttled(env, [ip])) return fail(429, 'Too many tries. Wait a while and try again.')
    if (!NAME_RULE.test(c.name)) return fail(422, 'Pick a name of 3 to 20 letters, digits, - or _.')
    if (c.password.length < 8) return fail(422, 'The password needs at least 8 characters.')
    const refused = await inviteOk()
    if (refused) return refused
    const salt = crypto.getRandomValues(new Uint8Array(16))
    let id: number
    try {
      const done = await env.DB.prepare('INSERT INTO users (username, salt, hash, created_at) VALUES (?, ?, ?, ?)')
        .bind(c.name, b64(salt), await pbkdf2(c.password, salt), now())
        .run()
      id = Number(done.meta.last_row_id)
    } catch {
      return fail(409, 'That name is already taken. If it is yours from Utility Forge or Anzan, sign in with it instead.')
    }
    return startSession(env, { id, name: c.name, is_admin: await join(env, id) })
  }
  if (path === 'login') {
    const keys = [ip, `ms:name:${c.name.toLowerCase()}`]
    if (await throttled(env, keys)) return fail(429, 'Too many tries. Wait a while and try again.')
    const row = NAME_RULE.test(c.name)
      ? await env.DB.prepare('SELECT id, username, salt, hash FROM users WHERE username = ?').bind(c.name).first<{ id: number; username: string; salt: string; hash: string }>()
      : null
    // Hash even when the account does not exist, so both cases take as long.
    const hash = await pbkdf2(c.password, row ? unb64(row.salt) : new Uint8Array(16))
    if (!row || !sameText(hash, row.hash)) {
      await recordFailure(env, keys)
      return fail(401, 'The name or password is not right.')
    }
    const member = await env.DB.prepare('SELECT is_admin FROM midsentence_members WHERE user_id = ?').bind(row.id).first<{ is_admin: number }>()
    if (member) return startSession(env, { id: row.id, name: row.username, is_admin: !!member.is_admin })
    // A valid account from the other sites that has not joined MidSentence yet: the invite code is asked once.
    const refused = await inviteOk()
    if (refused) return refused
    return startSession(env, { id: row.id, name: row.username, is_admin: await join(env, row.id) })
  }
  return fail(404, 'Not found')
}

type Profile = { resume: string; resume_name: string; job_description: string; job_description_name: string; generated_json: string }
const EMPTY: Profile = { resume: '', resume_name: '', job_description: '', job_description_name: '', generated_json: '{}' }
const loadProfile = async (env: Env, id: number) =>
  (await env.DB.prepare('SELECT resume, resume_name, job_description, job_description_name, generated_json FROM midsentence_profiles WHERE user_id = ?')
    .bind(id)
    .first<Profile>()) ?? EMPTY
const publicProfile = ({ generated_json: _g, ...rest }: Profile) => rest
async function saveProfile(env: Env, id: number, p: Profile): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO midsentence_profiles (user_id, resume, resume_name, job_description, job_description_name, generated_json) VALUES (?,?,?,?,?,?) ' +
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
      'SELECT section_id AS s, group_id AS g, question_id AS q, COUNT(*) AS n, MAX(average) AS best, MAX(passed) AS passed FROM midsentence_attempts WHERE user_id = ? GROUP BY section_id, group_id, question_id',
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
    if (url.protocol === 'http:' && !env.LOCAL_DEV) {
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
      if (path === '/api/avatar/status') return json({ engine: 'neural', hosted: true, neural: { connected: false, worker_running: false, error: null } })
      if (path.startsWith('/api/avatar/')) return fail(503, NEEDS_SESSION)
      return fail(user.is_admin ? 404 : 403, user.is_admin ? 'Not available on the hosted address yet.' : 'Only the administrator can do this.')
    } catch (e) {
      console.error('request failed', path, e instanceof Error ? e.message : e)
      return fail(500, 'Something went wrong.')
    }
  },
} satisfies ExportedHandler<Env>
