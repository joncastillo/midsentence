import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../Icons'
import { coachModel, practiceApi, type CourseResponse, type SavedDocument } from '../practice/practiceApi'

type Project = { id: number; name: string; url: string; description: string; readme_chars: number; readme_note?: string }
type Draft = { id: number; name: string; url: string; description: string } // id 0 = a new project

async function call<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const r = await fetch(path, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { detail?: string } | null)?.detail ?? 'That did not work.')
  return r.json() as Promise<T>
}

/** What the coach and the interviewer know about you: one place, used by Practice and by the mock interview.
 *  Shown as cards side by side (user, 2026-12-15: nicer than tabs); a card opens to a full panel for editing. */
// What is shared by every job application (user, 2026-12-15): resume, stories, projects. Each job keeps its own job
// description and additional context (the research on its interview) in the Jobs tab; Bespoke Questions, the coach and the
// interviewer read those of the job chosen to practise for.
const PARTS = [['resume', 'Resume'], ['stories', 'Stories'], ['projects', 'Projects']] as const
type PartId = (typeof PARTS)[number][0]

const words = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0)
const firstLines = (t: string, n = 240) => {
  const one = t.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n).replace(/\s\S*$/, '')}...` : one
}

export function ProfileScreen() {
  const [data, setData] = useState<CourseResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<PartId | null>(null)
  const [lists, setLists] = useState<{ stories: string[] | null; projects: string[] | null }>({ stories: null, projects: null })
  const load = () => practiceApi.course().then(setData).catch((e: Error) => setError(e.message))
  // Titles only, for the Stories and Projects cards (null = this address does not keep them).
  const loadLists = () => {
    call<{ stories: Story[] }>('/api/profile/stories').then((d) => setLists((l) => ({ ...l, stories: d.stories.map((x) => x.title) }))).catch(() => null)
    call<{ projects: Project[] }>('/api/interview/projects').then((d) => setLists((l) => ({ ...l, projects: d.projects.map((x) => x.name) }))).catch(() => null)
  }
  useEffect(() => {
    void load()
    loadLists()
  }, [])
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLElement && e.target.closest('textarea, input, [contenteditable]'))) close()
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])
  const close = () => {
    setOpen(null)
    loadLists()
  }
  if (!data)
    return (
      <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>
        {error ?? 'Loading your profile...'}
      </p>
    )
  const p = data.profile
  const parts = PARTS.filter(([id]) => (id !== 'stories' || lists.stories !== null) && (id !== 'projects' || lists.projects !== null))
  const summary = (id: PartId): { name?: string; count: string; preview: string; empty: string } => {
    if (id === 'resume') return { name: p.resume_name, count: p.resume ? `${words(p.resume)} words` : '', preview: firstLines(p.resume), empty: 'Paste or upload your resume. The coach, the advice and the interviewer read it.' }
    const l = (id === 'stories' ? lists.stories : lists.projects) ?? []
    const count = l.length ? `${l.length} ${id === 'stories' ? (l.length === 1 ? 'story' : 'stories') : l.length === 1 ? 'project' : 'projects'}` : ''
    return { count, preview: l.slice(0, 4).join(' · ') + (l.length > 4 ? ` · +${l.length - 4} more` : ''), empty: id === 'stories' ? 'Real situations in your own words, for the advice and the coach.' : 'Your projects, with their READMEs, for the interviewer and the coach.' }
  }
  const label = (id: PartId) => PARTS.find(([k]) => k === id)?.[1] ?? id
  return (
    <div className={open ? 'panes profile-page profile-open' : 'panes profile-page'}>
      {!open && (
        <div className="profile-cards" role="list" aria-label="Parts of your profile">
          {parts.map(([id, title], i) => {
            const s = summary(id)
            return (
              <button key={id} type="button" role="listitem" className={`profile-card${s.preview ? '' : ' is-empty'}`} style={{ ['--arrive' as string]: `${i * 50}ms` }} onClick={() => setOpen(id)} aria-label={`${title}: open to edit`}>
                <span className="profile-card-head">
                  <strong>{title}</strong>
                  {s.count && <small>{s.count}</small>}
                </span>
                {s.name && <span className="profile-card-name">{s.name}</span>}
                <span className="profile-card-preview">{s.preview || s.empty}</span>
                <span className="profile-card-open">{s.preview ? 'Open to edit' : 'Add'}</span>
              </button>
            )
          })}
        </div>
      )}
      {open && (
        <div className="profile-open-bar">
          <button type="button" className="profile-back" onClick={close}>
            <span aria-hidden="true">&larr;</span> All of your profile
          </button>
          <h3>{label(open)}</h3>
          <div className="profile-open-jump" role="group" aria-label="Go to another part">
            {parts.filter(([id]) => id !== open).map(([id, title]) => (
              <button key={id} type="button" className="pane-tab" onClick={() => setOpen(id)}>
                {title}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* All stay mounted, so what was typed in one part is still there after a look at another or at the cards. */}
      <div className="pane-body profile-panel" hidden={!open || open === 'projects' || open === 'stories'}>
        <DocumentsEditor data={data} onSaved={load} show={!open || open === 'projects' || open === 'stories' ? 'resume' : open} />
      </div>
      <div className="pane-body profile-panel" hidden={open !== 'stories'}>
        <StoriesEditor />
      </div>
      <div className="pane-body profile-panel" hidden={open !== 'projects'}>
        <ProjectsEditor />
      </div>
    </div>
  )
}

type StoryPart = { ok: boolean; note: string }
type StoryAdvice = {
  score: number
  parts: { situation: StoryPart; task: StoryPart; action: StoryPart; result: StoryPart }
  fits: string[]
  tips: string[]
  better: string
  for: string // a hash of the words it was written for
  written_by?: string
  writer?: string
  fallback_reason?: string
}
type Story = { id: number; title: string; story: string; advice: StoryAdvice | null }
const PARTS_STAR = [
  ['situation', 'Situation'],
  ['task', 'Task'],
  ['action', 'Action'],
  ['result', 'Result'],
] as const
const hashOf = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('')

/** Four dots, one each for situation, task, action and result: filled when the coach found it in the story. */
function StarDots({ advice }: { advice: StoryAdvice | null }) {
  return (
    <span className="star-dots" aria-label={advice ? `Has ${PARTS_STAR.filter(([k]) => advice.parts[k].ok).map(([, l]) => l).join(', ') || 'none of situation, task, action, result'}` : 'Not coached yet'}>
      {PARTS_STAR.map(([k, l]) => (
        <i key={k} className={!advice ? 'unknown' : advice.parts[k].ok ? 'ok' : 'missing'} title={l} />
      ))}
    </span>
  )
}

/**
 * The candidate's own stories (user, 2026-12-13): real situations in their words, any number. A list beside the open
 * story; each can be coached (what it has of situation, task, action and result, what it answers, what to change, and a
 * stronger telling that can replace the words). The advice builds on them; the coach, follow-ups and hints read them too.
 */
export function StoriesEditor() {
  const [stories, setStories] = useState<Story[] | null>(null) // null = this address does not keep stories
  const [openId, setOpenId] = useState<number | null>(null) // 0 = a new story
  const [draft, setDraft] = useState({ title: '', story: '' })
  const [note, setNote] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [coaching, setCoaching] = useState<number | null>(null) // when the coach was asked (ms), for the clock
  const [, tick] = useState(0)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [fresh, setFresh] = useState(true) // whether the kept advice was written for these words
  // The box grows to the whole story, so nothing is hidden inside it (Safari has no field-sizing).
  const words = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const t = words.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = `${t.scrollHeight + 2}px`
  }, [draft.story, openId])
  useEffect(() => {
    call<{ stories: Story[] }>('/api/profile/stories')
      .then((d) => setStories(d.stories))
      .catch(() => setStories(null))
  }, [])
  useEffect(() => {
    if (!coaching) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [coaching])
  const open = stories?.find((s) => s.id === openId) ?? null
  const dirty = openId === 0 ? !!draft.story.trim() : !!open && (draft.title !== open.title || draft.story !== open.story)
  useEffect(() => {
    if (!open?.advice) return setFresh(true)
    let live = true
    void hashOf(open.story).then((h) => live && setFresh(h === open.advice?.for))
    return () => {
      live = false
    }
  }, [open?.story, open?.advice])
  const choose = (id: number | null) => {
    if (dirty && !confirm('Leave this story without saving the changes?')) return
    const s = stories?.find((x) => x.id === id)
    setOpenId(id)
    setDraft({ title: s?.title ?? '', story: s?.story ?? '' })
    setNote(null)
    setConfirmRemove(false)
  }
  const save = async () => {
    setSaving(true)
    setNote(null)
    try {
      const d = openId ? await call<{ stories: Story[] }>(`/api/profile/stories/${openId}`, draft, 'PUT') : await call<{ stories: Story[] }>('/api/profile/stories', draft)
      setStories(d.stories)
      const made = openId ? d.stories.find((s) => s.id === openId) : d.stories[d.stories.length - 1]
      if (made) (setOpenId(made.id), setDraft({ title: made.title, story: made.story }))
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const remove = async () => {
    if (!openId) return
    try {
      const d = await call<{ stories: Story[] }>(`/api/profile/stories/${openId}`, {}, 'DELETE')
      setStories(d.stories)
      setOpenId(null)
    } catch (e) {
      setNote((e as Error).message)
    }
  }
  const coach = async () => {
    if (!openId) return
    setCoaching(Date.now())
    setNote(null)
    try {
      const d = await call<{ stories: Story[] }>(`/api/profile/stories/${openId}/advice`, { model: coachModel() })
      setStories(d.stories)
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setCoaching(null)
    }
  }
  if (!stories) return null
  const advice = open?.advice ?? null
  return (
    <section className={`panel profile stories ${openId !== null ? 'has-open' : ''}`}>
      <div className="stories-list" role="listbox" aria-label="Stories">
        <button className="primary story-new" onClick={() => choose(0)}>
          + New story
        </button>
        {stories.map((s) => (
          <button key={s.id} role="option" aria-selected={s.id === openId} className={`story-item ${s.id === openId ? 'on' : ''}`} onClick={() => choose(s.id)}>
            <span className="story-item-title">{s.title}</span>
            <span className="story-item-meta">
              <StarDots advice={s.advice} />
              {s.advice && <b className={`story-score s${s.advice.score}`}>{s.advice.score}/5</b>}
            </span>
          </button>
        ))}
        {!stories.length && (
          <p className="muted small-text">
            Real situations in plain words, the way they would be told to a friend. The advice builds its model answers on them; questions are never written from them.
          </p>
        )}
      </div>

      {openId === null ? (
        <div className="story-open story-empty muted">{stories.length ? 'Choose a story, or start a new one.' : 'Start with one moment that went wrong, or one that went well.'}</div>
      ) : (
        <div className="story-open">
          <input className="story-title" aria-label="Story title" placeholder="A short title, e.g. The 2 am outage at AMD" maxLength={80} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea
            ref={words}
            className="story-words"
            aria-label="The story"
            placeholder={'Back when I was working at AMD, I received a call at around 2 am...\n\nWhat was happening, what needed doing, what was done (by whom), and how it ended.'}
            maxLength={6000}
            value={draft.story}
            onChange={(e) => setDraft({ ...draft, story: e.target.value })}
          />
          <div className="actions story-actions">
            <button className="primary" disabled={saving || !dirty || !draft.story.trim()} onClick={() => void save()}>
              {saving ? 'Saving...' : openId ? 'Save' : 'Add story'}
            </button>
            {dirty && openId !== 0 && <button onClick={() => open && setDraft({ title: open.title, story: open.story })}>Undo changes</button>}
            {openId !== 0 &&
              (confirmRemove ? (
                <button className="danger" onClick={() => void remove()}>
                  <Icon name="trash" /> Remove it
                </button>
              ) : (
                <button onClick={() => setConfirmRemove(true)} title="Remove this story">
                  <Icon name="trash" />
                </button>
              ))}
            <span className="muted small-text story-count">{draft.story.length} / 6000</span>
          </div>

          {openId !== 0 && (
            <div className="story-coach">
              <div className="story-coach-head">
                <h5>How to make it better</h5>
                <button className={advice ? '' : 'primary'} disabled={!!coaching || dirty} onClick={() => void coach()} title={dirty ? 'Save the story first' : 'The coach reads the story and the job description'}>
                  {coaching ? `Reading it... ${Math.floor((Date.now() - coaching) / 1000)} s` : advice ? 'Coach again' : 'Coach this story'}
                </button>
              </div>
              {advice && !fresh && <p className="story-stale small-text">Written for an earlier version of the story. Coach again for this one.</p>}
              {advice && (
                <>
                  <div className="star-tiles">
                    <div className={`story-ring s${advice.score}`} aria-label={`Ready to tell: ${advice.score} of 5`}>
                      <b>{advice.score}</b>
                      <small>of 5</small>
                    </div>
                    {PARTS_STAR.map(([k, l]) => (
                      <div key={k} className={`star-tile ${advice.parts[k].ok ? 'ok' : 'missing'}`}>
                        <span className="star-tile-head">
                          <Icon name={advice.parts[k].ok ? 'check' : 'info'} /> {l}
                        </span>
                        <span className="small-text">{advice.parts[k].note}</span>
                      </div>
                    ))}
                  </div>
                  {!!advice.fits.length && (
                    <div className="story-fits">
                      <span className="eyebrow">Answers questions about</span>
                      {advice.fits.map((f) => (
                        <span key={f} className="chip">
                          {f}
                        </span>
                      ))}
                    </div>
                  )}
                  <ol className="story-tips">
                    {advice.tips.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ol>
                  <details className="story-better">
                    <summary>A stronger telling (about 90 seconds)</summary>
                    <p>{advice.better}</p>
                    <div className="actions">
                      <button onClick={() => setDraft({ ...draft, story: advice.better })} title="Puts this telling in the box above; fill in the [brackets], then Save">
                        Use this telling
                      </button>
                    </div>
                  </details>
                  <p className="muted small-text">
                    Written by {advice.written_by === 'companion' ? `Claude Code on the companion${advice.writer ? ` (${advice.writer})` : ''}` : `the free Llama${advice.fallback_reason ? ` (${advice.fallback_reason})` : ''}`}.
                  </p>
                </>
              )}
            </div>
          )}
          <button className="link story-back" onClick={() => choose(null)}>
            <Icon name="back" /> All stories
          </button>
        </div>
      )}
      {note && <p className="error small-text" role="alert">{note}</p>}
    </section>
  )
}

function ProjectsEditor() {
  const [projects, setProjects] = useState<Project[] | null>(null) // null = this address does not keep projects
  const [draft, setDraft] = useState<Draft | null>(null)
  const [projectNote, setProjectNote] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    call<{ projects: Project[] }>('/api/interview/projects')
      .then((d) => setProjects(d.projects))
      .catch(() => setProjects(null))
  }, [])
  const saveProject = async () => {
    if (!draft) return
    setSaving(true)
    setProjectNote(null)
    try {
      const body = { name: draft.name, url: draft.url, description: draft.description }
      const d = draft.id ? await call<{ projects: Project[] }>(`/api/interview/projects/${draft.id}`, body, 'PUT') : await call<{ projects: Project[] }>('/api/interview/projects', body)
      setProjects(d.projects)
      setDraft(null)
    } catch (e) {
      setProjectNote(e instanceof Error ? e.message : 'The project could not be saved.')
    }
    setSaving(false)
  }
  // "Describe it with Claude Code" (user, 2026-12-12): the companion copies the code (or reads a folder on its computer)
  // and Claude Code writes what it is, its goals, architecture, stack and what stands out. Minutes: the page asks every 3 s.
  const [folder, setFolder] = useState('')
  const [describing, setDescribing] = useState<{ step: string; since: number } | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!describing) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [describing])
  const describe = async () => {
    if (!draft || describing) return
    setProjectNote(null)
    setDescribing({ step: 'Asking the companion...', since: Date.now() })
    try {
      const model = (localStorage.getItem('ms.talk.model') ?? '').replace(/^code:/, '')
      let job = await call<{ id: string; status: string; step: string; text: string; error: string }>('/api/companion/describe', {
        url: folder.trim() ? '' : draft.url.trim(),
        folder: folder.trim(),
        ...(/^(sonnet|opus|fable|haiku)$/.test(model) ? { model } : {}),
      })
      while (job.status === 'running') {
        setDescribing((d) => (d ? { ...d, step: job.step || 'Working...' } : d))
        await new Promise((r) => setTimeout(r, 3000))
        job = await call(`/api/companion/describe/${job.id}`)
      }
      if (job.status !== 'done') throw new Error(`Claude Code could not describe it: ${job.error || 'it stopped'}.`)
      setDraft((d) => (d ? { ...d, description: job.text.slice(0, 12000) } : d))
      setProjectNote('Written by Claude Code from the code. Read it, fill in the parts in [square brackets], then save.')
    } catch (e) {
      setProjectNote(e instanceof Error ? e.message : 'The description could not be written.')
    } finally {
      setDescribing(null)
    }
  }
  const removeProject = (id: number) =>
    call<{ projects: Project[] }>(`/api/interview/projects/${id}`, {}, 'DELETE')
      .then((d) => setProjects(d.projects))
      .catch((e: Error) => setProjectNote(e.message))
  const [hasToken, setHasToken] = useState<boolean | null>(null)
  const [token, setToken] = useState('')
  const [tokenNote, setTokenNote] = useState<string | null>(null)
  useEffect(() => {
    call<{ stored: boolean }>('/api/interview/projects/github')
      .then((d) => setHasToken(d.stored))
      .catch(() => setHasToken(null)) // this address keeps no tokens (the PC app)
  }, [])
  const changeToken = (method: 'PUT' | 'DELETE') => {
    setTokenNote(null)
    call<{ stored: boolean; projects: Project[] }>('/api/interview/projects/github', method === 'PUT' ? { token } : {}, method)
      .then((d) => (setHasToken(d.stored), setProjects(d.projects), setToken(''), setTokenNote(d.stored ? 'Stored. READMEs it can read were fetched.' : 'Removed.')))
      .catch((e: Error) => setTokenNote(e.message))
  }
  if (!projects) return null
  return (
    <section className="panel profile projects">
      <h4>Your projects</h4>
      <p className="muted">
        Things you have built or led, in your own words. The coach suggests which one to use for a question; for a GitHub address the site also reads the project's README (a private one needs your GitHub token, below).
      </p>
              {projects.map((p) => (
                <div key={p.id} className="project">
                  <div className="project-text">
                    <strong>{p.name}</strong>
                    {p.url && (
                      <a href={p.url} target="_blank" rel="noreferrer">
                        {p.url.replace(/^https?:\/\//, '')}
                      </a>
                    )}
                    {p.description && <p className="muted small-text project-desc">{p.description}</p>}
                    {/^https:\/\/github\.com\//.test(p.url) && (
                      <p className="muted small-text">{p.readme_chars ? 'README read.' : (p.readme_note ?? 'README could not be read (private or missing): only your description is used. A GitHub token below lets the site read private ones.')}</p>
                    )}
                  </div>
                  <div className="actions">
                    <button onClick={() => setDraft({ id: p.id, name: p.name, url: p.url, description: p.description })}>Edit</button>
                    <button onClick={() => void removeProject(p.id)}>Remove</button>
                  </div>
                </div>
              ))}
              {draft ? (
                <div className="project-form">
                  <input aria-label="Project name" placeholder="Name" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                  <input aria-label="Project address" placeholder="https://github.com/you/project (optional)" maxLength={300} value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} />
                  <textarea
                    aria-label="Project description"
                    placeholder="What it is, what you did, the hard parts, results and numbers"
                    rows={5}
                    maxLength={12000}
                    readOnly={!!describing}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                  <div className="describe-row">
                    <input
                      aria-label="Folder on the companion's computer"
                      placeholder="Or a folder on the companion's computer, e.g. D:\code\project (optional)"
                      maxLength={500}
                      value={folder}
                      onChange={(e) => setFolder(e.target.value)}
                    />
                    <button
                      disabled={!!describing || !(folder.trim() || /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\//.test(draft.url.trim()))}
                      onClick={() => void describe()}
                      title="The companion copies the code (with its computer's own git sign-in) or reads the folder, and Claude Code writes what the project is, its goals, architecture, technical stack and what stands out. Takes a few minutes."
                    >
                      Describe it with Claude Code
                    </button>
                  </div>
                  {describing && (
                    <p className="upload-status" role="status" aria-live="polite">
                      <span className="spinner" aria-hidden="true" />
                      <span>{describing.step}</span>
                      <span className="upload-clock">{Math.floor((Date.now() - describing.since) / 1000)} s</span>
                    </p>
                  )}
                  <div className="actions">
                    <button className="primary" disabled={saving || !!describing || !(draft.url.trim() || draft.description.trim())} onClick={() => void saveProject()}>
                      {saving ? 'Saving...' : draft.id ? 'Save changes' : 'Add project'}
                    </button>
                    <button onClick={() => setDraft(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => setDraft({ id: 0, name: '', url: '', description: '' })}>Add a project</button>
              )}
              {hasToken !== null && (
                <form
                  className="project-form github-token"
                  onSubmit={(e) => {
                    e.preventDefault()
                    changeToken('PUT')
                  }}
                >
                  <label className="small-text">
                    <b>GitHub token for private projects</b> {hasToken ? '(one is stored)' : ''}
                    <input type="password" autoComplete="off" placeholder="github_pat_..." maxLength={260} value={token} onChange={(e) => setToken(e.target.value)} />
                  </label>
                  <p className="muted small-text">
                    Make a fine-grained token on GitHub with read-only "Contents" access to just the repositories you list here. The site keeps it encrypted, uses it only to read
                    their READMEs, and never shows it again.
                  </p>
                  <div className="actions">
                    <button type="submit" disabled={!token.trim()}>
                      {hasToken ? 'Replace token' : 'Store token'}
                    </button>
                    {hasToken && (
                      <button type="button" onClick={() => changeToken('DELETE')}>
                        Remove token
                      </button>
                    )}
                  </div>
                  {tokenNote && <p className="small-text" role="status">{tokenNote}</p>}
                </form>
              )}
              {projectNote && <p className="error small-text" role="alert">{projectNote}</p>}
            </section>
  )
}

export const RESEARCH_PROMPT = `I have an interview at [COMPANY] for the job of [JOB TITLE] in [COUNTRY OR CITY].
Using the browser, where I am signed in, search Glassdoor (Interviews section), Reddit, Blind and LinkedIn for what
candidates report about interviewing there for this job or ones like it, from the last three years.

