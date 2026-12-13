import { api, type Offer, type RentalStatus } from '../api'
import { bestOffer, describeFilter, type OfferFilter } from './offerFilter'

/** The site's answer when the chosen machine was taken before it could be rented (hosted/src/rent.ts). */
const GONE = /no longer (on offer|listed)/i
const TRIES = 6

export type RentTry = { cancelled: boolean }

/**
 * Rents `first`; when someone else took it meanwhile, fetches the offers again and rents the best one not yet tried,
 * until one is rented, none is left, `job.cancelled` is set, or six were taken in a row (user, 2026-12-12: "should auto
 * find and rent again unless cancelled with a button"). Any other refusal (a limit, the budget, the balance) stops at
 * once. The site checks every limit again on each machine. Returns null when cancelled.
 */
export async function rentOrNext(
  first: Offer,
  size: string | undefined,
  confirmed: boolean,
  job: RentTry,
  onTry: (offer: Offer, attempt: number) => void,
  filter: OfferFilter = { country: '', gpu: '' },
): Promise<RentalStatus | null> {
  const tried = new Set<string>()
  let offer: Offer | null = first
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    if (job.cancelled) return null
    if (!offer) {
      const fresh = await api.offers(size)
      if (job.cancelled) return null
      // The next best is chosen within the same country and GPU filters.
      offer = bestOffer(fresh.offers, filter, tried)
      const within = describeFilter(filter)
      if (!offer) throw new Error(`The machine was taken, and no other server${within ? ` (${within})` : ''} fits the limits right now. Try again in a few minutes.`)
    }
    tried.add(offer.key)
    onTry(offer, attempt)
    try {
      return await api.rent(offer.key, false, confirmed, size)
    } catch (e) {
      if (!GONE.test((e as Error).message)) throw e
      offer = null
    }
  }
  throw new Error(`${TRIES} machines in a row were taken before they could be rented. Try again in a minute.`)
}
