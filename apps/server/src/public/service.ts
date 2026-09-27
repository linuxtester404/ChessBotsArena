import type { MatchSnapshot } from '../match/persistence'
import { rankFor, RATING_POOLS, type RatingPool } from '../competitive/policy'
import { applyMove, createGame, getFen } from '@chessbots-arena/chess-core'

export type PublicUser = { userId: string; username: string; botName: string; status?: string }
export type PublicRecord = { matches: number; wins: number; draws: number; losses: number }
export type PublicRating = { userId: string; pool: RatingPool; rating: number; matches: number; wins: number; draws: number; losses: number; lastRatedAt: Date | null }
export type PublicRatingEvent = { matchId: string; userId: string; pool: RatingPool; before: number; after: number; delta: number }
export type PublicSeason = { id: string; name: string; startsAt: Date; endsAt: Date; status: string }
export type PublicSeasonRecord = { seasonId: string; userId: string; pool: RatingPool; matches: number; wins: number; draws: number; losses: number }
export type PublicQueries = {
  history(userId: string, filters: HistoryFilters, cursor: { completedAt: string; id: string } | null, limit: number): Promise<MatchSnapshot[]>
  match(id: string): Promise<MatchSnapshot | null>
  people(ids: string[]): Promise<PublicUser[]>
  events(matchIds: string[]): Promise<PublicRatingEvent[]>
  ratings(userId: string): Promise<PublicRating[]>
  career(userId: string): Promise<PublicRecord | null>
  seasonRecords(seasonId: string, userId: string): Promise<PublicSeasonRecord[]>
  leaderboard(pool: RatingPool, offset: number, limit: number): Promise<Array<PublicRating & { user: PublicUser }>>
}
export type PublicReadSource = {
  queries: PublicQueries
  currentSeason(): Promise<PublicSeason | null>
}

export type HistoryFilters = { pool?: RatingPool; mode?: 'ranked' | 'unranked'; result?: 'win' | 'draw' | 'loss'; cursor?: string; limit?: number }
export type Page<T> = { items: T[]; nextCursor: string | null }
const MAX_PAGE = 50
const DEFAULT_PAGE = 20
const emptyRecord = (): PublicRecord => ({ matches: 0, wins: 0, draws: 0, losses: 0 })
const encodeCursor = (value: { completedAt: string; id: string }) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
const decodeCursor = (cursor: string | undefined) => {
  if (!cursor) return null
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { completedAt?: string; id?: string }
    if (!value.completedAt || !value.id || Number.isNaN(Date.parse(value.completedAt))) throw new Error('invalid cursor')
    return { completedAt: value.completedAt, id: value.id }
  } catch { throw new PublicReadError('invalid_cursor') }
}

export class PublicReadError extends Error { constructor(public readonly code: 'invalid_cursor' | 'invalid_filter' | 'not_found' | 'private_match' | 'malformed_replay') { super(code) } }

function publicOpponent(user: PublicUser | undefined) {
  return user && user.status !== 'deleted' ? { userId: user.userId, username: user.username, botName: user.botName } : null
}

