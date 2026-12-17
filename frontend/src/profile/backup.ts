export const MAX_FILE = 12 * 1024 * 1024
type Version = { name: string; text: string }
type Story = { included: boolean; title: string; story: string; advice: Record<string, unknown> | null }
type Project = { name: string; url: string; description: string; readme: string }
export type ProfileBackup = {
  format: 'MidSentence.profile'; version: 1
  resume: string; resume_name: string
  versions: Version[]; stories: Story[]; projects: Project[]
}

export function emptyBackup(resume = '', resume_name = ''): ProfileBackup {
  return { format: 'MidSentence.profile', version: 1, resume, resume_name, versions: [], stories: [], projects: [] }
}

function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Invalid profile record.')
  return v as Record<string, unknown>
}

function text(v: unknown, max: number, name: string, required = false) {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim()) || v.includes('\0')) throw Error('Invalid ' + name + '. Maximum length is ' + max + ' characters.')
  return v
}

function list(v: unknown, max: number, label: string) {
  if (!Array.isArray(v) || v.length > max) throw Error('Expected a list of up to ' + max + ' ' + label + '.')
  return v.map(object)
}

function coaching(value: unknown) {
  if (value == null) return null
  const a = object(value)
  const parts = object(a.parts)
  for (const key of ['situation', 'task', 'action', 'result']) {
    const part = object(parts[key])
    if (typeof part.ok !== 'boolean' || typeof part.note !== 'string') throw Error('Invalid STAR feedback.')
  }
  for (const key of ['fits', 'tips']) {
    const lines = a[key]
    if (!Array.isArray(lines) || lines.some(line => typeof line !== 'string')) throw Error('Invalid story feedback.')
  }
  if (typeof a.score !== 'number' || a.score < 0 || a.score > 5 || typeof a.better !== 'string' || typeof a.for !== 'string'
      || JSON.stringify(a).length > 32000) throw Error('Invalid story assessment.')
  for (const k of ['writer', 'written_by', 'fallback_reason', 'at']) {
    if (a[k] != null && typeof a[k] !== 'string') throw Error('Invalid story feedback details.')
  }
  return a
}

export function parseBackup(value: unknown): ProfileBackup {
  const data = object(value)
  if (data.format !== 'MidSentence.profile' || data.version !== 1) throw Error('Choose a MidSentence profile JSON file (version 1).')
  const out = emptyBackup(text(data.resume, 40000, 'resume'), text(data.resume_name, 120, 'resume filename'))
  out.versions = list(data.versions, 20, 'resume versions').map(v => ({
    name: text(v.name, 80, 'version name', true), text: text(v.text, 40000, 'resume version', true)
  }))
  out.stories = list(data.stories, 30, 'stories').map(v => ({
    included: v.included === undefined || v.included === true, title: text(v.title, 80, 'story title'), story: text(v.story, 6000, 'story', true), advice: coaching(v.advice)
  }))
  out.projects = list(data.projects, 20, 'projects').map(v => {
    const url = text(v.url, 300, 'project URL')
    const description = text(v.description, 12000, 'project description')
    if (url && !/^https?:\/\/[^\s]+$/.test(url)) throw Error('Invalid project URL. Use HTTP or HTTPS.')
    if (!url && !description.trim()) throw Error('A project needs a URL or description.')
    return { name: text(v.name, 80, 'project name'), url, description, readme: text(v.readme, 6000, 'README') }
  })
  return out
}

function additions<T>(current: T[], incoming: T[], key: (v: T) => string) {
  const seen = new Set(current.map(key))
  return incoming.filter(v => {
    const k = key(v)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function changes(current: ProfileBackup, incoming: ProfileBackup, useResume: boolean) {
  const resume = !!(useResume && incoming.resume.trim() && incoming.resume !== current.resume)
  const stories = additions(current.stories, incoming.stories, v => JSON.stringify([v.title, v.story]))
  const projects = additions(current.projects, incoming.projects, v => JSON.stringify([v.name, v.url, v.description, v.readme]))
  const versions = additions(current.versions, incoming.versions, v => JSON.stringify([v.name, v.text]))
  if (current.stories.length + stories.length > 30 || current.projects.length + projects.length > 20 || current.versions.length + versions.length > 20)
    throw Error('Import would exceed the profile limits of 30 stories, 20 projects or 20 resume versions. Nothing was saved.')
  return { resume, stories, projects, versions }
}

export async function fingerprint(profile: ProfileBackup) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(profile)))
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}
