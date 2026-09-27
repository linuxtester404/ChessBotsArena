import { and, asc, desc, eq, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { createDatabase } from '../identity/postgres'
import { careerStats, matchMoves, matches, ratingEvents, ratingProfiles, seasonStats, users } from '../identity/schema'
import { fromRows } from '../match/persistence'
import type { MatchSnapshot } from '../match/persistence'
import type { RatingPool } from '../competitive/policy'
import type { HistoryFilters, PublicRating, PublicRatingEvent, PublicRecord, PublicSeasonRecord, PublicUser } from './service'

type Database = ReturnType<typeof createDatabase>['db']
type Cursor = { completedAt: string; id: string } | null

export function createPostgresPublicQueries(db: Database) {
  async function snapshots(rows: (typeof matches.$inferSelect)[]): Promise<MatchSnapshot[]> {
    if (!rows.length) return []
    const moves = await db.select().from(matchMoves).where(inArray(matchMoves.matchId, rows.map((row) => row.id))).orderBy(asc(matchMoves.ply))
    const byMatch = new Map<string, typeof moves>()
    for (const move of moves) {
      const group = byMatch.get(move.matchId) ?? []
      group.push(move)
      byMatch.set(move.matchId, group)
    }
    return rows.map((row) => fromRows(row, byMatch.get(row.id) ?? []))
  }

  async function history(userId: string, filters: HistoryFilters, cursor: Cursor, limit: number) {
    const white = alias(users, 'white_user'), black = alias(users, 'black_user')
    const result = filters.result === 'draw' ? eq(matches.result, 'draw') : filters.result
      ? or(and(eq(matches.whiteUserId, userId), eq(matches.result, filters.result === 'win' ? 'white' : 'black')),
        and(eq(matches.blackUserId, userId), eq(matches.result, filters.result === 'win' ? 'black' : 'white')))
      : undefined
    const boundary = cursor ? or(lt(matches.completedAt, new Date(cursor.completedAt)),
      and(eq(matches.completedAt, new Date(cursor.completedAt)), sql`${matches.id}::text < ${cursor.id}`)) : undefined
    const rows = await db.select({ match: matches }).from(matches)
      .innerJoin(white, eq(matches.whiteUserId, white.id))
      .innerJoin(black, eq(matches.blackUserId, black.id))
      .where(and(or(eq(matches.whiteUserId, userId), eq(matches.blackUserId, userId)), eq(matches.status, 'completed'), isNotNull(matches.completedAt),
        ne(white.status, 'deleted'), ne(black.status, 'deleted'),
        filters.mode ? eq(matches.mode, filters.mode) : undefined,
        filters.pool ? eq(matches.ratingPool, filters.pool) : undefined, result, boundary))
      .orderBy(desc(matches.completedAt), desc(matches.id)).limit(limit)
    return snapshots(rows.map((row) => row.match))
  }

  async function match(id: string) {
    const rows = await db.select().from(matches).where(eq(matches.id, id)).limit(1)
    return (await snapshots(rows))[0] ?? null
  }

  async function people(ids: string[]): Promise<PublicUser[]> {
    if (!ids.length) return []
    return db.select({ userId: users.id, username: users.username, botName: users.botName, status: users.status }).from(users).where(inArray(users.id, ids))
  }

  async function events(matchIds: string[]): Promise<PublicRatingEvent[]> {
    if (!matchIds.length) return []
    const rows = await db.select().from(ratingEvents).where(inArray(ratingEvents.matchId, matchIds))
    return rows.map((row) => ({ matchId: row.matchId, userId: row.userId, pool: row.pool as RatingPool, before: row.before, after: row.after, delta: row.delta }))
  }

  async function ratings(userId: string): Promise<PublicRating[]> {
    const rows = await db.select().from(ratingProfiles).where(eq(ratingProfiles.userId, userId))
    return rows.map((row) => ({ ...row, pool: row.pool as RatingPool }))
  }

  async function career(userId: string): Promise<PublicRecord | null> {
    const [row] = await db.select().from(careerStats).where(eq(careerStats.userId, userId)).limit(1)
    return row ?? null
  }

  async function seasonRecords(seasonId: string, userId: string): Promise<PublicSeasonRecord[]> {
    const rows = await db.select().from(seasonStats).where(and(eq(seasonStats.seasonId, seasonId), eq(seasonStats.userId, userId)))
    return rows.map((row) => ({ ...row, pool: row.pool as RatingPool }))
  }

  async function leaderboard(pool: RatingPool, offset: number, limit: number) {
    const rows = await db.select({ rating: ratingProfiles, userId: users.id, username: users.username, botName: users.botName })
      .from(ratingProfiles).innerJoin(users, eq(ratingProfiles.userId, users.id))
      .where(and(eq(ratingProfiles.pool, pool), sql`${ratingProfiles.matches} > 0`, ne(users.status, 'deleted')))
      .orderBy(desc(ratingProfiles.rating), desc(ratingProfiles.matches), asc(ratingProfiles.userId))
      .offset(offset).limit(limit)
    return rows.map((row) => ({ ...row.rating, pool: row.rating.pool as RatingPool, user: { userId: row.userId, username: row.username, botName: row.botName } }))
  }

  return { history, match, people, events, ratings, career, seasonRecords, leaderboard }
}
