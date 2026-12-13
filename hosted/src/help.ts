// Help during an interview: the candidate is stuck on a question and asks for hints. The hints are written from what
// they have told the site about themselves: resume, job description, their stories (stories.ts) and a list of their
// projects (a name, an optional address, a description). For a GitHub address the site reads the project's README once, when the entry is saved: public
// ones as anyone can, private ones with the member's own GitHub token when they stored one (sealed, never sent to a page).
import type { Env } from './index'
import { sealRentalKey, unseal } from './live'
import { storiesContext } from './stories'
import type { Turn } from './talk'

const MAX_PROJECTS = 20
const MAX_DESCRIPTION = 12000 // room for a description Claude Code writes from the code
const MAX_README = 6000
const GITHUB = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$/

type Row = { id: number; name: string; url: string; description: string; readme: string }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const shown = (r: Row) => ({ id: r.id, name: r.name, url: r.url, description: r.description, readme_chars: r.readme.length, readme_note: r.readme ? undefined : why.get(r.url) })
// Why GitHub did not give a README, by address, for the answer to the request that just tried (never stored).
let why = new Map<string, string>()

const AGENT = { 'User-Agent': 'readme-reader' } // GitHub refuses requests without one; it says nothing about the site or the member
const TOKEN = /^(ghp_|github_pat_|gho_)[A-Za-z0-9_]{20,250}$/
const tokenKey = (userId: number) => `github:${userId}`

/** The member's stored GitHub token, or null. Used only to read READMEs of the projects they list. Never logged. */
async function githubToken(env: Env, userId: number): Promise<string | null> {
  const sealed = (await env.DB.prepare('SELECT value FROM midsentence_settings WHERE key = ?').bind(tokenKey(userId)).first<{ value: string }>())?.value
  return sealed ? unseal(env, sealed) : null
}

