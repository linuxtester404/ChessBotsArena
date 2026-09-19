import { describe, expect, it } from 'vitest'
import { digestCredential, digestSessionToken, generateLoginId, generateRecoveryKey, generateSessionToken } from '../src/identity/credentials'
import { AuthenticationError, createIdentityService } from '../src/identity/service'
import type {
  IdentitySession, IdentityStore, IdentityTransaction, IdentityUser,
  NewIdentitySession, NewIdentityUser,
} from '../src/identity/store'

const pepper = Buffer.alloc(32, 7) // deterministic test-only material
const credentialDigest = (secret: string) => digestCredential(secret, pepper).toString('base64url')
const tokenDigest = (secret: string) => digestSessionToken(secret).toString('base64url')

class MemoryStore implements IdentityStore, IdentityTransaction {
  users: IdentityUser[] = []
  sessions: IdentitySession[] = []
  private nextId = 0
  private queue: Promise<void> = Promise.resolve()
  failNextSessionInsert = false

  async transaction<T>(work: (tx: IdentityTransaction) => Promise<T>): Promise<T> {
    const previous = this.queue
    let release!: () => void
    this.queue = new Promise<void>((resolve) => { release = resolve })
    await previous
    const usersBefore = structuredClone(this.users)
    const sessionsBefore = structuredClone(this.sessions)
    try {
      return await work(this)
    } catch (error) {
      this.users = usersBefore
      this.sessions = sessionsBefore
      throw error
    } finally {
      release()
    }
  }

  async createUser(input: NewIdentityUser): Promise<IdentityUser> {
    const now = new Date('2026-09-19T00:00:00Z')
    const user: IdentityUser = {
      ...input, id: `user-${++this.nextId}`, status: 'active', deletedAt: null,
      createdAt: now, updatedAt: now,
    }
    this.users.push(user)
    return user
  }
  async findUserByLoginDigest(digest: string) {
    return this.users.find((user) => user.loginIdDigest === digest) ?? null
  }
  async findUserByRecoveryDigest(digest: string) {
    return this.users.find((user) => user.recoveryKeyDigest === digest) ?? null
  }
  async lockUser(userId: string) {
    return this.users.find((user) => user.id === userId) ?? null
  }
  async findSessionByTokenDigest(digest: string) {
    return this.sessions.find((session) => session.tokenDigest === digest) ?? null
  }
  async createSession(input: NewIdentitySession): Promise<IdentitySession> {
    if (this.failNextSessionInsert) {
      this.failNextSessionInsert = false
      throw new Error('test insert failure')
    }
    const session: IdentitySession = { ...input, id: `session-${++this.nextId}` }
    this.sessions.push(session)
    return session
  }
  async listActiveSessions(userId: string, now: Date, idleCutoff: Date) {
    return this.sessions.filter((session) => session.userId === userId && session.revokedAt === null &&
      session.expiresAt > now && session.lastSeenAt > idleCutoff)
      .sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || a.id.localeCompare(b.id))
  }
  async revokeSession(sessionId: string, now: Date) {
    const session = this.sessions.find((item) => item.id === sessionId)
    if (session && session.revokedAt === null) session.revokedAt = now
  }
  async revokeAllSessions(userId: string, now: Date) {
    for (const session of this.sessions) {
      if (session.userId === userId && session.revokedAt === null) session.revokedAt = now
    }
  }
  async touchSession(sessionId: string, now: Date) {
    const session = this.sessions.find((item) => item.id === sessionId)
    if (session) session.lastSeenAt = now
  }
  async replaceCredentialDigests(userId: string, loginDigest: string, recoveryDigest: string, now: Date) {
    const user = this.users.find((item) => item.id === userId)
    if (user) Object.assign(user, { loginIdDigest: loginDigest, recoveryKeyDigest: recoveryDigest, updatedAt: now })
  }
}

function fixture() {
  const store = new MemoryStore()
  let now = new Date('2026-09-19T12:00:00Z')
  const service = createIdentityService(store, { pepper, now: () => new Date(now) })
  // Phase 2B2A owns real registration. This fixture represents an account
  // that has already completed that credentials-first flow.
  const register = async () => {
    const loginId = generateLoginId()
    const recoveryKey = generateRecoveryKey()
    const user = await store.createUser({
      username: 'KALI', botName: 'PHANTOM', loginIdDigest: credentialDigest(loginId), recoveryKeyDigest: credentialDigest(recoveryKey),
    })
    const sessionToken = generateSessionToken()
    await store.createSession({
      userId: user.id, tokenDigest: tokenDigest(sessionToken), issuedAt: now, createdAt: now, lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 30 * 86400000), revokedAt: null,
    })
    return { user: { id: user.id, username: user.username, botName: user.botName }, loginId, recoveryKey, sessionToken }
  }
  const advance = (milliseconds: number) => { now = new Date(now.getTime() + milliseconds) }
  return { store, service, register, advance, currentTime: () => now }
}

