import { describe, expect, it } from 'vitest'
import { readServerConfig } from '../src/config'
import { createApp } from '../src/app'
import { MatchService } from '../src/match/service'
import { InMemoryTournamentRepository, TournamentService } from '../src/tournament/service'

const token = Buffer.alloc(32, 19).toString('base64url')
const common = { DATABASE_URL: 'postgresql://user:password@db.example.test/arena', CBA_CREDENTIAL_PEPPER: Buffer.alloc(32, 7).toString('base64url') }

describe('staging tournament operator gate', () => {
  it('is disabled by default and rejects production or non-staging startup configuration', () => {
    const base = { ...common, NODE_ENV: 'production', CBA_APP_ORIGIN: 'https://arena.example.test', CBA_RUNNER_ORIGIN: 'https://runner.example.test' }
    expect(readServerConfig(base)).toMatchObject({ stagingTournamentOperatorEnabled: false, stagingTournamentOperatorToken: null, deploymentTier: null })
    expect(() => readServerConfig({ ...base, CBA_DEPLOYMENT_TIER: 'production', CBA_STAGING_TOURNAMENT_OPERATOR_ENABLED: 'true', CBA_STAGING_TOURNAMENT_OPERATOR_TOKEN: token })).toThrow()
    expect(() => readServerConfig({ ...base, CBA_DEPLOYMENT_TIER: 'staging', CBA_STAGING_TOURNAMENT_OPERATOR_ENABLED: 'true', CBA_STAGING_TOURNAMENT_OPERATOR_TOKEN: token })).toThrow()
    expect(() => readServerConfig({ ...base, CBA_APP_ORIGIN: 'https://staging.chessbotsarena.com', CBA_DEPLOYMENT_TIER: 'staging', CBA_STAGING_TOURNAMENT_OPERATOR_ENABLED: 'true' })).toThrow()
  })

  it('creates and starts a two-account tournament through existing tournament logic, with a secret gate', async () => {
    const config = readServerConfig({ ...common, NODE_ENV: 'production', CBA_APP_ORIGIN: 'https://staging.chessbotsarena.com', CBA_RUNNER_ORIGIN: 'https://runner-staging.chessbotsarena.com', CBA_DEPLOYMENT_TIER: 'staging', CBA_STAGING_TOURNAMENT_OPERATOR_ENABLED: 'true', CBA_STAGING_TOURNAMENT_OPERATOR_TOKEN: token })
    expect(config).toMatchObject({ deploymentTier: 'staging', stagingTournamentOperatorEnabled: true, stagingTournamentOperatorToken: token })
    const users = [{ userId: 'u1', username: 'one', botName: 'bot-one' }, { userId: 'u2', username: 'two', botName: 'bot-two' }]
    const tournamentRepository = new InMemoryTournamentRepository()
    const tournaments = new TournamentService(new MatchService(undefined, undefined, undefined, false), () => users, undefined, tournamentRepository)
    const app = createApp({ appOrigin: config.appOrigin, production: true, stagingTournamentOperatorToken: config.stagingTournamentOperatorToken, tournaments,
      registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } },
      session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (value) => value === 'u1' || value === 'u2' ? { id: value, username: value, botName: `bot-${value}` } : null } })
    await app.ready()
    const path = '/operator/staging/tournaments'
    const body = { name: 'Staging operator smoke', description: 'Disposable staging tournament validation', ratingPool: 'blitz' }
    expect((await app.inject({ method: 'POST', url: path, payload: body })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: path, headers: { authorization: 'Bearer wrong' }, payload: body })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: path, headers: { authorization: `Bearer ${token}`, origin: 'https://evil.example' }, payload: body })).statusCode).toBe(403)
    const created = await app.inject({ method: 'POST', url: path, headers: { authorization: `Bearer ${token}` }, payload: body })
    expect(created.statusCode).toBe(201)
    const eventId = created.json().id as string
    expect(created.json()).toMatchObject({ name: body.name, description: body.description, ratingPool: 'blitz', maxParticipants: 2, swissRounds: 1, knockoutSize: 2, status: 'draft' })
    expect((await app.inject({ method: 'POST', url: `${path}/${eventId}/open-registration`, headers: { authorization: `Bearer ${token}` } })).json().status).toBe('registration')
    for (const id of ['u1', 'u2']) {
      const registered = await app.inject({ method: 'POST', url: `/tournaments/${eventId}/register`, headers: { origin: config.appOrigin, cookie: `__Host-cba_session=${id}` }, payload: { declaredVersion: 'staging-js-v1', sourceFingerprint: '' } })
      expect(registered.statusCode).toBe(200)
    }
    const started = await app.inject({ method: 'POST', url: `${path}/${eventId}/start`, headers: { authorization: `Bearer ${token}` } })
    expect(started.statusCode).toBe(200)
    expect(started.json()).toMatchObject({ status: 'active', participants: expect.arrayContaining([expect.objectContaining({ userId: 'u1' }), expect.objectContaining({ userId: 'u2' })]), rounds: [{ stage: 'swiss', pairings: [{ status: 'active', matchId: expect.any(String) }] }] })
    const persisted = await tournamentRepository.list()
    expect(persisted).toHaveLength(1)
    expect(persisted[0]?.rounds[0]?.pairings).toHaveLength(1)
    await app.close()
  })

  it('omits operator routes when production has no staging gate', async () => {
    const app = createApp({ appOrigin: 'https://arena.example.test', production: true, stagingTournamentOperatorToken: token, registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } } })
    await app.ready()
    expect((await app.inject({ method: 'POST', url: '/operator/staging/tournaments', payload: { name: 'No', description: '', ratingPool: 'blitz' } })).statusCode).toBe(404)
    await app.close()
  })
})