/** The README of a GitHub project, or '' (missing, private without a token that can read it, or not a GitHub address). Only GitHub is ever fetched. */
async function readme(url: string, token: string | null = null): Promise<string> {
  const m = GITHUB.exec(url)
  if (!m) return ''
  const repo = m[2].replace(/\.git$/, '')
  if (token) {
    try {
      const r = await fetch(`https://api.github.com/repos/${m[1]}/${repo}/readme`, {
        headers: { ...AGENT, Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28' },
        signal: AbortSignal.timeout(8000),
      })
      if (r.ok) return (await r.text()).slice(0, MAX_README)
      // GitHub answers 404 both for "no README" and for "this token may not see the repository".
      const seen = r.status === 404 ? (await fetch(`https://api.github.com/repos/${m[1]}/${repo}`, { headers: { ...AGENT, Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(8000) })).status : 0
      why.set(
        url,
        r.status === 401
          ? 'GitHub refused the stored token (expired or revoked). Store a new one.'
          : r.status === 403
            ? 'GitHub says the token may not read this project. A fine-grained token needs the permission "Contents: Read-only"; in an organisation it may also be waiting for approval.'
            : r.status === 404 && seen === 200
              ? 'The token can see this project, but it has no README file (or lacks "Contents: Read-only").'
              : r.status === 404
                ? `GitHub says the token cannot see ${m[1]}/${repo}. In the token's settings, check the Resource owner is ${m[1]}, this repository is chosen under Repository access, and Repository permissions has "Contents: Read-only". Also check the address is spelled as on GitHub.`
                : `GitHub answered ${r.status} for the README.`,
      )
    } catch {
      why.set(url, 'GitHub did not answer in time. Save the project again to retry.')
    }
  }
  for (const name of ['README.md', 'readme.md', 'README.rst', 'README']) {
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${m[1]}/${repo}/HEAD/${name}`, { headers: AGENT, signal: AbortSignal.timeout(6000) })
      if (r.ok) return (await r.text()).slice(0, MAX_README)
    } catch {
      /* try the next spelling */
    }
  }
  return ''
}

/** GET: whether a token is stored. PUT {token}: check it with GitHub, store it sealed, read the READMEs it unlocks. DELETE: forget it. */
async function githubRoute(request: Request, env: Env, userId: number): Promise<Response> {
  why = new Map()
  const stored = async () => json({ stored: !!(await githubToken(env, userId)), projects: (await list(env, userId)).map(shown) })
  if (request.method === 'GET') return stored()
  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_settings WHERE key = ?').bind(tokenKey(userId)).run()
    return stored()
  }
  if (request.method !== 'PUT') return json({ detail: 'Not found' }, 404)
  const b = (await request.json().catch(() => null)) as { token?: unknown } | null
  const token = typeof b?.token === 'string' ? b.token.trim() : ''
  if (!TOKEN.test(token)) return json({ detail: 'That does not look like a GitHub token (they start with github_pat_ or ghp_).' }, 422)
  let ok = false
  try {
    ok = (await fetch('https://api.github.com/rate_limit', { headers: { ...AGENT, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) })).ok
  } catch {
    return json({ detail: 'GitHub did not answer. Try again.' }, 502)
  }
  if (!ok) return json({ detail: 'GitHub refused that token. Check that it has not expired.' }, 422)
  await env.DB.prepare('INSERT OR REPLACE INTO midsentence_settings (key, value) VALUES (?, ?)').bind(tokenKey(userId), await sealRentalKey(env, token)).run()
  // The projects whose README could not be read before: try them again with the token.
  for (const p of await list(env, userId)) {
    if (p.readme || !GITHUB.test(p.url)) continue
    const text = await readme(p.url, token)
    if (text) await env.DB.prepare('UPDATE midsentence_projects SET readme = ? WHERE id = ? AND user_id = ?').bind(text, p.id, userId).run()
  }
  return stored()
}

const list = async (env: Env, userId: number) =>
  (await env.DB.prepare('SELECT id, name, url, description, readme FROM midsentence_projects WHERE user_id = ? ORDER BY id').bind(userId).all<Row>()).results

/** GET list, POST add, PUT /<id> change, DELETE /<id> remove. Each person sees only their own. */
export async function projectsRoute(sub: string, request: Request, env: Env, userId: number): Promise<Response> {
  if (sub === '/github') return githubRoute(request, env, userId)
  why = new Map()
  const id = /^\/(\d+)$/.exec(sub)?.[1]
  if (sub === '' && request.method === 'GET') return json({ projects: (await list(env, userId)).map(shown) })
  if (id && request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM midsentence_projects WHERE id = ? AND user_id = ?').bind(Number(id), userId).run()
    return json({ projects: (await list(env, userId)).map(shown) })
  }
  if (!((sub === '' && request.method === 'POST') || (id && request.method === 'PUT'))) return json({ detail: 'Not found' }, 404)
  const b = (await request.json().catch(() => null)) as { name?: unknown; url?: unknown; description?: unknown } | null
  const url = typeof b?.url === 'string' ? b.url.trim() : ''
  const description = typeof b?.description === 'string' ? b.description.trim() : ''
  if (!b || url.length > 300 || description.length > MAX_DESCRIPTION) return json({ detail: 'That project could not be read (the description may be too long).' }, 422)
  if (url && !/^https?:\/\/[^\s]+$/.test(url)) return json({ detail: 'The address must start with https://' }, 422)
  if (!url && !description) return json({ detail: 'Give the project an address or a description.' }, 422)
  const github = GITHUB.exec(url)
  const name = (typeof b.name === 'string' && b.name.trim() ? b.name.trim() : github ? github[2].replace(/\.git$/, '') : description.split(/[.\n]/)[0]).slice(0, 80)
  const text = await readme(url, github ? await githubToken(env, userId) : null)
  const stamp = new Date().toISOString()
  if (id) {
    await env.DB.prepare('UPDATE midsentence_projects SET name = ?, url = ?, description = ?, readme = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .bind(name, url, description, text, stamp, Number(id), userId)
      .run()
  } else {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM midsentence_projects WHERE user_id = ?').bind(userId).first<{ n: number }>()
    if ((n?.n ?? 0) >= MAX_PROJECTS) return json({ detail: `At most ${MAX_PROJECTS} projects. Remove one first.` }, 409)
    await env.DB.prepare('INSERT INTO midsentence_projects (user_id, name, url, description, readme, updated_at) VALUES (?,?,?,?,?,?)').bind(userId, name, url, description, text, stamp).run()
  }
  return json({ projects: (await list(env, userId)).map(shown) })
}

const COACH = `You are a quiet coach sitting beside a candidate during a mock interview. The interviewer has asked a
question and the candidate is stuck. Write hints that help them answer the interviewer's latest question themselves.

Use only what is true of this candidate: their resume, their own stories and their projects, given below. Name the specific job, story or project
that fits the question and one or two concrete facts from it they could mention. Never invent experience, numbers or
results they have not stated. If nothing of theirs fits, say which kind of example to look for.

Write at most four short lines, each starting with "- " and under 22 words, plain text with no other formatting:
- what the question is really testing
- which of their experiences or projects to use, by name, and the facts worth mentioning
- an order to tell it in
- a first sentence they could start with, in quotes
`

const REVIEWER = `You are an encouraging interview coach. A mock interview has just ended; you are given all of it. Review how
the candidate answered. Judge only what they said: content, structure (situation, action, result), specifics and numbers,
and how directly each answer met its question. Be honest and kind. Where their resume or projects below hold a stronger
example than the one they used, name it. Never invent experience they have not stated.

Write plain text with no other formatting, in exactly this shape:
Overall: N/5
One sentence on how the interview went.
Went well:
- up to three short lines
To improve:
- up to three short lines, each a specific thing to do differently next time
Then, for each question they answered, one line: "Q: <the question in six words or fewer> - N/5 - <one piece of advice>"
`

/**
 * The person's projects as reference text for a prompt: what they wrote, then an excerpt of each README while there is
 * room. `room` is the number of characters for all of them together, so one long README cannot crowd out the others.
 */
export async function projectsContext(env: Env, userId: number, room: number): Promise<string> {
  // The candidate's own stories come first (up to 40% of the room): every prompt that reads the projects reads them too.
  const stories = await storiesContext(env, userId, Math.floor(room * 0.4))
  room -= stories.length
  const projects = await list(env, userId)
  const readme = Math.max(400, Math.min(2500, Math.floor(room / Math.max(1, projects.length) / 2)))
  let out = ''
  for (const p of projects) {
    const about = p.readme ? `From its README:\n${p.readme.slice(0, readme)}\n` : ''
    const head = `\nCandidate's project "${p.name}"${p.url ? ` (${p.url})` : ''}:\n${p.description ? p.description.slice(0, 1500) + '\n' : ''}`
    const entry = head.length + about.length <= room ? head + about : head
    if (entry.length > room) continue
    room -= entry.length
    out += entry
  }
  return stories + out
}

/** The coach's instructions with this person's material, and the request itself. Any language model can take the pair. */
export async function helpPrompt(env: Env, userId: number, profile: { resume: string; job_description: string; context?: string }, turns: Turn[], review = false): Promise<{ instructions: string; prompt: string }> {
  let context = ''
  if (profile.job_description) context += `\nJob description:\n${profile.job_description.slice(0, 3000)}\n`
  if (profile.resume) context += `\nCandidate's resume:\n${profile.resume.slice(0, 5000)}\n`
  if (profile.context) context += `\nAdditional context from the candidate (about this interview: the company, the people, the stage, what they expect or want to practise):\n${profile.context.slice(0, 2000)}\n`
  context += await projectsContext(env, userId, 14000)
  const said = (review ? turns.slice(-40) : turns.slice(-8))
    .map((t) => `${t.role === 'candidate' ? 'Candidate' : 'Interviewer'}: ${review ? t.text.slice(0, 1500) : t.text}`)
    .join('\n\n')
  if (review) return { instructions: REVIEWER + context, prompt: `The interview:\n\n${said}\n\nYour review:` }
  return { instructions: COACH + context, prompt: `The interview so far:\n\n${said}\n\nThe candidate is stuck on the interviewer's latest question. Your hints:` }
}
