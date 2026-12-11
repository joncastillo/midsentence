// The interviewer's voice on the hosted address when no face is connected: the companion's own voice when it has one
// (companionVoice.ts), else Kokoro (emma) made in this browser where it
// is loaded and fast enough (kokoroVoice.ts), else the visitor's own device speaks, which costs nothing and works on phones.
// On the PC the voice comes from the backend with the animated face instead (practiceApi.say).

import { browserVoiceReady, loadBrowserVoice, sayInBrowser, stopBrowserVoice } from './kokoroVoice'
import { companionSpeaks, sayOnCompanion, stopCompanionVoice } from './companionVoice'
import { playback } from '../phoneAudio'

const PREFERRED = [/Sonia/i, /Libby/i, /Google UK English Female/i, /Serena/i, /Kate/i, /Martha/i, /Stephanie/i, /Female/i]
// Natural voices most iPhones and Macs have without a download: better than the first in the list.
const PLAIN = [/Daniel/i, /Samantha/i, /Karen/i, /Moira/i, /Tessa/i, /Arthur/i]
// Apple's novelty and Eloquence voices (user, 2026-12-12: "I only hear a robotic voice" on an iPhone): never chosen.
const ROBOTIC = /\b(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley|Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Junior|Ralph|Kathy|Fred)\b/i

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en') && !ROBOTIC.test(v.name))
  const british = voices.filter((v) => /en[-_]gb/i.test(v.lang))
  // A downloaded Enhanced or Premium voice beats every compact one.
  const better = voices.filter((v) => /enhanced|premium|neural|natural/i.test(v.name))
  for (const pool of [better.filter((v) => british.includes(v)), better, british, voices])
    for (const want of [...PREFERRED, ...PLAIN]) {
      const hit = pool.find((v) => want.test(v.name))
      if (hit) return hit
    }
  return better[0] ?? british[0] ?? voices[0]
}

/** The device voice that would speak now, for the (i). */
export const systemVoiceName = () => (canSpeak() ? pickVoice()?.name ?? 'default' : 'none')

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window

export function stopSpeaking(): void {
  stopCompanionVoice()
  stopBrowserVoice()
  if (canSpeak()) speechSynthesis.cancel()
}

/**
 * Says the text aloud, replacing anything being said; resolves when she has finished (or was cut off, or could not speak).
 * Phones allow speech only after a tap on the page.
 */
export async function speak(text: string): Promise<void> {
  if (!text.trim()) return
  // The companion's own voice first (a cloned Kokoro voice on that computer), when it is connected without a face.
  if (companionSpeaks()) {
    const left = await sayOnCompanion(text)
    if (left === '') return
    if (left !== null) text = left // it stopped answering part way: the rest another way
  }
  if (browserVoiceReady()) {
    if (canSpeak()) speechSynthesis.cancel()
    if (await sayInBrowser(text)) return
  } else loadBrowserVoice() // fetched in the background; the device speaks until it is ready
  return deviceSpeak(text)
}

function deviceSpeak(text: string): Promise<void> {
  if (!canSpeak()) return Promise.resolve()
  return new Promise((resolve) => {
    let done = false
    let giveUp = 0
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(giveUp)
      resolve()
    }
    const attempt = (voice: SpeechSynthesisVoice | undefined, last: boolean) => {
      speechSynthesis.cancel()
      speechSynthesis.resume() // Chrome can be left paused by an earlier long sentence, and then says nothing at all
      const say = new SpeechSynthesisUtterance(text)
      if (voice) say.voice = voice
      say.lang = voice?.lang ?? 'en-GB'
      say.rate = 1
      let started = false
      say.onstart = () => (started = true)
      say.onend = finish
      say.onerror = () => (last || started ? finish() : attempt(undefined, true))
      // A voice that is fetched from the network (Chrome's "Google" voices) can fail without a word or an error: if she
      // has not begun within two seconds, say it with the device's own default voice instead.
      if (!last) setTimeout(() => !started && !done && attempt(undefined, true), 2000)
      // Some phones never report the end: give up waiting after a generous estimate of how long the sentence takes.
      clearTimeout(giveUp)
      giveUp = window.setTimeout(finish, 4500 + text.length * 90)
      playback() // an iPhone may still be on the earpiece from the microphone
      speechSynthesis.speak(say)
    }
    attempt(pickVoice(), false)
  })
}

// Some browsers fill the voice list late; asking once early makes the first question use the right voice.
if (canSpeak()) speechSynthesis.getVoices()
