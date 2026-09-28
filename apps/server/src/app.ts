import cookie from '@fastify/cookie'
import { timingSafeEqual } from 'node:crypto'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PENDING_REGISTRATION_LIFETIME_MS, RegistrationError } from './identity/registration'
import { PENDING_RECOVERY_LIFETIME_MS, RecoveryError } from './identity/recovery'
import { AuthenticationError } from './identity/service'
import { MatchService } from './match/service'
import { registerMatchRealtime } from './match/realtime'
import { MatchmakingService } from './match/matchmaking'
import { createCompetitiveService } from './competitive/service'
import { PublicReadError, type HistoryFilters, createPublicReadService } from './public/service'
import { TournamentError, TournamentService } from './tournament/service'
import { CloudBotError, type CloudBotService } from './cloud-bot/service'
import { CLOUD_BOT_SOURCE_MAX_BYTES } from './cloud-bot/source'
import { StreamingIntegrationError, type StreamingIntegrationService } from './streaming/service.js'
import type { StreamProvider } from './streaming/config.js'

const REGISTRATION_COOKIE = '__Host-cba_registration'
const SESSION_COOKIE = '__Host-cba_session'
const RECOVERY_COOKIE = '__Host-cba_recovery'
const SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60

/** Railway's proxy may not expose a socket address when proxy trust is off. */
function rateLimitAddress(request: { ip?: unknown }): string {
  try {
    const value = request.ip
    return typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : 'unavailable'
  } catch { return 'unavailable' }
}

export interface RegistrationHttpService {
  start(ip: string): Promise<{ loginId: string; recoveryKey: string; continuationToken: string; expiresAt: Date } | null>
  acknowledge(continuationToken: string): Promise<void>
  complete(continuationToken: string, input: { username: string; botName: string }): Promise<{ user: { id: string; username: string; botName: string }; sessionToken: string }>
}
export interface SessionHttpService {
  login(loginId: string): Promise<{ user: { id: string; username: string; botName: string }; sessionToken: string }>
  logout(sessionToken: string): Promise<void>
  validateSession(sessionToken: string): Promise<{ id: string; username: string; botName: string } | null>
}
export interface LoginRateLimiter { allow(ip: string, loginId: string): Promise<boolean> }
export interface RecoveryHttpService {
  start(recoveryKey: string): Promise<{ loginId: string; recoveryKey: string; continuationToken: string; expiresAt: Date }>
  confirm(continuationToken: string): Promise<void>
}
export interface RecoveryRateLimiter { allow(ip: string): Promise<boolean> }

