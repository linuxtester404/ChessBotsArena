import type { MatchSnapshot } from '../match/persistence'
import { rankFor, RATING_POOLS, type RatingPool } from '../competitive/policy'
import { applyMove, createGame, getFen } from '@chessbots-arena/chess-core'

export type PublicUser = { userId: string; username: string; botName: string; status?: string }
export type PublicRecord = { matches: number; wins: number; draws: number; losses: number }
export type PublicRating = { userId: string; pool: RatingPool; rating: number; matches: number; wins: number; draws: number; losses: number; lastRatedAt: Date | null }
export type PublicRatingEvent = { matchId: string; userId: string; pool: RatingPool; before: number; after: number; delta: number }
export type PublicSeason = { id: string; name: string; startsAt: Date; endsAt: Date; status: string }
export type PublicSeasonRecord = { seasonId: string; userId: string; pool: RatingPool; matches: number; wins: number; draws: number; losses: number }
export type PublicReadSource = {
  listMatches(): Promise<MatchSnapshot[]>
  listUsers(): Promise<PublicUser[]>
  listRatings(): Promise<PublicRating[]>
  listRatingEvents(): Promise<PublicRatingEvent[]>
  listCareerStats(): Promise<Array<PublicRecord & { userId: string }>>
  currentSeason(): Promise<PublicSeason | null>
  listSeasonStats(seasonId: string): Promise<PublicSeasonRecord[]>
}

export type HistoryFilters = { pool?: RatingPool; mode?: 'ranked' | 'unranked'; result?: 'win' | 'draw' | 'loss'; cursor?: string; limit?: number }
export type Page<T> = { items: T[]; nextCursor: string | null }
const MAX_PAGE = 50
const DEFAULT_PAGE = 20
const emptyRecord = (): PublicRecord => ({ matches: 0, wins: 0, draws: 0, losses: 0 })
const active = (user: PublicUser | undefined) => !!user && user.status !== 'deleted'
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
  return user && active(user) ? { userId: user.userId, username: user.username, botName: user.botName } : null
}

export function createPublicReadService(source: PublicReadSource) {
  const snapshot = async () => {
    const [matches, users, ratings, events, career] = await Promise.all([source.listMatches(), source.listUsers(), source.listRatings(), source.listRatingEvents(), source.listCareerStats()])
    return { matches, users: new Map(users.map((user) => [user.userId, user])), ratings, events, career: new Map(career.map((row) => [row.userId, row])) }
  }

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
    const data = await snapshot()
    const rows = data.matches.filter((match) => (match.whiteId === userId || match.blackId === userId) && match.status === 'completed' && !!match.completedAt)
      .filter((match) => !filters.mode || match.mode === filters.mode)
      .filter((match) => !filters.pool || match.ratingPool === filters.pool)
      .filter((match) => !filters.result || (match.result === 'draw' ? 'draw' : match.result === (match.whiteId === userId ? 'white' : 'black') ? 'win' : 'loss') === filters.result)
      .filter((match) => !cursor || `${match.completedAt}|${match.id}` < `${cursor.completedAt}|${cursor.id}`)
      .sort((a, b) => `${b.completedAt}|${b.id}`.localeCompare(`${a.completedAt}|${a.id}`))
    const selected = rows.slice(0, pageSize)
    const items = selected.map((match) => matchView(match, data.users, data.events, userId)).filter(Boolean) as ReturnType<typeof matchView>[]
    const last = selected.at(-1)
    return { items, nextCursor: rows.length > pageSize && last?.completedAt ? encodeCursor({ completedAt: last.completedAt, id: last.id }) : null }
  }

  async function detail(matchId: string, viewerId?: string) {
    const data = await snapshot(); const match = data.matches.find((row) => row.id === matchId)
    if (!match) throw new PublicReadError('not_found')
    return matchView(match, data.users, data.events, viewerId)
  }

  async function bot(userId: string) {
    const data = await snapshot(); const user = data.users.get(userId)
    if (!user || user.status === 'deleted') throw new PublicReadError('not_found')
    const publicUser = user
    const ratings = data.ratings.filter((row) => row.userId === userId)
    const career = data.career.get(userId) ?? emptyRecord()
    const season = await source.currentSeason(); const seasonRows = season ? await source.listSeasonStats(season.id) : []
    const seasonRecord = seasonRows.filter((row) => row.userId === userId).reduce((record, row) => ({ matches: record.matches + row.matches, wins: record.wins + row.wins, draws: record.draws + row.draws, losses: record.losses + row.losses }), emptyRecord())
    const recent = (await historyForBot(userId, data)).slice(0, 10)
    return { userId: publicUser.userId, botName: publicUser.botName, username: publicUser.username, ratings: RATING_POOLS.map((pool) => { const row = ratings.find((item) => item.pool === pool); return { pool, established: !!row?.matches, rating: row?.matches ? row.rating : null, rank: row?.matches ? rankFor(row.rating) : null, matches: row?.matches ?? 0, wins: row?.wins ?? 0, draws: row?.draws ?? 0, losses: row?.losses ?? 0 } }), career, season: season ? { id: season.id, name: season.name, startsAt: season.startsAt.toISOString(), endsAt: season.endsAt.toISOString(), record: seasonRecord } : null, recentMatches: recent }
  }

  async function historyForBot(userId: string, data: Awaited<ReturnType<typeof snapshot>>) {
    return data.matches.filter((match) => (match.whiteId === userId || match.blackId === userId) && match.status === 'completed' && match.mode === 'ranked' && !!match.completedAt).sort((a, b) => `${b.completedAt}|${b.id}`.localeCompare(`${a.completedAt}|${a.id}`)).map((match) => matchView(match, data.users, data.events, userId)).filter(Boolean) as ReturnType<typeof matchView>[]
  }

  async function leaderboard(pool: RatingPool, limit = DEFAULT_PAGE, cursor?: string) {
    if (!RATING_POOLS.includes(pool)) throw new PublicReadError('invalid_filter')
    const pageSize = Math.min(Math.max(limit, 1), MAX_PAGE); const offset = cursor ? Number.parseInt(Buffer.from(cursor, 'base64url').toString('utf8'), 10) : 0
    if (!Number.isSafeInteger(offset) || offset < 0) throw new PublicReadError('invalid_cursor')
    const data = await snapshot(); const rows = data.ratings.filter((row) => row.pool === pool && row.matches > 0 && active(data.users.get(row.userId))).sort((a, b) => b.rating - a.rating || b.matches - a.matches || a.userId.localeCompare(b.userId))
    const selected = rows.slice(offset, offset + pageSize).map((row, index) => { const user = data.users.get(row.userId); if (!user) return null; return { position: offset + index + 1, userId: user.userId, botName: user.botName, username: user.username, rating: row.rating, rank: rankFor(row.rating), matches: row.matches, wins: row.wins, draws: row.draws, losses: row.losses } }).filter(Boolean)
    return { pool, items: selected, nextCursor: offset + pageSize < rows.length ? Buffer.from(String(offset + pageSize), 'utf8').toString('base64url') : null }
  }

  return { history, detail, bot, leaderboard }
}
