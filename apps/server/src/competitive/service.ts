import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import { careerStats, matches, ratingEvents, ratingProfiles, ratingSettlements, seasons, seasonStats } from '../identity/schema'
import { calculateRatingChange, rankFor, RATING_POLICY, RATING_POOLS, type RatingPool } from './policy'

export type RankedRecord = { matches: number; wins: number; draws: number; losses: number }
const EMPTY_RECORD: RankedRecord = { matches: 0, wins: 0, draws: 0, losses: 0 }
const ELIGIBLE_REASONS = new Set(['checkmate', 'stalemate', 'insufficient-material', 'threefold-repetition', 'fifty-move-rule', 'draw', 'timeout', 'forfeit', 'invalid-moves', 'runner-failures'])

/** Only completed, server-owned competitive results can enter the settlement transaction. */
export function isRatingEligible(match: { status: string; mode: string; ratingPool: string | null; result: string | null; reason: string | null; startedAt: Date | null; completedAt: Date | null }) {
  return match.status === 'completed' && match.mode === 'ranked' && RATING_POOLS.includes(match.ratingPool as RatingPool) && ['white', 'black', 'draw'].includes(match.result ?? '') && ELIGIBLE_REASONS.has(match.reason ?? '') && !!match.startedAt && !!match.completedAt
}

export function seasonContainsCompletion(season: { status: string; startsAt: Date; endsAt: Date; activatedAt: Date | null; completedAt: Date | null }, at: Date) {
  return ['active', 'completed'].includes(season.status) && !!season.activatedAt && season.startsAt <= at && at < season.endsAt && season.activatedAt <= at && (!season.completedAt || at < season.completedAt)
}

function recordFor(score: 0 | 0.5 | 1): RankedRecord { return { matches: 1, wins: score === 1 ? 1 : 0, draws: score === 0.5 ? 1 : 0, losses: score === 0 ? 1 : 0 } }

/** All rating writes occur in one PostgreSQL transaction. The match row is the
 * idempotency gate; profile locks are acquired in ascending user ID order. */
