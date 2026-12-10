export type Health = {
  ok: boolean
  version: string
  schema_version: number
  secrets_present: Record<string, boolean>
}

export type AppConfig = Record<string, Record<string, unknown>>

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init)
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<T>
}

export const api = {
  health: () => json<Health>('/api/health'),
  config: () => json<AppConfig>('/api/config'),
  patchConfig: (patch: AppConfig) =>
    json<AppConfig>('/api/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
}
