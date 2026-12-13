import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '../Modal'
import { api, usd, type Blocked, type HistoryRow, type Offer, type OffersResponse, type RentalStatus } from '../api'
import { rentOrNext, type RentTry } from './rentNext'
import { FilterBar, passes, rememberChoices, useOfferFilter } from './offerFilter'
import { HistoryChart, OfferChart } from './charts'

type SortKey = 'est_session_cost' | 'rate' | 'inet_down' | 'reliability' | 'gpu_name' | 'country' | 'inet_down_cost' | 'inet_up_cost' | 'storage_cost'

const LIMIT_LABEL: Record<string, string> = {
  max_dph_total: 'price over cap',
  max_bid_dph: 'bid over cap',
  max_storage_cost_gb_month: 'storage price',
  max_download_cost_gb: 'download price',
  max_upload_cost_gb: 'upload price',
  disk_gb: 'disk too small',
  min_reliability: 'reliability',
  min_cuda: 'CUDA too old',
  min_host_inet_down_mbps: 'slow download',
  preferred_regions: 'region',
  verified_only: 'unverified',
  pricing_mode: 'other pricing mode',
  gpu_names: 'wrong GPU',
  min_gpu_ram_gb: 'too little VRAM',
  num_gpus: 'GPU count',
  blocklist: 'failed speed test before',
  blocked_country: 'in China (no Hugging Face)',
}

/**
 * `pushed`: offers the simple view just fetched with "Automatically find best GPU server" (user, 2026-12-12): shown here at
 * once, with the best one selected. Graph, table and price history show only the cards the chosen duplex model rents.
 */