describe('Phase 2B1 identity service', () => {
  it('uses a completed credentials-first registration fixture with only digests persisted', async () => {
    const { store, register } = fixture()
    const result = await register()
    expect(result.loginId).toMatch(/^cba_[A-Za-z0-9_-]{43}$/)
    expect(result.recoveryKey).toMatch(/^cbar_[A-Za-z0-9_-]{43}$/)
    expect(result.loginId).not.toBe(result.recoveryKey)
    expect(result.user).toEqual({ id: store.users[0]?.id, username: 'KALI', botName: 'PHANTOM' })
    expect(store.users[0]?.loginIdDigest).toBe(credentialDigest(result.loginId))
    expect(store.users[0]?.recoveryKeyDigest).toBe(credentialDigest(result.recoveryKey))
    expect(store.sessions[0]?.tokenDigest).toBe(tokenDigest(result.sessionToken))
    expect(store.sessions[0]?.issuedAt).toEqual(store.sessions[0]?.createdAt)
    expect(store.sessions[0]?.issuedAt).toEqual(store.sessions[0]?.lastSeenAt)
    expect(store.sessions[0]?.expiresAt.getTime() - store.sessions[0]!.issuedAt.getTime()).toBe(30 * 86400000)
    expect(JSON.stringify({ users: store.users, sessions: store.sessions })).not.toContain(result.loginId)
    expect(JSON.stringify({ users: store.users, sessions: store.sessions })).not.toContain(result.recoveryKey)
    expect(JSON.stringify({ users: store.users, sessions: store.sessions })).not.toContain(result.sessionToken)
  })

  it('logs in with Login ID, creates a fresh session, and leaves credentials unchanged', async () => {
    const { store, service, register } = fixture()
    const first = await register()
    const before = [store.users[0]?.loginIdDigest, store.users[0]?.recoveryKeyDigest]
    const login = await service.login(first.loginId)
    expect(login.sessionToken).not.toBe(first.sessionToken)
    expect(store.sessions).toHaveLength(2)
    expect([store.users[0]?.loginIdDigest, store.users[0]?.recoveryKeyDigest]).toEqual(before)
    expect(login.user).toEqual(first.user)
  })

  it('rejects unknown or inactive Login IDs with the same generic error', async () => {
    const { store, service, register } = fixture()
    const first = await register()
    await expect(service.login('unknown-secret')).rejects.toThrow(AuthenticationError)
    store.users[0]!.status = 'disabled'
    await expect(service.login(first.loginId)).rejects.toThrow('Invalid credentials or account unavailable')
    await expect(service.login(first.recoveryKey)).rejects.toThrow(AuthenticationError)
  })

  it('allows five active sessions, then revokes the oldest by issued_at for the sixth', async () => {
    const { store, service, register, advance, currentTime } = fixture()
    const first = await register()
    for (let i = 0; i < 4; i++) {
      advance(1000)
      await service.login(first.loginId)
    }
    expect(store.sessions.filter((session) => session.revokedAt === null)).toHaveLength(5)
    // Make creation order disagree with issue order; the second row is oldest.
    store.sessions[0]!.issuedAt = new Date(currentTime().getTime() - 500)
    store.sessions[1]!.issuedAt = new Date(currentTime().getTime() - 10000)
    advance(1000)
    const sixth = await service.login(first.loginId)
    expect(store.sessions[1]?.revokedAt).toEqual(currentTime())
    expect(store.sessions[0]?.revokedAt).toBeNull()
    expect(store.sessions[5]?.tokenDigest).toBe(tokenDigest(sixth.sessionToken))
    expect(store.sessions.filter((session) => session.revokedAt === null)).toHaveLength(5)
  })

  it('does not count revoked, absolute-expired, or idle-expired sessions', async () => {
    const { store, service, register, advance, currentTime } = fixture()
    const first = await register()
    for (let i = 0; i < 4; i++) {
      advance(1000)
      await service.login(first.loginId)
    }
    store.sessions[0]!.revokedAt = currentTime()
    store.sessions[1]!.expiresAt = currentTime()
    store.sessions[2]!.lastSeenAt = new Date(currentTime().getTime() - 7 * 86400000)
    advance(1000)
    await service.login(first.loginId)
    expect(store.sessions[3]?.revokedAt).toBeNull()
    expect(store.sessions[4]?.revokedAt).toBeNull()
    expect(store.sessions[5]?.revokedAt).toBeNull()
  })

  it('keeps at most five active sessions under concurrent logins', async () => {
    const { store, service, register, currentTime } = fixture()
    const first = await register()
    await Promise.all(Array.from({ length: 12 }, () => service.login(first.loginId)))
    const active = await store.listActiveSessions(store.users[0]!.id, currentTime(), new Date(currentTime().getTime() - 7 * 86400000))
    expect(active).toHaveLength(5)
    expect(store.sessions).toHaveLength(13)
  })

  it('validates and refreshes a live session, returning only public context', async () => {
    const { store, service, register, advance, currentTime } = fixture()
    const first = await register()
    advance(1000)
    const identity = await service.validateSession(first.sessionToken)
    expect(identity).toEqual({ ...first.user, sessionId: store.sessions[0]?.id })
    expect(store.sessions[0]?.lastSeenAt).toEqual(currentTime())
    expect(JSON.stringify(identity)).not.toContain('Digest')
  })

  it.each(['revoked', 'absolute-expired', 'idle-expired', 'deleted', 'inactive'] as const)(
    'rejects a %s session without refreshing it', async (caseName) => {
      const { store, service, register, advance, currentTime } = fixture()
      const first = await register()
      advance(1000)
      if (caseName === 'revoked') store.sessions[0]!.revokedAt = currentTime()
      if (caseName === 'absolute-expired') store.sessions[0]!.expiresAt = currentTime()
      if (caseName === 'idle-expired') store.sessions[0]!.lastSeenAt = new Date(currentTime().getTime() - 7 * 86400000)
      if (caseName === 'deleted') store.users[0]!.deletedAt = currentTime()
      if (caseName === 'inactive') store.users[0]!.status = 'disabled'
      const lastSeen = store.sessions[0]!.lastSeenAt
      expect(await service.validateSession(first.sessionToken)).toBeNull()
      expect(store.sessions[0]!.lastSeenAt).toEqual(lastSeen)
    },
  )

  it('revokes the current session on logout and remains idempotent', async () => {
    const { store, service, register } = fixture()
    const first = await register()
    await service.logout(first.sessionToken)
    expect(store.sessions[0]?.revokedAt).not.toBeNull()
    expect(await service.validateSession(first.sessionToken)).toBeNull()
    await expect(service.logout(first.sessionToken)).resolves.toBeUndefined()
    await expect(service.logout('unknown-token')).resolves.toBeUndefined()
  })

  it('rotates both credentials, revokes all sessions, and creates none during recovery', async () => {
    const { store, service, register } = fixture()
    const first = await register()
    const login = await service.login(first.loginId)
    const beforeCount = store.sessions.length
    const replacement = await service.recover(first.recoveryKey)
    expect(replacement.loginId).not.toBe(first.loginId)
    expect(replacement.recoveryKey).not.toBe(first.recoveryKey)
    expect(store.users[0]?.loginIdDigest).toBe(credentialDigest(replacement.loginId))
    expect(store.users[0]?.recoveryKeyDigest).toBe(credentialDigest(replacement.recoveryKey))
    expect(store.sessions).toHaveLength(beforeCount)
    expect(store.sessions.every((session) => session.revokedAt !== null)).toBe(true)
    expect(await service.validateSession(first.sessionToken)).toBeNull()
    expect(await service.validateSession(login.sessionToken)).toBeNull()
    await expect(service.login(first.loginId)).rejects.toThrow(AuthenticationError)
    await expect(service.recover(first.recoveryKey)).rejects.toThrow(AuthenticationError)
    await expect(service.login(replacement.loginId)).resolves.toHaveProperty('sessionToken')
    const persisted = JSON.stringify({ users: store.users, sessions: store.sessions })
    expect(persisted).not.toContain(replacement.loginId)
    expect(persisted).not.toContain(replacement.recoveryKey)
  })

  it('rejects a stale concurrent recovery after the first recovery rotates credentials', async () => {
    const { store, service, register } = fixture()
    const first = await register()
    const attempts = await Promise.allSettled([
      service.recover(first.recoveryKey),
      service.recover(first.recoveryKey),
    ])
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(1)
    const rejected = attempts.find((attempt) => attempt.status === 'rejected')
    expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(AuthenticationError)
    expect(store.sessions).toHaveLength(1)
    expect(store.sessions[0]?.revokedAt).not.toBeNull()
  })

  it('does not leave an old-Login-ID session valid when login races recovery', async () => {
    const { store, service, register } = fixture()
    const first = await register()
    const results = await Promise.allSettled([
      service.login(first.loginId),
      service.recover(first.recoveryKey),
    ])
    expect(results[1]?.status).toBe('fulfilled')
    // Login may acquire the row lock first, but recovery then revokes every
    // session; if recovery acquires it first, the stale Login ID is rejected.
    expect(store.sessions.every((session) => session.revokedAt !== null)).toBe(true)
    await expect(service.login(first.loginId)).rejects.toThrow(AuthenticationError)
    expect(await service.validateSession(first.sessionToken)).toBeNull()
  })

  it('never includes supplied credentials or tokens in service errors', async () => {
    const { service } = fixture()
    const loginId = 'cba_supplied-private-login'
    const recoveryKey = 'cbar_supplied-private-recovery'
    for (const [secret, operation] of [
      [loginId, () => service.login(loginId)],
      [recoveryKey, () => service.recover(recoveryKey)],
    ] as const) {
      await expect(operation()).rejects.toSatisfy((error: Error) =>
        error instanceof AuthenticationError && !error.message.includes(secret))
    }
    expect(await service.validateSession('supplied-private-session-token')).toBeNull()
  })
})
