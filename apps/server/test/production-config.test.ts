import { describe, expect, it } from 'vitest'
import { readServerConfig } from '../src/config'
import { createApp } from '../src/app'

const env = { NODE_ENV: 'production', CBA_APP_ORIGIN: 'https://arena.example.test', CBA_RUNNER_ORIGIN: 'https://runner.example.test', DATABASE_URL: 'postgresql://user:password@db.example.test/arena', CBA_CREDENTIAL_PEPPER: Buffer.alloc(32, 7).toString('base64url') }

describe('production startup configuration', () => {
  it('accepts exact HTTPS origins on separate hosts and a 32-byte pepper', () => {
    expect(readServerConfig(env)).toMatchObject({ environment: 'production', appOrigin: env.CBA_APP_ORIGIN, runnerOrigin: env.CBA_RUNNER_ORIGIN, port: 3000 })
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
    { PORT: '70000' },
  ])('rejects unsafe startup input %j', (change) => expect(() => readServerConfig({ ...env, ...change })).toThrow())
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
