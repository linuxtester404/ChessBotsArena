import { describe, expect, it } from 'vitest'
import { digestCredential, digestSessionToken, generateLoginId, generateRecoveryKey, generateSessionToken } from '../src/identity/credentials'
import { createRecoveryService, PENDING_RECOVERY_LIFETIME_MS, RecoveryError } from '../src/identity/recovery'
import { createIdentityService, AuthenticationError } from '../src/identity/service'
import type { IdentitySession, IdentityUser, NewIdentitySession, NewIdentityUser, NewPendingRecovery, NewPendingRegistration, PendingRecovery, PendingRegistration, RegistrationStore, RegistrationTransaction } from '../src/identity/store'

const pepper = Buffer.alloc(32, 11)
const digest = (value: string) => digestCredential(value, pepper).toString('base64url')

class MemoryStore implements RegistrationStore, RegistrationTransaction {
  users: IdentityUser[] = []; sessions: IdentitySession[] = []; pendingRegistrations: PendingRegistration[] = []; pendingRecoveries: PendingRecovery[] = []; rateLimits: never[] = []
  private id = 0; private queue: Promise<void> = Promise.resolve()
  beforeNextUserLock?: (user: IdentityUser) => void
  async transaction<T>(work: (tx: RegistrationTransaction) => Promise<T>) { const prior = this.queue; let release!: () => void; this.queue = new Promise(resolve => { release = resolve }); await prior; const snapshot = structuredClone([this.users, this.sessions, this.pendingRecoveries]); try { return await work(this) } catch (error) { [this.users, this.sessions, this.pendingRecoveries] = snapshot; throw error } finally { release() } }
  async createUser(input: NewIdentityUser) { const now = new Date('2026-09-19T00:00:00Z'); const user: IdentityUser = { ...input, id: `u${++this.id}`, status: 'active', deletedAt: null, createdAt: now, updatedAt: now }; this.users.push(user); return user }
  async findUserByLoginDigest(value: string) { return this.users.find(user => user.loginIdDigest === value) ?? null }
  async findUserByRecoveryDigest(value: string) { return this.users.find(user => user.recoveryKeyDigest === value) ?? null }
  async lockUser(id: string) { const user = this.users.find(row => row.id === id) ?? null; if (user && this.beforeNextUserLock) { const hook = this.beforeNextUserLock; this.beforeNextUserLock = undefined; hook(user) }; return user }
  async createSession(input: NewIdentitySession) { const row: IdentitySession = { ...input, id: `s${++this.id}` }; this.sessions.push(row); return row }
  async findSessionByTokenDigest(value: string) { return this.sessions.find(session => session.tokenDigest === value) ?? null }
  async listActiveSessions(userId: string, now: Date, idle: Date) { return this.sessions.filter(session => session.userId === userId && session.revokedAt === null && session.expiresAt > now && session.lastSeenAt > idle) }
  async revokeSession(id: string, now: Date) { const row = this.sessions.find(session => session.id === id); if (row) row.revokedAt = now }
  async revokeAllSessions(userId: string, now: Date) { this.sessions.filter(session => session.userId === userId && session.revokedAt === null).forEach(session => { session.revokedAt = now }) }
  async touchSession(id: string, now: Date) { const row = this.sessions.find(session => session.id === id); if (row) row.lastSeenAt = now }
  async replaceCredentialDigests(userId: string, login: string, recovery: string, now: Date) { const user = this.users.find(row => row.id === userId); if (user) Object.assign(user, { loginIdDigest: login, recoveryKeyDigest: recovery, updatedAt: now }) }
  async createPendingRegistration(input: NewPendingRegistration) { const row: PendingRegistration = { ...input, id: `pr${++this.id}` }; this.pendingRegistrations.push(row); return row }
  async findPendingByContinuationDigest(value: string) { return this.pendingRegistrations.find(row => row.continuationTokenDigest === value) ?? null }
  async acknowledgePendingRegistration() {}
  async deleteExpiredPendingRegistrations() {}
  async consumeRateLimit() { return true }
  async lockPendingRegistration() { return null }
  async deletePendingRegistration() {}
  async createPendingRecovery(input: NewPendingRecovery) { const row: PendingRecovery = { ...input, id: `r${++this.id}` }; this.pendingRecoveries.push(row); return row }
  async findPendingRecoveryByContinuationDigest(value: string) { return this.pendingRecoveries.find(row => row.continuationTokenDigest === value) ?? null }
  async lockPendingRecovery(id: string) { return this.pendingRecoveries.find(row => row.id === id) ?? null }
  async deletePendingRecovery(id: string) { this.pendingRecoveries = this.pendingRecoveries.filter(row => row.id !== id) }
  async deletePendingRecoveryForUser(userId: string) { this.pendingRecoveries = this.pendingRecoveries.filter(row => row.userId !== userId) }
  async deleteExpiredPendingRecoveries(now: Date) { this.pendingRecoveries = this.pendingRecoveries.filter(row => row.expiresAt >= now) }
}

