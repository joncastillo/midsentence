import { useState } from 'react'
import { api, type AppConfig } from './api'

const READ_ONLY = new Set(['server', 'paths'])

function parse(original: unknown, text: string): unknown {
  if (Array.isArray(original)) return text.split(',').map((s) => s.trim()).filter(Boolean)
  if (typeof original === 'number') return Number(text)
  return text
}

export function Settings({ config, onSaved }: { config: AppConfig | null; onSaved: (c: AppConfig) => void }) {
  const [draft, setDraft] = useState<Record<string, string | boolean>>({})
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  if (!config) return <p className="muted">Loading configuration…</p>

  const dirty = Object.keys(draft).length > 0

  async function save() {
    const patch: AppConfig = {}
    for (const [path, value] of Object.entries(draft)) {
      const [section, key] = path.split('.')
      patch[section] ??= {}
      patch[section][key] = typeof value === 'boolean' ? value : parse(config![section][key], value)
    }
    try {
      onSaved(await api.patchConfig(patch))
      setDraft({})
      setError(null)
      setSaved(true)
    } catch (e) {
      setError(`Not saved: ${(e as Error).message}`)
    }
  }

  return (
    <div className="settings">
      <div className="toolbar">
        <button className="primary" disabled={!dirty} onClick={() => void save()}>
          Save changes
        </button>
        {dirty && <button onClick={() => setDraft({})}>Discard</button>}
        <span className="muted">
          {saved && !dirty ? 'Saved to config/local.yaml.' : 'Limits are hard ceilings: an offer that breaks any of them is never rented.'}
        </span>
      </div>
      {error && <p className="error">{error}</p>}
      {Object.entries(config).map(([section, values]) => (
        <section key={section} className="panel">
          <h3>{section}</h3>
          <dl>
            {Object.entries(values).map(([k, v]) => {
              const path = `${section}.${k}`
              const editable = !READ_ONLY.has(section) && (typeof v !== 'object' || Array.isArray(v))
              const shown = path in draft ? draft[path] : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : (v as string | number | boolean)
              return (
                <div key={k}>
                  <dt>
                    <label htmlFor={path}>{k}</label>
                  </dt>
                  <dd>
                    {!editable ? (
                      String(shown)
                    ) : typeof v === 'boolean' ? (
                      <input id={path} type="checkbox" checked={Boolean(shown)} onChange={(e) => (setSaved(false), setDraft({ ...draft, [path]: e.target.checked }))} />
                    ) : (
                      <input
                        id={path}
                        type={typeof v === 'number' ? 'number' : 'text'}
                        step="any"
                        value={String(shown)}
                        onChange={(e) => (setSaved(false), setDraft({ ...draft, [path]: e.target.value }))}
                      />
                    )}
                  </dd>
                </div>
              )
            })}
          </dl>
        </section>
      ))}
    </div>
  )
}