export function createApp(options: {
  appOrigin: string
  production?: boolean
  stagingTournamentOperatorToken?: string | null
  crossSiteCookies?: boolean
  logLevel?: 'silent' | 'error' | 'info'
  readiness?: () => Promise<void>
  registration: RegistrationHttpService
  session?: SessionHttpService
  loginRateLimiter?: LoginRateLimiter
  recovery?: RecoveryHttpService
  recoveryRateLimiter?: RecoveryRateLimiter
  matches?: MatchService
  matchmaking?: MatchmakingService
  competitive?: ReturnType<typeof createCompetitiveService>
  publicReads?: ReturnType<typeof createPublicReadService>
  tournaments?: TournamentService
  cloudBots?: Pick<CloudBotService, 'list' | 'upload' | 'setEnabled' | 'setAutoRivalry' | 'delete'>
  autoRivalrySummary?: (userId: string) => Promise<{ since: string; games: number; wins: number; draws: number; losses: number; ratingMovement: number | null; settlementsPending: number; recent: { matchId: string; opponent: string; result: 'win' | 'draw' | 'loss'; ratingDelta: number | null; completedAt: string }[] }>
  streaming?: Pick<StreamingIntegrationService, 'status' | 'start' | 'complete' | 'disconnect'>
  opponents?: (query: string, userId: string) => Promise<readonly { userId: string; username: string; botName: string }[]>
}) {
  if (!options.appOrigin) throw new Error('CBA_APP_ORIGIN is required')
  const app = Fastify({ logger: false, bodyLimit: 2048 })
  app.register(cookie)
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.headers.origin === options.appOrigin) {
      reply.header('access-control-allow-origin', options.appOrigin)
      reply.header('access-control-allow-credentials', 'true')
      reply.header('vary', 'Origin')
    }
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'no-referrer')
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    reply.header('x-frame-options', 'DENY')
    if (options.production) reply.header('strict-transport-security', 'max-age=31536000')
    return payload
  })
  app.addHook('onResponse', async (request, reply) => {
    if (options.logLevel !== 'info' || request.routeOptions.url === '/health' || request.routeOptions.url === '/ready') return
    // Never log query strings, URLs, headers, cookies, bodies, IPs, or errors.
    console.info(JSON.stringify({ event: 'http', requestId: request.id, route: request.routeOptions.url ?? 'unmatched', status: reply.statusCode, elapsedMs: Math.round(reply.elapsedTime) }))
  })
  if (options.matches) registerMatchRealtime(app, { appOrigin: options.appOrigin, session: options.session, matches: options.matches, matchmaking: options.matchmaking, spectatable: (id) => options.tournaments?.isSpectatable(id) ?? false })
  app.setErrorHandler((error, _request, reply) => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.headers({ 'cache-control': 'no-store' }).code(413).send({ error: 'payload_too_large' })
    }
    reply.headers({ 'cache-control': 'no-store' }).code(500).send({ error: 'service_unavailable' })
  })

  const registrationCookie = {
    secure: true,
    httpOnly: true,
    sameSite: options.crossSiteCookies ? 'none' as const : 'lax' as const,
    path: '/',
    maxAge: Math.floor(PENDING_REGISTRATION_LIFETIME_MS / 1000),
  }
  const sessionCookie = {
    secure: true,
    httpOnly: true,
    sameSite: options.crossSiteCookies ? 'none' as const : 'lax' as const,
    path: '/',
    maxAge: SESSION_LIFETIME_SECONDS,
  }
  const sameSite = options.crossSiteCookies ? 'none' as const : 'lax' as const
  const clearSessionCookie = { secure: true, httpOnly: true, sameSite, path: '/' }
  const recoveryCookie = { secure: true, httpOnly: true, sameSite, path: '/', maxAge: Math.floor(PENDING_RECOVERY_LIFETIME_MS / 1000) }
  const noStore = { 'cache-control': 'no-store' }

  app.options('/*', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    const requested = request.headers['access-control-request-headers']
    if (requested && requested.toLowerCase().split(',').some((name) => name.trim() !== 'content-type')) return reply.code(403).send({ error: 'forbidden' })
    return reply.headers({
      'access-control-allow-origin': options.appOrigin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
      vary: 'Origin',
    }).code(204).send()
  })

  app.get('/health', async () => ({ status: 'ok' }))
  app.get('/ready', async (_request, reply) => {
    reply.headers(noStore)
    if (!options.readiness) return reply.code(503).send({ status: 'unavailable' })
    try { await options.readiness(); return { status: 'ready' } } catch { return reply.code(503).send({ status: 'unavailable' }) }
  })

  app.get('/cloud-bot/versions', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.cloudBots) return reply.code(503).send({ error: 'cloud_bot_unavailable' })
    try { return { versions: await options.cloudBots.list(identity.id) } }
    catch { return reply.code(503).send({ error: 'cloud_bot_unavailable' }) }
  })

  app.post<{ Body: unknown }>('/cloud-bot/versions', { bodyLimit: 220 * 1024 }, async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.cloudBots) return reply.code(503).send({ error: 'cloud_bot_unavailable' })
    const body = request.body
    if (!isCloudBotUploadBody(body)) return reply.code(400).send({ error: 'invalid_request' })
    if (Buffer.byteLength(body.source, 'utf8') > CLOUD_BOT_SOURCE_MAX_BYTES) return reply.code(413).send({ error: 'source_too_large' })
    try { return { version: await options.cloudBots.upload(identity.id, body) } }
    catch (error) { return cloudBotErrorReply(reply, error) }
  })

  app.post<{ Params: { versionId: string } }>('/cloud-bot/versions/:versionId/enable', async (request, reply) => {
    return updateCloudBot(request, reply, options, (ownerId) => options.cloudBots!.setEnabled(ownerId, request.params.versionId, true))
  })
  app.post<{ Params: { versionId: string } }>('/cloud-bot/versions/:versionId/disable', async (request, reply) => {
    return updateCloudBot(request, reply, options, (ownerId) => options.cloudBots!.setEnabled(ownerId, request.params.versionId, false))
  })
  app.post<{ Params: { versionId: string }; Body: unknown }>('/cloud-bot/versions/:versionId/auto-rivalry', async (request, reply) => {
    const body = request.body
    if (!isEnabledBody(body)) return reply.code(400).send({ error: 'invalid_request' })
    return updateCloudBot(request, reply, options, (ownerId) => options.cloudBots!.setAutoRivalry(ownerId, request.params.versionId, body.enabled))
  })
  app.post<{ Params: { versionId: string } }>('/cloud-bot/versions/:versionId/delete', async (request, reply) => {
    return updateCloudBot(request, reply, options, async (ownerId) => { await options.cloudBots!.delete(ownerId, request.params.versionId); return { deleted: true } })
  })

  app.post('/auth/register/start', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const result = await options.registration.start(rateLimitAddress(request))
    if (result === null) return reply.code(429).send({ error: 'too_many_requests' })
    reply.setCookie(REGISTRATION_COOKIE, result.continuationToken, registrationCookie)
    return { loginId: result.loginId, recoveryKey: result.recoveryKey, expiresAt: result.expiresAt.toISOString() }
  })

  app.post('/auth/register/acknowledge', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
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
    reply.headers(noStore)
    const token = request.cookies[REGISTRATION_COOKIE]
    const body = request.body
    if (!token || !isCompletionBody(body)) return reply.code(400).send({ error: 'registration_unavailable' })
    const username = body.username.trim()
    const botName = body.botName.trim()
    if (!username || !botName) return reply.code(400).send({ error: 'registration_unavailable' })
    try {
      const result = await options.registration.complete(token, { username, botName })
      reply.setCookie(SESSION_COOKIE, result.sessionToken, sessionCookie)
      reply.clearCookie(REGISTRATION_COOKIE, { secure: true, httpOnly: true, sameSite, path: '/' })
      return { user: result.user }
    } catch (error) {
      if (error instanceof RegistrationError) {
        return reply.code(error.kind === 'username_unavailable' ? 409 : 400)
          .send({ error: error.kind === 'username_unavailable' ? 'username_unavailable' : 'registration_unavailable' })
      }
      throw error
    }
  })

  app.post('/auth/login', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const body = request.body
    if (!options.session || !options.loginRateLimiter || !isLoginBody(body)) return reply.code(401).send({ error: 'authentication_failed' })
    const loginId = body.loginId.trim()
    if (!loginId) return reply.code(401).send({ error: 'authentication_failed' })
    if (!await options.loginRateLimiter.allow(rateLimitAddress(request), loginId)) return reply.code(429).send({ error: 'too_many_requests' })
    try {
      const result = await options.session.login(loginId)
      reply.setCookie(SESSION_COOKIE, result.sessionToken, sessionCookie)
      return { user: result.user }
    } catch (error) {
      if (error instanceof AuthenticationError) return reply.code(401).send({ error: 'authentication_failed' })
      throw error
    }
  })

  app.post('/auth/recovery/start', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const body = request.body
    if (!options.recovery || !options.recoveryRateLimiter || !isRecoveryBody(body)) {
      return reply.code(401).send({ error: 'recovery_failed' })
    }
    const recoveryKey = body.recoveryKey.trim()
    if (!recoveryKey) return reply.code(401).send({ error: 'recovery_failed' })
    if (!await options.recoveryRateLimiter.allow(rateLimitAddress(request))) return reply.code(429).send({ error: 'too_many_requests' })
    try {
      const result = await options.recovery.start(recoveryKey)
      reply.setCookie(RECOVERY_COOKIE, result.continuationToken, recoveryCookie)
      return { loginId: result.loginId, recoveryKey: result.recoveryKey, expiresAt: result.expiresAt.toISOString() }
    } catch (error) {
      if (error instanceof AuthenticationError) return reply.code(401).send({ error: 'recovery_failed' })
      throw error
    }
  })

  app.post('/auth/recovery/confirm', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const token = request.cookies[RECOVERY_COOKIE]
    if (!options.recovery || !token) return reply.code(401).send({ error: 'recovery_failed' })
    try {
      await options.recovery.confirm(token)
      reply.clearCookie(RECOVERY_COOKIE, clearSessionCookie)
      reply.clearCookie(SESSION_COOKIE, clearSessionCookie)
      return { ok: true }
    } catch (error) {
      if (error instanceof RecoveryError) return reply.code(401).send({ error: 'recovery_failed' })
      throw error
    }
  })

  app.post('/auth/logout', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    if (token && options.session) await options.session.logout(token)
    reply.clearCookie(SESSION_COOKIE, clearSessionCookie)
    return { ok: true }
  })

  app.get('/auth/me', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    return { user: { id: identity.id, username: identity.username, botName: identity.botName } }
  })

  app.get('/competitive/me', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.competitive) return reply.code(503).send({ error: 'unavailable' })
    return options.competitive.profile(identity.id)
  })

  app.get('/auto-rivalry/me', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.autoRivalrySummary) return reply.code(503).send({ error: 'unavailable' })
    return options.autoRivalrySummary(identity.id)
  })

  app.get('/streaming/status', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.streaming) return { providers: (['twitch', 'kick'] as const).map((provider) => ({ provider, configured: false, connected: false, displayName: null, connectedAt: null })) }
    return options.streaming.status(identity.id)
  })

  app.post<{ Params: { provider: string } }>('/streaming/:provider/connect', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.streaming || !isStreamProvider(request.params.provider)) return reply.code(503).send({ error: 'provider_unconfigured' })
    try { return { authorizationUrl: await options.streaming.start(identity.id, request.params.provider) } }
    catch (error) { if (error instanceof StreamingIntegrationError) return reply.code(error.code === 'unconfigured' ? 503 : 503).send({ error: 'provider_unconfigured' }); throw error }
  })

  app.get<{ Params: { provider: string }; Querystring: { code?: string; state?: string; error?: string } }>('/streaming/:provider/callback', async (request, reply) => {
    const returnTo = new URL('/dashboard', options.appOrigin)
    if (request.query.error) { returnTo.pathname = '/dashboard/streaming/cancelled'; return reply.redirect(returnTo.toString()) }
    const provider = request.params.provider
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!options.streaming || !isStreamProvider(provider) || !request.query.code || !request.query.state || !identity) {
      returnTo.pathname = options.streaming ? '/dashboard/streaming/failed' : '/dashboard/streaming/unconfigured'
      return reply.redirect(returnTo.toString())
    }
    try { await options.streaming.complete(provider, request.query.state, request.query.code, identity.id); returnTo.pathname = '/dashboard/streaming/connected' }
    catch { returnTo.pathname = '/dashboard/streaming/failed' }
    return reply.headers(noStore).redirect(returnTo.toString())
  })

  app.post<{ Params: { provider: string } }>('/streaming/:provider/disconnect', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.streaming || !isStreamProvider(request.params.provider)) return reply.code(503).send({ error: 'provider_unconfigured' })
    await options.streaming.disconnect(identity.id, request.params.provider)
    return { ok: true }
  })

  app.get<{ Params: { matchId: string } }>('/competitive/matches/:matchId/rating', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.competitive || !/^[0-9a-f-]{36}$/i.test(request.params.matchId)) return reply.code(404).send({ error: 'not_found' })
    const result = await options.competitive.ratingForMatch(request.params.matchId, identity.id)
    return result ?? reply.code(404).send({ error: 'not_found' })
  })

  app.get('/matches', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.publicReads) return reply.code(503).send({ error: 'unavailable' })
    const query = request.query as Record<string, unknown>
    const allowedPools = new Set(['blitz', 'rapid', 'long']); const allowedModes = new Set(['ranked', 'unranked']); const allowedResults = new Set(['win', 'draw', 'loss'])
    const filters: HistoryFilters = {}
    if (typeof query.pool === 'string') { if (!allowedPools.has(query.pool)) return reply.code(400).send({ error: 'invalid_filter' }); filters.pool = query.pool as HistoryFilters['pool'] }
    if (typeof query.mode === 'string') { if (!allowedModes.has(query.mode)) return reply.code(400).send({ error: 'invalid_filter' }); filters.mode = query.mode as HistoryFilters['mode'] }
    if (typeof query.result === 'string') { if (!allowedResults.has(query.result)) return reply.code(400).send({ error: 'invalid_filter' }); filters.result = query.result as HistoryFilters['result'] }
    if (typeof query.cursor === 'string') filters.cursor = query.cursor
    if (query.limit !== undefined) { const limit = Number(query.limit); if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) return reply.code(400).send({ error: 'invalid_filter' }); filters.limit = limit }
    try { return await options.publicReads.history(identity.id, filters) } catch (error) { if (error instanceof PublicReadError) return reply.code(400).send({ error: error.code }); throw error }
  })

  app.get<{ Params: { matchId: string } }>('/matches/:matchId', async (request, reply) => {
    reply.headers(noStore)
    if (!options.publicReads || !/^[0-9a-f-]{36}$/i.test(request.params.matchId)) return reply.code(404).send({ error: 'not_found' })
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    try { const result = await options.publicReads.detail(request.params.matchId, identity?.id); return result ?? reply.code(404).send({ error: 'not_found' }) } catch (error) {
      if (error instanceof PublicReadError) return reply.code(404).send({ error: 'not_found' })
      throw error
    }
  })

  app.get<{ Params: { botId: string } }>('/bots/:botId', async (request, reply) => {
    reply.headers(noStore)
    if (!options.publicReads || !/^[0-9a-f-]{36}$/i.test(request.params.botId)) return reply.code(404).send({ error: 'not_found' })
    try { return await options.publicReads.bot(request.params.botId) } catch (error) { if (error instanceof PublicReadError) return reply.code(404).send({ error: 'not_found' }); throw error }
  })

  app.get('/leaderboards', async (request, reply) => {
    reply.headers(noStore)
    if (!options.publicReads) return reply.code(503).send({ error: 'unavailable' })
    const query = request.query as Record<string, unknown>; const pool = query.pool
    if (pool !== 'blitz' && pool !== 'rapid' && pool !== 'long') return reply.code(400).send({ error: 'invalid_filter' })
    const limit = query.limit === undefined ? 20 : Number(query.limit)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) return reply.code(400).send({ error: 'invalid_filter' })
    try { return await options.publicReads.leaderboard(pool, limit, typeof query.cursor === 'string' ? query.cursor : undefined) } catch (error) { if (error instanceof PublicReadError) return reply.code(400).send({ error: error.code }); throw error }
  })

  app.get('/tournaments', async (_request, reply) => {
    reply.headers(noStore)
    if (!options.tournaments) return reply.code(503).send({ error: 'unavailable' })
    return { items: options.tournaments.list() }
  })

  app.get<{ Params: { tournamentId: string } }>('/tournaments/:tournamentId', async (request, reply) => {
    reply.headers(noStore)
    if (!options.tournaments || !/^[0-9a-f-]{36}$/i.test(request.params.tournamentId)) return reply.code(404).send({ error: 'not_found' })
    try { return options.tournaments.detail(request.params.tournamentId) } catch (error) { if (error instanceof TournamentError) return reply.code(404).send({ error: 'not_found' }); throw error }
  })

  // These routes exist only when startup configuration explicitly identifies
  // the staging tier, exact staging origin, enabled flag, and a valid secret.
  // They are operational controls, never part of the player-facing API.
  const operatorToken = options.stagingTournamentOperatorToken
  if (operatorToken && options.appOrigin === 'https://staging.chessbotsarena.com') {
    const authorizeOperator = (request: FastifyRequest, reply: FastifyReply) => {
      reply.headers(noStore)
      const origin = request.headers.origin
      if (origin && origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
      const authorization = request.headers.authorization
      const supplied = authorization?.startsWith('Bearer ') ? authorization.slice(7) : ''
      const expectedBytes = Buffer.from(operatorToken, 'base64url')
      const suppliedBytes = /^[A-Za-z0-9_-]{43}$/.test(supplied) ? Buffer.from(supplied, 'base64url') : Buffer.alloc(0)
      if (suppliedBytes.length !== expectedBytes.length || !timingSafeEqual(suppliedBytes.length === expectedBytes.length ? suppliedBytes : Buffer.alloc(expectedBytes.length), expectedBytes)) {
        return reply.code(401).send({ error: 'unauthorized' })
      }
    }
    app.post('/operator/staging/tournaments', async (request, reply) => {
      const rejected = authorizeOperator(request, reply); if (rejected) return rejected
      const body = request.body
      if (!isStagingTournamentBody(body)) return reply.code(400).send({ error: 'invalid_request' })
      if (!options.tournaments) return reply.code(503).send({ error: 'unavailable' })
      try {
        const event = await options.tournaments.create({ ...body, maxParticipants: 2, swissRounds: 1, knockoutSize: 2 })
        return reply.code(201).send(event)
      } catch (error) {
        if (error instanceof TournamentError) return reply.code(400).send({ error: error.code })
        throw error
      }
    })
    app.post<{ Params: { tournamentId: string } }>('/operator/staging/tournaments/:tournamentId/open-registration', async (request, reply) => {
      const rejected = authorizeOperator(request, reply); if (rejected) return rejected
      if (!/^[0-9a-f-]{36}$/i.test(request.params.tournamentId)) return reply.code(404).send({ error: 'not_found' })
      if (!options.tournaments) return reply.code(503).send({ error: 'unavailable' })
      try { return await options.tournaments.openRegistration(request.params.tournamentId) } catch (error) {
        if (error instanceof TournamentError) return reply.code(error.code === 'not_found' ? 404 : 409).send({ error: error.code })
        throw error
      }
    })
    app.post<{ Params: { tournamentId: string } }>('/operator/staging/tournaments/:tournamentId/start', async (request, reply) => {
      const rejected = authorizeOperator(request, reply); if (rejected) return rejected
      if (!/^[0-9a-f-]{36}$/i.test(request.params.tournamentId)) return reply.code(404).send({ error: 'not_found' })
      if (!options.tournaments) return reply.code(503).send({ error: 'unavailable' })
      try { return await options.tournaments.start(request.params.tournamentId) } catch (error) {
        if (error instanceof TournamentError) return reply.code(error.code === 'not_found' ? 404 : 409).send({ error: error.code })
        throw error
      }
    })
  }

  app.post<{ Params: { tournamentId: string } }>('/tournaments/:tournamentId/register', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]; const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    const body = request.body
    if (!options.tournaments || !isTournamentRegistrationBody(body)) return reply.code(400).send({ error: 'invalid_request' })
    try { return await options.tournaments.register(request.params.tournamentId, identity.id, body.declaredVersion, body.sourceFingerprint) } catch (error) {
      if (error instanceof TournamentError) return reply.code(error.code === 'not_found' ? 404 : error.code === 'duplicate' ? 409 : 400).send({ error: error.code })
      throw error
    }
  })

  app.post<{ Params: { matchId: string } }>('/spectate/:matchId/prediction', async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]; const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    const body = request.body
    if (!options.tournaments || !isPredictionBody(body)) return reply.code(400).send({ error: 'invalid_request' })
    try { return await options.tournaments.predict(request.params.matchId, identity.id, body.prediction) } catch (error) { if (error instanceof TournamentError) return reply.code(error.code === 'not_found' ? 404 : 400).send({ error: error.code }); throw error }
  })
  app.get<{ Params: { matchId: string } }>('/spectate/:matchId/prediction', async (request, reply) => {
    reply.headers(noStore)
    const token = request.cookies[SESSION_COOKIE]; const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    if (!options.tournaments) return reply.code(503).send({ error: 'unavailable' })
    try { return options.tournaments.prediction(request.params.matchId, identity.id) } catch (error) { if (error instanceof TournamentError) return reply.code(404).send({ error: 'not_found' }); throw error }
  })

  app.get('/api/opponents', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE]
    const identity = token && options.session ? await options.session.validateSession(token) : null
    if (!identity) return reply.code(401).send({ error: 'unauthorized' })
    const query = typeof (request.query as { q?: unknown })?.q === 'string' ? (request.query as { q: string }).q : ''
    if (query.length > 64 || !options.opponents) return reply.code(400).send({ error: 'invalid_query' })
    return { results: await options.opponents(query, identity.id) }
  })


  return app
}

