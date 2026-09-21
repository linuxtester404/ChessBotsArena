import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { createRegistrationService } from '../src/identity/registration'
import type { IdentitySession, IdentityUser, NewIdentitySession, NewIdentityUser, NewPendingRecovery, NewPendingRegistration, PendingRecovery, PendingRegistration, RegistrationStore, RegistrationTransaction } from '../src/identity/store'

const pepper = Buffer.alloc(32, 9)

class MemoryRegistrationStore implements RegistrationStore, RegistrationTransaction {
  users: IdentityUser[] = []
  sessions: IdentitySession[] = []
  pending: PendingRegistration[] = []
  pendingRecoveries: PendingRecovery[] = []
  rateLimits: Array<{ keyDigest: string; windowStartedAt: Date; count: number }> = []
  failNextSessionInsert = false
  private id = 0
  private queue: Promise<void> = Promise.resolve()
  async transaction<T>(work: (tx: RegistrationTransaction) => Promise<T>): Promise<T> {
    const prior = this.queue; let release!: () => void
    this.queue = new Promise<void>((resolve) => { release = resolve }); await prior
    const usersBefore = structuredClone(this.users); const sessionsBefore = structuredClone(this.sessions); const pendingBefore = structuredClone(this.pending); const recoveriesBefore = structuredClone(this.pendingRecoveries)
    try { return await work(this) } catch (error) { this.users = usersBefore; this.sessions = sessionsBefore; this.pending = pendingBefore; this.pendingRecoveries = recoveriesBefore; throw error } finally { release() }
  }
  async createUser(input: NewIdentityUser) {
    if (this.users.some((user) => user.username === input.username)) {
      throw Object.assign(new Error('duplicate'), { code: '23505' })
    }
    const now = new Date('2026-09-19T00:00:00Z')
    const user: IdentityUser = { ...input, id: `u${++this.id}`, status: 'active', deletedAt: null, createdAt: now, updatedAt: now }
    this.users.push(user); return user
  }
  async findUserByLoginDigest(digest: string) { return this.users.find((user) => user.loginIdDigest === digest) ?? null }
  async findUserByRecoveryDigest(digest: string) { return this.users.find((user) => user.recoveryKeyDigest === digest) ?? null }
  async lockUser(id: string) { return this.users.find((user) => user.id === id) ?? null }
  async createSession(input: NewIdentitySession) {
    if (this.failNextSessionInsert) { this.failNextSessionInsert = false; throw new Error('test insert failure') }
    const session: IdentitySession = { ...input, id: `s${++this.id}` }; this.sessions.push(session); return session
  }
  async findSessionByTokenDigest(digest: string) { return this.sessions.find((session) => session.tokenDigest === digest) ?? null }
  async listActiveSessions() { return [] }
  async revokeSession() {}
  async revokeAllSessions() {}
  async touchSession() {}
  async replaceCredentialDigests() {}
  async createPendingRegistration(input: NewPendingRegistration) {
    const row: PendingRegistration = { ...input, id: `p${++this.id}` }; this.pending.push(row); return row
  }
  async findPendingByContinuationDigest(digest: string) { return this.pending.find((row) => row.continuationTokenDigest === digest) ?? null }
  async lockPendingRegistration(id: string) { return this.pending.find((row) => row.id === id) ?? null }
  async acknowledgePendingRegistration(id: string, now: Date) { const row = this.pending.find((item) => item.id === id); if (row && !row.credentialsAcknowledgedAt) row.credentialsAcknowledgedAt = now }
  async deletePendingRegistration(id: string) { this.pending = this.pending.filter((row) => row.id !== id) }
  async deleteExpiredPendingRegistrations(now: Date) { this.pending = this.pending.filter((row) => row.expiresAt >= now) }
  async createPendingRecovery(input: NewPendingRecovery) { const row: PendingRecovery = { ...input, id: `r${++this.id}` }; this.pendingRecoveries.push(row); return row }
  async findPendingRecoveryByContinuationDigest(digest: string) { return this.pendingRecoveries.find((row) => row.continuationTokenDigest === digest) ?? null }
  async lockPendingRecovery(id: string) { return this.pendingRecoveries.find((row) => row.id === id) ?? null }
  async deletePendingRecovery(id: string) { this.pendingRecoveries = this.pendingRecoveries.filter((row) => row.id !== id) }
  async deletePendingRecoveryForUser(userId: string) { this.pendingRecoveries = this.pendingRecoveries.filter((row) => row.userId !== userId) }
  async deleteExpiredPendingRecoveries(now: Date) { this.pendingRecoveries = this.pendingRecoveries.filter((row) => row.expiresAt >= now) }
  async consumeRateLimit(_scope: string, keyDigest: string, limit: number, windowMs: number, now: Date) {
    const row = this.rateLimits.find((item) => item.keyDigest === keyDigest)
    if (!row || now.getTime() - row.windowStartedAt.getTime() >= windowMs) {
      if (row) Object.assign(row, { windowStartedAt: now, count: 1 }); else this.rateLimits.push({ keyDigest, windowStartedAt: now, count: 1 })
      return true
    }
    row.count++; return row.count <= limit
  }
}

