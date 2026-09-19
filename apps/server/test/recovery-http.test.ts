import { describe, expect, it } from 'vitest'
import { createApp, type RecoveryHttpService, type RecoveryRateLimiter } from '../src/app'
import { createRecoveryRateLimiter, RECOVERY_RATE_WINDOW_MS, RecoveryError } from '../src/identity/recovery'
import { AuthenticationError } from '../src/identity/service'
import type { RegistrationStore } from '../src/identity/store'

const origin = { origin: 'https://app.example.test' }
const registration = { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }

class FakeRecovery implements RecoveryHttpService {
  readonly oldKey = 'cbar_current'
  readonly result = { loginId: 'cba_replacement', recoveryKey: 'cbar_replacement', continuationToken: 'opaque-continuation', expiresAt: new Date('2026-09-19T12:30:00Z') }
  confirmed = false
  async start(key: string) { if (key !== this.oldKey) throw new AuthenticationError(); return this.result }
  async confirm(token: string) { if (token !== this.result.continuationToken || this.confirmed) throw new RecoveryError(); this.confirmed = true }
}
class FakeLimiter implements RecoveryRateLimiter { deny = false; async allow() { return !this.deny } }
function fixture() { const recovery = new FakeRecovery(); const limiter = new FakeLimiter(); return { recovery, limiter, app: createApp({ appOrigin: origin.origin, registration, recovery, recoveryRateLimiter: limiter }) } }
const cookieOf = (r: { headers: Record<string, string | string[] | undefined> }) => String(r.headers['set-cookie']).split(';')[0]

describe('two-step recovery HTTP flow', () => {
  it('starts without changing the session and returns credentials only once', async () => {
    const { app, recovery } = fixture()
    const response = await app.inject({ method: 'POST', url: '/auth/recovery/start', headers: { ...origin, cookie: '__Host-cba_session=existing' }, payload: { recoveryKey: recovery.oldKey } })
    expect(response.statusCode).toBe(200); expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ loginId: recovery.result.loginId, recoveryKey: recovery.result.recoveryKey, expiresAt: recovery.result.expiresAt.toISOString() })
    expect(response.body).not.toContain(recovery.oldKey); expect(response.body).not.toContain(recovery.result.continuationToken)
    const cookie = String(response.headers['set-cookie']); expect(cookie).toContain('__Host-cba_recovery=opaque-continuation'); expect(cookie).toContain('Max-Age=1800'); expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Lax'); expect(cookie).toContain('Path=/'); expect(cookie).not.toContain('Domain='); expect(cookie).not.toContain('__Host-cba_session')
    await app.close()
  })

  it('confirms through the cookie, clears both cookies, and rejects replay', async () => {
    const { app, recovery } = fixture()
    const start = await app.inject({ method: 'POST', url: '/auth/recovery/start', headers: origin, payload: { recoveryKey: recovery.oldKey } })
    const response = await app.inject({ method: 'POST', url: '/auth/recovery/confirm', headers: { ...origin, cookie: `${cookieOf(start)}; __Host-cba_session=existing` } })
    expect(response.statusCode).toBe(200); expect(response.headers['cache-control']).toBe('no-store'); expect(response.json()).toEqual({ ok: true })
    expect(response.body).not.toContain(recovery.result.loginId); expect(response.body).not.toContain(recovery.result.recoveryKey)
    const cookies = String(response.headers['set-cookie']); expect(cookies).toContain('__Host-cba_recovery=; Max-Age=0'); expect(cookies).toContain('__Host-cba_session=; Max-Age=0'); expect(cookies).toContain('HttpOnly'); expect(cookies).toContain('Secure'); expect(cookies).toContain('SameSite=Lax'); expect(cookies).toContain('Path=/'); expect(cookies).not.toContain('Domain=')
    const replay = await app.inject({ method: 'POST', url: '/auth/recovery/confirm', headers: { ...origin, cookie: cookieOf(start) } }); expect(replay.statusCode).toBe(401)
    await app.close()
  })

  it('requires exact Origin and leaves sessions untouched on failures', async () => {
    const { app, recovery } = fixture()
    for (const headers of [{}, { origin: 'http://app.example.test' }, { origin: 'https://app.example.test:444' }, { origin: 'https://app.example.test.evil.test' }]) {
      expect((await app.inject({ method: 'POST', url: '/auth/recovery/start', headers, payload: { recoveryKey: recovery.oldKey } })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: '/auth/recovery/confirm', headers })).statusCode).toBe(403)
    }
    const start = await app.inject({ method: 'POST', url: '/auth/recovery/start', headers: { ...origin, cookie: '__Host-cba_session=existing' }, payload: { recoveryKey: 'bad' } })
    expect(start.statusCode).toBe(401); expect(start.json()).toEqual({ error: 'recovery_failed' }); expect(String(start.headers['set-cookie'] ?? '')).not.toContain('__Host-cba_session')
    const confirm = await app.inject({ method: 'POST', url: '/auth/recovery/confirm', headers: { ...origin, cookie: '__Host-cba_recovery=bad; __Host-cba_session=existing' } })
    expect(confirm.statusCode).toBe(401); expect(confirm.json()).toEqual({ error: 'recovery_failed' }); expect(String(confirm.headers['set-cookie'] ?? '')).not.toContain('__Host-cba_session')
    await app.close()
  })

  it('limits only start and rejects oversized input safely', async () => {
    const { app, limiter, recovery } = fixture(); limiter.deny = true
    expect((await app.inject({ method: 'POST', url: '/auth/recovery/start', headers: origin, payload: { recoveryKey: recovery.oldKey } })).statusCode).toBe(429)
    const oversized = await app.inject({ method: 'POST', url: '/auth/recovery/start', headers: origin, payload: { recoveryKey: `cbar_${'x'.repeat(3000)}` } }); expect(oversized.statusCode).toBe(413); expect(oversized.headers['cache-control']).toBe('no-store')
    await app.close()
  })

  it('uses five opaque IP-limited attempts per hour', async () => {
    let now = new Date('2026-09-19T12:00:00Z'); const rows = new Map<string, { count: number; started: Date }>()
    const store = { async consumeRateLimit(scope: string, key: string, limit: number, windowMs: number, at: Date) { const id = `${scope}:${key}`, row = rows.get(id); if (!row || at.getTime() - row.started.getTime() >= windowMs) { rows.set(id, { count: 1, started: at }); return true }; row.count++; return row.count <= limit } } as unknown as RegistrationStore
    const limiter = createRecoveryRateLimiter(store, { pepper: Buffer.alloc(32, 5), now: () => now })
    for (let i = 0; i < 5; i++) expect(await limiter.allow('203.0.113.9')).toBe(true)
    expect(await limiter.allow('203.0.113.9')).toBe(false); expect(JSON.stringify([...rows.keys()])).not.toContain('203.0.113.9')
    now = new Date(now.getTime() + RECOVERY_RATE_WINDOW_MS); expect(await limiter.allow('203.0.113.9')).toBe(true)
  })
})
