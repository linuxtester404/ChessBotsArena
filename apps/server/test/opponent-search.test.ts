import { expect, it } from 'vitest'
import { createApp } from '../src/app'

it('returns bounded public opponent fields only to an authenticated user', async () => {
  const app = createApp({ appOrigin: 'https://app.example.test', registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }, session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => token === 'session' ? { id: 'u1', username: 'one', botName: 'bot-one' } : null }, opponents: async (query, userId) => query === 'bot' && userId === 'u1' ? [{ userId: 'u2', username: 'two', botName: 'bot-two' }] : [] })
  await app.ready()
  expect((await app.inject({ method: 'GET', url: '/api/opponents?q=bot', headers: { cookie: '__Host-cba_session=session' } })).json()).toEqual({ results: [{ userId: 'u2', username: 'two', botName: 'bot-two' }] })
  expect((await app.inject({ method: 'GET', url: '/api/opponents?q=bot' })).statusCode).toBe(401)
  expect((await app.inject({ method: 'GET', url: `/api/opponents?q=${'x'.repeat(65)}`, headers: { cookie: '__Host-cba_session=session' } })).statusCode).toBe(400)
  await app.close()
})