function fixture() {
  const store = new MemoryRegistrationStore(); let now = new Date('2026-09-19T12:00:00Z')
  const registration = createRegistrationService(store, { pepper, now: () => new Date(now) })
  const app = createApp({ appOrigin: 'https://app.example.test', registration })
  return { store, registration, app, advance: (ms: number) => { now = new Date(now.getTime() + ms) } }
}
const origin = { origin: 'https://app.example.test' }
const cookieOf = (response: { headers: Record<string, string | string[] | undefined> }) => String(response.headers['set-cookie']).split(';')[0]

describe('credentials-first registration HTTP flow', () => {
  it('requires an exact Origin for every registration POST', async () => {
    const { app } = fixture()
    for (const headers of [{}, { origin: 'https://evil-example.com' }, { origin: 'https://app.example.test.evil.test' }, { origin: 'http://app.example.test' }, { origin: 'https://app.example.test:444' }]) {
      const response = await app.inject({ method: 'POST', url: '/auth/register/start', headers })
      expect(response.statusCode).toBe(403); expect(response.json()).toEqual({ error: 'forbidden' })
    }
    await app.close()
  })

  it('starts pending registration with one-time credentials and a hardened continuation cookie', async () => {
    const { app, store } = fixture()
    const response = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin })
    const body = response.json() as { loginId: string; recoveryKey: string; continuationToken?: string }
    expect(response.statusCode).toBe(200); expect(response.headers['cache-control']).toBe('no-store'); expect(body.loginId).toMatch(/^cba_/); expect(body.recoveryKey).toMatch(/^cbar_/)
    expect(body.continuationToken).toBeUndefined(); expect(store.users).toHaveLength(0); expect(store.sessions).toHaveLength(0)
    const cookie = String(response.headers['set-cookie'])
    expect(cookie).toContain('__Host-cba_registration='); expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Lax'); expect(cookie).toContain('Path=/'); expect(cookie).not.toContain('Domain=')
    const persisted = JSON.stringify(store.pending)
    expect(persisted).not.toContain(body.loginId); expect(persisted).not.toContain(body.recoveryKey); expect(persisted).not.toContain(cookieOf(response).split('=')[1]!)
    await app.close()
  })

  it('acknowledges safely without creating an account or returning credentials', async () => {
    const { app, store } = fixture()
    const start = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin }); const cookie = cookieOf(start)
    for (let i = 0; i < 2; i++) {
      const ack = await app.inject({ method: 'POST', url: '/auth/register/acknowledge', headers: { ...origin, cookie } })
      expect(ack.statusCode).toBe(204)
    }
    expect(store.pending[0]?.credentialsAcknowledgedAt).not.toBeNull(); expect(store.users).toHaveLength(0); expect(store.sessions).toHaveLength(0)
    await app.close()
  })

  it('rejects expired pending registrations without creating an account', async () => {
    const { app, store, advance } = fixture()
    const start = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin }); const cookie = cookieOf(start)
    advance(30 * 60 * 1000)
    const ack = await app.inject({ method: 'POST', url: '/auth/register/acknowledge', headers: { ...origin, cookie } })
    expect(ack.statusCode).toBe(400); expect(store.users).toHaveLength(0); expect(store.sessions).toHaveLength(0)
    await app.close()
  })

  it('completes only acknowledged registration, consumes it once, and sets the session cookie', async () => {
    const { app, store } = fixture()
    const start = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin }); const cookie = cookieOf(start)
    const blocked = await app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie }, payload: { username: 'KALI', botName: 'PHANTOM' } })
    expect(blocked.statusCode).toBe(400)
    await app.inject({ method: 'POST', url: '/auth/register/acknowledge', headers: { ...origin, cookie } })
    const complete = await app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie }, payload: { username: ' KALI ', botName: ' PHANTOM ' } })
    expect(complete.statusCode).toBe(200); expect(complete.json()).toEqual({ user: { id: store.users[0]?.id, username: 'KALI', botName: 'PHANTOM' } })
    const cookies = String(complete.headers['set-cookie']); expect(cookies).toContain('__Host-cba_session='); expect(cookies).toContain('Max-Age=2592000'); expect(cookies).toContain('__Host-cba_registration=; Max-Age=0')
    expect(store.users).toHaveLength(1); expect(store.sessions).toHaveLength(1); expect(store.pending).toHaveLength(0)
    const replay = await app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie }, payload: { username: 'KALI', botName: 'PHANTOM' } })
    expect(replay.statusCode).toBe(400); expect(store.users).toHaveLength(1); expect(store.sessions).toHaveLength(1)
    await app.close()
  })

  it('rolls back account completion when initial session creation fails', async () => {
    const { app, store } = fixture()
    const start = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin }); const cookie = cookieOf(start)
    await app.inject({ method: 'POST', url: '/auth/register/acknowledge', headers: { ...origin, cookie } })
    store.failNextSessionInsert = true
    const failed = await app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie }, payload: { username: 'KALI', botName: 'PHANTOM' } })
    expect(failed.statusCode).toBe(500)
    expect(String(failed.headers['set-cookie'] ?? '')).not.toContain('__Host-cba_session=')
    expect(String(failed.headers['set-cookie'] ?? '')).not.toContain('__Host-cba_registration=; Max-Age=0')
    expect(store.users).toHaveLength(0); expect(store.sessions).toHaveLength(0); expect(store.pending).toHaveLength(1)
    await app.close()
  })

  it('retains an acknowledged pending registration when username conflicts', async () => {
    const { app, store } = fixture()
    const first = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin }); const firstCookie = cookieOf(first)
    await app.inject({ method: 'POST', url: '/auth/register/acknowledge', headers: { ...origin, cookie: firstCookie } })
    await app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie: firstCookie }, payload: { username: 'KALI', botName: 'A' } })
    const second = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin }); const secondCookie = cookieOf(second)
    await app.inject({ method: 'POST', url: '/auth/register/acknowledge', headers: { ...origin, cookie: secondCookie } })
    const conflict = await app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie: secondCookie }, payload: { username: 'KALI', botName: 'B' } })
    expect(conflict.statusCode).toBe(409); expect(store.pending).toHaveLength(1); expect(store.sessions).toHaveLength(1)
    expect(String(conflict.headers['set-cookie'] ?? '')).not.toContain('__Host-cba_registration=; Max-Age=0')
    const retry = await app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie: secondCookie }, payload: { username: 'KALI_TWO', botName: 'B' } })
    expect(retry.statusCode).toBe(200); expect(store.users).toHaveLength(2); expect(store.sessions).toHaveLength(2); expect(store.pending).toHaveLength(0)
    await app.close()
  })

  it('consumes a pending registration exactly once under concurrent completion', async () => {
    const { app, store } = fixture()
    const start = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin }); const cookie = cookieOf(start)
    await app.inject({ method: 'POST', url: '/auth/register/acknowledge', headers: { ...origin, cookie } })
    const results = await Promise.all([
      app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie }, payload: { username: 'KALI', botName: 'PHANTOM' } }),
      app.inject({ method: 'POST', url: '/auth/register/complete', headers: { ...origin, cookie }, payload: { username: 'KALI', botName: 'PHANTOM' } }),
    ])
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 400])
    expect(store.users).toHaveLength(1); expect(store.sessions).toHaveLength(1); expect(store.pending).toHaveLength(0)
    await app.close()
  })

  it('enforces five registration starts per hour with a pepper-derived IP key', async () => {
    const { app, store, advance } = fixture()
    for (let i = 0; i < 5; i++) expect((await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin, remoteAddress: '203.0.113.9' })).statusCode).toBe(200)
    const sixth = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin, remoteAddress: '203.0.113.9' })
    expect(sixth.statusCode).toBe(429); expect(sixth.json()).toEqual({ error: 'too_many_requests' }); expect(JSON.stringify(store.rateLimits)).not.toContain('203.0.113.9')
    advance(3600000); expect((await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin, remoteAddress: '203.0.113.9' })).statusCode).toBe(200)
    await app.close()
  })

  it('continues safely when an untrusted proxy cannot expose a socket address', async () => {
    const { app } = fixture()
    app.addHook('onRequest', async (request) => { Object.defineProperty(request, 'ip', { configurable: true, get: () => { throw new Error('socket unavailable') } }) })
    const response = await app.inject({ method: 'POST', url: '/auth/register/start', headers: origin })
    expect(response.statusCode).toBe(200)
    await app.close()
  })
})
