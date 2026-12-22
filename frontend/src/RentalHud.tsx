import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Modal } from './Modal'
import { findCompanion } from './interview/companion'
import { api, clock, hasRentPass, unlockRent, usd, type AppConfig, type Offer, type OffersResponse, type Orphan, type RentalStatus, type SophonStatus } from './api'
import { Icon } from './Icons'
import { VastScreen } from './vast/VastScreen'
import { rentOrNext, type RentTry } from './vast/rentNext'
import { bestOffer, describeFilter, FilterBar, rememberChoices, useOfferFilter } from './vast/offerFilter'

const PHASE_LABEL: Record<string, string> = {
  creating: 'Creating instance',
  waiting: 'Starting up',
  speedtest: 'Speed test',
  ready: 'Ready',
  destroying: 'Shutting down',
}

export function RentalHud({ status, onStatus }: { status: RentalStatus | null; onStatus: (s: RentalStatus) => void }) {
  const r = status?.rental
  if (!status || !r) return null
  const idle = r.idle_remaining_s
  const act = (p: Promise<RentalStatus>) => void p.then(onStatus).catch(() => {})
  return (
    <>
      <aside className="hud" aria-label="Rental status">
        <div>
          <span className="k">Instance</span>
          <span className="v">{PHASE_LABEL[status.phase] ?? status.phase}</span>
        </div>
        <div>
          <span className="k">Elapsed</span>
          <span className="v">{clock(r.elapsed_s)}</span>
        </div>
        <div>
          <span className="k">Cost so far</span>
          <span className="v" title={`compute ${usd(r.cost.compute, 4)} | download ${usd(r.cost.download, 4)} | storage ${usd(r.cost.storage, 4)}`}>
            {usd(r.cost.total, 3)}
          </span>
        </div>
        <div>
          <span className="k">Rate</span>
          <span className="v">{usd(r.projected_hour_usd, 2)}/h</span>
        </div>
        <div>
          <span className="k">Budget left</span>
          <span className={`v ${r.budget_remaining_usd < r.budget_cap_usd * 0.2 ? 'warn' : ''}`}>{usd(r.budget_remaining_usd)}</span>
        </div>
        <div>
          <span className="k">GPU</span>
          <span className="v">{r.gpu ? `${Math.round(r.gpu.util_pct)}% | ${(r.gpu.vram_used_mb / 1024).toFixed(1)}/${Math.round(r.gpu.vram_total_mb / 1024)} GB` : '-'}</span>
        </div>
        <div>
          <span className="k">Download</span>
          <span className="v">
            {r.speed?.median_mbps != null ? `${Math.round(r.speed.median_mbps)} Mb/s` : r.speed?.live_mbps != null ? `${Math.round(r.speed.live_mbps)} Mb/s (${(r.speed.t ?? 0) + 1}/${r.speed.of}s)` : '-'}
          </span>
        </div>
        <div>
          <span className="k">Audio latency</span>
          <span className="v">-</span>
        </div>
        <button onClick={() => window.confirm('Destroy the rented GPU now? Billing stops, and nothing on it is kept.') && act(api.shutdown('destroy'))} title="Destroy the instance now; billing stops">
          Shut down
        </button>
      </aside>
      {idle != null && idle <= 120 && r.idle_action !== 'keep' && (
        <div className="idle-banner" role="alert">
          <span>
            No activity. The instance will be {r.idle_action === 'stop' ? 'stopped' : 'destroyed'} in <b>{clock(idle)}</b>.
            {r.idle_action === 'stop' && ' Storage keeps billing while stopped, and a stopped instance may not restart if its GPU is rented to someone else.'}
          </span>
          <button className="primary" onClick={() => act(api.keepalive())}>
            Keep alive
          </button>
          <button onClick={() => act(api.shutdown(r.idle_action === 'stop' ? 'stop' : 'destroy'))}>Shut down now</button>
        </div>
      )}
    </>
  )
}

