/** Provisional V1 tuning values. These are centralized technical defaults, not final product policy. */
export const RATING_POLICY = Object.freeze({ initial: 1200, kFactor: 32, floor: 0 })
export const RATING_POOLS = ['blitz', 'rapid', 'long'] as const
export type RatingPool = typeof RATING_POOLS[number]
export const TIME_CONTROL_MS: Readonly<Record<RatingPool, number>> = Object.freeze({ blitz: 300_000, rapid: 600_000, long: 1_800_000 })
export const RANK_THRESHOLDS = Object.freeze([
  { name: 'Newbie', minimum: 0 },
  { name: 'Bronze', minimum: 1000 },
  { name: 'Silver', minimum: 1200 },
  { name: 'Gold', minimum: 1400 },
  { name: 'Diamond', minimum: 1600 },
  { name: 'Master', minimum: 1800 },
  { name: 'Grandmaster', minimum: 2000 },
] as const)

export function rankFor(rating: number) {
  if (!Number.isSafeInteger(rating) || rating < RATING_POLICY.floor) throw new Error('Invalid rating')
  return [...RANK_THRESHOLDS].reverse().find((rank) => rating >= rank.minimum)!.name
}

/** Elo uses Math.round: nearest integer, with exact half ties toward positive infinity.
 * Each participant's change is calculated from the same pre-match ratings. */
export function calculateRatingChange(playerRating: number, opponentRating: number, score: 0 | 0.5 | 1, policy = RATING_POLICY) {
  if (![playerRating, opponentRating].every((rating) => Number.isSafeInteger(rating) && rating >= policy.floor) || ![0, 0.5, 1].includes(score) || !Number.isSafeInteger(policy.initial) || !Number.isSafeInteger(policy.kFactor) || policy.kFactor <= 0 || !Number.isSafeInteger(policy.floor) || policy.floor < 0) throw new Error('Invalid rating input')
  const expected = 1 / (1 + 10 ** ((opponentRating - playerRating) / 400))
  const after = Math.max(policy.floor, Math.round(playerRating + policy.kFactor * (score - expected)))
  if (!Number.isSafeInteger(after)) throw new Error('Rating overflow')
  return { before: playerRating, after, delta: after - playerRating, expected }
}
