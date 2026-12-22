import { replyWriter } from '../replyWriter'
import { InfoTip } from '../InfoTip'
import { Panes } from '../Panes'
import { listenForCutIn, playback, recording } from '../phoneAudio'
import { openDuplex, PRACTICE_INSTRUCTIONS, type DuplexSession } from './duplexSession'
import { useEffect, useRef, useState, type CSSProperties, useLayoutEffect } from 'react'
import { HerPicture } from '../interviewer/face'
import { Icon } from '../Icons'
import { artUrl, useDark } from '../Art'
import { duplexText, readyForInterview, useCompanion } from '../interview/companion'
import { NeuralInterviewer } from '../interview/NeuralInterviewer'
import { TalkingSplat } from '../splat/TalkingSplat'
import { setSplatSpeaker, splatSpeaker, useSplatChoice } from '../splat/interviewerSplat'
import { practiceApi, type AttemptResult, type FollowTurn, type FollowUp, type Group, type ModelsInfo, type Question, type Section, type TimedWord } from './practiceApi'
import { AdviceChat } from './AdviceChat'
import { Marquee } from '../Marquee'
import { canSpeak, speak, stopSpeaking, systemVoiceName } from './speak'
import { browserVoiceNote, browserVoiceReady, loadBrowserVoice } from './kokoroVoice'
import { chosenCamera, listCameras, setChosenCamera, useFaceSignals } from './useFaceSignals'
import { wantsRepeat } from './repeatAsk'
import { StageWarnings, type StageWarningsState } from './StageWarnings'
import { Modal } from '../Modal'
import { AdviceVisual, type AdviceMap } from './AdviceVisual'
import { AnswerTrackers, DeliveryGauges, KeepChange, ScoreBoard, withLiveFillers } from './FeedbackVisual'
import { WriterPill } from '../WriterPill'
import { duplexFirst, saveVoiceOrder, useVoiceOrder } from '../voices'
import { companionSpeaks } from './companionVoice'
import { liveVia, useFishFirst, useFishKey } from '../liveVoice'

import { addBody, addLook, addSmile, addWords, CAMERA_WINDOW_S, clearKind, NO_SMILE_WINDOWS, MAX_INTERRUPTIONS, newTally, NUDGE, verdict, WINDOW_S, type Kind, type Tally } from './liveCoach'

const NO_TURNS: FollowUp[] = []

/** With the live voice, a reply of hers this soon after your answer began is not taken as the end of it. */
const EARLY_REPLY_MS = 6000

type Phase = 'ready' | 'recording' | 'scoring' | 'feedback'

// Hands-free answering: the microphone opens once the question has been asked, and the answer ends when you stop talking.
// How long a silence ends the answer: 2.5 s by default (long enough to breathe and think mid-answer), set from 1 to 5 s
// with the slider in Options and kept on the device (user, 2026-12-13).
const END_PAUSE_KEY = 'ms.endpause'
const END_PAUSE_DEFAULT = 2.5
const readEndPause = () => Math.min(5, Math.max(1, Number(localStorage.getItem(END_PAUSE_KEY)) || END_PAUSE_DEFAULT))
// Transcription starts at this shorter pause and runs during the rest of the wait (an idea from Agent Assist: the time
// spent transcribing counts toward the pause). If you speak again, that draft is thrown away.
const DRAFT_AFTER_SILENCE_S = 1.0
const MIN_SPEECH_S = 1.0 // what counts as having started to answer
const GIVE_UP_AFTER_S = 25 // nothing heard at all: the recording starts afresh (or stops, on a hidden page)
const SPEECH_LEVEL = 0.07 // peak microphone level (0-1) that counts as speech; noise suppression keeps a quiet room far below it
type Tone = 'good' | 'improve' | 'bad'
const TONE_WORD: Record<Tone, string> = { good: 'Good', improve: 'Could be better', bad: 'Work on this' }

/**
 * "How you sounded" as lines marked good, could be better, or work on this. The coach's notes only mention what was off
 * (the limits are the ones its score uses, practice/delivery.py), so the things that went well are added here.
 */
function soundedItems(d: AttemptResult['delivery']): { text: string; tone: Tone }[] {
  const rate = d.fillers_per_minute ?? (d.seconds ? (d.filler_total / d.seconds) * 60 : 0)
  const wpm = d.words_per_minute
  const out = d.notes.map((text) => {
    let tone: Tone = 'improve'
    if (/^No filler/.test(text)) tone = 'good'
    else if (/filler words/.test(text)) tone = rate <= 2 ? 'good' : rate <= 5 ? 'improve' : 'bad'
    else if (/^Pace was/.test(text)) tone = wpm < 95 || wpm > 200 ? 'bad' : 'improve'
    else if (/long pause/.test(text)) tone = (d.long_pauses ?? 0) >= 3 || (d.longest_pause_seconds ?? 0) >= 5 ? 'bad' : 'improve'
    return { text, tone }
  })
  const has = (re: RegExp) => d.notes.some((n) => re.test(n))
  if (wpm > 0 && !has(/^Pace was/)) out.push({ text: `Pace was ${Math.round(wpm)} words a minute: easy to follow.`, tone: 'good' })
  if (d.words >= 8 && !has(/long pause/)) out.push({ text: 'No long pauses.', tone: 'good' })
  if (d.words >= 8 && !has(/^The answer ran/)) out.push({ text: `The length was about right (${Math.round(d.seconds)} seconds).`, tone: 'good' })
  const order: Tone[] = ['bad', 'improve', 'good']
  return out.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone))
}

/** The camera's notes say in words whether each thing was good: read that. */
function cameraTone(text: string): Tone {
  if (/keep it|comes across as warm|steady eye contact|natural and|well/i.test(text) && !/can make|try|aim/i.test(text)) return 'good'
  const pct = /about (\d+)% of the answer/.exec(text)
  if (pct && /camera/.test(text)) return Number(pct[1]) >= 65 ? 'good' : Number(pct[1]) >= 50 ? 'improve' : 'bad'
  return 'improve'
}

/** Each line with its tone word in front. */
function Toned({ items }: { items: { text: string; tone: Tone }[] }) {
  return (
    <ul className="toned">
      {items.map((it, i) => (
        <li key={i} className={`tone-${it.tone}`}>
          <span className="tone-word">{TONE_WORD[it.tone]}</span>
          {it.text}
        </li>
      ))}
    </ul>
  )
}

const wait = (seconds: number) => new Promise<void>((r) => setTimeout(r, seconds * 1000))

const JOBS: [keyof ModelsInfo, string][] = [
  ['conversation', 'Conversation'],
  ['coach', 'Coach (scoring and advice)'],
  ['transcription', 'Hearing your answer'],
  ['speech', "Interviewer's voice"],
  ['interviewer', "Interviewer's face"],
]

