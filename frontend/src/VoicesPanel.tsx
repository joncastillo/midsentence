import { useEffect, useState } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Icon } from './Icons'
import { InfoTip } from './InfoTip'
import { duplexText, useCompanion, type Link } from './interview/companion'
import { browserVoiceNote, browserVoiceReady, loadBrowserVoice, sayInBrowser } from './practice/kokoroVoice'
import { companionSpeaks, sayOnCompanion } from './practice/companionVoice'
import { canSpeak, chosenDeviceVoice, deviceVoices, sayOnDevice, setDeviceVoice, stopSpeaking, systemVoiceName } from './practice/speak'
import { FISH_COST, FISH_LIVE, liveVia, saveFishKey, saveFishVoice, setFishFirst, useFishFirst, useFishKey, useFishVoice } from './liveVoice'
import { VOICE_BLURB, VOICE_LABEL, saveVoiceOrder, useVoiceOrder, voiceOn, type VoiceKind, type VoiceOrder } from './voices'

const SAMPLE = 'Hello, and thanks for joining me today. Tell me a little about yourself.'

/** Whether each voice could speak a line now, and what it is, in words. */
function voiceState(k: VoiceKind, link: Link, fish: boolean): { ready: boolean; what: string; why: string } {
  if (k === 'duplex') {
    const via = liveVia(link.duplex, fish)
    return { ready: !!via, what: via?.name ?? '', why: via ? '' : `${duplexText(link.duplex) || 'no companion runs a live voice model'}; no Fish Audio key stored` }
  }
  if (k === 'companion') {
    if (link.face) return { ready: true, what: link.voice?.name ? `the face's voice: ${link.voice.name}` : "the face's voice", why: '' }
    if (companionSpeaks())
      return { ready: true, what: `${link.voice?.name ?? 'Emma'}${link.voice?.cloned ? ' (cloned)' : ''}`, why: '' }
    return { ready: false, what: '', why: link.found ? 'the companion makes no voice' : 'no companion connected' }
  }
  if (k === 'browser') {
    const note = browserVoiceNote()
    return { ready: browserVoiceReady(), what: 'Emma (Kokoro)', why: note }
  }
  return { ready: canSpeak(), what: systemVoiceName(), why: canSpeak() ? '' : 'this browser has no speech' }
}

/**
 * The interviewer's voices in the order they are tried (user, 2026-12-13, like the writers): live voice, the companion's
 * voice, Kokoro in this browser, the device's speech. Drag by the dots; a tap opens the voice's settings and a sample.
 */
