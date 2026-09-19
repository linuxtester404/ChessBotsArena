import { describe, expect, it } from 'vitest'
import { createApp, type LoginRateLimiter, type SessionHttpService } from '../src/app'
import { AuthenticationError } from '../src/identity/service'
import { createLoginRateLimiter } from '../src/identity/login'
import type { RegistrationStore } from '../src/identity/store'

const origin = { origin: 'https://app.example.test' }
const registration = { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }

class FakeSession implements SessionHttpService {
  identity: { id: string; username: string; botName: string } | null = { id: 'user-1', username: 'KALI', botName: 'PHANTOM' }
  validLogin = 'cba_valid'
  revoked = false
  async login(loginId: string) {
    if (loginId !== this.validLogin || !this.identity) throw new AuthenticationError()
    return { user: this.identity, sessionToken: 'opaque-session-token' }
  }
  async logout(_token: string) { this.revoked = true }
  async validateSession(token: string) { return token === 'opaque-session-token' && !this.revoked ? this.identity : null }
}

class FakeLimiter implements LoginRateLimiter {
  ipCount = 0; credentialCount = 0; mode: 'allow' | 'ip' | 'credential' = 'allow'
  async allow(_ip: string, _loginId: string) {
    this.ipCount++; this.credentialCount++
    return this.mode === 'allow'
  }
}

function fixture() {
  const session = new FakeSession(); const limiter = new FakeLimiter()
  const app = createApp({ appOrigin: origin.origin, registration, session, loginRateLimiter: limiter })
  return { app, session, limiter }
}

describe('login and session HTTP flow', () => {
  it('logs in with Login ID only and sets a private 30-day session cookie', async () => {
    const { app } = fixture()
    const response = await app.inject({ method: 'POST', url: '/auth/login', headers: origin, payload: { loginId: ' cba_valid ' } })
    expect(response.statusCode).toBe(200); expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ user: { id: 'user-1', username: 'KALI', botName: 'PHANTOM' } })
    const cookie = String(response.headers['set-cookie'])
    expect(cookie).toContain('__Host-cba_session=opaque-session-token'); expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Lax'); expect(cookie).toContain('Path=/'); expect(cookie).toContain('Max-Age=2592000'); expect(cookie).not.toContain('Domain=')
    expect(response.body).not.toContain('opaque-session-token'); expect(response.body).not.toContain('cba_valid')
    await app.close()
  })

  it('rejects missing and lookalike Origins, invalid credentials, and does not set a cookie', async () => {
    const { app } = fixture()
    for (const headers of [{}, { origin: 'http://app.example.test' }, { origin: 'https://app.example.test:444' }, { origin: 'https://app.example.test.evil.test' }]) {
      expect((await app.inject({ method: 'POST', url: '/auth/login', headers, payload: { loginId: 'cba_valid' } })).statusCode).toBe(403)
    }
    for (const payload of [{ loginId: 'cba_unknown' }, { loginId: '' }, { loginId: 'not-a-login-id' }, {}]) {
      const failure = await app.inject({ method: 'POST', url: '/auth/login', headers: { ...origin, cookie: '__Host-cba_session=existing-session' }, payload })
      expect(failure.statusCode).toBe(401); expect(failure.json()).toEqual({ error: 'authentication_failed' }); expect(failure.body).not.toContain('cba_unknown'); expect(String(failure.headers['set-cookie'] ?? '')).not.toContain('__Host-cba_session')
    }
    await app.close()
  })

  it('returns a generic 429 at both login rate-limit boundaries', async () => {
    const { app, limiter } = fixture()
    for (const mode of ['ip', 'credential'] as const) {
      limiter.mode = mode
      const response = await app.inject({ method: 'POST', url: '/auth/login', headers: origin, payload: { loginId: 'cba_valid' } })
      expect(response.statusCode).toBe(429); expect(response.json()).toEqual({ error: 'too_many_requests' })
    }
    await app.close()
  })

  it('enforces opaque credential and IP limits with normal window reset', async () => {
    let now = new Date('2026-09-19T12:00:00Z')
    const rows = new Map<string, { count: number; started: Date }>()
    const store = {
      async consumeRateLimit(scope: string, key: string, limit: number, windowMs: number, at: Date) {
        const rowKey = `${scope}:${key}`; const row = rows.get(rowKey)
        if (!row || at.getTime() - row.started.getTime() >= windowMs) { rows.set(rowKey, { count: 1, started: at }); return true }
        row.count++; return row.count <= limit
      },
    } as unknown as RegistrationStore
    const limiter = createLoginRateLimiter(store, { pepper: Buffer.alloc(32, 4), now: () => now })
    for (let i = 0; i < 5; i++) expect(await limiter.allow('203.0.113.7', 'cba_same')).toBe(true)
    expect(await limiter.allow('203.0.113.7', 'cba_same')).toBe(false)
    now = new Date(now.getTime() + 15 * 60 * 1000)
    expect(await limiter.allow('203.0.113.7', 'cba_same')).toBe(true)
    for (let i = 0; i < 10; i++) expect(await limiter.allow('203.0.113.8', `cba_other_${i}`)).toBe(true)
    expect(await limiter.allow('203.0.113.8', 'cba_other_10')).toBe(false)
    expect(JSON.stringify([...rows.keys()])).not.toContain('203.0.113.8'); expect(JSON.stringify([...rows.keys()])).not.toContain('cba_same')
  })

  it('resolves only minimal authenticated identity and rejects invalid sessions', async () => {
    const { app, session } = fixture()
    const valid = await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie: '__Host-cba_session=opaque-session-token' } })
    expect(valid.statusCode).toBe(200); expect(valid.headers['cache-control']).toBe('no-store'); expect(valid.json()).toEqual({ user: session.identity })
    const invalid = await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie: '__Host-cba_session=bad-token' } })
    expect(invalid.statusCode).toBe(401); expect(invalid.json()).toEqual({ error: 'unauthorized' }); expect(invalid.body).not.toContain('bad-token')
    await app.close()
  })

  it('logs out idempotently, requires Origin, and clears the cookie', async () => {
    const { app, session } = fixture()
    expect((await app.inject({ method: 'POST', url: '/auth/logout' })).statusCode).toBe(403)
    const response = await app.inject({ method: 'POST', url: '/auth/logout', headers: { ...origin, cookie: '__Host-cba_session=opaque-session-token' } })
    expect(response.statusCode).toBe(200); expect(response.headers['cache-control']).toBe('no-store'); expect(session.revoked).toBe(true)
    const cookie = String(response.headers['set-cookie']); expect(cookie).toContain('__Host-cba_session=; Max-Age=0'); expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Lax'); expect(cookie).toContain('Path=/'); expect(cookie).not.toContain('Domain=')
    expect((await app.inject({ method: 'POST', url: '/auth/logout', headers: origin })).statusCode).toBe(200)
    await app.close()
  })
})
