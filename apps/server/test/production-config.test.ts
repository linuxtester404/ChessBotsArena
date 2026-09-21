import { describe, expect, it } from 'vitest'
import { readServerConfig } from '../src/config'
import { createApp } from '../src/app'

const env = { NODE_ENV: 'production', CBA_APP_ORIGIN: 'https://arena.example.test', CBA_RUNNER_ORIGIN: 'https://runner.example.test', DATABASE_URL: 'postgresql://user:password@db.example.test/arena', CBA_CREDENTIAL_PEPPER: Buffer.alloc(32, 7).toString('base64url') }

describe('production startup configuration', () => {
  it('accepts exact HTTPS origins on separate hosts and a 32-byte pepper', () => {
    expect(readServerConfig(env)).toMatchObject({ environment: 'production', appOrigin: env.CBA_APP_ORIGIN, runnerOrigin: env.CBA_RUNNER_ORIGIN, crossSiteCookies: false, port: 3000 })
  })
  it('accepts the explicit cross-site cookie flag only for production staging', () => {
    expect(readServerConfig({ ...env, CBA_CROSS_SITE_COOKIES: 'true' }).crossSiteCookies).toBe(true)
    expect(() => readServerConfig({ ...env, NODE_ENV: 'development', CBA_CROSS_SITE_COOKIES: 'true' })).toThrow()
  })
  it.each([
    { CBA_APP_ORIGIN: 'http://arena.example.test' },
    { CBA_APP_ORIGIN: 'https://*.example.test' },
    { CBA_RUNNER_ORIGIN: 'https://arena.example.test:8443' },
    { CBA_RUNNER_ORIGIN: 'http://runner.example.test' },
    { CBA_RUNNER_ORIGIN: '' },
    { CBA_CREDENTIAL_PEPPER: 'short' },
    { DATABASE_URL: 'https://db.example.test' },
    { CBA_TRUST_PROXY: 'true' },
    { CBA_CROSS_SITE_COOKIES: 'maybe' },
    { PORT: '70000' },
  ])('rejects unsafe startup input %j', (change) => expect(() => readServerConfig({ ...env, ...change })).toThrow())
})

it('uses None only when explicitly enabled and keeps secure host-only cookie attributes', async () => {
  const registration = { start: async () => ({ loginId: 'cba_test', recoveryKey: 'cbar_test', continuationToken: 'opaque', expiresAt: new Date('2026-09-21T00:00:00Z') }), acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }
  const staging = createApp({ appOrigin: env.CBA_APP_ORIGIN, production: true, crossSiteCookies: true, registration })
  const stagingCookie = String((await staging.inject({ method: 'POST', url: '/auth/register/start', headers: { origin: env.CBA_APP_ORIGIN } })).headers['set-cookie'])
  expect(stagingCookie).toContain('SameSite=None'); expect(stagingCookie).toContain('Secure'); expect(stagingCookie).toContain('HttpOnly'); expect(stagingCookie).toContain('Path=/'); expect(stagingCookie).not.toContain('Domain='); await staging.close()
  const normal = createApp({ appOrigin: env.CBA_APP_ORIGIN, production: true, registration })
  const normalCookie = String((await normal.inject({ method: 'POST', url: '/auth/register/start', headers: { origin: env.CBA_APP_ORIGIN } })).headers['set-cookie'])
  expect(normalCookie).toContain('SameSite=Lax'); expect(normalCookie).toContain('Secure'); expect(normalCookie).toContain('HttpOnly'); expect(normalCookie).not.toContain('Domain='); await normal.close()
})

it('returns private readiness and restrictive API headers without topology detail', async () => {
  const app = createApp({ appOrigin: env.CBA_APP_ORIGIN, production: true, readiness: async () => { throw new Error('postgresql://private') }, registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } } })
  const ready = await app.inject('/ready')
  expect(ready.statusCode).toBe(503)
  expect(ready.json()).toEqual({ status: 'unavailable' })
  expect(ready.body).not.toContain('postgresql')
  expect(ready.headers['content-security-policy']).toContain("default-src 'none'")
  expect(ready.headers['strict-transport-security']).toContain('max-age=')
  expect(ready.headers['x-content-type-options']).toBe('nosniff')
  await app.close()
})

it('allows credentialed CORS only for the exact configured app origin', async () => {
  const app = createApp({ appOrigin: env.CBA_APP_ORIGIN, registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } } })
  const allowed = await app.inject({ method: 'OPTIONS', url: '/auth/login', headers: { origin: env.CBA_APP_ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } })
  expect(allowed.statusCode).toBe(204)
  expect(allowed.headers['access-control-allow-origin']).toBe(env.CBA_APP_ORIGIN)
  expect(allowed.headers['access-control-allow-credentials']).toBe('true')
  const rejected = await app.inject({ method: 'OPTIONS', url: '/auth/login', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })
  expect(rejected.statusCode).toBe(403)
  expect(rejected.headers['access-control-allow-origin']).toBeUndefined()
  await app.close()
})
