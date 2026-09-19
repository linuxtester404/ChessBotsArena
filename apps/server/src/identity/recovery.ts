import { createHash } from 'node:crypto'
import { digestCredential, digestRateLimitIp, generateContinuationToken, generateLoginId, generateRecoveryKey, getPepper, verifyCredential } from './credentials'
import { AuthenticationError } from './service'
import type { RegistrationStore, RegistrationTransaction } from './store'

export const RECOVERY_RATE_WINDOW_MS = 60 * 60 * 1000
export const PENDING_RECOVERY_LIFETIME_MS = 30 * 60 * 1000
const RECOVERY_IP_LIMIT = 5

const digestContinuation = (token: string) => createHash('sha256').update(token, 'utf8').digest('base64url')

function usable(user: { status: string; deletedAt: Date | null } | null): user is { status: string; deletedAt: Date | null } {
  return user !== null && user.status === 'active' && user.deletedAt === null
}

export class RecoveryError extends Error {
  constructor() { super('Recovery unavailable'); this.name = 'RecoveryError' }
}

export function createRecoveryRateLimiter(store: RegistrationStore, options: { now?: () => Date; pepper?: Buffer } = {}) {
  const currentTime = options.now ?? (() => new Date())
  const pepper = () => options.pepper ?? getPepper()
  return {
    async allow(ip: string): Promise<boolean> {
      return store.consumeRateLimit(
        'recovery_ip',
        digestRateLimitIp(ip, pepper()),
        RECOVERY_IP_LIMIT,
        RECOVERY_RATE_WINDOW_MS,
        currentTime(),
      )
    },
  }
}

export function createRecoveryService(store: RegistrationStore, options: { now?: () => Date; pepper?: Buffer } = {}) {
  const currentTime = options.now ?? (() => new Date())
  const pepper = () => options.pepper ?? getPepper()
  const credentialDigest = (secret: string) => digestCredential(secret, pepper()).toString('base64url')

  async function install(tx: RegistrationTransaction, userId: string, loginDigest: string, recoveryDigest: string, now: Date) {
    await tx.replaceCredentialDigests(userId, loginDigest, recoveryDigest, now)
    await tx.revokeAllSessions(userId, now)
  }

  return {
    async start(recoveryKey: string) {
      const digest = credentialDigest(recoveryKey)
      const candidate = await store.findUserByRecoveryDigest(digest)
      if (!usable(candidate)) throw new AuthenticationError()
      const now = currentTime()
      await store.deleteExpiredPendingRecoveries(now)
      return store.transaction(async (tx) => {
        const user = await tx.lockUser(candidate.id)
        if (!usable(user) || !verifyCredential(recoveryKey, user.recoveryKeyDigest, pepper())) throw new AuthenticationError()
        const loginId = generateLoginId()
        const newRecoveryKey = generateRecoveryKey()
        const continuationToken = generateContinuationToken()
        const expiresAt = new Date(now.getTime() + PENDING_RECOVERY_LIFETIME_MS)
        await tx.deletePendingRecoveryForUser(user.id)
        await tx.createPendingRecovery({
          userId: user.id,
          newLoginIdDigest: credentialDigest(loginId),
          newRecoveryKeyDigest: credentialDigest(newRecoveryKey),
          continuationTokenDigest: digestContinuation(continuationToken),
          expiresAt,
          createdAt: now,
        })
        return { loginId, recoveryKey: newRecoveryKey, continuationToken, expiresAt }
      })
    },

    async confirm(continuationToken: string): Promise<void> {
      const continuationDigest = digestContinuation(continuationToken)
      const candidate = await store.findPendingRecoveryByContinuationDigest(continuationDigest)
      if (candidate === null) throw new RecoveryError()
      await store.transaction(async (tx) => {
        // Every recovery mutation locks user first, then its pending row.
        const user = await tx.lockUser(candidate.userId)
        const pending = await tx.lockPendingRecovery(candidate.id)
        const now = currentTime()
        if (!usable(user) || pending === null || pending.userId !== candidate.userId ||
          pending.continuationTokenDigest !== continuationDigest || pending.expiresAt <= now) {
          throw new RecoveryError()
        }
        await install(tx, user.id, pending.newLoginIdDigest, pending.newRecoveryKeyDigest, now)
        await tx.deletePendingRecovery(pending.id)
      })
    },
  }
}
