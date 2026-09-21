import { expect, it, vi } from 'vitest'
import { createApp } from '../src/app'

it('returns only the signed-in account competitive profile and its own match rating', async () => {
  const profile = { pools: ['blitz', 'rapid', 'long'].map((pool) => ({ pool, established: false, rating: null, rank: null, record: { matches: 0, wins: 0, draws: 0, losses: 0 }, lastRatedAt: null })), season: null, career: { matches: 0, wins: 0, draws: 0, losses: 0 } }
  const competitive = { profile: vi.fn(async () => profile), ratingForMatch: vi.fn(async (_matchId: string, userId: string) => userId === 'u1' ? { status: 'pending' } : null) }
  const app = createApp({ appOrigin: 'https://app.example.test', registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }, session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => token === 'session' ? { id: 'u1', username: 'one', botName: 'bot-one' } : null }, competitive: competitive as any })
  await app.ready()
  const authorized = { cookie: '__Host-cba_session=session' }
  expect((await app.inject({ method: 'GET', url: '/competitive/me' })).statusCode).toBe(401)
  expect((await app.inject({ method: 'GET', url: '/competitive/me', headers: authorized })).json()).toEqual(profile)
  expect(competitive.profile).toHaveBeenCalledWith('u1')
  const validId = '11111111-1111-4111-8111-111111111111'
  expect((await app.inject({ method: 'GET', url: `/competitive/matches/${validId}/rating`, headers: authorized })).json()).toEqual({ status: 'pending' })
  expect(competitive.ratingForMatch).toHaveBeenCalledWith(validId, 'u1')
  expect((await app.inject({ method: 'GET', url: '/competitive/matches/invalid/rating', headers: authorized })).statusCode).toBe(404)
  await app.close()
})
