import {
  digestCredential,
  digestSessionToken,
  generateLoginId,
  generateRecoveryKey,
  generateSessionToken,
  getPepper,
  verifyCredential,
} from './credentials'
import type { IdentitySession, IdentityStore, IdentityTransaction, IdentityUser } from './store'

const ABSOLUTE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000
const IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000
const MAX_ACTIVE_SESSIONS = 5
const INVALID_CREDENTIALS = 'Invalid credentials or account unavailable'

export class AuthenticationError extends Error {
  constructor() {
    super(INVALID_CREDENTIALS)
    this.name = 'AuthenticationError'
  }
}

export interface PublicIdentity {
  id: string
  username: string
  botName: string
}

export interface AuthenticatedIdentity extends PublicIdentity {
  sessionId: string
}

function publicIdentity(user: IdentityUser): PublicIdentity {
  return { id: user.id, username: user.username, botName: user.botName }
}

function usable(user: IdentityUser | null): user is IdentityUser {
  return user !== null && user.status === 'active' && user.deletedAt === null
}

function active(session: IdentitySession, now: Date): boolean {
  return session.revokedAt === null &&
    now.getTime() < session.expiresAt.getTime() &&
    now.getTime() - session.lastSeenAt.getTime() < IDLE_TIMEOUT_MS
}

export function createIdentityService(
  store: IdentityStore,
  options: { now?: () => Date; pepper?: Buffer } = {},
) {
  const currentTime = options.now ?? (() => new Date())
  const pepper = () => options.pepper ?? getPepper()
  const credentialDigest = (secret: string) => digestCredential(secret, pepper()).toString('base64url')
  const tokenDigest = (token: string) => digestSessionToken(token).toString('base64url')

  async function issueSession(tx: IdentityTransaction, userId: string, now: Date): Promise<string> {
    const token = generateSessionToken()
    await tx.createSession({
      userId,
      tokenDigest: tokenDigest(token),
      issuedAt: now,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + ABSOLUTE_LIFETIME_MS),
      revokedAt: null,
    })
    return token
  }

  return {
    async register(input: { username: string; botName: string }) {
      const loginId = generateLoginId()
      const recoveryKey = generateRecoveryKey()
      const loginIdDigest = credentialDigest(loginId)
      const recoveryKeyDigest = credentialDigest(recoveryKey)
      return store.transaction(async (tx) => {
        const user = await tx.createUser({ username: input.username, botName: input.botName, loginIdDigest, recoveryKeyDigest })
        const sessionToken = await issueSession(tx, user.id, currentTime())
        return { user: publicIdentity(user), loginId, recoveryKey, sessionToken }
      })
    },

    async login(loginId: string) {
      const digest = credentialDigest(loginId)
      const candidate = await store.findUserByLoginDigest(digest)
      if (!usable(candidate)) throw new AuthenticationError()

      return store.transaction(async (tx) => {
        const user = await tx.lockUser(candidate.id)
        // Recheck under the lock: recovery may have rotated credentials since lookup.
        if (!usable(user) || !verifyCredential(loginId, user.loginIdDigest, pepper())) {
          throw new AuthenticationError()
        }
        const now = currentTime()
        const idleCutoff = new Date(now.getTime() - IDLE_TIMEOUT_MS)
        const sessions = await tx.listActiveSessions(user.id, now, idleCutoff)
        // The repository orders by issued_at, then id, so this also repairs an
        // over-limit account without depending on an external cleanup job.
        for (const session of sessions.slice(0, Math.max(0, sessions.length - MAX_ACTIVE_SESSIONS + 1))) {
          await tx.revokeSession(session.id, now)
        }
        const sessionToken = await issueSession(tx, user.id, now)
        return { user: publicIdentity(user), sessionToken }
      })
    },

    async validateSession(sessionToken: string): Promise<AuthenticatedIdentity | null> {
      const digest = tokenDigest(sessionToken)
      const candidate = await store.findSessionByTokenDigest(digest)
      if (candidate === null) return null
      return store.transaction(async (tx) => {
        const user = await tx.lockUser(candidate.userId)
        if (!usable(user)) return null
        const session = await tx.findSessionByTokenDigest(digest)
        const now = currentTime()
        if (session === null || session.userId !== user.id || !active(session, now)) return null
        await tx.touchSession(session.id, now)
        return { ...publicIdentity(user), sessionId: session.id }
      })
    },

    async logout(sessionToken: string): Promise<void> {
      const digest = tokenDigest(sessionToken)
      const candidate = await store.findSessionByTokenDigest(digest)
      if (candidate === null) return
      await store.transaction(async (tx) => {
        const user = await tx.lockUser(candidate.userId)
        if (user === null) return
        const session = await tx.findSessionByTokenDigest(digest)
        if (session !== null && session.userId === user.id && session.revokedAt === null) {
          await tx.revokeSession(session.id, currentTime())
        }
      })
    },

    async recover(recoveryKey: string) {
      const digest = credentialDigest(recoveryKey)
      const candidate = await store.findUserByRecoveryDigest(digest)
      if (!usable(candidate)) throw new AuthenticationError()

      return store.transaction(async (tx) => {
        const user = await tx.lockUser(candidate.id)
        if (!usable(user) || !verifyCredential(recoveryKey, user.recoveryKeyDigest, pepper())) {
          throw new AuthenticationError()
        }
        const loginId = generateLoginId()
        const newRecoveryKey = generateRecoveryKey()
        const now = currentTime()
        await tx.replaceCredentialDigests(user.id, credentialDigest(loginId), credentialDigest(newRecoveryKey), now)
        await tx.revokeAllSessions(user.id, now)
        return { loginId, recoveryKey: newRecoveryKey }
      })
    },
  }
}