/** A small (i): which model does each job. Opens on hover, on keyboard focus and on tap. */
export function ModelInfo() {
  const [site, setInfo] = useState<ModelsInfo | null>(null)
  useEffect(() => {
    practiceApi.models().then(setInfo).catch(() => {})
  }, [])
  // Only what is in use right now: with the companion's face loaded her voice and face come from it; without it, from
  // the companion's own voice when it has one (make text), else this device (Kokoro once it has loaded here, else the system voice).
  const companion = useCompanion()
  const at = companion.where === 'vast' ? 'Companion (rented machine)' : 'Companion'
  // The voice the companion's face speaks with: the one kept with the face in use (Fish Audio), else Kokoro's Emma.
  const [spoken, setSpoken] = useState('Kokoro (emma)')
  useEffect(() => {
    if (!companion.face) return
    fetch('/api/companion/voice', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((v: { chosen?: { title?: string } | null } | null) => setSpoken(v?.chosen?.title ? `Fish Audio (${v.chosen.title})` : 'Kokoro (emma)'))
      .catch(() => {})
  }, [companion.face])
  const info: ModelsInfo | null = !site
    ? null
    : companion.face
      ? { ...site, speech: { ...site.speech, model: spoken, where: at }, interviewer: { ...site.interviewer, model: 'FlashHead', where: at } }
      : companion.found && companion.voice // a companion without a face speaks for her (companionVoice.ts)
        ? { ...site, speech: { model: companion.voice.cloned ? `Kokoro, a clone of ${companion.voice.name}` : 'Kokoro (emma)', where: companion.where === 'vast' ? at : 'Companion program on the PC' } }
        : browserVoiceReady() && site.speech?.where === 'This device'
          ? { ...site, speech: { ...site.speech, model: 'Kokoro (emma)' } }
          : site.speech?.where === 'This device' // say which device voice, and why Kokoro is not speaking here
            ? { ...site, speech: { ...site.speech, model: `system voice, ${systemVoiceName()} (Kokoro here: ${browserVoiceNote()})` } }
            : site
  return (
    // Through InfoTip's popup since 2026-12-13: a later `.info-pop { position: fixed }` rule (for InfoTip) had pushed this
    // one, positioned below its dot, off the foot of the window, so a tap seemed to do nothing (user, 2026-12-13).
    <span className="model-info">
      <InfoTip label="Which models are used" wide dot>
        <span className="info-rows">
        {info
          ? JOBS.map(([key, label]) => (
              <span key={key} className="info-row">
                <span className="k">{label}</span>
                <span className="v">
                  {info[key]?.where ? `${info[key].where}: ` : ''}
                  {info[key]?.model ?? '-'}
                </span>
              </span>
            ))
          : 'Loading...'}
        </span>
      </InfoTip>
    </span>
  )
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** One question, practised until it passes: ask, answer, feedback, try again. */
export function Drill({
  section,
  group,
  question,
  hasNext,
  onNext,
  onBack,
  onScored,
  interviewerOn,
  browserVoice,
  autoStart = false,
}: {
  autoStart?: boolean // opened from Progress's Practise this question: starts as if Start were pressed
  interviewerOn: boolean
  browserVoice: boolean // the hosted address: a still picture, and this device speaks for the interviewer
  section: Section
  group: Group
  question: Question
  hasNext: boolean
  onNext: () => void
  onBack: () => void
  onScored: () => void
}) {
  const [phase, setPhase] = useState<Phase>('ready')
  const [result, setResult] = useState<AttemptResult | null>(null)
  // The live coach's fillers for the answer being scored. Whisper on the whole answer tends to tidy fillers away that it
  // kept in the coach's 8 s stretches, so the evaluation shows the larger count (fillerShown).
  const liveHeard = useRef<Record<string, number>>({})
  const [answerHeard, setAnswerHeard] = useState<Record<string, number>>({})
  const [roomNote, setRoomNote] = useState('') // what the companion let go of on the graphics card when Start was pressed
  const [answerFace, setAnswerFace] = useState<ReturnType<typeof face.endAnswer> | null>(null) // the camera's summary of the scored answer, for the trackers
  const [history, setHistory] = useState<number[]>([])
  // Follow-ups (user, 2026-12-12): after every answer, spoken or written, the interviewer asks two follow-up questions
  // about it before the feedback is shown. `asking` is the one waiting for an answer ('' when all are answered).
  const [follow, setFollow] = useState<{ answer: string; turns: FollowTurn[]; asking: string; by: string; writer?: string; why: string } | null>(null)
  const followNow = useRef(follow)
  followNow.current = follow
  // Optional (user, 2026-12-12): a checkbox in Options, on unless switched off on this device.
  const [followUps, setFollowUps] = useState(() => localStorage.getItem('ms.followups') !== 'off')
  const [error, setError] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)
  const face = useFaceSignals()
  const recorder = useRef<{ stop: () => Promise<Blob>; cancel: () => void; draft: () => Promise<TimedWord[] | null> | null } | null>(null)
  const [handsFree, setHandsFree] = useState(() => localStorage.getItem('ms.handsfree') !== 'off')
  const [quiet, setQuiet] = useState(0) // seconds of silence since you last spoke, once you have started
  const [endPause, setEndPause] = useState(readEndPause)
  const endPauseNow = useRef(endPause) // read by the microphone timer, which outlives a render
  endPauseNow.current = endPause
  const turn = useRef(0) // goes up whenever the question or the attempt changes, so a late callback knows it is stale
  const auto = useRef({ handsFree, finish: () => {} })
  // The live coach: she stops the answer when a habit piles up, says what to change, and asks again (liveCoach.ts).
  const [coaching, setCoaching] = useState(() => localStorage.getItem('ms.livecoach') === 'on')
  const coachingNow = useRef(coaching)
  coachingNow.current = coaching
  const [tally, setTally] = useState<Tally | null>(null)
  // What the coach last stopped the answer for (or noted at its end), drawn on her for 8 s (user, 2026-12-13: annotations
  // within the video, not a line of text that stayed).
  const [stopped, setStoppedNow] = useState<Kind[] | null>(null)
  const stopTimer = useRef(0)
  const setStopped = (kinds: Kind[] | null) => {
    clearTimeout(stopTimer.current)
    setStoppedNow(kinds && kinds.length ? kinds : null)
    if (kinds && kinds.length) stopTimer.current = window.setTimeout(() => setStoppedNow(null), 8000)
  }
  useEffect(() => () => clearTimeout(stopTimer.current), [])
  const [writing, setWriting] = useState(false) // the answer is typed instead of spoken
  const writingNow = useRef(false)
  writingNow.current = writing
  // Advice before answering and a model answer, written from the profile (hosted site only). Kept for this question.
  const [advice, setAdvice] = useState<{ id: string; advice: string[]; ideal: string; map?: AdviceMap; written_by: string; writer?: string; fallback_reason?: string; followups?: FollowUp[] } | null>(null)
  const [adviceOpen, setAdviceOpen] = useState(false)
  const [adviceBusy, setAdviceBusy] = useState(false)
  const [adviceError, setAdviceError] = useState<string | null>(null)
  const [narrating, setNarrating] = useState(false) // she is reading the advice aloud
  // Kokoro in this browser starts downloading as soon as a question opens on the site, not at the first line she says
  // (user, 2026-12-12: on an iPhone the first questions were always the robotic system voice).
  useEffect(() => {
    if (browserVoice) loadBrowserVoice()
  }, [browserVoice])
  // Kept with the account on the site for each question (user, 2026-12-11): opening Advice again shows the kept one; Regenerate writes anew.
  useEffect(() => {
    let live = true
    practiceApi
      .keptAdvice(section.id, group.id, question.id)
      .then((k) => live && k.saved && k.advice && typeof k.ideal === 'string' && setAdvice({ id: question.id, advice: k.advice, ideal: k.ideal, map: k.map, written_by: k.written_by ?? 'llama', writer: k.writer, fallback_reason: k.fallback_reason, followups: k.followups ?? [] }))
      .catch(() => {}) // the PC app has no such route: the button stays plain
    return () => {
      live = false
    }
  }, [section.id, group.id, question.id])
  const [roomH, setRoomH] = useState(0) // the question panels' height on a phone (set below)
  // The question's words can be hidden, to answer from listening alone (user, 2026-12-12); kept on this device.
  const [hideQ, setHideQ] = useState(() => localStorage.getItem('ms.hideq') === 'on')
  // Your own picture can be hidden too (user, 2026-12-12): only from view, the camera keeps scoring.
  const [hideMe, setHideMe] = useState(() => localStorage.getItem('ms.hideme') === 'on')
  const toggleMe = () =>
    setHideMe((h) => {
      localStorage.setItem('ms.hideme', h ? 'off' : 'on')
      return !h
    })
  const toggleQ = () =>
    setHideQ((h) => {
      localStorage.setItem('ms.hideq', h ? 'off' : 'on')
      return !h
    })
  // Subtitles: the words the interviewer is saying, under the face while she says them (user, 2026-12-14). Off by
  // default; kept on this device. `subtitle` is the line being said now ('' when she is silent).
  const [subtitlesOn, setSubtitlesOn] = useState(() => localStorage.getItem('ms.subtitles') === 'on')
  const [subtitle, setSubtitle] = useState('')
  const toggleSubtitles = () =>
    setSubtitlesOn((s) => {
      localStorage.setItem('ms.subtitles', s ? 'off' : 'on')
      return !s
    })
  const ccToggle = (
    <button type="button" className="cc-toggle" onClick={toggleSubtitles} aria-pressed={subtitlesOn} aria-label={subtitlesOn ? 'Hide subtitles' : 'Show subtitles'} title={subtitlesOn ? 'Hide subtitles' : 'Show subtitles: the words the interviewer is saying'}>
      <Icon name="captions" />
    </button>
  )
  // The question's words shrink until the whole panel fits (user, 2026-12-12: a long question pushed the button out of
  // sight). Starts from the size the style sheet gives and steps down 1 px at a time to 15 px.
  const questionText = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    const h = questionText.current
    const box = h?.closest<HTMLElement>('.drill-main')
    if (!h || !box) return
    // Measured once for each window size, never from inside its own changes (a real iPhone left the words blank when the
    // size was reset and measured again on every layout). Past 15 px the interviewer's picture steps aside (`tight`, then `tightest`).
    let size0 = 0
    let frame = 0
    const fit = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const shrink = () => {
          h.style.fontSize = ''
          size0 = parseFloat(getComputedStyle(h).fontSize) || 16
          let size = size0
          for (let i = 0; i < 24 && box.scrollHeight > box.clientHeight + 1 && size > 15; i++) {
            size -= 1
            h.style.fontSize = `${size}px`
          }
        }
        box.classList.remove('tight', 'tightest')
        shrink()
        // Still too long: the interviewer's picture steps aside on this question so the words and the button fit.
        if (box.scrollHeight > box.clientHeight + 1) {
          box.classList.add('tight')
          shrink()
        }
        // Even a small picture leaves no room: it steps aside on this question.
        if (box.scrollHeight > box.clientHeight + 1) {
          box.classList.add('tightest')
          shrink()
        }
      })
    }
    fit()
    let last = `${innerWidth}x${innerHeight}`
    const resized = () => {
      const now = `${innerWidth}x${innerHeight}`
      if (now !== last) (last = now), fit()
    }
    addEventListener('resize', resized)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('resize', resized)
      h.style.fontSize = ''
      box.classList.remove('tight', 'tightest')
    }
  }, [question.id, question.text, writing, follow?.asking, roomH, hideQ])
  // Which advice the dialog shows: the main question's (Options, user 2026-12-11), or, from the button beside the question
  // (user, 2026-12-13), the one for whatever is being asked now, a follow-up included. A follow-up's key carries its words.
  const [adviceKey, setAdviceKey] = useState('')
  const adviceFollow = adviceKey.startsWith(`${question.id}::`) ? adviceKey.slice(question.id.length + 2) : ''
  const askAdvice = async (again = false, current = false) => {
    const fu = current ? (follow?.asking ?? '') : ''
    const key = fu ? `${question.id}::${fu}` : question.id
    setAdviceKey(key)
    setAdviceOpen(true)
    if (adviceBusy || (!again && advice?.id === key)) return
    setAdviceBusy(true)
    setAdviceError(null)
    try {
      const made = await practiceApi.advice(section.id, group.id, question.id, again, fu ? { followup: fu, answer: follow?.answer ?? '' } : undefined)
      setAdvice({ id: key, ...made, followups: [] })
    } catch (e) {
      setAdviceError((e as Error).message)
    } finally {
      setAdviceBusy(false)
    }
  }
  // On a phone the question and its options are two panels side by side, each exactly as tall as the room left on the
  // screen, so nothing needs scrolling: swipe (or the Options link) moves between them.
  const swipe = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const measure = () => {
      const el = swipe.current
      if (!el) return
      // The room down to the tab bar as it really stands (a real iPhone's bar is taller than an estimate: the home
      // indicator's safe area), else down to the bottom of what is visible.
      const seen = window.visualViewport?.height ?? window.innerHeight
      const bar = document.querySelector('nav.tabs')?.getBoundingClientRect()
      const floor = bar && bar.top > seen / 2 ? bar.top : seen
      setRoomH(Math.max(280, Math.round(floor - el.getBoundingClientRect().top - 8)))
    }
    measure()
    const later = setTimeout(measure, 400) // the tab bar settles after the first paint
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    return () => {
      clearTimeout(later)
      window.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('resize', measure)
    }
  }, [])
  const [typed, setTyped] = useState('')
  const stageRef = useRef<HTMLDivElement>(null)
  const scoreWritten = async () => {
    recorder.current?.cancel()
    turn.current++ // a microphone about to open by itself stays shut
    hush()
    setError(null)
    setPhase('scoring')
    const f = followNow.current
    const again = wantsRepeat(typed)
    if (f?.asking && again) return askAgain(f.asking, again)
    if (f?.asking) return void nextFollow(f.answer, [...f.turns, { q: f.asking, a: typed.trim() }])
    try {
      const r = await practiceApi.attemptWritten(section.id, group.id, question.id, typed)
      if (r.repeat) return askAgain(question.text, r.repeat)
      scored(r, typed.trim())
    } catch (e) {
      setError((e as Error).message)
      setPhase('ready')
    }
  }
  /**
   * "Sorry, could you repeat that?" (user, 2026-12-13): not an answer. The same question is said again and this round goes
   * on; nothing was scored or kept.
   */
  const askAgain = (text: string, how: 'repeat' | 'rephrase') => {
    setTyped('')
    setError(null)
    setPhase('ready')
    askAndListen(text, `${how === 'rephrase' ? 'Let me ask it again.' : 'Of course.'} ${text}`)
  }
  /** The answer is scored: on the site the follow-ups come first, then the feedback (the PC app goes straight to it). */
  const scored = (r: AttemptResult, answer: string) => {
    setResult(r)
    setHistory((h) => [...h, r.average])
    onScored()
    if (!browserVoice || !followUps) {
      setPhase('feedback')
      if (r.spoken) void say(noted(r.spoken))
      return
    }
    void nextFollow(answer, [], r)
  }
  /** Judges the last follow-up answer and asks the next; after the last one the feedback is shown and its advice said. */
  const nextFollow = async (answer: string, turns: FollowTurn[], fresh?: AttemptResult) => {
    setPhase('scoring')
    setTyped('')
    try {
      const r = await practiceApi.followUp(section.id, group.id, question.id, answer, turns)
      const judged = r.judged ? turns.map((t, i) => (i === turns.length - 1 ? { ...t, ...r.judged } : t)) : turns
      setFollow({ answer, turns: judged, asking: r.next, by: r.written_by, writer: r.writer, why: r.fallback_reason ?? '' })
      if (r.next) {
        setPhase('ready')
        askAndListen(r.next, noted(r.next))
        return
      }
    } catch (e) {
      setError(`The follow-up questions stopped: ${(e as Error).message}`)
      setFollow((f) => (f ? { ...f, asking: '' } : f))
    }
    setPhase('feedback')
    const spoken = (fresh ?? resultNow.current)?.spoken
    if (spoken) void say(noted(spoken))
  }
  const resultNow = useRef(result)
  resultNow.current = result
  const interruptions = useRef(0)
  const explained = useRef(new Set<Kind>()) // habits she has already stopped you for on this question
  const nudging = useRef(false) // she is saying a short cue over your answer: her reply events are hers, not an answer's end
  const lookNow = useRef<boolean | null>(null) // null: the camera is off
  const bodyNow = useRef<{ touching: boolean; slouching: boolean; fidgeting: boolean } | null>(null) // null: posture and hands are not being read
  const smileNow = useRef<number | null>(null) // null: the camera is off or sees no face

  // Her animated face and own voice, when the companion is connected from the header (the hosted address only).
  const link = useCompanion()
  const moving = browserVoice ? link.face : null
  const chosenSplat = useSplatChoice()
  const splatFace = browserVoice ? chosenSplat : null // a trained splat head chosen as the interviewer (Selection)
  const movingNow = useRef(moving)
  movingNow.current = moving
  // Live voice (user, 2026-12-12): the full-duplex model on the companion, offered only where the card holds it beside her
  // face (a rented 32 GB card or larger). The microphone then stays open and she hears you while she talks.
  // Since 2026-12-20 also Fish Audio's live voice on the member's own key, when no companion runs a duplex model.
  const liveWay = liveVia(link.duplex, useFishKey(), useFishFirst())
  const duplexReady = !!liveWay
  // On, and no voice ranked above it in Companion settings able to speak (voices.ts; user, 2026-12-13).
  const voices = useVoiceOrder()
  const liveVoice = duplexFirst({ duplex: true, companion: !!link.face || companionSpeaks(), browser: browserVoiceReady(), system: canSpeak() }, voices)
  const setLiveVoice = (on: boolean) => {
    const rest = voices.order.filter((k) => k !== 'duplex')
    saveVoiceOrder({ order: on ? ['duplex', ...rest] : voices.order, off: on ? voices.off.filter((k) => k !== 'duplex') : [...voices.off, 'duplex'] })
  }
  const duplexWanted = liveVoice && duplexReady
  const duplex = useRef<DuplexSession | null>(null)
  const answerFrom = useRef(0) // when the current answer began recording
  const duplexHooks = useRef<{ onYou: (s: 'started' | 'stopped') => void; onReply: (s: 'started' | 'done' | 'cancelled') => void }>({ onYou: () => {}, onReply: () => {} })
  const openLive = async () => {
    if (duplex.current || !duplexWanted) return
    try {
      duplex.current = await openDuplex(PRACTICE_INSTRUCTIONS, {
        onYou: (s) => duplexHooks.current.onYou(s),
        onReply: (s) => duplexHooks.current.onReply(s),
        onEnd: (problem) => {
          duplex.current = null
          if (problem) setError(`${problem} The usual voice speaks until the next question, which opens the live voice again.`)
        },
      }, { listenOnly: true, url: liveWay?.url }) // she says only what this page sends; your silence ends the answer
    } catch (e) {
      duplex.current = null
      setError(`${(e as Error).message} The usual voice takes over.`)
    }
  }
  useEffect(() => () => duplex.current?.close(), [])
  // Closed when Live voice is switched off, not when one look at the companion's health misses its duplex model
  // (user, 2026-12-12: the session closed by itself mid-question and every answer after it recorded nothing).
  useEffect(() => {
    if (!liveVoice) duplex.current?.close()
  }, [liveVoice])
  // Without it the live coach does not stop you (not enough graphics memory for the live voice): what it would have
  // said is kept and said when your turn ends (user, 2026-12-12).
  const held = useRef<NonNullable<ReturnType<typeof verdict>>[]>([])
  // Nothing is said until you press Start: opening a question must not set her talking and the microphone listening.
  const [begun, setBegun] = useState(false)
  const begunNow = useRef(begun)
  begunNow.current = begun
  const start = () => {
    setBegun(true)
    begunNow.current = true
    // Unused models leave the companion's graphics card and the moving face loads (user, 2026-12-13); the question is
    // asked meanwhile with the still picture, and the face fades in when it is ready. Not with a splat interviewer.
    void readyForInterview(browserVoice && !splatFace).then((room) => {
      const said = [...(room?.freed.length ? [`Made room on the graphics card: ${room.freed.join(', ')}.`] : []), ...(room?.still.length ? [`Still using it: ${room.still.join(', ')}.`] : [])]
      setRoomNote(said.join(' '))
    })
    ask() // Start is the tap the microphone and the sound need; ask() opens the live voice first when it is wanted
  }
  // Opened from Progress: the tap on Practise this question stands in for Start (once a mount).
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!autoStart || autoStarted.current || begunNow.current) return
    autoStarted.current = true
    start()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the screen opens
  }, [autoStart])
  const hush = () => {
    saying.current = null // a line asked for after a stop is said again
    setSubtitle('')
    stopSpeaking()
    splatSpeaker()?.hush()
    movingNow.current?.hush()
    duplex.current?.cancel()
  }
  /** What the live coach kept during the answer, said before `text` (without the live voice it never stops you). */
  const noted = (text: string) => {
    const notes = held.current.splice(0)
    if (!notes.length) return text
    setStopped(notes.map((n) => n.kind)) // without the live voice the coach waits for the end of the turn
    return `${notes.map((n) => n.say).join(' ')} ${text}` // the notes alone, short (user, 2026-12-14: no fixed opening)
  }

  /** She says it aloud. Resolves when she has finished, as nearly as can be known. The same line asked for again while
   *  it is still being said is not started a second time (user, 2026-12-14: a coach's note was heard twice, overlapping). */
  const saying = useRef<{ text: string; done: Promise<void> } | null>(null)
  const say = (text: string): Promise<void> => {
    if (saying.current?.text === text) return saying.current.done
    setSubtitle(text.replace(/[[\]]/g, ''))
    const done = sayNow(text).finally(() => {
      if (saying.current?.done === done) {
        saying.current = null
        setSubtitle('')
      }
    })
    saying.current = { text, done }
    return done
  }
  const sayNow = async (text: string): Promise<void> => {
    if (duplex.current) return duplex.current.say(text)
    const splat = splatSpeaker()
    if (splat) {
      try {
        return await splat.say(text) // the splat speaks its own lines (Kokoro on the companion), its mouth moving with them
      } catch {
        /* the companion did not make the line: the usual voices say it */
      }
    }
    if (movingNow.current) return movingNow.current.say(text)
    if (browserVoice) return speak(text)
    try {
      const r = await practiceApi.say(text)
      if (interviewerOn) await wait(r.seconds + 2.5) // her picture and voice reach the page a little after the request returns
    } catch {
      /* no voice: the question is on the page */
    }
  }

  /** Reads the advice and the model answer aloud in her voice (user, 2026-12-11); pressing again stops her. */
  const narrate = (from?: string) => {
    turn.current++ // a question being asked no longer opens the microphone afterwards
    hush()
    if ((narrating && from === undefined) || !advice) return setNarrating(false)
    const mine = turn.current
    setNarrating(true)
    const text = from ?? `Here is how to approach it. ${advice.advice.join(' ')} And here is a model answer. ${advice.ideal}`
    void say(text.replace(/[[\]]/g, '')).finally(() => mine === turn.current && setNarrating(false))
  }
  // A double click on a word starts the reading there: the browser has just selected that word, so everything from the
  // start of the selection to the end of the advice is read.
  const adviceText = useRef<HTMLDivElement>(null)
  const narrateFromWord = () => {
    const picked = getSelection()
    const box = adviceText.current
    if (!picked?.rangeCount || !box || !box.contains(picked.anchorNode)) return
    const rest = document.createRange()
    rest.setStart(picked.getRangeAt(0).startContainer, picked.getRangeAt(0).startOffset)
    rest.setEnd(box, box.childNodes.length)
    // Paragraphs and points have no space between them in the page's text: one is put back so words do not run together.
    const text = [...rest.cloneContents().querySelectorAll('li, p, h3')].map((n) => n.textContent?.trim() ?? '').filter(Boolean)
    const first = rest.toString().trim()
    const whole = text.length ? text.join('. ').replace(/([.!?:])\. /g, '$1 ') : first
    if (whole) narrate(whole)
  }
  const closeAdvice = () => {
    if (narrating) {
      turn.current++
      hush()
      setNarrating(false)
    }
    setAdviceOpen(false)
  }

  /**
   * She asks; in hands-free mode the microphone listens meanwhile, and speaking cuts her off and starts the answer
   * (cut-in, user 2026-12-12); otherwise it opens by itself when she has finished. Never while the answer is written.
   */
  const askAndListen = (text: string, spoken = text) => {
    const mine = ++turn.current
    const listening = auto.current.handsFree && !writingNow.current
    const live = duplex.current
    if (live) {
      // While she asks, the live model's own hearing is not trusted to cut her off: through a computer's or a phone's
      // speakers it hears her voice as someone talking (user, 2026-12-13: questions cut off mid-sentence, on a desktop
      // too). The page's cut-in judge listens on a copy of the same microphone instead (it learns how loud her voice
      // comes back first). Her reply to your answer ("Thank you") is still what ends it.
      duplexHooks.current.onYou = () => {}
      let stopCutLive: (() => void) | null = null
      if (listening)
        void listenForCutIn((stream) => {
          if (mine !== turn.current || recorder.current || writingNow.current) return stream.getTracks().forEach((t) => t.stop())
          void startAnswer(true, stream) // stops her too
        }, live.stream.clone()).then((stop) => {
          if (mine === turn.current) stopCutLive = stop
          else stop()
        })
      void say(spoken).then(() => {
        stopCutLive?.()
        if (mine === turn.current && !recorder.current && !writingNow.current) void startAnswer(true, live.stream.clone())
      })
      return
    }
    let stopCut: (() => void) | null = null
    if (listening)
      void listenForCutIn((stream) => {
        if (mine !== turn.current || recorder.current) return stream.getTracks().forEach((t) => t.stop())
        void startAnswer(true, stream) // stops her too
      }).then((stop) => {
        if (mine === turn.current) stopCut = stop
        else stop()
      })
    void say(spoken).then(() => {
      stopCut?.()
      // No tap needed: the browser asks for the microphone once (or remembers), and a button comes back if that fails.
      if (mine === turn.current && listening && !recorder.current) void startAnswer(true)
    })
  }
  // A live voice that ended (the machine dropped it, or it refused) is opened again for the next question, so one
  // failure does not leave the rest of the run turn by turn (user, 2026-12-12).
  const ask = () => {
    if (duplexWanted && !duplex.current) {
      const mine = turn.current
      void openLive().then(() => {
        if (mine === turn.current) askAndListen(question.text)
      })
    } else askAndListen(question.text)
  }

  // A new question starts clean, and the interviewer asks it aloud.
  useEffect(() => {
    setPhase('ready')
    setResult(null)
    setFollow(null)
    setHistory([])
    setError(null)
    setStopped(null)
    setTyped('')
    interruptions.current = 0
    explained.current = new Set()
    if (begunNow.current) ask() // the next question of a run that has started
    return () => {
      turn.current++
      recorder.current?.cancel()
      hush()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per question
  }, [question.id, question.text])

  const startAnswer = async (byItself = false, open?: MediaStream) => {
    if (recorder.current) return
    const mine = ++turn.current
    setError(null)
    hush() // or the microphone records her
    let stream: MediaStream
    try {
      recording()
      stream = open ?? await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      })
    } catch {
      setError(
        byItself
          ? 'I could not open the microphone by myself. Allow it for this page if the browser asks, then press Answer.'
          : 'The microphone is blocked. Allow it for this page in the browser, then press Answer again.',
      )
      return
    }
    if (mine !== turn.current) {
      stream.getTracks().forEach((t) => t.stop()) // the question changed while the browser was asking for the microphone
      playback()
      return
    }
    if (open && !stream.getAudioTracks().some((t) => t.readyState === 'live')) {
      // A microphone from a live voice session that has since closed: its tracks are stopped and nothing records from
      // them (MediaRecorder throws NotSupportedError), so this answer opens the microphone itself.
      stream.getTracks().forEach((t) => t.stop())
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      } catch {
        setError('The microphone is blocked. Allow it for this page in the browser, then press Answer again.')
        return
      }
      if (mine !== turn.current) {
        stream.getTracks().forEach((t) => t.stop())
        playback()
        return
      }
    }
    const media = new MediaRecorder(stream)
    const chunks: Blob[] = []
    media.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    const audio = new AudioContext()
    void audio.resume() // some browsers start it paused when no tap came first; without it the level meter would read silence
    const analyser = audio.createAnalyser()
    analyser.fftSize = 512
    audio.createMediaStreamSource(stream).connect(analyser)
    const samples = new Uint8Array(analyser.fftSize)
    const began = performance.now()
    let spoke = 0 // seconds of speech heard so far
    // What counts as speech rises with the room: a phone that boosts its microphone has a noise floor above the fixed level,
    // and then silence was never seen and the answer never ended by itself.
    let floor = 0.01
    // Safari records MP4, and asking it for the data so far mid-recording is unreliable there: no drafts, the recording is sent.
    const canDraft = !/mp4/i.test(media.mimeType)
    let silent = 0 // seconds of silence since the last speech
    let draft: { stop: AbortController; words: Promise<TimedWord[] | null> } | null = null // transcription of everything said so far
    // Live coach: a second recorder cut into short stretches, each listened back to while you carry on.
    // Coaching goes on after the full stops run out: repeats get a short cue, new habits wait for the end of the turn.
    const live = coachingNow.current ? newTally(section.id === 'behavioral' || section.id === 'custom_behavioral') : null // about something you did: the "I" and proof notes apply only then
    liveHeard.current = live?.heardAll ?? {} // filled in as the stretches are heard
    const cuedAt: Partial<Record<Kind, number>> = {}
    setTally(live)
    let stretch: MediaRecorder | null = null
    let stretchSpoke = 0
    let looked = 0
    let lookSamples = 0
    let smiling = 0
    let smileSamples = 0
    let touched = 0
    let sunk = 0
    let fidgeted = 0
    let sinceLook = 0
    let bodySamples = 0
    let sinceCut = 0
    held.current = []
    // With the live voice she stops you; without it (not enough graphics memory for it) the note waits for the end of your turn.
    const coachSays = (v: NonNullable<ReturnType<typeof verdict>>) => {
      if (duplex.current && explained.current.has(v.kind)) return cue(v.kind)
      if (duplex.current && interruptions.current < MAX_INTERRUPTIONS) return interrupt(v)
      if (live) clearKind(live, v.kind) // kept for the end of the turn; meanwhile the next habit can be heard
      if (!held.current.some((h) => h.kind === v.kind)) held.current.push(v)
    }
    // A habit she already explained on this question: a few words over your answer, which carries on (user, 2026-12-13).
    const cue = (kind: Kind) => {
      if (live) clearKind(live, kind)
      const now = performance.now()
      if (mine !== turn.current || !recorder.current || now - (cuedAt[kind] ?? -Infinity) < 6000) return
      cuedAt[kind] = now
      nudging.current = true
      void duplex.current?.say(NUDGE[kind]).finally(() => (nudging.current = false))
    }
    const interrupt = (v: NonNullable<ReturnType<typeof verdict>>) => {
      if (mine !== turn.current || !recorder.current) return
      interruptions.current += 1
      explained.current.add(v.kind)
      recorder.current.cancel()
      face.endAnswer()
      setPhase('ready')
      setStopped([v.kind])
      const again = ++turn.current
      void say(`Let me stop you there. ${v.say} Let's try again. ${question.text}`).then(() => {
        if (again === turn.current) void startAnswer(true)
      })
    }
    const cut = () => {
      const done = stretch
      const spokeFor = stretchSpoke
      stretch = null
      stretchSpoke = 0
      if (done && done.state !== 'inactive') {
        const parts: Blob[] = []
        done.ondataavailable = (e) => e.data.size && parts.push(e.data)
        done.onstop = () => {
          if (!live || mine !== turn.current || spokeFor < 2) return // nothing worth listening back to
          practiceApi
            .transcribe(new Blob(parts, { type: done.mimeType }))
            .then((r) => {
              if (mine !== turn.current || !recorder.current) return
              addWords(live, r.words)
              setTally({ ...live })
              const v = verdict(live)
              if (v) coachSays(v)
            })
            .catch(() => {}) // a stretch that could not be read is skipped: the full answer is still scored
        }
        done.stop()
      }
      if (live && media.state === 'recording') {
        stretch = new MediaRecorder(stream)
        stretch.start()
        const v = verdict(live) // the camera alone can be the reason
        if (v) coachSays(v)
        else setTally({ ...live })
      }
    }
    const soFar = () =>
      new Promise<Blob>((resolve) => {
        const once = () => {
          media.removeEventListener('dataavailable', once)
          resolve(new Blob(chunks, { type: media.mimeType }))
        }
        media.addEventListener('dataavailable', once) // runs after the handler above has stored the chunk
        media.requestData()
      })
    const tick = setInterval(() => {
      analyser.getByteTimeDomainData(samples)
      let peak = 0
      for (const v of samples) peak = Math.max(peak, Math.abs(v - 128) / 128)
      setLevel(peak)
      const seconds = (performance.now() - began) / 1000
      setElapsed(seconds)
      if (live) {
        if (peak >= SPEECH_LEVEL) stretchSpoke += 0.1
        if (lookNow.current !== null) {
          lookSamples += 1
          if (lookNow.current) looked += 1
        }
        if (smileNow.current !== null) {
          smileSamples += 1
          if (smileNow.current > 0.3) smiling += 1
        }
        if (bodyNow.current) {
          bodySamples += 1
          if (bodyNow.current.touching) touched += 1
          if (bodyNow.current.slouching) sunk += 1
          if (bodyNow.current.fidgeting) fidgeted += 1
        }
        // The camera every 3 s (eyes, smile, hands, fidgeting, posture): she can step in about 6 s into a habit.
        if ((sinceLook += 0.1) >= CAMERA_WINDOW_S) {
          sinceLook = 0
          if (lookSamples >= 20) addLook(live, looked / lookSamples)
          looked = lookSamples = 0
          if (smileSamples >= 20) addSmile(live, smiling / smileSamples)
          smiling = smileSamples = 0
          if (bodySamples >= 20) addBody(live, touched / bodySamples, sunk / bodySamples, fidgeted / bodySamples)
          touched = sunk = fidgeted = bodySamples = 0
          const v = verdict(live)
          if (v) coachSays(v)
          else setTally({ ...live })
        }
        if ((sinceCut += 0.1) >= WINDOW_S) {
          sinceCut = 0
          cut()
        }
      }
      floor = peak < floor ? peak : Math.min(floor * 1.002 + 0.00005, peak) // drops at once, creeps up about 2% a second: speech must not raise it
      const speech = Math.max(SPEECH_LEVEL, floor * 3)
      if (!auto.current.handsFree) return
      if (peak >= speech) {
        spoke += 0.1
        silent = 0
        draft?.stop.abort() // you went on: what was transcribed is no longer the whole answer
        draft = null
      } else silent += 0.1
      if (canDraft && !draft && spoke >= MIN_SPEECH_S && silent >= DRAFT_AFTER_SILENCE_S && media.state === 'recording') {
        const stop = new AbortController()
        draft = {
          stop,
          words: soFar()
            .then((blob) => practiceApi.transcribe(blob, stop.signal))
            .then((r) => r.words)
            .catch(() => null), // no draft: the recording itself is sent instead
        }
      }
      setQuiet(spoke >= MIN_SPEECH_S ? silent : 0)
      if (spoke >= MIN_SPEECH_S && silent >= endPauseNow.current) auto.current.finish()
      else if (spoke < MIN_SPEECH_S && seconds >= GIVE_UP_AFTER_S) {
        recorder.current?.cancel()
        const open = duplex.current
        if (!open && document.visibilityState === 'visible') {
          // Keep listening (user, 2026-12-13: "cant it just continuously listen for an answer?"): a fresh recording every
          // GIVE_UP_AFTER_S of silence, so the answer still starts near the first word (a long silent lead-in would also
          // count against pace and pauses). Only while the page is in view; a hidden page stops and asks on return.
          recorder.current = null
          void startAnswer(true)
          return
        }
        setPhase('ready')
        if (open) {
          // The live voice still hears you (user, 2026-12-13: after a pause the page asked for a button press): your
          // first word starts the answer by itself.
          const waiting = turn.current
          duplexHooks.current.onYou = (state) => {
            if (state === 'started' && waiting === turn.current && !recorder.current && !writingNow.current) void startAnswer(true, open.stream.clone())
          }
          setError('Still listening: start speaking whenever you are ready.')
        } else setError("Stopped listening while the page was hidden. Press Answer when ready.")
      }
    }, 100)
    const release = () => {
      clearInterval(tick)
      if (stretch && stretch.state !== 'inactive') stretch.stop()
      stretch = null
      setTally(null)
      stream.getTracks().forEach((t) => t.stop())
      void audio.close()
      if (!duplex.current) playback() // her voice to the loudspeaker again (an iPhone left it on the earpiece); the live voice keeps its microphone
      setLevel(0)
      recorder.current = null
    }
    recorder.current = {
      stop: () =>
        new Promise<Blob>((resolve) => {
          media.onstop = () => {
            release()
            resolve(new Blob(chunks, { type: media.mimeType }))
          }
          media.stop()
        }),
      cancel: () => {
        draft?.stop.abort()
        if (media.state !== 'inactive') media.stop()
        release()
      },
      draft: () => draft?.words ?? null,
    }
    media.start(1000)
    if (live) {
      stretch = new MediaRecorder(stream)
      stretch.start()
    }
    face.beginAnswer()
    answerFrom.current = performance.now()
    setElapsed(0)
    setQuiet(0)
    setPhase('recording')
  }

  duplexHooks.current.onReply = (state) => {
    if (state !== 'started' || !recorder.current || nudging.current) return
    // The small live model takes turns by itself: it may start a reply a moment after the question, before you have
    // said anything (user, 2026-12-12: the answer ended after 0.3 s, "No audio was recorded", turn by turn after).
    // A reply that early is stopped and the answer goes on; a later one means she judged your answer finished.
    if (performance.now() - answerFrom.current < EARLY_REPLY_MS) return duplex.current?.cancel()
    void finishAnswer()
  }
  const finishAnswer = async () => {
    const active = recorder.current
    if (!active) return
    recorder.current = null // a second call (the Done button and the silence timer together) does nothing
    const drafted = active.draft()
    const blob = await active.stop()
    const summary = face.endAnswer()
    setPhase('scoring')
    const f = followNow.current
    if (f?.asking) {
      // A follow-up answer: only its words are needed.
      try {
        const words = drafted ? await drafted : null
        const text = words?.length ? words.map((w) => w.text).join(' ') : (await practiceApi.transcribe(blob)).text
        const again = wantsRepeat(text)
        if (again) return askAgain(f.asking, again)
        return void nextFollow(f.answer, [...f.turns, { q: f.asking, a: text.trim() }])
      } catch (e) {
        setError((e as Error).message)
        setPhase('ready')
        return
      }
    }
    try {
      const r = await practiceApi.attempt(section.id, group.id, question.id, blob, summary, drafted ? await drafted : null)
      setAnswerFace(summary)
      setAnswerHeard({ ...liveHeard.current })
      if (r.repeat) return askAgain(question.text, r.repeat)
      scored(r, r.transcript)
    } catch (e) {
      setError((e as Error).message)
      setPhase('ready')
    }
  }
  useEffect(() => {
    auto.current = { handsFree, finish: () => void finishAnswer() } // what the microphone timer should call now
  })

  bodyNow.current = face.status === 'on' ? face.body : null
  lookNow.current = face.status === 'on' && face.live ? face.live.facePresent && face.live.lookingAtCamera : null
  smileNow.current = face.status === 'on' && face.live?.facePresent ? face.live.smile : null
  const toggleCoaching = (on: boolean) => {
    setCoaching(on)
    localStorage.setItem('ms.livecoach', on ? 'on' : 'off')
  }
  const toggleHandsFree = (on: boolean) => {
    setHandsFree(on)
    localStorage.setItem('ms.handsfree', on ? 'on' : 'off')
  }
  /** Another go at the same question: in hands-free mode the microphone opens straight away. */
  const tryAgain = () => {
    hush()
    setFollow(null)
    setPhase('ready')
    if (handsFree) void startAnswer()
  }

  const [lo, hi] = question.target_seconds
  // What is drawn on her while the answer is recorded (StageWarnings.tsx). Camera ones need the camera on; fillers and
  // pace need the live coach (they come from the stretches it transcribes).
  const camera = face.status === 'on'
  const topFiller = tally ? Object.entries(tally.heard).sort((a, b) => b[1] - a[1])[0]?.[0] : undefined
  const was = (k: Kind) => !!stopped?.includes(k) // what the coach just stopped for is drawn as well, in red
  const warnings: StageWarningsState = {
    eyes: was('eyes') ? 'bad' : camera && face.live && !(face.live.facePresent && face.live.lookingAtCamera) ? 'warn' : null,
    hands: was('hands') ? 'bad' : camera && face.body?.touching ? 'warn' : null,
    fidget: was('fidget') ? 'bad' : camera && face.body?.fidgeting ? 'warn' : null,
    posture: was('posture') ? 'bad' : camera && face.body?.seen && (face.body.slouching || face.body.tilted) ? (face.body.slouching && face.body.tilted ? 'bad' : 'warn') : null,
    smile: was('warmth') ? 'bad' : camera && tally && !tally.smiled && tally.smileWindows >= NO_SMILE_WINDOWS - 3 ? (tally.smileWindows >= NO_SMILE_WINDOWS ? 'bad' : 'warn') : null,
    // A label only for habits with no drawing of their own (the words: hedging, "we", no number, harsh words, fillers, pace).
    note: stopped?.filter((k) => !['eyes', 'hands', 'fidget', 'posture', 'warmth'].includes(k)).map((k) => NUDGE[k].replace(/\.$/, '')).join(' / ') || null,
    fast: tally?.fast ?? 0,
    fillerCount: tally?.fillers ?? 0,
    fillerWord: topFiller,
  }
  // Phones: a swipe to the right from the question panel goes back to the questions (user, 2026-12-12: no back link there).
  const swipeStart = useRef<{ x: number; y: number; left: number; at: number } | null>(null)
  const swipeBegin = (e: React.TouchEvent) => {
    const t = e.touches[0]
    const from = e.target as HTMLElement
    swipeStart.current =
      e.touches.length === 1 && !from.closest('pre, textarea, input, select, .pane-tabs, .graph-row, .advice-chat')
        ? { x: t.clientX, y: t.clientY, left: swipe.current?.scrollLeft ?? 0, at: performance.now() }
        : null
  }
  const swipeEnd = (e: React.TouchEvent) => {
    const s0 = swipeStart.current
    swipeStart.current = null
    const t = e.changedTouches[0]
    if (!s0 || !t || phase === 'recording' || s0.left > 4) return
    const dx = t.clientX - s0.x
    const dy = Math.abs(t.clientY - s0.y)
    if (dx > 80 && dy < dx * 0.5 && performance.now() - s0.at < 800) onBack()
  }
  const goTo = (panel: 0 | 1) => swipe.current?.scrollTo({ left: panel * swipe.current.clientWidth, behavior: 'smooth' })
  // The window's picture cross-fades into this question's picture, and back to the tab's own on the way out.
  const isDark = useDark()
  const art = artUrl([question.id, `g_${group.id}`, section.id], isDark)
  const backdrop = art?.url
  const pale = !!art?.pale
  useLayoutEffect(() => {
    if (!backdrop) return
    const root = document.documentElement
    root.style.setProperty('--window-art', `url('${backdrop}')`)
    root.dataset.backdrop = pale ? 'question' : 'question-dark' // 'question': a pale picture under the dark theme, panes go denser
    return () => {
      root.style.removeProperty('--window-art')
      delete root.dataset.backdrop
    }
  }, [backdrop, pale])

  return (
    <div className={`drill is-${phase}`}>
      <Modal open={adviceOpen} onClose={closeAdvice} className="advice-modal" label="Advice for this question">
          <div className="panel advice-panel">
            <header className="advice-head">
              {/* Who wrote it, in a few words (user, 2026-12-13); why the free model did it is in the hover text only. */}
              <h2 title={advice?.written_by === 'llama' && advice.fallback_reason ? `Fallback reason: ${advice.fallback_reason}` : undefined}>
                Advice
              </h2>
              {advice?.id === adviceKey && !adviceBusy && <WriterPill by={advice.written_by === 'companion' ? advice.writer || 'Writer not recorded' : 'llama'} />}
              {narrating && (
                <button className="advice-stop" onClick={() => narrate()}>
                  Stop narration
                </button>
              )}
              <button className="icon-close" onClick={closeAdvice} aria-label="Close" title="Close">
                <Icon name="close" />
              </button>
            </header>
            {adviceFollow && <p className="advice-follows muted small-text">Follow-up to: {question.text}</p>}
            <p className="advice-question">{adviceFollow || question.text}</p>
            {question.code && (
              <pre className="question-code">
                <code>{question.code}</code>
              </pre>
            )}
            {adviceBusy && (
              <p className="scoring" role="status">
                <span className="spinner" aria-hidden="true" />
                Reading your profile and writing advice...
              </p>
            )}
            {adviceError && <p className="error" role="alert">{adviceError}</p>}
            {advice?.id === adviceKey && !adviceBusy && (
              <div className="advice-body">
                {/* Pictures first, words folded away (user, 2026-12-13: "mostly graphical, less text"). */}
                <AdviceVisual map={advice.map} advice={advice.advice} listenFor={adviceFollow ? [] : (question.listen_for ?? [])} target={adviceFollow ? [30, 75] : question.target_seconds} />
                <details className="advice-more">
                  <summary>The points and the model answer in words</summary>
                <div ref={adviceText} className="advice-text" onDoubleClick={narrateFromWord} title="Double click a word to have it read from there">
                <h3>How to answer it</h3>
                <ul>
                  {advice.advice.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                <h3>A model answer from your own history</h3>
                {advice.ideal.split(/\n+/).map((para) => (
                  <p key={para}>{para}</p>
                ))}
                </div>
                </details>
                <p className="actions">
                  <button onClick={() => narrate()} title="The interviewer reads the advice and the model answer aloud. Double click a word to start there.">
                    <Icon name="sound" />
                    {narrating ? 'Stop reading' : 'Read it aloud'}
                  </button>
                  <button onClick={() => (narrating && narrate(), void askAdvice(true, !!adviceFollow))} title="Write the advice again, for instance after changing your profile">
                    Regenerate
                  </button>
                </p>
                {!adviceFollow && <AdviceChat sectionId={section.id} groupId={group.id} questionId={question.id} initial={advice.followups ?? NO_TURNS} />}
              </div>
            )}
          </div>
      </Modal>
      <button className="link back" onClick={onBack}>
        <Icon name="back" />
        <Marquee>
          {section.title} | {group.title}
        </Marquee>
      </button>
      <div className={`drill-swipe ${phase === 'feedback' ? 'is-done' : ''}`} ref={swipe} onTouchStart={swipeBegin} onTouchEnd={swipeEnd} style={roomH ? ({ '--drill-h': `${roomH}px` } as CSSProperties) : undefined}>
        <section className={`drill-top drill-main ${writing ? 'is-writing' : ''} ${question.code ? 'has-code' : ''} ${hideQ ? 'q-hidden' : ''}`}>
          <div className="drill-question">
            <p className="eyebrow">
              {follow?.asking ? `Follow-up ${follow.turns.length + 1} of 2` : 'Your question'} <ModelInfo />
              {browserVoice && (
                <button
                  type="button"
                  className={`q-advice ${advice?.id === (follow?.asking ? `${question.id}::${follow.asking}` : question.id) ? 'has-advice' : ''}`}
                  onClick={() => void askAdvice(false, true)}
                  aria-label={follow?.asking ? 'Advice for this follow-up' : 'Advice for this question'}
                  title={follow?.asking ? 'How to answer this follow-up, given the answer just given' : 'How to answer this question, and a model answer'}
                >
                  <Icon name="spark" />
                </button>
              )}
              <button type="button" className="q-toggle" onClick={toggleQ} aria-pressed={hideQ} aria-label={hideQ ? 'Show the question' : 'Hide the question'} title={hideQ ? 'Show the question' : 'Hide the question (Hear the question still reads it)'}>
                <Icon name={hideQ ? 'eyeOff' : 'eye'} />
              </button>
            </p>
            <h3 className={`question-text ${hideQ ? 'is-hidden' : ''}`} ref={questionText}>
              {hideQ ? 'Question hidden. Listen, or press the eye to show it.' : follow?.asking || question.text}
            </h3>
            {question.code && (
              <pre className="question-code" aria-label="Code for this question">
                <code>{question.code}</code>
              </pre>
            )}
            {error && <p className="error" role="alert">{error}</p>}
            {phase !== 'feedback' && !writing && (
              <div className="drill-actions">
                {phase === 'ready' && !begun && (
                  <button className="primary big" onClick={start}>
                    <Icon name="sound" />
                    Start
                  </button>
                )}
                {phase === 'ready' && begun && handsFree && !error && (
                  <p className="scoring" role="status">
                    Listening: start speaking whenever you are ready
                  </p>
                )}
                {/* Hands-free needs no button (user, 2026-12-12): listening starts by itself; it shows only when that failed. */}
                {phase === 'ready' && begun && (!handsFree || error) && (
                  <button className="primary big" onClick={() => void startAnswer()}>
                    <Icon name="mic" />
                    {follow?.asking ? 'Answer the follow-up' : history.length ? 'Try again' : handsFree ? 'Answer now' : 'Answer'}
                  </button>
                )}
                {phase === 'recording' && (
                  <>
                    <button className="primary big" onClick={() => void finishAnswer()}>
                      <Icon name="stop" />
                      Done
                    </button>
                    <div className="rec-status">
                      <span className="rec-pill">
                        <i className="rec-dot" aria-hidden="true" />
                        {handsFree ? (quiet >= 1 ? `Finished? Scoring in ${Math.max(1, Math.ceil(endPause - quiet))}...` : 'Listening') : 'Recording'}
                      </span>
                      <span className="timer" aria-live="off">
                        {clock(elapsed)}
                      </span>
                      <span className="mic" aria-label="Microphone level">
                        <span style={{ width: `${Math.min(100, level * 160)}%` }} />
                      </span>
                    </div>
                  </>
                )}
                {phase === 'scoring' && (
                  <p className="scoring" role="status">
                    <span className="spinner" aria-hidden="true" />
                    Listening back to your answer...
                  </p>
                )}
              </div>
            )}
            {browserVoice && writing && phase !== 'feedback' && (
              <div className="written">
                {phase === 'scoring' ? (
                  <p className="scoring" role="status">
                    <span className="spinner" aria-hidden="true" />
                    Reading your answer...
                  </p>
                ) : (
                  <>
                    <textarea aria-label="Your written answer" rows={5} maxLength={6000} placeholder="Write your answer as you would say it." value={typed} onChange={(e) => setTyped(e.target.value)} />
                    <button className="primary" disabled={typed.trim().split(/\s+/).filter(Boolean).length < 5} onClick={() => void scoreWritten()}>
                      Score my written answer
                    </button>
                    {typed.trim().split(/\s+/).filter(Boolean).length < 5 && <p className="muted small-text written-need">Write at least five words and the button turns on.</p>}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="drill-stage" aria-label="The interviewer" ref={stageRef}>
            {splatFace ? (
              <div className="stream neural stage-splat">
                <TalkingSplat bare avatar={splatFace.avatar} limits={splatFace.limits} onSpeaker={setSplatSpeaker} />
              </div>
            ) : browserVoice ? (
              <>
                {/* Her still picture stays underneath; her moving face fades in over it and out again (user, 2026-12-11). */}
                <div className="stream neural stage-still">
                  <HerPicture className="stream-canvas" />
                </div>
                {moving && (
                  <div className="stage-moving">
                    <NeuralInterviewer feed={moving.feed} autoStart />
                  </div>
                )}
              </>
            ) : moving ? (
              <NeuralInterviewer feed={moving.feed} autoStart />
            ) : (
              <NeuralInterviewer autoStart off={!interviewerOn} />
            )}
            {/* The warnings, drawn on her while the answer is recorded (user, 2026-12-13: in place of the lights). */}
            {(phase === 'recording' || (stopped && phase !== 'feedback')) && <StageWarnings stage={stageRef} state={warnings} />}
            {subtitlesOn && subtitle && (
              <p className="stage-subtitle" role="status" aria-live="off">
                {subtitle}
              </p>
            )}
            {ccToggle}
            {face.status === 'on' && (
              <>
                <video ref={face.videoRef} className={`selfview ${hideMe ? 'is-hidden' : ''}`} muted playsInline />
                <button type="button" className="me-toggle" onClick={toggleMe} aria-pressed={hideMe} aria-label={hideMe ? 'Show my picture' : 'Hide my picture'} title={hideMe ? 'Show my picture' : 'Hide my picture (the camera keeps watching for the scores)'}>
                  <Icon name={hideMe ? 'eyeOff' : 'eye'} />
                </button>
              </>
            )}
          </div>
          {/* Phones only: to the Options panel, at the foot on the right (user, 2026-12-12). */}
          {phase !== 'feedback' && (
            <button className="link to-options" onClick={() => goTo(1)}>
              Options
              <Icon name="chevron" />
            </button>
          )}
        </section>

        {phase !== 'feedback' && (
          <section className="panel drill-options">
            <h4>Options</h4>
            {browserVoice && (
              <label className="handsfree" title="No voice: the answer is scored the same way, without delivery">
                <input type="checkbox" checked={writing} disabled={phase !== 'ready'} onChange={(e) => (hush(), recorder.current?.cancel(), turn.current++, setError(null), setWriting(e.target.checked))} />
                <span>Write my answer instead</span>
              </label>
            )}
            <label className={`handsfree ${writing ? 'is-off' : ''}`} title={writing ? 'Not used while you write your answer' : 'The microphone opens once the question has been asked, and the answer ends when you stop talking'}>
              <input type="checkbox" checked={handsFree} disabled={writing} onChange={(e) => toggleHandsFree(e.target.checked)} />
              <span>Listen automatically</span>
            </label>
            <label className={`end-pause ${writing || !handsFree ? 'is-off' : ''}`} title="How long a silence ends the answer and sends it for scoring. Longer leaves room to think mid-answer">
              <span>Ends after {endPause.toFixed(1)} s of silence</span>
              <input
                type="range"
                min={1}
                max={5}
                step={0.5}
                value={endPause}
                disabled={writing || !handsFree}
                onChange={(e) => {
                  setEndPause(Number(e.target.value))
                  localStorage.setItem(END_PAUSE_KEY, e.target.value)
                }}
                aria-label="Seconds of silence that end the answer"
              />
            </label>
            {browserVoice && (
              <label className="handsfree" title="After each answer the interviewer asks two follow-up questions about it, scored too, before the feedback">
                <input
                  type="checkbox"
                  checked={followUps}
                  onChange={(e) => {
                    setFollowUps(e.target.checked)
                    localStorage.setItem('ms.followups', e.target.checked ? 'on' : 'off')
                  }}
                />
                <span>Follow-up questions</span>
              </label>
            )}
            <label
              className={`handsfree ${writing ? 'is-off' : ''}`}
              title={
                writing
                  ? 'Not used while you write your answer'
                  : 'When fillers, rushing, wandering eyes, a hand at your face or slouching pile up, the interviewer says what to change. ' +
                    (duplexReady && liveVoice
                      ? 'With the live voice it stops you mid-answer.'
                      : 'Stopping you mid-answer needs the live voice, which needs more graphics memory than this machine has.')
              }
            >
              <input type="checkbox" checked={coaching} disabled={writing} onChange={(e) => toggleCoaching(e.target.checked)} />
              <span>Live coach{duplexReady && liveVoice ? ': stops me mid-answer' : ': notes when my turn ends'}</span>
            </label>
            <label className={`handsfree ${writing || !duplexReady ? 'is-off' : ''}`} title={`${liveWay?.name ?? duplexText(link.duplex)}. The interviewer hears you while talking, so you can cut in.`}>
              <input
                type="checkbox"
                checked={duplexReady && liveVoice}
                disabled={writing || !duplexReady}
                onChange={(e) => setLiveVoice(e.target.checked)}
              />
              {/* While a rented machine's duplex model is still loading, say so (user, 2026-12-12: it read "needs a rented GPU"). */}
              <span>Live voice{duplexReady || (link.duplex?.chosen && link.duplex.chosen !== 'none') ? `: ${liveWay?.name ?? duplexText(link.duplex)}` : ': off (needs a rented GPU or a Fish Audio key)'}</span>
            </label>
            <label className={`handsfree ${writing ? 'is-off' : ''}`} title={writing ? 'Not used while you write your answer' : 'Watches your eye contact, posture and hands. The video stays on this device.'}>
              <input type="checkbox" checked={face.status === 'on' || face.status === 'starting'} disabled={writing} onChange={(e) => (e.target.checked ? void face.enable() : face.disable())} />
              <span>Camera: eyes, posture, hands</span>
            </label>
            <CameraPick on={face.status === 'on'} restart={() => (face.disable(), void face.enable())} />
            {face.status === 'blocked' && <p className="muted small-text">The camera is blocked or in use by another app.</p>}
            {face.status === 'unsupported' && <p className="muted small-text">Camera tips are not available in this browser.</p>}
            <div className="actions">
              <button onClick={() => (follow?.asking ? void say(follow.asking) : ask())} disabled={phase !== 'ready'}>
                <Icon name="sound" />
                Hear the question
              </button>
              {browserVoice && (
                <button
                  className={advice?.id === question.id ? 'has-advice' : undefined}
                  onClick={() => void askAdvice()}
                  title={advice?.id === question.id ? 'Open the advice already written for this question' : 'How to answer this question, and a model answer written from your resume, job description, projects and notes'}
                >
                  <Icon name="spark" />
                  Advice
                </button>
              )}
            </div>
            {question.reported && (
              <p className="muted small-text">Reported by candidates: {question.reported.split(' | ')[0]}{/https?:/.test(question.reported) && <> (<a href={question.reported.split(' | ').at(-1)} target="_blank" rel="noopener noreferrer">source</a>)</>}</p>
            )}
            {question.tip && (
              <p className="tip">
                <Icon name="spark" />
                <span>
                  <strong>Tip:</strong> {question.tip}
                </span>
              </p>
            )}
            <p className="muted small-text">
              Aim for {lo}-{hi} seconds.{browserVoice && link.hasFace && !moving ? ' For a moving face and its own voice, press "Connect companion" at the top.' : ''}{roomNote ? ` ${roomNote}` : ''}
            </p>
                <button className="link to-main" onClick={() => goTo(0)}>
                <Icon name="back" />
                <span>Back to the question</span>
              </button>
        </section>
        )}
      </div>

      {phase === 'feedback' && result && (
        <section className={`panel feedback ${result.passed ? 'passed' : ''}`} aria-live="polite">
          {/* The interviewer's face is not on this screen, so her words are subtitled here, with the same switch. */}
          <div className="feedback-cc">
            {ccToggle}
            {subtitlesOn && subtitle && <p className="cc-line" role="status" aria-live="off">{subtitle}</p>}
          </div>
          <div className="verdict">
            <div
              className={`average ${result.passed ? 'pass' : ''}`}
              style={
                {
                  '--pct': Math.max(0, Math.min(100, (result.average / 5) * 100)),
                  '--mark': `${(result.pass_average / 5) * 360}deg`,
                } as CSSProperties
              }
            >
              <svg className="ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                <circle className="ring-track" cx="50" cy="50" r="44" />
                <circle className="ring-fill" cx="50" cy="50" r="44" pathLength="100" />
                <line className="ring-mark" x1="50" y1="-1" x2="50" y2="13" />
              </svg>
              <span className="average-num">
                <strong>{result.average.toFixed(1)}</strong>
                <span>of 5</span>
              </span>
              {result.passed && (
                <span className="sparkles" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <i key={n} style={{ '--i': n } as CSSProperties} />
                  ))}
                </span>
              )}
            </div>
            <div className="verdict-text">
              {/* The question the scores are for (user, 2026-12-14), cut to two lines; the whole of it on hover. */}
              <p className="verdict-question" title={question.text}>
                {question.text}
              </p>
              {result.passed && (
                <span className="badge pass">
                  <Icon name="check" />
                  Passed
                </span>
              )}
              <h3>{result.passed ? 'That answer passes. Well done.' : `Attempt ${result.attempt}: getting there.`}</h3>
              <p className="muted">
                {result.passed
                  ? `You needed ${result.pass_average.toFixed(1)}.`
                  : `You need an average of ${result.pass_average.toFixed(1)} to pass this question.`}
                {history.length > 1 && <> Your attempts so far: {history.map((h) => h.toFixed(1)).join(', then ')}.</>}
              </p>
            </div>
          </div>
          <Panes
            label="Parts of the feedback"
            items={[
              { id: 'scores', label: 'Scores', node: (<>
          <ScoreBoard scores={result.scores} average={result.average} pass={result.pass_average} passed={result.passed} history={history} />
          {result.coached_by && (
            <p className="scored-by" title={result.coached_by === 'llama' && result.fallback_reason ? `Fallback reason: ${result.fallback_reason}` : undefined}>
              Scored <WriterPill by={result.coached_by === 'companion' ? result.writer || 'Writer not recorded' : 'llama'} />
            </p>
          )}
              </>) },
              ...(follow && follow.turns.length
                ? [
                    {
                      id: 'followups',
                      label: 'Follow-ups',
                      node: (
                        <div className="followups">
                          {follow.turns.map((t, i) => (
                            <div key={i} className="followup">
                              <p className="eyebrow">Follow-up {i + 1}{t.score ? `: ${t.score}/5` : ''}</p>
                              <p className="followup-q">{t.q}</p>
                              <p className="followup-a">{t.a || '(no answer)'}</p>
                              {t.note && <p className={`followup-note tone-${(t.score ?? 0) >= 4 ? 'good' : 'improve'}`}>{t.note}</p>}
                            </div>
                          ))}
                          <p className="muted small-text">
                            Asked by {replyWriter(follow)}. Kept with this answer.
                          </p>
                        </div>
                      ),
                    },
                  ]
                : []),
              { id: 'advice', label: 'Advice', node: (<>
          <KeepChange strengths={result.strengths} improvements={result.improvements} passed={result.passed} example={result.example} />
              </>) },
              (!result.written || result.presence_notes.length > 0) && { id: 'delivery', label: result.written ? 'On camera' : 'Delivery', node: (<>
          <div className="columns">
            {!result.written && (
            <div className="fb-block fb-sounded">
              <DeliveryGauges delivery={withLiveFillers(result.delivery, answerHeard)} target={question.target_seconds} />
              <AnswerTrackers delivery={withLiveFillers(result.delivery, answerHeard)} face={answerFace} />
              <details className="fb-words">
                <summary>In words</summary>
                <Toned items={soundedItems(result.delivery)} />
              </details>
            </div>
            )}
            {result.presence_notes.length > 0 && (
              <div className="fb-block">
                <h4>
                  <Icon name="camera" />
                  On camera
                </h4>
                <Toned items={result.presence_notes.map((text) => ({ text, tone: cameraTone(text) }))} />
              </div>
            )}
          </div>
              </>) },
              { id: 'heard', label: 'Heard', node: <p className="transcript">{result.transcript}</p> },
            ]}
          />
          <div className="feedback-actions">
            {!result.passed && result.attempt < result.max_attempts && (
              <button className="primary big" onClick={tryAgain}>
                <Icon name="retry" />
                Try again
              </button>
            )}
            {hasNext && (
              <button className={`next-question ${result.passed ? 'primary big' : ''}`} onClick={onNext}>
                Next question
                <Icon name="next" />
              </button>
            )}
            {!result.passed && result.attempt >= result.max_attempts && (
              <button onClick={tryAgain}>One more try</button>
            )}
          </div>
        </section>
      )}
    </div>
  )
}

/**
 * Which camera, when there is more than one (user, 2026-12-13: NVIDIA Broadcast's eye contact is a camera of its own,
 * "Camera (NVIDIA Broadcast)", and the page took the plain webcam). Kept on this device; the camera restarts on a change.
 */
function CameraPick({ on, restart }: { on: boolean; restart: () => void }) {
  const [cams, setCams] = useState<{ id: string; label: string }[]>([])
  const [pick, setPick] = useState(chosenCamera)
  useEffect(() => {
    const read = () => void listCameras().then(setCams)
    read()
    navigator.mediaDevices?.addEventListener?.('devicechange', read)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', read)
  }, [on]) // names appear once the camera is allowed
  if (cams.length < 2) return null
  return (
    <label className="handsfree camera-pick" title="Effects such as NVIDIA Broadcast's eye contact come as a camera of their own. With one, the eye check sees the corrected eyes.">
      <span>Camera</span>
      <select
        value={cams.some((c) => c.id === pick) ? pick : ''}
        onChange={(e) => {
          setChosenCamera(e.target.value)
          setPick(e.target.value)
          if (on) restart()
        }}
      >
        <option value="">Default</option>
        {cams.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  )
}