Write a document with these parts:
1. The interview process: the stages, who conducts each one, how long each takes.
2. Questions candidates say they were asked, word for word where given, grouped as behavioural, technical or role
   knowledge, and about the company. After each, give the source and the year.
3. What interviewers there are said to value, and reasons candidates say they were rejected.
4. Facts about the company worth knowing in the interview: products, customers, recent news, stated values.

Use only what the pages say. Mark anything uncertain. Do not include the names of people who posted.
Save the result as a PDF.`

function DocumentsEditor({ data, onSaved, show }: { data: CourseResponse; onSaved: () => unknown; show: 'resume' | 'job_description' | 'context' }) {
  const [resume, setResume] = useState(data.profile.resume)
  const [jd, setJd] = useState(data.profile.job_description)
  const [context, setContext] = useState(data.profile.context ?? '')
  const [names, setNames] = useState({ resume: data.profile.resume_name, job_description: data.profile.job_description_name })
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // What an upload is doing right now, shown under that box with a running clock (user, 2026-12-12).
  type Kind = 'resume' | 'job_description' | 'context'
  const [working, setWorking] = useState<{ kind: Kind; step: string; since: number } | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!working) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [working])
  const status = (kind: Kind) =>
    working?.kind === kind && (
      <p className="upload-status" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <span>{working.step}</span>
        <span className="upload-clock">{Math.floor((Date.now() - working.since) / 1000)} s</span>
      </p>
    )
  const dirty = resume !== data.profile.resume || jd !== data.profile.job_description || context !== (data.profile.context ?? '')
  // Saved versions (null = this address does not keep versions, so the controls stay hidden).
  const [docs, setDocs] = useState<SavedDocument[] | null>(null)
  const [picked, setPicked] = useState<{ resume: number; job_description: number }>({ resume: 0, job_description: 0 })
  useEffect(() => {
    practiceApi.documents().then(setDocs).catch(() => setDocs(null))
  }, [])
  const run = (work: Promise<unknown>, done: string) => {
    setError(null)
    work.then(() => setMessage(done)).catch((e: Error) => setError(e.message))
  }
  const versions = (kind: 'resume' | 'job_description', label: string, value: string, set: (v: string) => void) => {
    if (!docs) return null
    const mine = docs.filter((d) => d.kind === kind)
    const current = mine.find((d) => d.id === picked[kind])
    const saveNew = () => {
      const name = window.prompt(`Name this version of the ${label.toLowerCase()}`, current ? ` (copy)` : '')?.trim()
      if (!name) return
      run(practiceApi.saveDocument(kind, name, value).then((d) => (setDocs([d, ...docs]), setPicked({ ...picked, [kind]: d.id }))), `Saved as "${name}".`)
    }
    return (
      <div className="doc-versions">
        <select
          aria-label={`Saved versions of the ${label.toLowerCase()}`}
          value={picked[kind]}
          onChange={(e) => {
            const d = mine.find((x) => x.id === Number(e.target.value))
            setPicked({ ...picked, [kind]: d?.id ?? 0 })
            if (d) (set(d.text), setMessage(`Loaded "${d.name}". Press Save to use it.`))
          }}
        >
          <option value={0}>{mine.length ? `Saved versions (${mine.length})` : 'No saved versions yet'}</option>
          {mine.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        {current && current.text !== value.trim() && (
          <button onClick={() => run(practiceApi.updateDocument(current.id, current.name, value).then((d) => setDocs(docs.map((x) => (x.id === d.id ? d : x)))), `Updated "${current.name}".`)}>Update</button>
        )}
        <button disabled={!value.trim()} onClick={saveNew}>
          Save as new
        </button>
        {current && (
          <button
            className="danger"
            onClick={() =>
              window.confirm(`Delete the saved version "${current.name}"?`) &&
              run(practiceApi.deleteDocument(current.id).then(() => (setDocs(docs.filter((x) => x.id !== current.id)), setPicked({ ...picked, [kind]: 0 }))), 'Deleted.')
            }
          >
            Delete
          </button>
        )}
      </div>
    )
  }

  const upload = (kind: Kind, file: File | undefined) => {
    if (!file || working) return
    setError(null)
    setMessage(null)
    const show = (p: Awaited<ReturnType<typeof practiceApi.uploadDocument>>) => {
      setResume(p.resume)
      setJd(p.job_description)
      setContext(p.context ?? '')
      setNames({ resume: p.resume_name, job_description: p.job_description_name })
    }
    const kb = Math.max(1, Math.round(file.size / 1024))
    setWorking({ kind, step: `Reading ${file.name} (${kb} KB): uploading and taking out the text...`, since: Date.now() })
    void (async () => {
      try {
        const p = (await practiceApi.uploadDocument(kind, file)) as Awaited<ReturnType<typeof practiceApi.uploadDocument>> & { chars_kept?: number; layout_due?: boolean }
        show(p)
        onSaved()
        const read = `Read ${file.name}: ${(p.chars_kept ?? 0).toLocaleString()} characters, saved.`
        if (!p.layout_due) {
          setMessage(`${read} Check the text below; if a part of the file is missing, paste that part in.`)
          return
        }
        setMessage(read)
        setWorking({ kind, step: `${read} Claude Code is laying out the text (usually 20 to 60 seconds; the plain text is already saved, and is kept unless every word survives)...`, since: Date.now() })
        const l = await practiceApi.layoutDocument(kind)
        show(l)
        onSaved()
        const why = (l.formatted_by ?? '').replace(/^(not done|refused): /, '')
        setMessage(
          l.formatted_by === 'companion'
            ? `${read} Laid out by Claude Code, every word checked. Check the text below.`
            : `${read} Plain layout kept, every word as extracted (Claude Code did not lay it out: ${why || 'no answer'}). Check the text below.`,
        )
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setWorking(null)
      }
    })()
  }
  const save = () =>
    practiceApi
      .saveProfile({ resume, job_description: jd, context })
      .then((p) => {
        setNames({ resume: p.resume_name, job_description: p.job_description_name })
        setMessage('Saved')
        onSaved()
      })
      .catch((e: Error) => setError(e.message))

  const field = (kind: 'resume' | 'job_description', label: string, value: string, set: (v: string) => void) => (
    <div className="doc-field">
      <div className="doc-head">
        <label htmlFor={`doc-${kind}`}>{label}</label>
        <label className="upload">
          <Icon name="upload" />
          Upload PDF, Word or text
          <input className="visually-hidden" type="file" disabled={!!working} aria-label={`Upload ${label.toLowerCase()} as PDF, Word or text`} accept=".pdf,.docx,.txt,.md,.rtf,text/plain,application/pdf" onChange={(e) => (upload(kind, e.target.files?.[0]), (e.target.value = ''))} />
        </label>
      </div>
      {status(kind)}
      {names[kind] && <p className="muted">From {names[kind]}</p>}
      <textarea id={`doc-${kind}`} rows={8} value={value} readOnly={working?.kind === kind} placeholder="Or type or paste the text here" onChange={(e) => (set(e.target.value), setMessage(null))} />
      {versions(kind, label, value, set)}
    </div>
  )

  return (
    <section className="panel profile fill">
      {show === 'context' ? (
        <div className="doc-field">
          <div className="doc-head">
            <label htmlFor="doc-context">Additional context</label>
            <label className="upload">
              <Icon name="upload" />
              Upload PDF, Word or text
              <input className="visually-hidden" type="file" disabled={!!working} aria-label="Upload additional context as PDF, Word or text" accept=".pdf,.docx,.txt,.md,text/plain,application/pdf" onChange={(e) => (upload('context', e.target.files?.[0]), (e.target.value = ''))} />
            </label>
          </div>
          <details className="context-how">
            <summary>How to make this file with Claude</summary>
            <ol>
              <li>Open the Claude desktop app and give it access to a browser in which you are signed in to the places where people post interview questions: Glassdoor, Reddit, Blind, LinkedIn, the company's own careers pages.</li>
              <li>Paste the request below, with the company and the job filled in.</li>
              <li>Ask it to save the result as a PDF, then upload that PDF here and press Save.</li>
            </ol>
            <pre className="context-prompt">{RESEARCH_PROMPT}</pre>
            <button type="button" onClick={() => void navigator.clipboard.writeText(RESEARCH_PROMPT).then(() => setMessage('Request copied.'))}>
              Copy the request
            </button>
          </details>
          {status('context')}
          <textarea id="doc-context" rows={8} maxLength={40000} value={context} readOnly={working?.kind === 'context'} placeholder="Or type or paste here: the company, who you will meet, the stage, questions other candidates were asked, topics you want to rehearse." onChange={(e) => (setContext(e.target.value), setMessage(null))} />
          <p className="muted small-text">Bespoke Questions are written from this and the job description, never the resume, so they suit any candidate for the role; the follow-ups after each answer use the resume. The coach and the interviewer read it too.</p>
        </div>
      ) : show === 'resume' ? field('resume', 'Your resume', resume, setResume) : field('job_description', 'Job description', jd, setJd)}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {message && <span className="muted" role="status">{message}</span>}
        <button className="primary" disabled={!dirty} onClick={() => void save()}>
          Save
        </button>
      </div>
    </section>
  )
}