export function createCompetitiveService(db: any) {
  const settle = async (matchId: string): Promise<'settled' | 'already-settled' | 'ineligible'> => db.transaction(async (tx: any) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update')
    if (!match || !isRatingEligible(match)) return 'ineligible'
    const [existing] = await tx.select().from(ratingSettlements).where(eq(ratingSettlements.matchId, matchId)).limit(1)
    if (existing) return 'already-settled'
    const pool = match.ratingPool as RatingPool
    const ids = [match.whiteUserId as string, match.blackUserId as string].sort()
    if (ids[0] === ids[1]) throw new Error('Self-match cannot be rated')
    const profiles = new Map<string, any>()
    for (const userId of ids) {
      await tx.insert(ratingProfiles).values({ userId, pool, rating: RATING_POLICY.initial }).onConflictDoNothing()
      const [profile] = await tx.select().from(ratingProfiles).where(and(eq(ratingProfiles.userId, userId), eq(ratingProfiles.pool, pool))).for('update')
      if (!profile) throw new Error('Rating profile unavailable')
      profiles.set(userId, profile)
    }
    const whiteBefore = profiles.get(match.whiteUserId).rating as number
    const blackBefore = profiles.get(match.blackUserId).rating as number
    const whiteScore: 0 | 0.5 | 1 = match.result === 'white' ? 1 : match.result === 'black' ? 0 : 0.5
    const blackScore: 0 | 0.5 | 1 = whiteScore === 1 ? 0 : whiteScore === 0 ? 1 : 0.5
    const whiteChange = calculateRatingChange(whiteBefore, blackBefore, whiteScore)
    const blackChange = calculateRatingChange(blackBefore, whiteBefore, blackScore)
    // Attribute by authoritative completion time, not retry time. A closed
    // season remains eligible for a delayed idempotent settlement.
    const [matchSeason] = await tx.select().from(seasons).where(and(
      inArray(seasons.status, ['active', 'completed']),
      isNotNull(seasons.activatedAt), lte(seasons.activatedAt, match.completedAt),
      or(isNull(seasons.completedAt), gt(seasons.completedAt, match.completedAt)),
      lte(seasons.startsAt, match.completedAt), gt(seasons.endsAt, match.completedAt),
    )).orderBy(desc(seasons.activatedAt)).for('share').limit(1)
    const seasonId = matchSeason && seasonContainsCompletion(matchSeason, match.completedAt) ? matchSeason.id : null
    await tx.insert(ratingSettlements).values({ matchId, pool, seasonId, settledAt: match.completedAt })
    for (const [userId, score, change, opponentBefore] of [
      [match.whiteUserId, whiteScore, whiteChange, blackBefore],
      [match.blackUserId, blackScore, blackChange, whiteBefore],
    ] as const) {
      const result = recordFor(score)
      await tx.update(ratingProfiles).set({ rating: change.after, matches: sql`${ratingProfiles.matches} + 1`, wins: sql`${ratingProfiles.wins} + ${result.wins}`, draws: sql`${ratingProfiles.draws} + ${result.draws}`, losses: sql`${ratingProfiles.losses} + ${result.losses}`, lastRatedAt: match.completedAt, updatedAt: new Date() }).where(and(eq(ratingProfiles.userId, userId), eq(ratingProfiles.pool, pool)))
      await tx.insert(ratingEvents).values({ matchId, userId, pool, before: change.before, after: change.after, delta: change.delta, opponentBefore, score: score * 2, seasonId, settledAt: match.completedAt })
      await tx.insert(careerStats).values({ userId, ...result }).onConflictDoUpdate({ target: careerStats.userId, set: { matches: sql`${careerStats.matches} + 1`, wins: sql`${careerStats.wins} + ${result.wins}`, draws: sql`${careerStats.draws} + ${result.draws}`, losses: sql`${careerStats.losses} + ${result.losses}` } })
      if (seasonId) await tx.insert(seasonStats).values({ seasonId, userId, pool, ...result }).onConflictDoUpdate({ target: [seasonStats.seasonId, seasonStats.userId, seasonStats.pool], set: { matches: sql`${seasonStats.matches} + 1`, wins: sql`${seasonStats.wins} + ${result.wins}`, draws: sql`${seasonStats.draws} + ${result.draws}`, losses: sql`${seasonStats.losses} + ${result.losses}` } })
    }
    return 'settled'
  })

  const profile = async (userId: string) => db.transaction(async (tx: any) => {
    const rows = await tx.select().from(ratingProfiles).where(eq(ratingProfiles.userId, userId))
    const byPool = new Map(rows.map((row: any) => [row.pool, row]))
    const [season] = await tx.select().from(seasons).where(eq(seasons.status, 'active')).limit(1)
    const [career] = await tx.select().from(careerStats).where(eq(careerStats.userId, userId)).limit(1)
    const seasonal = season ? await tx.select().from(seasonStats).where(and(eq(seasonStats.seasonId, season.id), eq(seasonStats.userId, userId))) : []
    const seasonRecord = seasonal.reduce((sum: RankedRecord, row: any) => ({ matches: sum.matches + row.matches, wins: sum.wins + row.wins, draws: sum.draws + row.draws, losses: sum.losses + row.losses }), { ...EMPTY_RECORD })
    return {
      pools: RATING_POOLS.map((pool) => { const row: any = byPool.get(pool); return { pool, established: !!row?.matches, rating: row?.matches ? row.rating : null, rank: row?.matches ? rankFor(row.rating) : null, record: row ? { matches: row.matches, wins: row.wins, draws: row.draws, losses: row.losses } : { ...EMPTY_RECORD }, lastRatedAt: row?.lastRatedAt?.toISOString() ?? null } }),
      season: season ? { id: season.id, name: season.name, startsAt: season.startsAt.toISOString(), endsAt: season.endsAt.toISOString(), record: seasonRecord } : null,
      career: career ? { matches: career.matches, wins: career.wins, draws: career.draws, losses: career.losses } : { ...EMPTY_RECORD },
    }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })

  const ratingForMatch = async (matchId: string, userId: string) => {
    const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1)
    if (!match || (match.whiteUserId !== userId && match.blackUserId !== userId)) return null
    if (match.mode === 'ranked' && match.status !== 'completed' && match.status !== 'cancelled') return { status: 'pending' as const }
    if (!isRatingEligible(match)) return { status: 'not-rated' as const }
    const [event] = await db.select().from(ratingEvents).where(and(eq(ratingEvents.matchId, matchId), eq(ratingEvents.userId, userId))).limit(1)
    return event ? { status: 'settled' as const, before: event.before, delta: event.delta, after: event.after, rank: rankFor(event.after), pool: event.pool } : { status: 'pending' as const }
  }

  return { settle, profile, ratingForMatch,
    async currentSeason() { const [row] = await db.select().from(seasons).where(eq(seasons.status, 'active')).limit(1); return row ?? null },
    async retryPending(limit = 100) {
      const rows = await db.select({ id: matches.id }).from(matches).leftJoin(ratingSettlements, eq(matches.id, ratingSettlements.matchId)).where(and(eq(matches.status, 'completed'), eq(matches.mode, 'ranked'), inArray(matches.ratingPool, [...RATING_POOLS]), inArray(matches.result, ['white', 'black', 'draw']), inArray(matches.reason, [...ELIGIBLE_REASONS]), isNotNull(matches.startedAt), isNotNull(matches.completedAt), isNull(ratingSettlements.matchId))).orderBy(asc(matches.completedAt)).limit(limit)
      for (const row of rows) try { await settle(row.id) } catch { /* later scans retry transient failures without blocking other matches */ }
    },
    async createSeason(name: string, startsAt: Date, endsAt: Date) {
      if (!name.trim() || name.length > 100 || !(startsAt < endsAt)) throw new Error('Invalid season')
      const [row] = await db.insert(seasons).values({ name: name.trim(), startsAt, endsAt, status: 'scheduled' }).returning()
      return row
    },
    async activateSeason(id: string) { return db.transaction(async (tx: any) => { const [row] = await tx.select().from(seasons).where(eq(seasons.id, id)).for('update'); if (!row || row.status !== 'scheduled') throw new Error('Season unavailable'); const [active] = await tx.select().from(seasons).where(eq(seasons.status, 'active')).limit(1); if (active) throw new Error('Season already active'); await tx.update(seasons).set({ status: 'active', activatedAt: new Date() }).where(eq(seasons.id, id)) }) },
    async completeSeason(id: string) { return db.transaction(async (tx: any) => { const [row] = await tx.select().from(seasons).where(eq(seasons.id, id)).for('update'); if (!row || row.status !== 'active') throw new Error('Season unavailable'); await tx.update(seasons).set({ status: 'completed', completedAt: new Date() }).where(eq(seasons.id, id)) }) },
  }
}
