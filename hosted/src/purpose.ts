// What a rented machine's card is for (user, 2026-12-13) and which jobs it may then do. No imports, so the hosted tests
// load it directly. companion.ts routes by `fits`; machinepurpose.ts changes it; splatxfer.ts decides who may move a project.

export type Purpose = { purpose: 'interview' | 'studio'; face: boolean; duplex: boolean }
export type Job = 'face' | 'write' | 'hear' | 'splat'

/** A rental's details (or a wish) made safe: interview with the face and live voice on, unless said otherwise. */
export const purposeOf = (details: { purpose?: unknown }): Purpose => {
  const p = (details.purpose ?? {}) as Partial<Purpose>
  return { purpose: p.purpose === 'studio' ? 'studio' : 'interview', face: p.face !== false, duplex: p.duplex !== false }
}

/** Whether a companion may do a job now: a rented machine gives a face only while it is for interviews with the face on,
 *  its live voice only with that on, hears only while it is for interviews, trains splats only for Studio, never writes. */
export const fits = (c: { rented: boolean; purpose?: Purpose }, job: Job | 'duplex'): boolean => {
  if (!c.rented) return job !== 'duplex'
  const p = c.purpose ?? { purpose: 'interview', face: true, duplex: true }
  if (job === 'write') return false
  if (job === 'splat') return p.purpose === 'studio'
  if (job === 'face') return p.purpose === 'interview' && p.face
  if (job === 'duplex') return p.purpose === 'interview' && p.duplex
  return p.purpose === 'interview'
}

/**
 * Splat project transfers (splatxfer.ts): what one side may do. `way`: send (PC to machine) or fetch (machine to PC);
 * `machine`: the rented machine asks (else the PC). Returns null when allowed, else why not.
 */
export type XferOp = 'progress' | 'failed' | 'sent' | 'received' | 'upload' | 'download'
export function xferRefusal(way: 'send' | 'fetch', machine: boolean, op: XferOp): string | null {
  const sends = machine ? way === 'fetch' : way === 'send'
  if (op === 'progress' || op === 'failed') return null
  if (op === 'sent' || op === 'upload') return sends ? null : 'Only the sending side uploads.'
  return sends ? 'Only the receiving side downloads.' : null
}
