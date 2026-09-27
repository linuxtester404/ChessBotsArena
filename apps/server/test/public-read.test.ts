import { expect, it } from 'vitest'
import { createApp } from '../src/app'
import { createPublicReadService, type PublicReadSource, type PublicQueries } from '../src/public/service'
import type { MatchSnapshot } from '../src/match/persistence'

const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const match = (id: string, whiteId: string, blackId: string, mode: 'ranked' | 'unranked' = 'ranked'): MatchSnapshot => ({ id, whiteId, blackId, initialFen: startFen, mode, ratingPool: mode === 'ranked' ? 'blitz' : null, fen: startFen, status: 'completed', result: 'draw', reason: 'draw', sequence: 1, clocks: { white: 100, black: 100 }, turnId: null, seed: null, ready: { white: true, black: true }, invalid: { white: 0, black: 0 }, failures: { white: 0, black: 0 }, history: [], createdAt: '2026-02-01T00:00:00.000Z', startedAt: '2026-02-01T00:00:00.000Z', completedAt: `2026-02-0${id === 'm2' ? '2' : '1'}T00:00:00.000Z` })
const source = (rows: MatchSnapshot[]): PublicReadSource => {
  const people = [{ userId: 'u1', username: 'one', botName: 'Bot One', status: 'active' }, { userId: 'u2', username: 'two', botName: 'Bot Two', status: 'active' }, { userId: 'u3', username: 'three', botName: 'Bot Three', status: 'active' }]
  const ratings = [{ userId: 'u1', pool: 'blitz' as const, rating: 1400, matches: 2, wins: 1, draws: 1, losses: 0, lastRatedAt: new Date() }, { userId: 'u2', pool: 'blitz' as const, rating: 1300, matches: 1, wins: 0, draws: 1, losses: 0, lastRatedAt: new Date() }]
  return { currentSeason: async () => null, queries: {
    history: async (userId, filters, cursor, limit) => rows.filter((row) => (row.whiteId === userId || row.blackId === userId) && row.status === 'completed' && row.completedAt && people.find((person) => person.userId === row.whiteId)?.status !== 'deleted' && people.find((person) => person.userId === row.blackId)?.status !== 'deleted')
      .filter((row) => !filters.mode || row.mode === filters.mode).filter((row) => !filters.pool || row.ratingPool === filters.pool)
      .filter((row) => !filters.result || (row.result === 'draw' ? 'draw' : row.result === (row.whiteId === userId ? 'white' : 'black') ? 'win' : 'loss') === filters.result)
      .filter((row) => !cursor || `${row.completedAt}|${row.id}` < `${cursor.completedAt}|${cursor.id}`)
      .sort((a, b) => `${b.completedAt}|${b.id}`.localeCompare(`${a.completedAt}|${a.id}`)).slice(0, limit),
    match: async (id) => rows.find((row) => row.id === id) ?? null,
    people: async (ids) => people.filter((person) => ids.includes(person.userId)),
    events: async () => [], ratings: async (userId) => ratings.filter((row) => row.userId === userId),
    career: async (userId) => userId === 'u1' ? { matches: 2, wins: 1, draws: 1, losses: 0 } : null,
    seasonRecords: async () => [],
    leaderboard: async (pool, offset, limit) => ratings.filter((row) => row.pool === pool && row.matches > 0 && people.find((person) => person.userId === row.userId)?.status !== 'deleted')
      .sort((a, b) => b.rating - a.rating || b.matches - a.matches || a.userId.localeCompare(b.userId)).slice(offset, offset + limit)
      .map((row) => ({ ...row, user: people.find((person) => person.userId === row.userId)! })),
  } }
}
const appFor = (publicReads: ReturnType<typeof createPublicReadService>) => createApp({ appOrigin: 'https://app.example.test', registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }, session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => token === 'session' ? { id: 'u1', username: 'one', botName: 'Bot One' } : null }, publicReads })

it('serves bounded authenticated history and public ranked profiles without private fields', async () => {
  const publicReads = createPublicReadService(source([match('m1', 'u1', 'u2'), match('m2', 'u1', 'u3', 'unranked')]))
  const app = appFor(publicReads); await app.ready()
  const history = await app.inject({ method: 'GET', url: '/matches?limit=1', headers: { cookie: '__Host-cba_session=session' } })
  expect(history.statusCode).toBe(200); expect(history.json().items).toHaveLength(1); expect(history.json().nextCursor).toBeTruthy(); expect(JSON.stringify(history.json())).not.toContain('digest')
  expect((await app.inject({ method: 'GET', url: '/matches' })).statusCode).toBe(401)
  expect((await app.inject({ method: 'GET', url: '/matches/m2' })).statusCode).toBe(404)
  expect((await publicReads.bot('u1')).botName).toBe('Bot One')
  const leaderboard = await app.inject({ method: 'GET', url: '/leaderboards?pool=blitz' }); expect(leaderboard.statusCode).toBe(200); expect(leaderboard.json().items[0].botName).toBe('Bot One')
  expect((await app.inject({ method: 'GET', url: '/leaderboards?pool=unknown' })).statusCode).toBe(400)
  await app.close()
})