export function VastScreen({ status, onStatus, size, pushed }: { status: RentalStatus | null; onStatus: (s: RentalStatus) => void; size?: string; pushed?: { data: OffersResponse; key: string | null } | null }) {
  const [data, setData] = useState<OffersResponse | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [blocked, setBlocked] = useState<Blocked[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'est_session_cost', dir: 1 })
  const [showExcluded, setShowExcluded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<null | { offer: Offer; speedtestOnly: boolean }>(null)
  const [filter, setFilter] = useOfferFilter()

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [o, h, b] = await Promise.all([api.offers(size), api.history(), api.blocklist()])
      setData(o)
      rememberChoices(o.offers)
      setHistory(h)
      setBlocked(b)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [size])

  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    if (!pushed) return
    setData(pushed.data)
    setSelected(pushed.key)
  }, [pushed])
  const cards = useMemo(() => (data?.limits as { gpu_names?: string[] } | undefined)?.gpu_names ?? null, [data])
  const shownHistory = useMemo(() => (cards ? history.filter((h) => cards.includes(h.gpu_name)) : history), [history, cards])

  const offers = useMemo(() => data?.offers ?? [], [data])
  // Within the site's limits and the country and GPU filters: the best of these is the one chosen.
  const eligible = useMemo(() => offers.filter((o) => o.eligible && passes(o, filter)), [offers, filter])
  const top = eligible[0] ?? null
  const chosen = offers.find((o) => o.key === selected) ?? top
  const rows = useMemo(() => {
    const list = showExcluded ? offers : eligible
    return [...list].sort((a, b) => {
      const av = a[sort.key] ?? 0
      const bv = b[sort.key] ?? 0
      return (av < bv ? -1 : av > bv ? 1 : 0) * sort.dir
    })
  }, [offers, eligible, showExcluded, sort])

  const busy = !!status && !['idle', 'done', 'failed', 'preempted'].includes(status.phase)
  const limits = data?.limits as { max_dph_total: number; max_bid_dph: number; min_host_inet_down_mbps: number; planned_hours: number } | undefined

  // A machine taken meanwhile is replaced by the next best one until Cancel (user, 2026-12-12); not for the PC's speed test.
  const job = useRef<RentTry | null>(null)
  const [trying, setTrying] = useState<string | null>(null)
  useEffect(() => () => void (job.current && (job.current.cancelled = true)), [])
  async function rent(offer: Offer, speedtestOnly: boolean, confirmed: boolean) {
    setError(null)
    if (speedtestOnly) {
      try {
        onStatus(await api.rent(offer.key, speedtestOnly, confirmed, size))
        setConfirm(null)
      } catch (e) {
        setError((e as Error).message)
      }
      return
    }
    const mine: RentTry = { cancelled: false }
    job.current = mine
    setTrying('Renting...')
    try {
      const s = await rentOrNext(offer, size, confirmed, mine, (o, n) => {
        setSelected(o.key)
        if (n > 1) setTrying(`That machine was taken. Trying the next best: ${usd(o.rate, 2)} an hour, in ${o.geolocation || 'an unnamed place'} (try ${n}).`)
      }, filter)
      if (job.current !== mine) return
      setConfirm(null)
      if (s) onStatus(s)
    } catch (e) {
      if (job.current === mine) setError((e as Error).message)
    } finally {
      if (job.current === mine) {
        job.current = null
        setTrying(null)
      }
    }
  }
  const cancel = () => {
    if (job.current) job.current.cancelled = true
    job.current = null
    setTrying(null)
    setError('Stopped. Nothing more will be rented.')
  }

  function ask(offer: Offer, speedtestOnly: boolean) {
    // The first real rental always shows the chosen offer for confirmation; afterwards one click is consent.
    if (data?.first_rental_confirmed || data?.dry_run) void rent(offer, speedtestOnly, true)
    else setConfirm({ offer, speedtestOnly })
  }

  const th = (key: SortKey, label: string) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => setSort({ key, dir: sort.key === key ? (-sort.dir as 1 | -1) : 1 })}>
        {label} {sort.key === key ? (sort.dir === 1 ? 'up' : 'down') : ''}
      </button>
    </th>
  )

  return (
    <div className="vast">
      <div className="toolbar">
        <button onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Fetching...' : 'Refresh offers'}
        </button>
        <FilterBar filter={filter} onChange={(f) => (setFilter(f), setSelected(null))} />
        <span className="muted">
          {data ? `${eligible.length} of ${offers.length} offers within limits and filters | fetched ${new Date(data.fetched_at).toLocaleTimeString()}` : ''}
        </span>
        {data?.dry_run && <span className="badge">Dry run: recorded offers, nothing is rented</span>}
      </div>
      {trying && (
        <div className="rent-quick-found" role="status">
          <span>{trying}</span>
          <button onClick={cancel} title="Stops looking for another machine. A machine already being created stays; destroy it from the header.">
            Cancel
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}

      <section className="panel rent-row">
        {chosen ? (
          <>
            <div>
              <h3>{chosen.key === top?.key ? 'Best match within your limits' : 'Selected'}</h3>
              <div className="big">
                {chosen.gpu_name} | {chosen.geolocation} | {usd(chosen.rate, 3)}/h
              </div>
              <div className="muted">
                Estimated {limits?.planned_hours}-hour session {usd(chosen.est_session_cost)} | down {Math.round(chosen.inet_down ?? 0)} Mb/s | reliability{' '}
                {(chosen.reliability * 100).toFixed(1)}%
                {!chosen.eligible && <span className="error"> | excluded: {chosen.rejections.map((r) => LIMIT_LABEL[r.limit] ?? r.limit).join(', ')}</span>}
              </div>
            </div>
            <div className="actions">
              <button disabled={busy || !!trying || !chosen.eligible} onClick={() => ask(chosen, true)}>
                Speed test only
              </button>
              <button className="primary" disabled={busy || !!trying || !chosen.eligible} onClick={() => ask(chosen, false)}>
                {chosen.key === top?.key ? 'Rent the best match' : 'Rent this machine'}
              </button>
            </div>
          </>
        ) : (
          <p className="muted">No offer satisfies the configured limits right now. Change the limits above, tick "Show excluded offers and why" to see what rules each machine out, or try again later.</p>
        )}
      </section>

      {limits && (
        <section className="panel">
          <OfferChart
            offers={offers}
            maxRate={limits.max_dph_total}
            maxBid={limits.max_bid_dph}
            minDown={limits.min_host_inet_down_mbps}
            selected={chosen?.key ?? null}
            onSelect={setSelected}
          />
          <p className="muted small-text">Green = within every limit. Size = reliability. Circle = on demand, diamond = interruptible. Click a point to select it.</p>
        </section>
      )}

      {status && (status.logs.length > 0 || status.attempts.length > 0) && (
        <section className="panel">
          <h3>
            Rental activity | {status.phase}
            {status.message ? ` | ${status.message}` : ''}
          </h3>
          {status.attempts.length > 0 && (
            <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr><th>Machine</th><th>Outcome</th><th>Median</th><th>10th pct</th><th>Minutes</th><th>Cost</th></tr>
              </thead>
              <tbody>
                {status.attempts.map((a, i) => (
                  <tr key={i}>
                    <td>{a.machine_id}</td>
                    <td>{a.outcome.replace(/_/g, ' ')}</td>
                    <td>{a.speed?.median_mbps ?? '-'}</td>
                    <td>{a.speed?.p10_mbps ?? '-'}</td>
                    <td>{a.minutes ?? '-'}</td>
                    <td>{usd(a.cost_usd, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          <pre className="logs" aria-live="polite">{status.logs.join('\n')}</pre>
        </section>
      )}

      <section className="panel">
        <div className="toolbar">
          <h3>Offers</h3>
          <label className="muted">
            <input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} /> Show excluded offers and why
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {th('gpu_name', 'GPU')}
                {th('country', 'From')}
                <th title="On demand or interruptible">Type</th>
                {th('rate', '$/h')}
                {th('est_session_cost', 'Session')}
                {th('inet_down', 'Mb/s')}
                {th('reliability', 'Reliab.')}
                <th>CUDA</th>
                {th('inet_down_cost', 'Down $/GB')}
                {th('inet_up_cost', 'Up $/GB')}
                {th('storage_cost', 'Disk $/GB/mo')}
                {showExcluded && <th>Excluded by</th>}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 150).map((o) => (
                <tr key={o.key} className={`${o.key === chosen?.key ? 'selected' : ''} ${o.eligible && passes(o, filter) ? '' : 'excluded'}`} onClick={() => setSelected(o.key)}>
                  <td>{o.gpu_name}</td>
                  <td title={o.geolocation ?? 'Region unknown'}>
                    {/^[A-Z]{2}$/.test(o.country) ? <span className={`fi fi-${o.country.toLowerCase()} flag`} role="img" aria-label={o.geolocation ?? o.country} /> : <span className="muted">?</span>}
                  </td>
                  <td title={o.type === 'interruptible' ? 'Interruptible: cheaper, but the host can take the machine back at any moment' : 'On demand: yours until you destroy it'}>
                    <svg className="offer-type" viewBox="0 0 12 12" role="img" aria-label={o.type === 'interruptible' ? 'Interruptible' : 'On demand'}>
                      {o.type === 'interruptible' ? <path d="M6 0.8 11.2 6 6 11.2 0.8 6Z" fill="none" stroke="currentColor" strokeWidth="1.4" /> : <circle cx="6" cy="6" r="4.6" fill="currentColor" />}
                    </svg>
                  </td>
                  <td>{o.rate.toFixed(3)}</td>
                  <td>{usd(o.est_session_cost)}</td>
                  <td>{Math.round(o.inet_down ?? 0)}</td>
                  <td>{(o.reliability * 100).toFixed(1)}%</td>
                  <td>{o.cuda_max_good}</td>
                  <td>{o.inet_down_cost?.toFixed(4) ?? '?'}</td>
                  <td>{o.inet_up_cost?.toFixed(4) ?? '?'}</td>
                  <td>{o.storage_cost?.toFixed(3) ?? '?'}</td>
                  {showExcluded && (
                    <td className="why">
                      {o.rejections.map((r) => (
                        <span key={r.limit} title={`got ${JSON.stringify(r.actual)}, allowed ${JSON.stringify(r.allowed)}`}>
                          {LIMIT_LABEL[r.limit] ?? r.limit}
                        </span>
                      ))}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="two-col">
        <section className="panel">
          <h3>Price history</h3>
        <p className="muted small-text">Cheapest on-demand price for each GPU type, in dollars per hour, at each refresh.</p>
          {shownHistory.length ? <HistoryChart rows={shownHistory} /> : <p className="muted">History builds up with each refresh.</p>}
        </section>
        <section className="panel">
          <h3>Blocked machines</h3>
          {blocked.length === 0 ? (
            <p className="muted">Machines that fail the speed test are listed here and skipped.</p>
          ) : (
            <div className="table-wrap">
            <table className="compact">
              <tbody>
                {blocked.map((b) => {
                  // Its country (user, 2026-12-13: "show flag in blocked machines"): kept since then, else from the offers listed now.
                  const seen = data?.offers.find((o) => o.machine_id === b.machine_id)
                  const cc = (b.location?.match(/\b([A-Z]{2})\s*$/)?.[1] ?? seen?.country ?? '').toUpperCase()
                  const where = b.location || seen?.geolocation || ''
                  return (
                  <tr key={b.machine_id}>
                    <td>{/^[A-Z]{2}$/.test(cc) ? <span className={`fi fi-${cc.toLowerCase()} flag`} role="img" aria-label={where || cc} title={where || cc} /> : <span className="muted" title="Country not known">?</span>}</td>
                    <td title={b.reason}>{b.machine_id}{b.gpu || seen?.gpu_name ? <span className="muted"> {b.gpu || seen?.gpu_name}</span> : null}</td>
                    <td>{b.median_mbps ? `${b.median_mbps} Mb/s` : 'failed set-up'}</td>
                    <td className="muted">{new Date(b.created_at).toLocaleDateString()}</td>
                    <td>
                      <button onClick={() => void api.unblock(b.machine_id).then(refresh)}>Unblock</button>
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
            </div>
          )}
        </section>
      </div>

      {confirm && (
        <Modal open labelledBy="confirm-title">
          <div className="panel">
            <h2 id="confirm-title">Confirm first rental</h2>
            <p>
              Rent <b>{confirm.offer.gpu_name}</b> in {confirm.offer.geolocation} at <b>{usd(confirm.offer.rate, 3)}/h</b>
              {confirm.speedtestOnly ? ', run the speed test, then destroy it.' : '.'}
            </p>
            <p className="muted">
              Estimated session cost {usd(confirm.offer.est_session_cost)}. If the speed test fails the machine is destroyed and the next offer is tried. After
              this first confirmation, clicking Rent is enough as long as every limit holds.
            </p>
            <div className="actions">
              <button onClick={() => setConfirm(null)}>Cancel</button>
              <button className="primary" disabled={!!trying} onClick={() => void rent(confirm.offer, confirm.speedtestOnly, true)}>
                Rent and start billing
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
