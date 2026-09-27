import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { FixedTestKeyProvider } from '../src/cloud-bot/source.js'
import { readStreamingConfig } from '../src/streaming/config.js'
import { StreamingIntegrationError, StreamingIntegrationService } from '../src/streaming/service.js'
import type { StreamingRepository } from '../src/streaming/service.js'
import { createApp } from '../src/app.js'

const key = Buffer.alloc(32, 3).toString('base64url')
const owner = '550e8400-e29b-41d4-a716-446655440000'

class MemoryStreamingRepository implements StreamingRepository {
  pending = new Map<string, any>()
  connections = new Map<string, any>()
  async createPending(value: any) { this.pending.set(value.stateDigest, value) }
  async consumePending(digest: string, provider: 'twitch' | 'kick', ownerId: string, now: Date) {
    const row = this.pending.get(digest)
    if (!row || row.provider !== provider || row.ownerId !== ownerId || row.expiresAt <= now) { if (row?.expiresAt <= now) this.pending.delete(digest); return null }
    this.pending.delete(digest); return row
  }
  async saveConnection(value: any) { this.connections.set(value.ownerId + ':' + value.provider, value) }
  async getConnection(userId: string, provider: 'twitch' | 'kick') { return this.connections.get(userId + ':' + provider) ?? null }
  async deleteConnection(userId: string, provider: 'twitch' | 'kick') { this.connections.delete(userId + ':' + provider) }
}

const env = (provider: 'TWITCH' | 'KICK') => {
  const name = provider.toLowerCase()
  return {
    CBA_STREAMING_TOKEN_KEY: key,
    ['CBA_' + provider + '_CLIENT_ID']: 'client-id',
    ['CBA_' + provider + '_CLIENT_SECRET']: 'a-long-client-secret-value',
    ['CBA_' + provider + '_REDIRECT_URI']: 'https://api.example.test/streaming/' + name + '/callback',
  }
}

describe('Twitch and Kick integration boundary', () => {
  it('keeps both providers safely unconfigured by default and rejects partial credentials', () => {
    expect(readStreamingConfig({})).toBeNull()
    expect(() => readStreamingConfig({ CBA_TWITCH_CLIENT_ID: 'client-id' })).toThrow(/incomplete/)
    expect(() => readStreamingConfig({ ...env('TWITCH'), CBA_STREAMING_TOKEN_KEY: 'bad' })).toThrow(/key/)
  })

  it('uses single-use Twitch state and stores OAuth tokens encrypted outside the browser', async () => {
    const repository = new MemoryStreamingRepository()
    const request = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/oauth2/token')) return Response.json({ access_token: 'access-secret', refresh_token: 'refresh-secret', expires_in: 3600 })
      if (url.includes('/helix/users')) return Response.json({ data: [{ id: '12345', display_name: 'CBA Streamer' }] })
      return new Response(null, { status: 204 })
    })
    const parsed = readStreamingConfig(env('TWITCH'))!
    const service = new StreamingIntegrationService(repository, new FixedTestKeyProvider(), parsed, () => new Date('2026-09-27T00:00:00Z'), request)
    const auth = new URL(await service.start(owner, 'twitch'))
    const state = auth.searchParams.get('state')!
    expect(auth.origin).toBe('https://id.twitch.tv')
    expect(auth.searchParams.has('client_secret')).toBe(false)
    await service.complete('twitch', state, 'auth-code', owner)
    const connection = await repository.getConnection(owner, 'twitch')
    expect(connection?.encryptedTokens).not.toContain('access-secret')
    expect(connection?.encryptedTokens).not.toContain('refresh-secret')
    expect(await service.status(owner)).toMatchObject({ providers: [{ provider: 'twitch', configured: true, connected: true, displayName: 'CBA Streamer' }, { provider: 'kick', configured: false, connected: false }] })
    await expect(service.complete('twitch', state, 'auth-code', owner)).rejects.toBeInstanceOf(StreamingIntegrationError)
    await service.disconnect(owner, 'twitch')
    expect(await repository.getConnection(owner, 'twitch')).toBeNull()
    const [revokeUrl, revokeInit] = request.mock.calls.find(([input]) => String(input).includes('/oauth2/revoke'))!
    expect(new URL(String(revokeUrl)).search).toBe('')
    expect(revokeInit?.headers).toMatchObject({ 'content-type': 'application/x-www-form-urlencoded' })
    expect(new URLSearchParams(String(revokeInit?.body)).get('token')).toBe('access-secret')
    expect(new URLSearchParams(String(revokeInit?.body)).get('client_id')).toBe('client-id')
  })

  it('uses Kick PKCE and binds callback completion to the authenticated owner', async () => {
    const repository = new MemoryStreamingRepository()
    let verifier = ''
    let challenge = ''
    const request = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/oauth/token')) { verifier = new URLSearchParams(String(init?.body)).get('code_verifier') ?? ''; return Response.json({ access_token: 'kick-access', refresh_token: 'kick-refresh', expires_in: 600 }) }
      return Response.json({ data: [{ user_id: '789', name: 'Kick Streamer' }] })
    })
    const service = new StreamingIntegrationService(repository, new FixedTestKeyProvider(), readStreamingConfig(env('KICK')), undefined, request)
    const auth = new URL(await service.start(owner, 'kick'))
    const state = auth.searchParams.get('state')!
    challenge = auth.searchParams.get('code_challenge')!
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    await expect(service.complete('kick', state, 'auth-code', 'other-owner')).rejects.toBeInstanceOf(StreamingIntegrationError)
    await service.complete('kick', state, 'auth-code', owner)
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
    expect((await service.status(owner)).providers[1]).toMatchObject({ provider: 'kick', connected: true, displayName: 'Kick Streamer' })
    await service.disconnect(owner, 'kick')
    const [revokeUrl, revokeInit] = request.mock.calls.find(([input]) => String(input).includes('/oauth/revoke'))!
    expect(new URL(String(revokeUrl)).search).toBe('')
    expect(revokeInit?.headers).toMatchObject({ 'content-type': 'application/x-www-form-urlencoded' })
    expect(new URLSearchParams(String(revokeInit?.body)).get('token')).toBe('kick-refresh')
    expect(new URLSearchParams(String(revokeInit?.body)).get('token_hint_type')).toBe('refresh_token')
  })
})

describe('streaming provider HTTP authorization', () => {
  it('requires an authenticated owner and exact Origin for connection mutations', async () => {
    const app = createApp({
      appOrigin: 'https://arena.example.test',
      registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } },
      session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => token === 'session' ? { id: owner, username: 'owner', botName: 'bot' } : null },
      streaming: { status: async () => ({ providers: [] }), start: async () => 'https://id.twitch.tv/oauth2/authorize', complete: async () => {}, disconnect: async () => {} },
    })
    const denied = await app.inject({ method: 'POST', url: '/streaming/twitch/connect', headers: { origin: 'https://evil.example', cookie: '__Host-cba_session=session' } })
    expect(denied.statusCode).toBe(403)
    const unauthenticated = await app.inject({ method: 'POST', url: '/streaming/twitch/connect', headers: { origin: 'https://arena.example.test' } })
    expect(unauthenticated.statusCode).toBe(401)
    const connected = await app.inject({ method: 'POST', url: '/streaming/twitch/connect', headers: { origin: 'https://arena.example.test', cookie: '__Host-cba_session=session' } })
    expect(connected.statusCode).toBe(200)
    expect(connected.json()).toEqual({ authorizationUrl: 'https://id.twitch.tv/oauth2/authorize' })
    await app.close()
  })
})