it('sorts established leaderboard rows deterministically and rejects malformed cursors', async () => {
  const publicReads = createPublicReadService(source([match('m1', 'u1', 'u2')]))
  expect((await publicReads.leaderboard('blitz')).items.map((row) => row.botName)).toEqual(['Bot One', 'Bot Two'])
  await expect(publicReads.history('u1', { cursor: 'bad' })).rejects.toThrow('invalid_cursor')
})

it('rejects malformed authoritative replay data instead of exposing a guessed position', async () => {
  const broken = { ...match('m3', 'u1', 'u2'), history: [{ ply: 1, move: { from: 'e2', to: 'e4', promotion: null }, fen: startFen, at: '2026-02-01T00:00:01.000Z', clocks: { white: 90, black: 100 }, sequence: 2 }] }
  const publicReads = createPublicReadService(source([broken]))
  await expect(publicReads.detail('m3', 'u1')).rejects.toThrow('malformed_replay')
})

it('uses bounded query results for public pages, profile recents, and detail', async () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({ ...match(`m${index + 1}`, 'u1', 'u2'), completedAt: `2026-02-0${index + 1}T00:00:00.000Z` })).reverse()
  const people = [{ userId: 'u1', username: 'one', botName: 'Bot One', status: 'active' }, { userId: 'u2', username: 'two', botName: 'Bot Two', status: 'active' }]
  const calls: Array<{ kind: string; limit: number; offset?: number }> = []
  const queries = {
    history: async (_userId: string, filters: { mode?: string; result?: string }, cursor: { id: string } | null, limit: number) => {
      calls.push({ kind: filters.mode === 'ranked' ? 'recent' : 'history', limit })
      const start = cursor ? rows.findIndex((row) => row.id === cursor.id) + 1 : 0
      return rows.filter((row) => !filters.result || filters.result === 'draw').slice(start, start + limit)
    },
    match: async (id: string) => rows.find((row) => row.id === id) ?? null,
    people: async (ids: string[]) => people.filter((person) => ids.includes(person.userId)),
    events: async () => [], ratings: async () => [], career: async () => null, seasonRecords: async () => [],
    leaderboard: async (_pool: string, offset: number, limit: number) => {
      calls.push({ kind: 'leaderboard', offset, limit })
      return [1400, 1400, 1300, 1200, 1100].slice(offset, offset + limit).map((rating, index) => ({ rating, matches: 5 - offset - index, wins: 0, draws: 0, losses: 0, user: people[0]! }))
    },
  } as unknown as PublicQueries
  const reads = createPublicReadService({ queries, currentSeason: async () => null })
  const first = await reads.history('u1', { limit: 2 })
  expect(first.items.map((row) => row?.id)).toEqual(['m5', 'm4'])
  const middle = await reads.history('u1', { limit: 2, cursor: first.nextCursor! })
  expect(middle.items.map((row) => row?.id)).toEqual(['m3', 'm2'])
  const final = await reads.history('u1', { limit: 2, cursor: middle.nextCursor! })
  expect(final.items.map((row) => row?.id)).toEqual(['m1'])
  expect(final.nextCursor).toBeNull()
  expect((await reads.history('u1', { result: 'win' })).items).toEqual([])
  expect((await reads.bot('u1')).recentMatches).toHaveLength(5)
  expect((await reads.detail('m3'))?.id).toBe('m3')
  const leaderboard = await reads.leaderboard('blitz', 2)
  expect(leaderboard.items.map((row) => row.position)).toEqual([1, 2])
  const next = await reads.leaderboard('blitz', 2, leaderboard.nextCursor!)
  expect(next.items.map((row) => row.position)).toEqual([3, 4])
  expect(calls).toContainEqual({ kind: 'history', limit: 3 })
  expect(calls).toContainEqual({ kind: 'recent', limit: 10 })
  expect(calls).toContainEqual({ kind: 'leaderboard', offset: 2, limit: 3 })
})

it('keeps tie ordering stable and excludes deleted or ineligible rows before paging', async () => {
  const base = source([])
  const entries = [
    { userId: 'u4', rating: 1400, matches: 3, status: 'active' },
    { userId: 'u3', rating: 1400, matches: 4, status: 'active' },
    { userId: 'u2', rating: 1400, matches: 4, status: 'active' },
    { userId: 'u0', rating: 1600, matches: 9, status: 'deleted' },
    { userId: 'u5', rating: 1500, matches: 0, status: 'active' },
  ]
  const queries: PublicQueries = { ...base.queries,
    leaderboard: async (_pool, offset, limit) => entries.filter((row) => row.status !== 'deleted' && row.matches > 0)
      .sort((a, b) => b.rating - a.rating || b.matches - a.matches || a.userId.localeCompare(b.userId))
      .slice(offset, offset + limit).map((row) => ({ userId: row.userId, pool: 'blitz', rating: row.rating, matches: row.matches, wins: 0, draws: 0, losses: 0, lastRatedAt: null,
        user: { userId: row.userId, username: row.userId, botName: row.userId, status: row.status } })),
  }
  const reads = createPublicReadService({ queries, currentSeason: async () => null })
  const first = await reads.leaderboard('blitz', 2)
  expect(first.items.map((row) => row.userId)).toEqual(['u2', 'u3'])
  const second = await reads.leaderboard('blitz', 2, first.nextCursor!)
  expect(second.items.map((row) => row.userId)).toEqual(['u4'])
  expect(second.nextCursor).toBeNull()
})