export function VoicesPanel() {
  const o = useVoiceOrder()
  const link = useCompanion()
  const [open, setOpen] = useState<VoiceKind | null>(null)
  const [, tick] = useState(0)
  // Kokoro's download moves on by itself: read its state again while the panel is open.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 2000)
    return () => clearInterval(t)
  }, [])
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const fish = useFishKey()
  const states = Object.fromEntries(o.order.map((k) => [k, voiceState(k, link, fish)])) as Record<VoiceKind, ReturnType<typeof voiceState>>
  const speaking = o.order.find((k) => voiceOn(k, o) && states[k].ready) ?? null
  const moved = (e: DragEndEvent) => {
    const from = o.order.indexOf(e.active.id as VoiceKind)
    const to = e.over ? o.order.indexOf(e.over.id as VoiceKind) : -1
    if (from < 0 || to < 0 || from === to) return
    saveVoiceOrder({ order: arrayMove(o.order, from, to), off: o.off })
  }
  return (
    <div className="writers voices">
      <div className="writers-head">
        <strong>Voices</strong>
        <InfoTip label="About the voices" wide>
          <p>Who speaks the interviewer's lines on this device. They are tried from the top: the first that can speak at that moment does.</p>
          <p>The live voice is a conversation of its own (Practice and the Live interview); the others speak one line at a time.</p>
          <p>With the moving face connected, the face always speaks in its own voice, so its lips match.</p>
          <p>Drag a row by its dots to change the order. Tap a row to hear it, switch it off or choose the device's voice.</p>
        </InfoTip>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={moved}>
        <SortableContext items={o.order} strategy={verticalListSortingStrategy}>
          <ol className="writers-list">
            {o.order.map((k, i) => (
              <VoiceRow key={k} o={o} k={k} rank={i + 1} state={states[k]} first={k === speaking} open={open === k} onOpen={() => setOpen(open === k ? null : k)} />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  )
}

function VoiceRow({ o, k, rank, state, first, open, onOpen }: { o: VoiceOrder; k: VoiceKind; rank: number; state: ReturnType<typeof voiceState>; first: boolean; open: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: k })
  const on = voiceOn(k, o)
  const [hearing, setHearing] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [device, setDevice] = useState(chosenDeviceVoice)
  const toggle = () => saveVoiceOrder({ order: o.order, off: on ? [...o.off, k] : o.off.filter((x) => x !== k) })
  const hear = async () => {
    stopSpeaking()
    setHearing(true)
    setNote(null)
    try {
      if (k === 'companion') {
        const left = await sayOnCompanion(SAMPLE)
        if (left !== '') setNote('The companion did not finish the sample.')
      } else if (k === 'browser') {
        if (!browserVoiceReady()) loadBrowserVoice()
        if (!(await sayInBrowser(SAMPLE))) setNote(`Not ready: ${browserVoiceNote() || 'still setting up'}.`)
      } else await sayOnDevice(SAMPLE)
    } finally {
      setHearing(false)
    }
  }
  const status = !on ? 'off' : state.ready ? (first ? 'writing' : 'ready') : 'unavailable'
  const voices = k === 'system' ? deviceVoices() : []
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`writer${isDragging ? ' dragging' : ''}${open ? ' open' : ''}`}>
      <div className={`writer-row ${status}`}>
        <button type="button" ref={setActivatorNodeRef} className="writer-grip" aria-label={`Move ${VOICE_LABEL[k]}`} {...attributes} {...listeners}>
          <Icon name="grip" />
        </button>
        <button type="button" className="writer-main" onClick={onOpen} aria-expanded={open} title={VOICE_BLURB[k]}>
          <span className="writer-rank">{rank}</span>
          <span className="writer-name">{VOICE_LABEL[k]}</span>
          <span className="writer-model">{!on ? 'switched off' : state.ready ? state.what : state.why || 'not available'}</span>
          <span className={`writer-dot ${status}`} aria-label={first ? 'speaking' : status} />
        </button>
      </div>
      {open && (
        <div className="writer-detail">
          <span className="muted">{VOICE_BLURB[k]}.</span>
          {!state.ready && state.why && <span className="muted">Not available now: {state.why}.</span>}
          {k === 'companion' && <span className="muted">The voice itself is chosen in the Interviewer tab, under Voice, on the computer that runs the companion.</span>}
          {k === 'system' && voices.length > 0 && (
            <label className="writer-field">
              <span>Voice</span>
              <select value={voices.some((v) => v.uri === device) ? device : ''} onChange={(e) => (setDeviceVoice(e.target.value), setDevice(e.target.value))}>
                <option value="">Best available</option>
                {voices.map((v) => (
                  <option key={v.uri} value={v.uri}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {k === 'duplex' && <FishKey />}
          {k !== 'duplex' && (
            <span className="writer-key-buttons">
              <button type="button" disabled={hearing || (k === 'companion' && !companionSpeaks())} onClick={() => void hear()} title={k === 'companion' && !companionSpeaks() ? 'Only a companion without the face says a sample here' : undefined}>
                {hearing ? 'Speaking...' : 'Hear it'}
              </button>
              {hearing && (
                <button type="button" className="link" onClick={() => (stopSpeaking(), setHearing(false))}>
                  Stop
                </button>
              )}
            </span>
          )}
          {note && <span className="muted">{note}</span>}
          <label className="writer-toggle">
            <input type="checkbox" checked={on} onChange={toggle} /> Use this voice
          </label>
        </div>
      )}
    </li>
  )
}

/**
 * The live voice without a companion's duplex model (user, 2026-12-20): Fish Audio's Duplex service on the member's own
 * key. The site checks the key with Fish, keeps it sealed and never shows it again; a companion's own model, when one is
 * running, is still used first.
 */
function FishKey() {
  const stored = useFishKey()
  const [key, setKey] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const store = (value: string) => {
    setBusy(true)
    setNote(null)
    void saveFishKey(value).then((err) => {
      setBusy(false)
      setNote(err ?? (value ? 'Saved and checked.' : 'Forgotten.'))
      if (!err) setKey('')
    })
  }
  return (
    <>
    <div className="writer-field writer-key">
      <span>
        Fish Audio key{' '}
        <InfoTip label="About the Fish Audio key" wide>
          <p>With a key stored, the live voice also works with no companion running a duplex model: {FISH_LIVE} listens, takes turns and speaks.</p>
          <p>{FISH_COST}. A new Fish Audio account may come with no credit: the live voice then refuses to start.</p>
          <p>The key is kept sealed on the site, used only for this account's live conversations, and never shown again. The moving face does not lip-sync to this voice.</p>
        </InfoTip>
      </span>
      <input type="password" autoComplete="off" spellCheck={false} placeholder={stored ? 'stored (type a new one to replace it)' : 'from fish.audio, API keys'} value={key} onChange={(e) => setKey(e.target.value)} />
      <span className="writer-key-buttons">
        <button type="button" disabled={busy || !key.trim()} onClick={() => store(key.trim())}>
          {busy ? 'Checking...' : 'Save'}
        </button>
        {stored && (
          <button type="button" className="link" disabled={busy} onClick={() => store('')}>
            Forget
          </button>
        )}
      </span>
      {note && <span className="muted">{note}</span>}
    </div>
    <FishVoice />
    {stored && <FishFirst />}
    </>
  )
}

/** Under the voice id (user, 2026-12-22): Fish Audio even while a companion runs a live voice model of its own. */
function FishFirst() {
  const on = useFishFirst()
  return (
    <label className="writer-toggle">
      <input type="checkbox" checked={on} onChange={(e) => setFishFirst(e.target.checked)} /> Prefer Fish Audio over a companion's live voice model
    </label>
  )
}

/** Under the key (user, 2026-12-20): the id of the Fish voice the live voice speaks with; left blank, Fish's own default. */
function FishVoice() {
  const saved = useFishVoice()
  const [id, setId] = useState<string | null>(null) // null: showing the saved one
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const shown = id ?? saved
  const store = () => {
    setBusy(true)
    setNote(null)
    void saveFishVoice(shown.trim()).then((err) => {
      setBusy(false)
      setNote(err ?? (shown.trim() ? 'Saved.' : 'Using the default voice.'))
      if (!err) setId(null)
    })
  }
  return (
    <div className="writer-field writer-key">
      <span>
        Voice id{' '}
        <InfoTip label="About the voice id" wide>
          <p>The id of a Fish Audio voice for the live voice: the string of letters and digits at the end of a voice's address on fish.audio.</p>
          <p>Left blank, Fish Audio's own default voice speaks. A voice Fish Audio refuses at the start of a conversation gives way to the default.</p>
        </InfoTip>
      </span>
      <input type="text" autoComplete="off" spellCheck={false} placeholder="blank: Fish Audio's default voice" value={shown} onChange={(e) => setId(e.target.value)} />
      <span className="writer-key-buttons">
        <button type="button" disabled={busy || shown.trim() === saved} onClick={store}>
          {busy ? 'Checking...' : 'Save'}
        </button>
      </span>
      {note && <span className="muted">{note}</span>}
    </div>
  )
}
