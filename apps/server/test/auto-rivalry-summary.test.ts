import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'

describe('owner Auto Rivalry summary route', () => {
  let app: Awaited<ReturnType<typeof createApp>> | undefined
  afterEach(async () => { await app?.close(); app = undefined })

  it('requires an authenticated session and returns aggregate data without source/version metadata', async () => {
    app = createApp({
      appOrigin: 'https://arena.example.test',
      registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } },
      session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => token === 'valid' ? { id: 'owner-id', username: 'owner', botName: 'bot' } : null },
      autoRivalrySummary: async () => ({ since: '2026-09-26T00:00:00.000Z', games: 1, wins: 1, draws: 0, losses: 0, ratingMovement: null, settlementsPending: 1, recent: [{ matchId: 'match-id', opponent: 'Opponent', result: 'win', ratingDelta: null, completedAt: '2026-09-26T12:00:00.000Z' }] }),
    })
    const denied = await app.inject({ method: 'GET', url: '/auto-rivalry/me' })
    expect(denied.statusCode).toBe(401)
    const response = await app.inject({ method: 'GET', url: '/auto-rivalry/me', headers: { cookie: '__Host-cba_session=valid' } })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ games: 1, wins: 1, ratingMovement: null, settlementsPending: 1 })
    expect(response.body).not.toContain('source')
    expect(response.body).not.toContain('cloudVersion')
  })
})
