import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { PENDING_REGISTRATION_LIFETIME_MS, RegistrationError } from './identity/registration'

const REGISTRATION_COOKIE = '__Host-cba_registration'
const SESSION_COOKIE = '__Host-cba_session'
const SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60

export interface RegistrationHttpService {
  start(ip: string): Promise<{ loginId: string; recoveryKey: string; continuationToken: string; expiresAt: Date } | null>
  acknowledge(continuationToken: string): Promise<void>
  complete(continuationToken: string, input: { username: string; botName: string }): Promise<{ user: { id: string; username: string; botName: string }; sessionToken: string }>
}

export function createApp(options: { appOrigin: string; registration: RegistrationHttpService }) {
  if (!options.appOrigin) throw new Error('CBA_APP_ORIGIN is required')
  const app = Fastify({ logger: false, bodyLimit: 2048 })
  app.register(cookie)
  app.setErrorHandler((_error, _request, reply) => {
    reply.code(500).send({ error: 'registration_unavailable' })
  })

  const registrationCookie = {
    secure: true,
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: Math.floor(PENDING_REGISTRATION_LIFETIME_MS / 1000),
  }
  const sessionCookie = {
    secure: true,
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_LIFETIME_SECONDS,
  }

  app.get('/health', async () => ({ status: 'ok' }))

  app.post('/auth/register/start', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    const result = await options.registration.start(request.ip)
    if (result === null) return reply.code(429).send({ error: 'too_many_requests' })
    reply.setCookie(REGISTRATION_COOKIE, result.continuationToken, registrationCookie)
    return { loginId: result.loginId, recoveryKey: result.recoveryKey, expiresAt: result.expiresAt.toISOString() }
  })

  app.post('/auth/register/acknowledge', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    const token = request.cookies[REGISTRATION_COOKIE]
    if (!token) return reply.code(400).send({ error: 'registration_unavailable' })
    try {
      await options.registration.acknowledge(token)
      return reply.code(204).send()
    } catch (error) {
      if (error instanceof RegistrationError) return reply.code(400).send({ error: 'registration_unavailable' })
      throw error
    }
  })

  app.post('/auth/register/complete', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    const token = request.cookies[REGISTRATION_COOKIE]
    const body = request.body
    if (!token || !isCompletionBody(body)) return reply.code(400).send({ error: 'registration_unavailable' })
    const username = body.username.trim()
    const botName = body.botName.trim()
    if (!username || !botName) return reply.code(400).send({ error: 'registration_unavailable' })
    try {
      const result = await options.registration.complete(token, { username, botName })
      reply.setCookie(SESSION_COOKIE, result.sessionToken, sessionCookie)
      reply.clearCookie(REGISTRATION_COOKIE, { secure: true, httpOnly: true, sameSite: 'lax', path: '/' })
      return { user: result.user }
    } catch (error) {
      if (error instanceof RegistrationError) {
        return reply.code(error.kind === 'username_unavailable' ? 409 : 400)
          .send({ error: error.kind === 'username_unavailable' ? 'username_unavailable' : 'registration_unavailable' })
      }
      throw error
    }
  })

  return app
}

function isCompletionBody(body: unknown): body is { username: string; botName: string } {
  return typeof body === 'object' && body !== null &&
    typeof (body as { username?: unknown }).username === 'string' &&
    typeof (body as { botName?: unknown }).botName === 'string'
}