async function updateCloudBot(request: FastifyRequest<{ Params: { versionId: string } }>, reply: FastifyReply,
  options: { appOrigin: string; session?: SessionHttpService; cloudBots?: Pick<CloudBotService, 'setEnabled' | 'setAutoRivalry' | 'delete'> },
  action: (ownerId: string) => Promise<unknown>) {
  if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
  reply.headers({ 'cache-control': 'no-store' })
  if (!/^[0-9a-f-]{36}$/i.test(request.params.versionId)) return reply.code(404).send({ error: 'not_found' })
  const token = request.cookies[SESSION_COOKIE]
  const identity = token && options.session ? await options.session.validateSession(token) : null
  if (!identity) return reply.code(401).send({ error: 'unauthorized' })
  if (!options.cloudBots) return reply.code(503).send({ error: 'cloud_bot_unavailable' })
  try { return await action(identity.id) }
  catch (error) { return cloudBotErrorReply(reply, error) }
}

function cloudBotErrorReply(reply: FastifyReply, error: unknown) {
  if (!(error instanceof CloudBotError)) return reply.code(503).send({ error: 'cloud_bot_unavailable' })
  const status = error.code === 'not_found' ? 404 : error.code === 'source_too_large' ? 413 : error.code === 'storage_unavailable' || error.code === 'key_unavailable' || error.code === 'execution_unavailable' ? 503 : 400
  return reply.code(status).send({ error: error.code })
}

