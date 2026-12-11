// Kokoro in the browser, off the page's own thread: her voice (emma) when no companion is connected.
// The model (about 90 MB) is fetched once from Hugging Face and kept by the browser; the words never leave the device.
import { KokoroTTS } from 'kokoro-js'

type In = { type: 'load'; device: 'wasm' | 'webgpu' } | { type: 'say'; id: number; n: number; text: string } | { type: 'cancel'; id: number }

let tts: KokoroTTS | null = null
let current = 0
let line: Promise<void> = Promise.resolve()

self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data
  if (m.type === 'load') {
    KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: m.device === 'webgpu' ? 'fp32' : 'q8', device: m.device })
      // One short line made before saying ready: the first run sets the model up and is several times slower than the
      // rest, and on a phone it alone used to miss the first-sound limit (user, 2026-12-12).
      .then(async (made) => {
        tts = made
        await made.generate('Hello.', { voice: 'bf_emma' }).catch(() => null)
        self.postMessage({ type: 'ready' })
      })
      .catch((err: unknown) => self.postMessage({ type: 'failed', why: err instanceof Error ? err.message.slice(0, 200) : 'could not load' }))
    return
  }
  current = m.id
  if (m.type !== 'say') return
  line = line.then(async () => {
    if (m.id !== current || !tts) return // cut off before its turn came
    try {
      const began = performance.now()
      const out = await tts.generate(m.text, { voice: 'bf_emma' })
      const audio = out.audio as Float32Array
      self.postMessage({ type: 'audio', id: m.id, n: m.n, rate: out.sampling_rate, audio, ms: performance.now() - began }, { transfer: [audio.buffer] })
    } catch (err) {
      self.postMessage({ type: 'error', id: m.id, why: err instanceof Error ? err.message.slice(0, 200) : 'could not speak' })
    }
  })
}