/** On startup: instances this app created earlier that are still running on Vast. */
export function OrphanCheck({ activeId }: { activeId: number | null }) {
  const [orphans, setOrphans] = useState<Orphan[]>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api.orphans().then(setOrphans).catch(() => {})
  }, [])
  const list = orphans.filter((o) => o.id !== activeId)
  if (list.length === 0) return null
  return (
    <Modal open labelledBy="orphan-title">
      <div className="panel">
        <h2 id="orphan-title">Instances left running</h2>
        <p>These Vast instances were created by MidSentence and are not part of an active session. They may still be billing.</p>
        {error && <p className="error">{error}</p>}
        <div className="table-wrap">
        <table className="compact">
          <tbody>
            {list.map((o) => (
              <tr key={o.id}>
                <td>{o.label}</td>
                <td>{o.gpu_name}</td>
                <td>{o.actual_status}</td>
                <td>{usd(o.dph_total, 3)}/h</td>
                <td>
                  <button
                    className="primary"
                    onClick={() =>
                      api
                        .destroyOrphan(o.id)
                        .then(() => setOrphans((cur) => cur.filter((x) => x.id !== o.id)))
                        .catch((e: Error) => setError(e.message))
                    }
                  >
                    Destroy
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <div className="actions">
          <button onClick={() => setOrphans([])}>Leave them running</button>
        </div>
      </div>
    </Modal>
  )
}

/** One rented GPU, as the header box shows it. Both the PC and the hosted address fill this in. */
type Rented = {
  startedAt: number // epoch seconds
  dph: number // total per hour: GPU and host
  costUsd: number | null // known cost so far (PC counts data too); null = work it out from the timer
  budgetUsd: number
  gpu: string
  location: string
  pricing: string // 'interruptible' | 'on demand'
  downloadUsdGb: number | null
  uploadUsdGb: number | null
  downloadMbps?: number | null // measured while the model downloads
  activity: string // 'downloading models', 'loading the model', 'idle', 'in conversation'...
  percent: number | null
  detail?: string | null // what the machine is doing right now, job by job (user, 2026-12-12)
  idleDestroyInS: number | null
  keep?: boolean // Keep pressed: the idle rule is off, the budget cap still destroys
}

const perGb = (v: number | null) => (v === null ? 'unknown' : v === 0 ? 'free' : `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}/GB`)
const BUSY = new Set(['idle', 'in conversation', 'ready', 'in training', 'making cut-outs'])

/**
 * The box beside the signed-in name whenever a GPU is rented, so a running bill is never out of sight.
 * Always visible: state dot, timer, Destroy. Hover, focus or tap shows the rest.
 */
function RentalBox({ r, onDestroy, onKeep, onUse }: {
  r: Rented; onDestroy: (() => Promise<unknown>) | null; onKeep?: ((keep: boolean) => Promise<unknown>) | null
  /** Set when this member rented it but this device is not using it: take it back (asks first if someone else is on it). */
  onUse?: { inUse: boolean; go: () => Promise<unknown> } | null
}) {
  const [, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false) // a tap shows the details: a phone has no hover, and focus on a tap is unreliable there
  const boxRef = useRef<HTMLDivElement>(null)
  // A tap anywhere outside the box closes it (user, 2026-12-12: on an iPhone the GPU panel could not be closed; the same
  // fix as the companion box). Focus is dropped too, since a focused box would keep the panel up.
  const close = () => {
    setOpen(false)
    if (boxRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
  }
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) close()
    }
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) document.addEventListener(type, away, { passive: true })
    return () => {
      for (const type of ['pointerdown', 'touchstart', 'mousedown']) document.removeEventListener(type, away)
    }
  }, [open])
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const seconds = Math.max(0, Math.floor(Date.now() / 1000 - r.startedAt))
  const timer = `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  const cost = r.costUsd ?? (seconds / 3600) * r.dph
  const working = !BUSY.has(r.activity) && !r.activity.startsWith('splat work')
  const using = r.activity === 'in conversation' || r.activity === 'in training' || r.activity === 'making cut-outs' || r.activity.startsWith('splat work')
  const tone = using ? 'live' : r.activity === 'not answering' ? 'bad' : working ? 'working' : 'idle'
  const destroy = () => {
    if (!onDestroy) return
    if (!window.confirm('Destroy the rented GPU now?\n\nBilling stops at once, and nothing on the machine is kept. Renting again means setting it all up again: about 20 to 30 minutes of downloading and loading, which are billed.')) return
    setBusy(true)
    setError(null)
    onDestroy()
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }
  // Ten minutes before it destroys itself the whole box turns red.
  const ending = r.idleDestroyInS !== null && !working && !using && r.idleDestroyInS <= 600
  const state = r.activity + (r.percent !== null ? ` ${Math.round(r.percent)}%` : '')
  return (
    <div
      ref={boxRef}
      className={'rental-box' + (ending ? ' ending' : '') + (open ? ' open' : '')}
      onClick={(e) => (e.target as HTMLElement).closest('button') || (open ? close() : setOpen(true))}
      onKeyDown={(e) => e.key === 'Escape' && close()}
      tabIndex={0}
      role="group" aria-label={`Rented GPU: ${state}, ${timer}, $${cost.toFixed(2)} so far${ending ? ', about to be destroyed' : ''}`}>
      {ending && <span className="rental-ending">off in {Math.max(1, Math.ceil(r.idleDestroyInS! / 60))} min</span>}
      {/* Looks like the GPU's pill once ready (user, 2026-12-13): a cloud while it sets up, and a round red bin. */}
      <span className={`chip-kind ${tone === 'bad' ? 'off' : 'working'}`} aria-hidden="true">
        <Icon name="cloud" />
      </span>
      <span className="rental-timer">{timer}</span>
      <div className="rental-pop" role="tooltip">
        <button type="button" className="link rental-close" onClick={(e) => (e.stopPropagation(), close())}>
          Close
        </button>
        <div className="rental-state">
          <span className={`rental-dot ${tone}`} aria-hidden="true" />
          <strong>{state}</strong>
          <span className={`rental-chip ${r.pricing === 'interruptible' ? 'warn' : ''}`}>{r.pricing}</span>
        </div>
        {r.percent !== null && (
          <div className="rental-bar" aria-hidden="true">
            <i style={{ width: `${Math.max(2, Math.min(100, r.percent))}%` }} />
          </div>
        )}
        {r.detail && (
          <ul className="rental-jobs" aria-label="Running now">
            {r.detail.split('; ').map((j) => (
              <li key={j}>{j}</li>
            ))}
          </ul>
        )}
        <dl>
          <dt>GPU</dt>
          <dd>{r.gpu || 'unknown'}</dd>
          <dt>Where</dt>
          <dd>{r.location || 'unknown'}</dd>
          <dt>Price</dt>
          <dd>${r.dph.toFixed(3)}/h total</dd>
          <dt>Data</dt>
          <dd>
            down {perGb(r.downloadUsdGb)} | up {perGb(r.uploadUsdGb)}
          </dd>
          {r.downloadMbps ? (
            <>
              <dt>Speed</dt>
              <dd>{Math.round(r.downloadMbps)} Mb/s measured</dd>
            </>
          ) : null}
          <dt>So far</dt>
          <dd>
            ${cost.toFixed(2)} of ${r.budgetUsd.toFixed(0)} cap
          </dd>
        </dl>
        <div className="rental-bar budget" aria-hidden="true">
          <i style={{ width: `${Math.max(1, Math.min(100, (cost / r.budgetUsd) * 100))}%` }} />
        </div>
        {r.keep ? (
          <p className="muted">Kept on: idle time does not destroy it. It is destroyed at the ${r.budgetUsd.toFixed(0)} cap, or when you press Destroy.</p>
        ) : (
          r.idleDestroyInS !== null && !working && (
            <p className="muted">{using ? (r.activity === 'in conversation' ? 'Stays on while you talk.' : 'Stays on while splat work runs.') : `Destroyed by itself in ${Math.ceil(r.idleDestroyInS / 60)} min if nobody talks to it.`}</p>
          )
        )}
        {onUse && (
          <>
            <p className="muted">{onUse.inUse ? 'Someone else is using it now.' : 'Nobody is using it now.'}</p>
            <button
              className="rental-keep"
              disabled={busy}
              onClick={() => {
                setBusy(true)
                setError(null)
                onUse.go()
                  .catch((e: Error) => setError(e.message))
                  .finally(() => setBusy(false))
              }}
            >
              Use it on this device
            </button>
          </>
        )}
        {onKeep && (
          <button
            className={`rental-keep ${r.keep ? 'is-on' : ''}`}
            aria-pressed={!!r.keep}
            disabled={busy}
            title={r.keep ? 'Let the idle rule destroy it again (15 minutes from now if nobody talks to it)' : `Do not destroy it when idle. Billing goes on ($${r.dph.toFixed(2)}/h) until the $${r.budgetUsd.toFixed(0)} cap or Destroy.`}
            onClick={() => {
              setBusy(true)
              setError(null)
              onKeep(!r.keep)
                .catch((e: Error) => setError(e.message))
                .finally(() => setBusy(false))
            }}
          >
            {r.keep ? 'Let it switch off when idle' : 'Keep it running'}
          </button>
        )}
        {/* Destroy is here, not on the pill (user, 2026-12-13: a tap meant for the pill could land on it). */}
        {onDestroy && (
          <button className="chip-act danger rental-destroy-in" disabled={busy} onClick={destroy} title="Billing stops and the machine is gone for good">
            <Icon name="trash" /> Destroy
          </button>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  )
}

type HostedRental = {
  started_at: number; dph: number; cost_usd: number; budget_usd: number; idle_destroy_in_s: number | null; keep?: boolean
  gpu?: string; location?: string; pricing?: string; download_usd_gb?: number | null; upload_usd_gb?: number | null; download_mbps?: number | null
}
type Failure = { reason: string; at: number; gpu: string; location: string }
/** One machine rented from the site (several may run at once; user, 2026-12-12). */
export type PoolMachine = {
  id: number; running: boolean; activity: string; rental: HostedRental | null; size: string | null
  mine: boolean; held_by_me: boolean; in_use: boolean; can_destroy: boolean; site_key: boolean
  private?: boolean // rented with that member's own Vast key: only they see and use it (the administrator sees it too)
}
type HostedStatus = SophonStatus & {
  activity?: string; percent?: number | null; detail?: string | null; rental: HostedRental | null; can_destroy?: boolean; holds_rental?: boolean; last_failure?: Failure | null
  machines?: PoolMachine[]; site_machines?: number; max_site_machines?: number
}

// Every rented machine, for choosing one to use (the Rent dialog, and Connect when this device has no companion of its own).
let poolNow: { machines: PoolMachine[]; site: number; max: number } = { machines: [], site: 0, max: 3 }
const poolSeen = new Set<() => void>()
const setPool = (p: typeof poolNow) => ((poolNow = p), poolSeen.forEach((f) => f()))
export const useRentalPool = () => useSyncExternalStore((f) => (poolSeen.add(f), () => void poolSeen.delete(f)), () => poolNow)
export const rentalPool = () => poolNow
let pollRentals = () => {}

const SIZES: Record<string, string> = { none: 'no duplex', small: 'small duplex', mid: 'medium duplex', large: 'full duplex' }
export const machineName = (m: PoolMachine) => [m.rental?.gpu || 'GPU server', m.rental?.location, m.size ? SIZES[m.size] ?? m.size : ''].filter(Boolean).join(', ')

/**
 * Moves this device onto a rented machine: the one named, else a free one. When someone else is using it, asks first
 * (user, 2026-12-12: "someone is already using this companion, shall we evict them?"). True when this device now holds it.
 */
export async function takeRentedMachine(id?: number): Promise<boolean> {
  let got = await api.useRental(id)
  if ('in_use' in got) {
    if (!window.confirm('Someone is already using this companion. Evict them and use it here?')) return false
    got = await api.useRental(got.id, true)
    if ('in_use' in got) return false
  }
  pollRentals()
  return true
}

// What is rented, for the companion's switch: her voice and face come from one place at a time. While a machine is rented
// the companion is that machine (once it is ready), never the PC as well.
export type RentedState = 'none' | 'setting-up' | 'ready'
let rentedNow: RentedState = 'none'
const rentedSeen = new Set<() => void>()
const setRented = (v: RentedState) => {
  if (v === rentedNow) return
  rentedNow = v
  rentedSeen.forEach((f) => f())
}
export const useRented = () =>
  useSyncExternalStore(
    (f) => (rentedSeen.add(f), () => void rentedSeen.delete(f)),
    () => rentedNow,
  )

const NOTHING_RENTED: RentalStatus = { phase: 'idle', message: '', dry_run: false, attempts: [], logs: [], rental: null }

/** Header box on the hosted address: asks the site what is rented. */
export function HostedRentalBox({ canDestroy }: { canDestroy: boolean }) {
  const [status, setStatus] = useState<HostedStatus | null>(null)
  const poll = useRef(() => {})
  useEffect(() => {
    let alive = true
    poll.current = () => void (api.sophonStatus() as Promise<HostedStatus>).then((s) => alive && setStatus(s)).catch(() => {})
    pollRentals = () => poll.current()
    poll.current()
    const t = setInterval(() => poll.current(), 10000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  const x = status?.rental
  const ready = !!x && !!status?.running && status.kind === 'companion'
  // Only the device that holds the rented machine treats it as its companion; everyone else keeps their own.
  const mine = status?.holds_rental ?? true
  useEffect(() => setRented(!x || !mine ? 'none' : ready ? 'ready' : 'setting-up'), [x, ready, mine])
  useEffect(() => setPool({ machines: status?.machines ?? [], site: status?.site_machines ?? 0, max: status?.max_site_machines ?? 3 }), [status])
  const mayDestroy = status?.can_destroy ?? canDestroy // the administrator, or whoever rented it
  const pool = status?.machines ?? []
  const shownId = pool.find((m) => m.held_by_me)?.id ?? pool.find((m) => m.mine)?.id
  // Once the member's machine is ready, its timer, cost and Destroy are in its own pill in the header (CompanionBox; user,
  // 2026-12-12); this box shows it only while it sets up.
  // The Rent dialog is always there for the (+) panel, also beside a machine already rented; its dialog lists the others.
  const rent = status ? <RentButton gate limits={canDestroy} status={NOTHING_RENTED} failure={x ? null : status.last_failure ?? null} onStatus={() => setTimeout(poll.current, 1500)} /> : null
  if (x && mine && ready) return rent
  if (!x) return rent
  return (
    <>
    {rent}
    <RentalBox
      r={{
        startedAt: x.started_at, dph: x.dph, costUsd: null, budgetUsd: x.budget_usd, gpu: x.gpu ?? '', location: x.location ?? '',
        pricing: x.pricing ?? 'on demand', downloadUsdGb: x.download_usd_gb ?? null, uploadUsdGb: x.upload_usd_gb ?? null, downloadMbps: x.download_mbps ?? null,
        activity: status.activity ?? 'idle', percent: status.percent ?? null, detail: status.detail ?? null, idleDestroyInS: x.idle_destroy_in_s, keep: !!x.keep,
      }}
      onDestroy={mayDestroy ? () => api.sophonStop(shownId).then((s) => setStatus(s as HostedStatus)) : null}
      onKeep={mayDestroy ? (keep) => api.sophonKeep(keep, shownId).then((s) => setStatus(s as HostedStatus)) : null}
      onUse={!mine && shownId ? { inUse: !!pool.find((m) => m.id === shownId)?.in_use, go: () => takeRentedMachine(shownId).then((ok) => ok && findCompanion(8000)) } : null}
    />
    </>
  )
}

const PC_ACTIVITY: Record<string, string> = { creating: 'creating the machine', waiting: 'starting up', speedtest: 'speed test', ready: 'idle', destroying: 'shutting down' }

const LIMITS: { section: string; key: string; label: string; unit: string; step: number }[] = [
  { section: 'vast', key: 'max_dph_total', label: 'Most per hour', unit: '$/h', step: 0.05 },
  { section: 'vast', key: 'max_download_cost_gb', label: 'Most for downloads', unit: '$/GB', step: 0.001 },
  { section: 'vast', key: 'min_reliability', label: 'Least reliability', unit: '0-1', step: 0.01 },
  { section: 'lifecycle', key: 'budget_cap_usd', label: 'Most per rental', unit: '$', step: 1 },
  { section: 'lifecycle', key: 'idle_minutes', label: 'Destroy if idle for', unit: 'min', step: 5 },
]

/** The limits a rental must obey, editable in place. Saved to the same settings the Settings screen writes. */
function RentLimits({ onSaved }: { onSaved: () => void }) {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => void api.config().then(setConfig).catch(() => setNote('Could not read the settings.')), [])
  if (!config) return <p className="muted">{note ?? 'Loading the limits...'}</p>
  const save = () => {
    const patch: AppConfig = {}
    for (const l of LIMITS) {
      const v = draft[l.key]
      if (v === undefined) continue
      const n = Number(v)
      if (!(n > 0)) return setNote(`${l.label}: enter a number above zero.`)
      ;(patch[l.section] ??= {})[l.key] = n
    }
    api
      .patchConfig(patch)
      .then((c) => (setConfig(c), setDraft({}), setNote('Saved.'), onSaved()))
      .catch((e: Error) => setNote(e.message))
  }
  const choose = (patch: AppConfig) =>
    void api
      .patchConfig(patch)
      .then((c) => (setConfig(c), setNote('Saved.'), onSaved()))
      .catch((e: Error) => setNote(e.message))
  return (
    <div className="rent-limits">
      {LIMITS.map((l) => (
        <label key={l.key}>
          <span>{l.label}</span>
          <span className="rent-limit-input">
            <input type="number" min={0} step={l.step} inputMode="decimal" value={draft[l.key] ?? String(config[l.section]?.[l.key] ?? '')} onChange={(e) => setDraft({ ...draft, [l.key]: e.target.value })} />
            <em>{l.unit}</em>
          </span>
        </label>
      ))}
      <label className="rent-check">
        <input type="checkbox" checked={config.vast?.verified_only !== false} onChange={(e) => choose({ vast: { verified_only: e.target.checked } })} />
        <span>Verified hosts only</span>
      </label>
      <button disabled={Object.keys(draft).length === 0} onClick={save}>
        Save limits
      </button>
      {note && <span className="muted" role="status">{note}</span>}
    </div>
  )
}

/**
 * The interviewer's full-duplex model, which also decides the card (user, 2026-12-12; the site maps it in `CARDS` in
 * hosted/src/rent.ts): None = RTX 4090, Compact = RTX 4090 with the Normal model squeezed in, Normal = RTX 5090, Max = RTX 6000 Ada, Ultra = RTX PRO 6000 Blackwell. Card names
 * are not shown in the simple view.
 */
const DUPLEX_SIZES: { value: string; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'compact', label: 'Compact' },
  { value: 'small', label: 'Normal' },
  { value: 'mid', label: 'Max' },
  { value: 'large', label: 'Ultra' },
]

/** The simple rent view: the model, then one button that finds the best machine within the limits; renting is a second press. */
function QuickRent({ size, onSize, busy, onStatus, onFound }: { size: string; onSize: (s: string) => void; busy: boolean; onStatus: (s: RentalStatus) => void; onFound: (data: OffersResponse, key: string | null) => void }) {
  const [found, setFound] = useState<Offer | null>(null)
  const [state, setState] = useState<'idle' | 'finding' | 'renting'>('idle')
  const [note, setNote] = useState<string | null>(null)
  const [filter, setFilter] = useOfferFilter()
  // The country and GPU lists come from the offers: fetched quietly when the dialog opens and when the size changes, so
  // the drop-downs are filled before the first search (they were empty until then).
  useEffect(() => {
    void api.offers(size).then((o) => rememberChoices(o.offers)).catch(() => {})
  }, [size])
  // `andRent`: the second button rents the best match at once (user, 2026-12-12); the limits are still checked by the site.
  const find = (andRent = false) => {
    setState('finding')
    setFound(null)
    setNote(null)
    api
      .offers(size)
      .then((o) => {
        rememberChoices(o.offers)
        const best = bestOffer(o.offers, filter)
        setFound(best)
        onFound(o, best?.key ?? null)
        const within = describeFilter(filter)
        if (!best) return void (setNote(`No server${within ? ` (${within})` : ''} fits the limits right now. Try again in a few minutes, change the filters, or look under Advanced settings.`), setState('idle'))
        if (andRent) return rent(best)
        setState('idle')
      })
      .catch((e: Error) => (setNote(e.message), setState('idle')))
  }
  // A machine taken meanwhile is replaced by the next best one, until Cancel (user, 2026-12-12).
  const job = useRef<RentTry | null>(null)
  const [trying, setTrying] = useState<string | null>(null)
  useEffect(() => () => void (job.current && (job.current.cancelled = true)), [])
  const rent = (offer: Offer | null = found) => {
    if (!offer) return
    const mine: RentTry = { cancelled: false }
    job.current = mine
    setState('renting')
    setNote(null)
    setTrying(null)
    rentOrNext(offer, size, true, mine, (o, n) => {
      setFound(o)
      setTrying(n > 1 ? `That machine was taken. Trying the next best: ${usd(o.rate, 2)} an hour, in ${o.geolocation || 'an unnamed place'} (try ${n}).` : null)
    }, filter)
      .then((s) => {
        if (job.current !== mine) return
        job.current = null
        setTrying(null)
        if (s) onStatus(s)
        else setState('idle')
      })
      .catch((e: Error) => {
        if (job.current !== mine) return
        job.current = null
        setTrying(null)
        setNote(e.message)
        setState('idle')
      })
  }
  const cancel = () => {
    if (job.current) job.current.cancelled = true
    job.current = null
    setTrying(null)
    setState('idle')
    setNote('Stopped. Nothing more will be rented.')
  }
  return (
    <div className="rent-quick">
      <label>
        <span>Interviewer duplex model</span>
        <select value={size} onChange={(e) => (onSize(e.target.value), setFound(null), setNote(null))}>
          {DUPLEX_SIZES.map((d) => (
            <option key={d.value} value={d.value}>{d.label}</option>
          ))}
        </select>
      </label>
      <p className="muted rent-quick-note">
        {size === 'none'
          ? 'The interviewer waits for you to finish and cannot be interrupted.'
          : size === 'compact'
          ? 'The Normal live voice on a smaller, cheaper card: one conversation at a time, and transcription runs on the processor, so scores take longer. Not yet tried on a rented machine.'
          : 'You and the interviewer can talk over each other, as in a real conversation.'}
      </p>
      <FilterBar filter={filter} disabled={busy || state !== 'idle'} onChange={(f) => (setFilter(f), setFound(null), setNote(null))} />
      <div className="rent-quick-buttons">
        <button disabled={busy || state !== 'idle'} onClick={() => find()}>
          {state === 'finding' && !found ? 'Finding...' : 'Automatically find best GPU server'}
        </button>
        <button className="primary" disabled={busy || state !== 'idle'} onClick={() => find(true)} title="Finds the best server within the limits and rents it at once. Setting up takes about 20 to 30 minutes, which are billed.">
          {state === 'renting' ? 'Renting...' : 'Find and rent the best server'}
        </button>
      </div>
      {found && (
        <div className="rent-quick-found" role="status">
          <span>
            Found one at <b>{usd(found.rate, 2)} an hour</b>, in {found.geolocation || 'an unnamed place'}. Setting up takes about 20 to 30 minutes, which are billed.
          </span>
          <button className="primary" disabled={busy || state !== 'idle'} onClick={() => rent()}>
            {state === 'renting' ? 'Renting...' : 'Rent it'}
          </button>
        </div>
      )}
      {state === 'renting' && (
        <div className="rent-quick-found" role="status">
          <span>{trying ?? 'Renting...'}</span>
          <button onClick={cancel} title="Stops looking for another machine. A machine already being created stays; destroy it from the header.">
            Cancel
          </button>
        </div>
      )}
      {note && <p className="error" role="alert">{note}</p>}
    </div>
  )
}

/** Shown in the header when nothing is rented: a button to rent, and a gear, both opening prices, limits and offers. */
/** On the site: whose Vast account pays. Your own API key, or the access code that allows the owner's key. */
function RentGate({ onOpen }: { onOpen: () => void }) {
  const [key, setKey] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = (e: FormEvent) => {
    e.preventDefault()
    const pass = key.trim() ? { key: key.trim() } : { code: code.trim() }
    setBusy(true)
    setError(null)
    unlockRent(pass)
      .then(onOpen)
      .catch((x: Error) => setError(x.message))
      .finally(() => setBusy(false))
  }
  return (
    <form className="rent-gate" onSubmit={go}>
      <p className="muted">A rented machine is paid for from a Vast.ai account. Enter one of these to see prices and rent. This browser remembers the access code; a Vast API key is kept only until you reload the page.</p>
      <label>
        <span>Your Vast API key</span>
        <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} disabled={!!code} />
      </label>
      <span className="rent-gate-or">or</span>
      <label>
        <span>Access code (uses the owner's Vast account)</span>
        <input type="password" autoComplete="current-password" name="rent-code" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} disabled={!!key} />
      </label>
      <button className="primary" disabled={busy || !(key.trim() || code.trim())}>
        {busy ? 'Checking...' : 'Continue'}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

/** The machines already rented (by anyone): use one instead of renting. Free ones first; one in use asks before evicting. */
function MachineList({ onUsed }: { onUsed: () => void }) {
  const pool = useRentalPool()
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!pool.machines.length) return null
  const use = async (m: PoolMachine) => {
    setBusy(m.id)
    setError(null)
    try {
      if (await takeRentedMachine(m.id)) {
        onUsed()
        await findCompanion(8000) // the header's companion box now finds it; Connect loads the face
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const sorted = [...pool.machines].sort((a, b) => Number(a.in_use) - Number(b.in_use) || Number(b.running) - Number(a.running))
  return (
    <section className="rent-pool">
      <h3>Rented machines</h3>
      <ul>
        {sorted.map((m) => (
          <li key={m.id}>
            <span className="rent-pool-name">{machineName(m)}{m.private ? (m.mine ? ' (private: your own key)' : " (private: a member's own key)") : ''}</span>
            <span className={`rent-pool-state ${m.in_use ? 'busy' : m.running ? 'free' : ''}`}>
              {m.held_by_me ? 'Yours on this device' : m.in_use ? 'In use' : m.running ? 'Free' : m.activity}
            </span>
            {!m.held_by_me && (!m.private || m.mine) && (
              <button disabled={busy !== null || !m.running} title={m.running ? undefined : 'Still setting up.'} onClick={() => void use(m)}>
                {busy === m.id ? 'Connecting...' : 'Use this one'}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="muted">
        {pool.site} of {pool.max} machines on the site's key are running. Anyone may use one nobody else is using.
      </p>
      {error && <p className="error">{error}</p>}
    </section>
  )
}

function RentButton({ status, onStatus, gate = false, limits = true, failure = null }: { status: RentalStatus; onStatus: (s: RentalStatus) => void; gate?: boolean; limits?: boolean; failure?: Failure | null }) {
  const [open, setOpen] = useState(false)
  const [unlocked, setUnlocked] = useState(() => !gate || hasRentPass())
  const [limitsVersion, setLimitsVersion] = useState(0)
  const [size, setSize] = useState(() => localStorage.getItem('ms.rentsize') || 'small')
  const pickSize = (s: string) => (setSize(s), localStorage.setItem('ms.rentsize', s))
  const [advanced, setAdvanced] = useState(() => !!localStorage.getItem('ms.rentadv'))
  const [pushed, setPushed] = useState<{ data: OffersResponse; key: string | null } | null>(null)
  const rented = (s: RentalStatus) => {
    onStatus(s)
    if (s.rental || s.phase !== 'failed') setOpen(false)
  }
  // The (+) panel's Rent a GPU opens this dialog (user, 2026-12-13); the header has no Rent button of its own any more.
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('ms:rent', show)
    return () => window.removeEventListener('ms:rent', show)
  }, [])
  return (
      <>
        {failure && (
          <div className="rental-box empty">
            <button className="rental-failed" title={`The last rented machine was destroyed: ${failure.reason}. Billing stopped.`} onClick={() => setOpen(true)}>
              Last rental failed
            </button>
          </div>
        )}
        <Modal open={open} onClose={() => setOpen(false)} className="rent-modal" labelledBy="rent-title">
            <div className="panel">
              <div className="rent-head">
                <h2 id="rent-title">Rent a GPU server</h2>
                <button className="link" onClick={() => setOpen(false)}>
                  Close
                </button>
              </div>
              {failure && (
                <p className="error" role="alert">
                  The last rented machine ({new Date(failure.at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}) was destroyed: {failure.reason}. Billing
                  stopped, and that machine will not be offered again. Renting again picks another.
                </p>
              )}
              <MachineList onUsed={() => setOpen(false)} />
              {!unlocked ? (
                <RentGate onOpen={() => setUnlocked(true)} />
              ) : (
                <>
                  <QuickRent size={size} onSize={pickSize} onFound={(data, key) => setPushed({ data, key })} busy={!['idle', 'done', 'failed', 'preempted'].includes(status.phase)} onStatus={rented} />
                  <label className="rent-check rent-advanced">
                    <input type="checkbox" checked={advanced} onChange={(e) => (setAdvanced(e.target.checked), localStorage.setItem('ms.rentadv', e.target.checked ? '1' : ''))} />
                    <span>Advanced settings</span>
                  </label>
                  {advanced && (
                    <>
                      <p className="muted">Nothing is rented until you press Rent. Machines that break a limit are listed with the limit that excluded them.</p>
                      {limits && <RentLimits onSaved={() => setLimitsVersion((n) => n + 1)} />}
                      <VastScreen key={limitsVersion} status={status} onStatus={rented} size={size} pushed={pushed} />
                    </>
                  )}
                </>
              )}
            </div>
        </Modal>
      </>
  )
}

/** Header box on the PC: the rental the backend holds, or a button to rent one when nothing is rented. */
export function PcRentalBox({ status, onStatus }: { status: RentalStatus | null; onStatus: (s: RentalStatus) => void }) {
  const x = status?.rental
  if (!status) return null
  if (!x) return <RentButton status={status} onStatus={onStatus} />
  return (
    <RentalBox
      r={{
        startedAt: Date.now() / 1000 - x.elapsed_s, dph: x.rate, costUsd: x.cost.total, budgetUsd: x.budget_cap_usd, gpu: x.gpu_name,
        location: x.geolocation ?? '', pricing: x.type === 'interruptible' ? 'interruptible' : 'on demand',
        downloadUsdGb: x.download_usd_gb ?? null, uploadUsdGb: x.upload_usd_gb ?? null,
        activity: x.external ? `rented by another program on this PC (${x.state ?? 'starting'})` : (PC_ACTIVITY[status.phase] ?? status.phase),
        percent: null, idleDestroyInS: x.idle_remaining_s,
      }}
      onDestroy={() => (x.external ? api.destroyOrphan(x.instance_id).then(() => api.status()) : api.shutdown('destroy')).then(onStatus)}
    />
  )
}