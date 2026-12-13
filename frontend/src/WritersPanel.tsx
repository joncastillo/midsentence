import { useState } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Icon } from './Icons'
import { InfoTip } from './InfoTip'
import { BLURB, LABEL, firstReady, modelLabel, modelOf, saveApiKey, saveWriters, useWriters, type Provider, type Writers } from './writers'

/**
 * Who writes, in order (user, 2026-12-13): OpenAI Codex, Claude Code, Claude API, OpenAI API, dragged into the order they
 * are tried; a tap on one opens its model list (and, for the two APIs, its key). The free Llama is always last.
 */
export function WritersPanel() {
  const w = useWriters()
  const [open, setOpen] = useState<Provider | null>(null)
  const sensors = useSensors(
    // Only the dots drag (they take no scrolling), after moving 4 px; the keyboard moves a row too.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  if (!w) return <p className="muted writers-wait">Reading the writers...</p>
  const top = firstReady(w)
  const moved = (e: DragEndEvent) => {
    const from = w.order.indexOf(e.active.id as Provider)
    const to = e.over ? w.order.indexOf(e.over.id as Provider) : -1
    if (from < 0 || to < 0 || from === to) return
    void saveWriters({ order: arrayMove(w.order, from, to), off: w.off, model: w.model })
  }
  return (
    <div className="writers">
      <div className="writers-head">
        <strong>Writers</strong>
        <InfoTip label="About the writers" wide>
          <p>
            The writers score answers and write the questions, the advice, the follow-ups and the interviewer's lines. They are tried from the top: the
            first that answers writes; when none does, the free Llama on Cloudflare does.
          </p>
          <p>Drag a row by its dots to change the order. Tap a row to choose its model, switch it off or, for an API, store its key.</p>
          <p>A stored API key is kept sealed on the site and never shown again; each use is billed to that key.</p>
        </InfoTip>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={moved}>
        <SortableContext items={w.order} strategy={verticalListSortingStrategy}>
          <ol className="writers-list">
            {w.order.map((p, i) => (
              <WriterRow key={p} w={w} p={p} rank={i + 1} first={p === top} open={open === p} onOpen={() => setOpen(open === p ? null : p)} />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <div className={`writer-row writer-last${top ? '' : ' first'}`}>
        <span className="writer-rank">{w.order.length + 1}</span>
        <span className="writer-name">Free Llama</span>
        <span className="writer-model muted">always last</span>
      </div>
    </div>
  )
}

function WriterRow({ w, p, rank, first, open, onOpen }: { w: Writers; p: Provider; rank: number; first: boolean; open: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: p })
  const state = w.providers[p]
  const off = w.off.includes(p)
  const api = p === 'api_claude' ? 'claude' : p === 'api_openai' ? 'openai' : null
  const [key, setKey] = useState('')
  const [keyNote, setKeyNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const setModel = (id: string) => void saveWriters({ order: w.order, off: w.off, model: { ...w.model, [p]: id } })
  const toggle = () => void saveWriters({ order: w.order, off: off ? w.off.filter((x) => x !== p) : [...w.off, p], model: w.model })
  const store = (value: string) => {
    if (!api) return
    setBusy(true)
    setKeyNote(null)
    void saveApiKey(api, value).then((err) => {
      setBusy(false)
      setKeyNote(err ?? (value ? 'Saved and checked.' : 'Forgotten.'))
      if (!err) setKey('')
    })
  }
  const status = off ? 'off' : state.ready ? (first ? 'writing' : 'ready') : 'unavailable'
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`writer${isDragging ? ' dragging' : ''}${open ? ' open' : ''}`}>
      <div className={`writer-row ${status}`}>
        <button type="button" ref={setActivatorNodeRef} className="writer-grip" aria-label={`Move ${LABEL[p]}`} {...attributes} {...listeners}>
          <Icon name="grip" />
        </button>
        <button type="button" className="writer-main" onClick={onOpen} aria-expanded={open} title={state.ready ? BLURB[p] : state.why}>
          <span className="writer-rank">{rank}</span>
          <span className="writer-name">{LABEL[p]}</span>
          <span className="writer-model">{off ? 'switched off' : state.ready ? modelLabel(w, p) : state.why || 'not available'}</span>
          <span className={`writer-dot ${status}`} aria-label={status} />
        </button>
      </div>
      {open && (
        <div className="writer-detail">
          <span className="muted">{BLURB[p]}.</span>
          {state.models.length > 0 ? (
            <label className="writer-field">
              <span>Model</span>
              <select value={modelOf(w, p)} onChange={(e) => setModel(e.target.value)}>
                {!state.models.some((m) => m.id === modelOf(w, p)) && modelOf(w, p) && <option value={modelOf(w, p)}>{modelOf(w, p)}</option>}
                {state.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="muted">{state.why ? `Not available: ${state.why}.` : 'No models listed.'}</span>
          )}
          {api && (
            <div className="writer-field writer-key">
              <span>{api === 'claude' ? 'Anthropic key' : 'OpenAI key'}</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={w.keys[api] ? 'stored (type a new one to replace it)' : api === 'claude' ? 'sk-ant-...' : 'sk-...'}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <span className="writer-key-buttons">
                <button type="button" disabled={busy || !key.trim()} onClick={() => store(key.trim())}>
                  {busy ? 'Checking...' : 'Save'}
                </button>
                {w.keys[api] && (
                  <button type="button" className="link" disabled={busy} onClick={() => store('')}>
                    Forget
                  </button>
                )}
              </span>
              {keyNote && <span className="muted">{keyNote}</span>}
            </div>
          )}
          <label className="writer-toggle">
            <input type="checkbox" checked={!off} onChange={toggle} /> Use this writer
          </label>
        </div>
      )}
    </li>
  )
}

/**
 * "Writes with" in a companion's details (user, 2026-12-13): a drop-down of the models that companion offers through Claude
 * Code (Anthropic's) and Codex (OpenAI's). Choosing one puts that writer first.
 */
export function WritesWith() {
  const w = useWriters()
  if (!w) return <span className="muted">...</span>
  const groups = (['claude_code', 'codex'] as Provider[]).filter((p) => w.providers[p].ready && w.providers[p].models.length)
  if (!groups.length) return <span>{w.providers.claude_code.why || 'not available'}</span>
  const lead = groups.find((p) => p === firstReady(w)) ?? groups.slice().sort((a, b) => w.order.indexOf(a) - w.order.indexOf(b))[0]
  const pick = (value: string) => {
    const [p, id] = value.split('|') as [Provider, string]
    void saveWriters({ order: [p, ...w.order.filter((x) => x !== p)], off: w.off.filter((x) => x !== p), model: { ...w.model, [p]: id } })
  }
  return (
    <select className="writes-with" value={`${lead}|${modelOf(w, lead)}`} onChange={(e) => pick(e.target.value)} onClick={(e) => e.stopPropagation()}>
      {groups.map((p) => (
        <optgroup key={p} label={p === 'codex' ? 'OpenAI (Codex)' : 'Anthropic (Claude Code)'}>
          {!w.providers[p].models.some((m) => m.id === modelOf(w, p)) && <option value={`${p}|${modelOf(w, p)}`}>{modelOf(w, p) || 'its default'}</option>}
          {w.providers[p].models.map((m) => (
            <option key={m.id} value={`${p}|${m.id}`}>
              {m.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}