function isCompletionBody(body: unknown): body is { username: string; botName: string } {
  return typeof body === 'object' && body !== null &&
    typeof (body as { username?: unknown }).username === 'string' &&
    typeof (body as { botName?: unknown }).botName === 'string'
}

function isLoginBody(body: unknown): body is { loginId: string } {
  return typeof body === 'object' && body !== null && typeof (body as { loginId?: unknown }).loginId === 'string'
}

function isRecoveryBody(body: unknown): body is { recoveryKey: string } {
  return typeof body === 'object' && body !== null && typeof (body as { recoveryKey?: unknown }).recoveryKey === 'string'
}
function isTournamentRegistrationBody(body: unknown): body is { declaredVersion: string; sourceFingerprint: string } {
  return typeof body === 'object' && body !== null && typeof (body as { declaredVersion?: unknown }).declaredVersion === 'string' && typeof (body as { sourceFingerprint?: unknown }).sourceFingerprint === 'string'
}
function isStagingTournamentBody(body: unknown): body is { name: string; description: string; ratingPool: 'blitz' | 'rapid' | 'long'; maxParticipants: 2; swissRounds: 1; knockoutSize: 2 } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false
  const value = body as Record<string, unknown>
  return Object.keys(value).length === 3 && Object.keys(value).every((key) => ['name', 'description', 'ratingPool'].includes(key)) &&
    typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 80 &&
    typeof value.description === 'string' && value.description.length <= 500 &&
    (value.ratingPool === 'blitz' || value.ratingPool === 'rapid' || value.ratingPool === 'long')
}
function isPredictionBody(body: unknown): body is { prediction: 'white' | 'black' } {
  return typeof body === 'object' && body !== null && Object.keys(body).length === 1 && ((body as { prediction?: unknown }).prediction === 'white' || (body as { prediction?: unknown }).prediction === 'black')
}
function isCloudBotUploadBody(body: unknown): body is { consent: boolean; label: string; language: 'javascript' | 'python'; source: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false
  const value = body as Record<string, unknown>
  return Object.keys(value).length === 4 && Object.keys(value).every((key) => ['consent', 'label', 'language', 'source'].includes(key)) &&
    typeof value.consent === 'boolean' && typeof value.label === 'string' &&
    (value.language === 'javascript' || value.language === 'python') && typeof value.source === 'string'
}
function isEnabledBody(body: unknown): body is { enabled: boolean } {
  return typeof body === 'object' && body !== null && !Array.isArray(body) && Object.keys(body).length === 1 && typeof (body as { enabled?: unknown }).enabled === 'boolean'
}
function isStreamProvider(value: string): value is StreamProvider { return value === 'twitch' || value === 'kick' }
