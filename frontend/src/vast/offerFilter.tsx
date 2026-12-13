import { useEffect, useState } from 'react'
import type { Offer } from '../api'

/**
 * The rental panel's country and GPU model filters (user, 2026-12-13: "the gpu rental panel should be able to filter by
 * country, by gpu model. And choose best only chooses from those filters"). Blank means any. Both rent views and the
 * retry that replaces a taken machine pick the best offer only among those that pass; a machine chosen by hand in the
 * table may still be rented. Kept on this device, and the same in both views.
 */
export type OfferFilter = { country: string; gpu: string }

const KEY = 'midsentence_offer_filter'
const CHOICES = 'midsentence_offer_choices'
const EVENT = 'midsentence-offer-filter'

function read<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as T | null
    return v ?? fallback
  } catch {
    return fallback
  }
}

export function loadFilter(): OfferFilter {
  const f = read<Partial<OfferFilter>>(KEY, {})
  return { country: typeof f.country === 'string' ? f.country : '', gpu: typeof f.gpu === 'string' ? f.gpu : '' }
}

export const passes = (o: Offer, f: OfferFilter) => (!f.country || o.country === f.country) && (!f.gpu || o.gpu_name === f.gpu)

/** The best offer: the first one within the site's limits that passes the filters (the site lists them best first). */
export const bestOffer = (offers: Offer[], f: OfferFilter, skip: Set<string> = new Set()) =>
  offers.find((o) => o.eligible && passes(o, f) && !skip.has(o.key)) ?? null

/** The filter, shared by every view on this device. */
export function useOfferFilter(): [OfferFilter, (f: OfferFilter) => void] {
  const [filter, setFilter] = useState(loadFilter)
  useEffect(() => {
    const sync = () => setFilter(loadFilter())
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  const change = (f: OfferFilter) => {
    localStorage.setItem(KEY, JSON.stringify(f))
    window.dispatchEvent(new Event(EVENT))
  }
  return [filter, change]
}

type Choices = { countries: string[]; gpus: string[] }

/** The countries and GPU models among offers within the limits, remembered so the simple view can offer them too. */
export function rememberChoices(offers: Offer[]) {
  const ok = offers.filter((o) => o.eligible)
  const choices: Choices = {
    countries: [...new Set(ok.map((o) => o.country).filter(Boolean))].sort(),
    gpus: [...new Set(ok.map((o) => o.gpu_name).filter(Boolean))].sort(),
  }
  localStorage.setItem(CHOICES, JSON.stringify(choices))
  window.dispatchEvent(new Event(EVENT))
}

let names: Intl.DisplayNames | null = null
export function countryName(code: string): string {
  try {
    names ??= new Intl.DisplayNames(undefined, { type: 'region' })
    return names.of(code) ?? code
  } catch {
    return code
  }
}

export function describeFilter(f: OfferFilter): string {
  return [f.gpu, f.country && `in ${countryName(f.country)}`].filter(Boolean).join(' ')
}

/** Two drop-downs: country and GPU model. A value no longer on offer stays listed so it can be cleared. */
export function FilterBar({ filter, onChange, disabled }: { filter: OfferFilter; onChange: (f: OfferFilter) => void; disabled?: boolean }) {
  const [choices, setChoices] = useState(() => read<Choices>(CHOICES, { countries: [], gpus: [] }))
  useEffect(() => {
    const sync = () => setChoices(read<Choices>(CHOICES, { countries: [], gpus: [] }))
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  const countries = [...new Set([...choices.countries, ...(filter.country ? [filter.country] : [])])]
    .sort((a, b) => countryName(a).localeCompare(countryName(b)))
  const gpus = [...new Set([...choices.gpus, ...(filter.gpu ? [filter.gpu] : [])])].sort()
  return (
    <span className="offer-filter">
      <label>
        <span>Country</span>
        <select value={filter.country} disabled={disabled} onChange={(e) => onChange({ ...filter, country: e.target.value })}>
          <option value="">Any country</option>
          {countries.map((c) => (
            <option key={c} value={c}>{countryName(c)}</option>
          ))}
        </select>
      </label>
      <label>
        <span>GPU</span>
        <select value={filter.gpu} disabled={disabled} onChange={(e) => onChange({ ...filter, gpu: e.target.value })}>
          <option value="">Any GPU</option>
          {gpus.map((g) => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>
      </label>
    </span>
  )
}
