// The interviewer's voice on the hosted address when no face is connected, in the order chosen in Companion settings
// (voices.ts): the companion's own voice when it has one (companionVoice.ts), Kokoro (emma) made in this browser where it
// is loaded and fast enough (kokoroVoice.ts), and the visitor's own device, which costs nothing and works on phones.
// On the PC the voice comes from the backend with the animated face instead (practiceApi.say).

import { browserVoiceReady, loadBrowserVoice, sayInBrowser, stopBrowserVoice } from './kokoroVoice'
import { companionSpeaks, sayOnCompanion, stopCompanionVoice } from './companionVoice'
import { lineVoices } from '../voices'
import { playback } from '../phoneAudio'

const PREFERRED = [/Sonia/i, /Libby/i, /Google UK English Female/i, /Serena/i, /Kate/i, /Martha/i, /Stephanie/i, /Female/i]
// Natural voices most iPhones and Macs have without a download: better than the first in the list.
const PLAIN = [/Daniel/i, /Samantha/i, /Karen/i, /Moira/i, /Tessa/i, /Arthur/i]
// Apple's novelty and Eloquence voices (user, 2026-12-12: "I only hear a robotic voice" on an iPhone): never chosen.
const ROBOTIC = /\b(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley|Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Junior|Ralph|Kathy|Fred)\b/i

// An iPhone names a downloaded voice plainly ("Karen") and says Premium or Enhanced only in its address
// (com.apple.voice.premium.en-AU.Karen; user, 2026-12-12: Karen Premium was passed over for a compact Daniel).
const quality = (v: SpeechSynthesisVoice) => (/premium/i.test(v.voiceURI + v.name) ? 'Premium' : /enhanced|neural|natural/i.test(v.voiceURI + v.name) ? 'Enhanced' : '')
const CHOSEN = 'ms.devicevoice' // the voice picked in Companion settings (its voiceURI); unset = chosen here

/** The device's English voices, the better ones first, for the picker in Companion settings. */
export function deviceVoices(): { uri: string; label: string }[] {
  if (!canSpeak()) return []
  const rank = (v: SpeechSynthesisVoice) => (quality(v) === 'Premium' ? 0 : quality(v) ? 1 : 2)
  return speechSynthesis
    .getVoices()
    .filter((v) => v.lang.toLowerCase().startsWith('en') && !ROBOTIC.test(v.name))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .map((v) => ({ uri: v.voiceURI, label: `${v.name} (${v.lang.replace('_', '-')})${quality(v) ? `, ${quality(v)}` : ''}` }))
}
export const chosenDeviceVoice = () => localStorage.getItem(CHOSEN) ?? ''
export const setDeviceVoice = (uri: string) => (uri ? localStorage.setItem(CHOSEN, uri) : localStorage.removeItem(CHOSEN))

function pickVoice(): SpeechSynthesisVoice | undefined {
  const all = speechSynthesis.getVoices()
  const mine = all.find((v) => v.voiceURI === chosenDeviceVoice())
  if (mine) return mine
  const voices = all.filter((v) => v.lang.toLowerCase().startsWith('en') && !ROBOTIC.test(v.name))
  const british = voices.filter((v) => /en[-_]gb/i.test(v.lang))
  // A downloaded Premium voice beats an Enhanced one, which beats every compact one, whatever its accent.
  const better = [...voices.filter((v) => quality(v) === 'Premium'), ...voices.filter((v) => quality(v) === 'Enhanced')]
  const named = (pools: SpeechSynthesisVoice[][]) => {
    for (const pool of pools)
      for (const want of [...PREFERRED, ...PLAIN]) {
        const hit = pool.find((v) => want.test(v.name))
        if (hit) return hit
      }
  }
  // Any downloaded voice before a compact one, even one not named in the lists above.
  return named([better.filter((v) => british.includes(v)), better]) ?? better[0] ?? named([british, voices]) ?? british[0] ?? voices[0]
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
  // In the order chosen in Companion settings (voices.ts; user, 2026-12-13); the first that can speak now does.
  const order = lineVoices()
  for (const k of order) {
    if (k === 'companion' && companionSpeaks()) {
      const left = await sayOnCompanion(text)
      if (left === '') return
      if (left !== null) text = left // it stopped answering part way: the rest another way
    } else if (k === 'browser') {
      if (browserVoiceReady()) {
        if (canSpeak()) speechSynthesis.cancel()
        if (await sayInBrowser(text)) return
      } else loadBrowserVoice() // fetched in the background; another voice speaks until it is ready
    } else if (k === 'system') return deviceSpeak(text)
  }
  // Every voice switched off or unable: the device's own speech still says it, so a question is never silent.
  return deviceSpeak(text)
}

/** One line in the device's own speech, whatever the order (the Hear it button in Companion settings). */
export const sayOnDevice = (text: string) => deviceSpeak(text)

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