export function createPublicReadService(source: PublicReadSource) {
  const matchView = (match: MatchSnapshot, users: Map<string, PublicUser>, events: PublicRatingEvent[], viewerId?: string) => {
    if (match.status !== 'completed' || !match.completedAt) return null
    const white = publicOpponent(users.get(match.whiteId)); const black = publicOpponent(users.get(match.blackId))
    if (!white || !black) return null
    const participant = viewerId === match.whiteId || viewerId === match.blackId
    const rankedPublic = match.mode === 'ranked'
    if (!participant && !rankedPublic) throw new PublicReadError('private_match')
    try {
      const game = createGame(match.initialFen && match.initialFen !== 'startpos' ? match.initialFen : undefined)
      for (const entry of match.history) if (!applyMove(game, entry.move) || getFen(game) !== entry.fen) throw new Error('history mismatch')
      if (getFen(game) !== match.fen) throw new Error('final position mismatch')
    } catch { throw new PublicReadError('malformed_replay') }
    const eventByUser = new Map(events.filter((event) => event.matchId === match.id).map((event) => [event.userId, event]))
    const resultFor = (userId: string) => match.result === 'draw' ? 'draw' : match.result === (userId === match.whiteId ? 'white' : 'black') ? 'win' : 'loss'
    return {
      id: match.id, white, black, mode: match.mode, ratingPool: match.ratingPool, result: match.result, reason: match.reason,
      completedAt: match.completedAt, createdAt: match.createdAt, startedAt: match.startedAt, initialFen: match.initialFen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', fen: match.fen, clocks: match.clocks,
      history: match.history, rating: { white: eventByUser.get(match.whiteId) ?? null, black: eventByUser.get(match.blackId) ?? null },
      viewerResult: viewerId && participant ? resultFor(viewerId) : null,
    }
  }

  async function history(userId: string, filters: HistoryFilters = {}): Promise<Page<ReturnType<typeof matchView>>> {
    const pageSize = Math.min(Math.max(filters.limit ?? DEFAULT_PAGE, 1), MAX_PAGE)
    if (filters.pool && !RATING_POOLS.includes(filters.pool)) throw new PublicReadError('invalid_filter')
    const cursor = decodeCursor(filters.cursor)
    const rows = await source.queries.history(userId, filters, cursor, pageSize + 1)
    const selected = rows.slice(0, pageSize)
    const ids = selected.flatMap((row) => [row.whiteId, row.blackId])
    const [users, events] = await Promise.all([source.queries.people(ids), source.queries.events(selected.map((row) => row.id))])
    const userMap = new Map(users.map((user) => [user.userId, user]))
    const items = selected.map((row) => matchView(row, userMap, events, userId)).filter(Boolean) as ReturnType<typeof matchView>[]
    const last = selected.at(-1)
    return { items, nextCursor: rows.length > pageSize && last?.completedAt ? encodeCursor({ completedAt: last.completedAt, id: last.id }) : null }
  }

  async function detail(matchId: string, viewerId?: string) {
    const match = await source.queries.match(matchId)
    if (!match) throw new PublicReadError('not_found')
    const [users, events] = await Promise.all([source.queries.people([match.whiteId, match.blackId]), source.queries.events([match.id])])
    return matchView(match, new Map(users.map((user) => [user.userId, user])), events, viewerId)
  }

  async function bot(userId: string) {
    const [user] = await source.queries.people([userId])
    if (!user || user.status === 'deleted') throw new PublicReadError('not_found')
    const [ratings, career, season, recentRows] = await Promise.all([
      source.queries.ratings(userId), source.queries.career(userId), source.currentSeason(),
      source.queries.history(userId, { mode: 'ranked' }, null, 10),
    ])
    const [seasonRows, recentUsers, events] = await Promise.all([
      season ? source.queries.seasonRecords(season.id, userId) : Promise.resolve([]),
      source.queries.people(recentRows.flatMap((row) => [row.whiteId, row.blackId])),
      source.queries.events(recentRows.map((row) => row.id)),
    ])
    const seasonRecord = seasonRows.reduce((record, row) => ({ matches: record.matches + row.matches, wins: record.wins + row.wins, draws: record.draws + row.draws, losses: record.losses + row.losses }), emptyRecord())
    const recentMap = new Map(recentUsers.map((entry) => [entry.userId, entry]))
    const recent = recentRows.map((row) => matchView(row, recentMap, events, userId)).filter(Boolean)
    return { userId: user.userId, botName: user.botName, username: user.username, ratings: RATING_POOLS.map((pool) => { const row = ratings.find((item) => item.pool === pool); return { pool, established: !!row?.matches, rating: row?.matches ? row.rating : null, rank: row?.matches ? rankFor(row.rating) : null, matches: row?.matches ?? 0, wins: row?.wins ?? 0, draws: row?.draws ?? 0, losses: row?.losses ?? 0 } }), career: career ?? emptyRecord(), season: season ? { id: season.id, name: season.name, startsAt: season.startsAt.toISOString(), endsAt: season.endsAt.toISOString(), record: seasonRecord } : null, recentMatches: recent }
  }

  async function leaderboard(pool: RatingPool, limit = DEFAULT_PAGE, cursor?: string) {
    if (!RATING_POOLS.includes(pool)) throw new PublicReadError('invalid_filter')
    const pageSize = Math.min(Math.max(limit, 1), MAX_PAGE); const offset = cursor ? Number.parseInt(Buffer.from(cursor, 'base64url').toString('utf8'), 10) : 0
    if (!Number.isSafeInteger(offset) || offset < 0) throw new PublicReadError('invalid_cursor')
    const rows = await source.queries.leaderboard(pool, offset, pageSize + 1)
    const items = rows.slice(0, pageSize).map((row, index) => ({ position: offset + index + 1, userId: row.user.userId, botName: row.user.botName, username: row.user.username, rating: row.rating, rank: rankFor(row.rating), matches: row.matches, wins: row.wins, draws: row.draws, losses: row.losses }))
    return { pool, items, nextCursor: rows.length > pageSize ? Buffer.from(String(offset + pageSize), 'utf8').toString('base64url') : null }
  }

  return { history, detail, bot, leaderboard }
}
