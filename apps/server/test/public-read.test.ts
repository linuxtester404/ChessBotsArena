import { expect, it } from 'vitest'
import { createApp } from '../src/app'
import { createPublicReadService, type PublicReadSource } from '../src/public/service'
import type { MatchSnapshot } from '../src/match/persistence'

const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const match = (id: string, whiteId: string, blackId: string, mode: 'ranked' | 'unranked' = 'ranked'): MatchSnapshot => ({ id, whiteId, blackId, initialFen: startFen, mode, ratingPool: mode === 'ranked' ? 'blitz' : null, fen: startFen, status: 'completed', result: 'draw', reason: 'draw', sequence: 1, clocks: { white: 100, black: 100 }, turnId: null, seed: null, ready: { white: true, black: true }, invalid: { white: 0, black: 0 }, failures: { white: 0, black: 0 }, history: [], createdAt: '2026-02-01T00:00:00.000Z', startedAt: '2026-02-01T00:00:00.000Z', completedAt: `2026-02-0${id === 'm2' ? '2' : '1'}T00:00:00.000Z` })
const source = (rows: MatchSnapshot[]): PublicReadSource => ({
  listMatches: async () => rows,
  listUsers: async () => [{ userId: 'u1', username: 'one', botName: 'Bot One', status: 'active' }, { userId: 'u2', username: 'two', botName: 'Bot Two', status: 'active' }, { userId: 'u3', username: 'three', botName: 'Bot Three', status: 'active' }],
  listRatings: async () => [{ userId: 'u1', pool: 'blitz', rating: 1400, matches: 2, wins: 1, draws: 1, losses: 0, lastRatedAt: new Date() }, { userId: 'u2', pool: 'blitz', rating: 1300, matches: 1, wins: 0, draws: 1, losses: 0, lastRatedAt: new Date() }],
  listRatingEvents: async () => [], listCareerStats: async () => [{ userId: 'u1', matches: 2, wins: 1, draws: 1, losses: 0 }], currentSeason: async () => null, listSeasonStats: async () => [],
})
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