function fixture() {
  const store = new MemoryStore(); let now = new Date('2026-09-19T12:00:00Z')
  const identity = createIdentityService(store, { pepper, now: () => new Date(now) }); const recovery = createRecoveryService(store, { pepper, now: () => new Date(now) })
  const register = async () => { const loginId = generateLoginId(), recoveryKey = generateRecoveryKey(), user = await store.createUser({ username: 'KALI', botName: 'PHANTOM', loginIdDigest: digest(loginId), recoveryKeyDigest: digest(recoveryKey) }); const sessionToken = generateSessionToken(); await store.createSession({ userId: user.id, tokenDigest: digestSessionToken(sessionToken).toString('base64url'), issuedAt: now, createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + 86400000), revokedAt: null }); return { loginId, recoveryKey, sessionToken } }
  return { store, identity, recovery, register, advance: (ms: number) => { now = new Date(now.getTime() + ms) } }
}

describe('two-step recovery service', () => {
  it('keeps account credentials and sessions valid until confirmation, then atomically replaces them', async () => {
    const { store, identity, recovery, register } = fixture(); const original = await register(); const before = [store.users[0]?.loginIdDigest, store.users[0]?.recoveryKeyDigest]
    const pending = await recovery.start(original.recoveryKey)
    expect([store.users[0]?.loginIdDigest, store.users[0]?.recoveryKeyDigest]).toEqual(before); expect(store.sessions[0]?.revokedAt).toBeNull(); expect(store.pendingRecoveries).toHaveLength(1)
    const persistedPending = JSON.stringify(store.pendingRecoveries)
    expect(persistedPending).not.toContain(original.recoveryKey); expect(persistedPending).not.toContain(pending.loginId); expect(persistedPending).not.toContain(pending.recoveryKey); expect(persistedPending).not.toContain(pending.continuationToken)
    await expect(identity.login(original.loginId)).resolves.toHaveProperty('sessionToken'); await expect(identity.login(pending.loginId)).rejects.toThrow(AuthenticationError); await expect(recovery.start(pending.recoveryKey)).rejects.toThrow(AuthenticationError)
    await recovery.confirm(pending.continuationToken)
    expect(store.pendingRecoveries).toHaveLength(0); expect(store.sessions.every(session => session.revokedAt !== null)).toBe(true)
    await expect(identity.login(original.loginId)).rejects.toThrow(AuthenticationError); await expect(recovery.start(original.recoveryKey)).rejects.toThrow(AuthenticationError)
    await expect(identity.login(pending.loginId)).resolves.toHaveProperty('sessionToken'); await expect(recovery.start(pending.recoveryKey)).resolves.toHaveProperty('continuationToken')
  })

  it('makes newest pending recovery authoritative and safely consumes confirmation', async () => {
    const { store, identity, recovery, register } = fixture(); const original = await register(); const [first, second] = await Promise.all([recovery.start(original.recoveryKey), recovery.start(original.recoveryKey)])
    await expect(identity.login(original.loginId)).resolves.toHaveProperty('sessionToken'); expect(store.sessions[0]?.revokedAt).toBeNull()
    expect(store.pendingRecoveries).toHaveLength(1)
    const confirmations = await Promise.allSettled([recovery.confirm(first.continuationToken), recovery.confirm(second.continuationToken)])
    expect(confirmations.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(confirmations.filter(result => result.status === 'rejected')).toHaveLength(1)
    const winner = confirmations[0]?.status === 'fulfilled' ? first : second
    expect(store.pendingRecoveries).toHaveLength(0); expect(store.sessions.every(session => session.revokedAt !== null)).toBe(true)
    await expect(identity.login(original.loginId)).rejects.toThrow(AuthenticationError); await expect(recovery.start(original.recoveryKey)).rejects.toThrow(AuthenticationError); await expect(identity.login(winner.loginId)).resolves.toHaveProperty('sessionToken'); await expect(recovery.start(winner.recoveryKey)).resolves.toHaveProperty('continuationToken')
    await expect(recovery.confirm(winner.continuationToken)).rejects.toThrow(RecoveryError)
  })

  it('rejects expired and concurrent replay confirmations without changing credentials', async () => {
    const { store, recovery, register, advance } = fixture(); const original = await register(); const pending = await recovery.start(original.recoveryKey); const before = [store.users[0]?.loginIdDigest, store.users[0]?.recoveryKeyDigest]
    advance(PENDING_RECOVERY_LIFETIME_MS); await expect(recovery.confirm(pending.continuationToken)).rejects.toThrow(RecoveryError); expect([store.users[0]?.loginIdDigest, store.users[0]?.recoveryKeyDigest]).toEqual(before)
    const fresh = await recovery.start(original.recoveryKey); const results = await Promise.allSettled([recovery.confirm(fresh.continuationToken), recovery.confirm(fresh.continuationToken)]); expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1); expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
  })

  it('re-verifies the current recovery digest after the user lock', async () => {
    const { store, recovery, register } = fixture(); const original = await register(); const replacementCurrentKey = generateRecoveryKey()
    store.beforeNextUserLock = (user) => { user.recoveryKeyDigest = digest(replacementCurrentKey) }
    await expect(recovery.start(original.recoveryKey)).rejects.toThrow(AuthenticationError)
    expect(store.pendingRecoveries).toHaveLength(0)
  })
})
