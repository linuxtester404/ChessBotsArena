import { createHash } from 'node:crypto'
import { digestCredential, digestRateLimitIp, digestSessionToken, generateContinuationToken, generateLoginId, generateRecoveryKey, generateSessionToken, getPepper } from './credentials'
import type { RegistrationStore, RegistrationTransaction } from './store'

export const PENDING_REGISTRATION_LIFETIME_MS = 30 * 60 * 1000
export const REGISTRATION_RATE_LIMIT = 5
export const REGISTRATION_RATE_WINDOW_MS = 60 * 60 * 1000
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

export class RegistrationError extends Error {
  constructor(public readonly kind: 'invalid' | 'username_unavailable' = 'invalid') {
    super(kind === 'username_unavailable' ? 'Username unavailable' : 'Registration unavailable')
  }
}

const digestContinuation = (token: string) => createHash('sha256').update(token, 'utf8').digest('base64url')

export function createRegistrationService(store: RegistrationStore, options: { now?: () => Date; pepper?: Buffer } = {}) {
  const currentTime = options.now ?? (() => new Date())
  const pepper = () => options.pepper ?? getPepper()
  const credentialDigest = (secret: string) => digestCredential(secret, pepper()).toString('base64url')

  async function issueFirstSession(tx: RegistrationTransaction, userId: string, now: Date) {
    const sessionToken = generateSessionToken()
    await tx.createSession({
      userId,
      tokenDigest: digestSessionToken(sessionToken).toString('base64url'),
      issuedAt: now,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
      revokedAt: null,
    })
    return sessionToken
  }

  return {
    async start(ip: string) {
      const now = currentTime()
      const allowed = await store.consumeRateLimit('registration_start', digestRateLimitIp(ip, pepper()), REGISTRATION_RATE_LIMIT, REGISTRATION_RATE_WINDOW_MS, now)
      if (!allowed) return null
      await store.deleteExpiredPendingRegistrations(now)
      const loginId = generateLoginId()
      const recoveryKey = generateRecoveryKey()
      const continuationToken = generateContinuationToken()
      const expiresAt = new Date(now.getTime() + PENDING_REGISTRATION_LIFETIME_MS)
      await store.createPendingRegistration({
        loginIdDigest: credentialDigest(loginId),
        recoveryKeyDigest: credentialDigest(recoveryKey),
        continuationTokenDigest: digestContinuation(continuationToken),
        credentialsAcknowledgedAt: null,
        expiresAt,
        createdAt: now,
      })
      return { loginId, recoveryKey, continuationToken, expiresAt }
    },

    async acknowledge(continuationToken: string) {
      const digest = digestContinuation(continuationToken)
      const candidate = await store.findPendingByContinuationDigest(digest)
      if (candidate === null) throw new RegistrationError()
      await store.transaction(async (tx) => {
        const pending = await tx.lockPendingRegistration(candidate.id)
        const now = currentTime()
        if (pending === null || pending.continuationTokenDigest !== digest || pending.expiresAt <= now) {
          throw new RegistrationError()
        }
        await tx.acknowledgePendingRegistration(pending.id, now)
      })
    },

    async complete(continuationToken: string, input: { username: string; botName: string }) {
      const digest = digestContinuation(continuationToken)
      const candidate = await store.findPendingByContinuationDigest(digest)
      if (candidate === null) throw new RegistrationError()
      return store.transaction(async (tx) => {
        const pending = await tx.lockPendingRegistration(candidate.id)
        const now = currentTime()
        if (pending === null || pending.continuationTokenDigest !== digest || pending.expiresAt <= now || pending.credentialsAcknowledgedAt === null) {
          throw new RegistrationError()
        }
        try {
          const user = await tx.createUser({
            username: input.username,
            botName: input.botName,
            loginIdDigest: pending.loginIdDigest,
            recoveryKeyDigest: pending.recoveryKeyDigest,
          })
          const sessionToken = await issueFirstSession(tx, user.id, now)
          await tx.deletePendingRegistration(pending.id)
          return { user: { id: user.id, username: user.username, botName: user.botName }, sessionToken }
        } catch (error) {
          if (isUniqueUsernameError(error)) throw new RegistrationError('username_unavailable')
          throw error
        }
      })
    },
  }
}

function isUniqueUsernameError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505'
}
