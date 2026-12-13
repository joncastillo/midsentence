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
import { VOICE_BLURB, VOICE_LABEL, saveVoiceOrder, useVoiceOrder, voiceOn, type VoiceKind, type VoiceOrder } from './voices'

const SAMPLE = 'Hello, and thanks for joining me today. Tell me a little about yourself.'

/** Whether each voice could speak a line now, and what it is, in words. */
function voiceState(k: VoiceKind, link: Link): { ready: boolean; what: string; why: string } {
  if (k === 'duplex') {
    const running = !!link.duplex?.running
    return { ready: running, what: running ? duplexText(link.duplex) : '', why: running ? '' : duplexText(link.duplex) || 'no companion runs a live voice model' }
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
  const states = Object.fromEntries(o.order.map((k) => [k, voiceState(k, link)])) as Record<VoiceKind, ReturnType<typeof voiceState>>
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
