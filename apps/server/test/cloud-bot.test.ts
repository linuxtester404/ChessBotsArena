import { describe, expect, it, vi } from 'vitest'
import {
  AesGcmCloudBotEncryption,
  CLOUD_BOT_SOURCE_MAX_BYTES,
  EnvironmentCloudBotKeyProvider,
  FixedTestKeyProvider,
  S3CompatibleEncryptedObjectStore,
  sourceChecksum,
  type EncryptedObjectStore,
} from '../src/cloud-bot/source.js'
import { CloudBotService, type CloudBotRepository, type CloudBotVersion } from '../src/cloud-bot/service.js'
import { readCloudBotConfig } from '../src/cloud-bot/config.js'
import { createApp } from '../src/app.js'
import { CloudExecutionError, HttpCloudBotExecutor } from '../src/cloud-bot/executor.js'

describe('Cloud Bot source protection', () => {
  it('encrypts source with authenticated encryption and binds it to its owner/version context', async () => {
    const encryption = new AesGcmCloudBotEncryption(new FixedTestKeyProvider())
    const envelope = await encryption.encrypt('export const move = 1', 'owner/version')
    expect(Buffer.from(envelope).toString()).not.toContain('export const move')
    await expect(encryption.decrypt(envelope, 'owner/version')).resolves.toBe('export const move = 1')
    await expect(encryption.decrypt(envelope, 'other-owner/version')).rejects.toThrow('source is unavailable')
  })

  it('rejects modified envelopes and source larger than the configured bound', async () => {
    const encryption = new AesGcmCloudBotEncryption(new FixedTestKeyProvider())
    const encrypted = await encryption.encrypt('code', 'owner/version')
    const changed = Buffer.from(encrypted)
    const changedAt = changed.length - 4
    changed[changedAt] = changed[changedAt]! ^ 1
    await expect(encryption.decrypt(changed, 'owner/version')).rejects.toThrow('source is unavailable')
    await expect(encryption.encrypt('x'.repeat(CLOUD_BOT_SOURCE_MAX_BYTES + 1), 'owner/version')).rejects.toThrow('too large')
  })

  it('requires a configured 256-bit environment key and returns only a checksum', () => {
    expect(() => new EnvironmentCloudBotKeyProvider('')).toThrow('configuration is unavailable')
    expect(sourceChecksum('source')).toMatch(/^[a-f0-9]{64}$/)
  })
})

describe('S3-compatible encrypted storage adapter', () => {
  it('uses private path-style signed requests without a public ACL and bounds downloads', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array([1, 2, 3])))
    const store = new S3CompatibleEncryptedObjectStore({
      endpoint: 'https://objects.example.test', bucket: 'private-bots', region: 'us-east-1',
      accessKeyId: 'test-access', secretAccessKey: 'test-secret',
    }, request)
    const objectId = '550e8400-e29b-41d4-a716-446655440000'
    await store.put(objectId, new Uint8Array([1]))
    expect(request.mock.calls[0]?.[0].toString()).toBe(`https://objects.example.test/private-bots/${objectId}`)
    expect(request.mock.calls[0]?.[1]?.headers).not.toHaveProperty('x-amz-acl')
    request.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])))
    await expect(store.get(objectId)).resolves.toEqual(Buffer.from([1, 2, 3]))
  })

  it('rejects invalid object identifiers and fails closed on storage errors', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
    const store = new S3CompatibleEncryptedObjectStore({
      endpoint: 'https://objects.example.test', bucket: 'private-bots', region: 'us-east-1',
      accessKeyId: 'test-access', secretAccessKey: 'test-secret',
    }, request)
    await expect(store.exists('../source')).rejects.toThrow('storage is unavailable')
    await expect(store.exists('550e8400-e29b-41d4-a716-446655440000')).rejects.toThrow('storage is unavailable')
    request.mockResolvedValueOnce(new Response(new Uint8Array(CLOUD_BOT_SOURCE_MAX_BYTES + 4097)))
    await expect(store.get('550e8400-e29b-41d4-a716-446655440000')).rejects.toThrow('storage is unavailable')
  })
})

class MemoryCloudBotRepository implements CloudBotRepository {
  readonly rows = new Map<string, CloudBotVersion>()
  async list(ownerId: string) { return [...this.rows.values()].filter((row) => row.ownerId === ownerId) }
  async find(ownerId: string, id: string) { const row = this.rows.get(id); return row?.ownerId === ownerId ? { ...row } : null }
  async replace(version: CloudBotVersion) {
    for (const row of this.rows.values()) if (row.ownerId === version.ownerId && row.enabled) { row.enabled = false; row.autoRivalry = false }
    this.rows.set(version.id, { ...version })
  }
  async setEnabled(ownerId: string, id: string, enabled: boolean, updatedAt: Date) {
    const target = await this.find(ownerId, id)
    if (!target) return null
    if (enabled) for (const row of this.rows.values()) if (row.ownerId === ownerId) { row.enabled = false; row.autoRivalry = false }
    target.enabled = enabled; target.autoRivalry = enabled ? target.autoRivalry : false; target.updatedAt = updatedAt
    this.rows.set(id, target)
    return { ...target }
  }
  async setAutoRivalry(ownerId: string, id: string, enabled: boolean, updatedAt: Date) {
    const target = await this.find(ownerId, id)
    if (!target || (enabled && !target.enabled)) return null
    target.autoRivalry = enabled; target.updatedAt = updatedAt; this.rows.set(id, target); return { ...target }
  }
  async delete(ownerId: string, id: string) { const row = await this.find(ownerId, id); if (row) this.rows.delete(id) }
}

describe('Cloud Bot owner lifecycle', () => {
  const owner = '550e8400-e29b-41d4-a716-446655440000'
  const other = '550e8400-e29b-41d4-a716-446655440001'
  function setup() {
    const repository = new MemoryCloudBotRepository()
    const bytes = new Map<string, Uint8Array>()
    const storage: EncryptedObjectStore = {
      put: async (key, value) => { bytes.set(key, new Uint8Array(value)) },
      get: async (key) => bytes.get(key) ?? null,
      delete: async (key) => { bytes.delete(key) },
      exists: async (key) => bytes.has(key),
    }
    const service = new CloudBotService(repository, storage, new FixedTestKeyProvider(), () => new Date('2026-09-27T00:00:00Z'), true, true)
    return { repository, bytes, service }
  }

  it('requires consent, stores ciphertext only, and exposes metadata without object references', async () => {
    const { bytes, service } = setup()
    const input = { consent: false, label: 'v1', language: 'javascript' as const, source: 'secret source' }
    await expect(service.upload(owner, input)).rejects.toMatchObject({ code: 'consent_required' })
    const version = await service.upload(owner, { ...input, consent: true })
    expect(Buffer.concat([...bytes.values()].map((value) => Buffer.from(value))).toString()).not.toContain('secret source')
    expect(version).not.toHaveProperty('objectKey')
    expect(version).not.toHaveProperty('source')
  })

  it('isolates owners, requires enable before execution, and stops execution when disabled', async () => {
    const { service } = setup()
    const version = await service.upload(owner, { consent: true, label: 'release', language: 'python', source: 'print(1)' })
    await expect(service.readForExecution(owner, version.id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(service.setEnabled(other, version.id, true)).rejects.toMatchObject({ code: 'not_found' })
    await service.setEnabled(owner, version.id, true)
    await expect(service.readForExecution(owner, version.id)).resolves.toEqual({ language: 'python', source: 'print(1)' })
    await service.setEnabled(owner, version.id, false)
    await expect(service.readForExecution(owner, version.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('disables a version before deletion and rejects future reads after removal', async () => {
    const { repository, bytes, service } = setup()
    const version = await service.upload(owner, { consent: true, label: 'release', language: 'javascript', source: 'move()' })
    await service.setEnabled(owner, version.id, true)
    await service.setAutoRivalry(owner, version.id, true)
    await service.delete(owner, version.id)
    expect(bytes.size).toBe(0)
    expect(repository.rows.size).toBe(0)
    await expect(service.readForExecution(owner, version.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('does not report an enabled version when the isolated execution service is not configured', async () => {
    const repository = new MemoryCloudBotRepository()
    const storage: EncryptedObjectStore = { put: async () => {}, get: async () => null, delete: async () => {}, exists: async () => true }
    const service = new CloudBotService(repository, storage, new FixedTestKeyProvider())
    const version = await service.upload(owner, { consent: true, label: 'candidate', language: 'javascript', source: 'move()' })
    await expect(service.setEnabled(owner, version.id, true)).rejects.toMatchObject({ code: 'execution_unavailable' })
    expect((await service.list(owner))[0]?.enabled).toBe(false)
  })

  it('fails closed when Auto Rivalry scheduling is not installed', async () => {
    const repository = new MemoryCloudBotRepository()
    const storage: EncryptedObjectStore = { put: async () => {}, get: async () => null, delete: async () => {}, exists: async () => true }
    const service = new CloudBotService(repository, storage, new FixedTestKeyProvider(), undefined, true)
    const version = await service.upload(owner, { consent: true, label: 'candidate', language: 'javascript', source: 'move()' })
    await service.setEnabled(owner, version.id, true)
    await expect(service.setAutoRivalry(owner, version.id, true)).rejects.toMatchObject({ code: 'execution_unavailable' })
  })

  it('serves consent-gated owner APIs without returning source and rejects cross-origin mutations', async () => {
    const { service } = setup()
    const app = createApp({
      appOrigin: 'https://arena.example.test',
      registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } },
      session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => token === 'session' ? { id: owner, username: 'owner', botName: 'bot' } : null },
      cloudBots: service,
    })
    const headers = { origin: 'https://arena.example.test', cookie: '__Host-cba_session=session' }
    const forbidden = await app.inject({ method: 'POST', url: '/cloud-bot/versions', headers: { ...headers, origin: 'https://evil.example.test' }, payload: { consent: true, label: 'v1', language: 'javascript', source: 'private source' } })
    expect(forbidden.statusCode).toBe(403)
    const noConsent = await app.inject({ method: 'POST', url: '/cloud-bot/versions', headers, payload: { consent: false, label: 'v1', language: 'javascript', source: 'private source' } })
    expect(noConsent.statusCode).toBe(400)
    const uploaded = await app.inject({ method: 'POST', url: '/cloud-bot/versions', headers, payload: { consent: true, label: 'v1', language: 'javascript', source: 'private source' } })
    expect(uploaded.statusCode).toBe(200)
    expect(uploaded.body).not.toContain('private source')
    const versionId = (uploaded.json() as { version: { id: string } }).version.id
    await app.inject({ method: 'POST', url: `/cloud-bot/versions/${versionId}/enable`, headers })
    const listed = await app.inject({ method: 'GET', url: '/cloud-bot/versions', headers })
    expect(listed.body).not.toContain('private source')
    expect(listed.body).not.toContain('objectKey')
    await app.close()
  })
})

describe('Cloud Bot deployment configuration', () => {
  it('keeps the feature disabled when absent and fails closed on partial configuration', () => {
    expect(readCloudBotConfig({})).toBeNull()
    expect(() => readCloudBotConfig({ CBA_CLOUD_BOT_SOURCE_KEY: 'not-a-key' })).toThrow('configuration is incomplete')
  })

  it('accepts only a complete HTTPS object-store and 256-bit deployment secret', () => {
    const env = {
      CBA_CLOUD_BOT_SOURCE_KEY: Buffer.alloc(32, 7).toString('base64url'),
      CBA_CLOUD_BOT_S3_ENDPOINT: 'https://storage.example.test',
      CBA_CLOUD_BOT_S3_BUCKET: 'private-bots',
      CBA_CLOUD_BOT_S3_REGION: 'us-east-1',
      CBA_CLOUD_BOT_S3_ACCESS_KEY_ID: 'access',
      CBA_CLOUD_BOT_S3_SECRET_ACCESS_KEY: 'secret',
    }
    expect(readCloudBotConfig(env)?.storage.bucket).toBe('private-bots')
    expect(() => readCloudBotConfig({ ...env, CBA_CLOUD_BOT_S3_ENDPOINT: 'http://storage.example.test' })).toThrow('storage configuration is invalid')
  })
})

describe('Cloud Bot execution boundary', () => {
  const input = { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', color: 'white' as const, legalMoves: [{ from: 'e2', to: 'e4', promotion: null }], moveNumber: 1, timeRemainingMs: 300000, opponentTimeRemainingMs: 300000, seed: 'seed' }
  it('sends only one bounded turn to a fixed configured HTTPS provider and canonicalizes its move', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ move: { from: 'e2', to: 'e4', ignoredPromotion: null } }))
    const executor = new HttpCloudBotExecutor({ endpoint: 'https://sandbox.example.test/v1/turn', bearerToken: 'x'.repeat(32) }, request)
    await expect(executor.execute({ source: 'module.exports = 1', language: 'javascript', input })).rejects.toMatchObject({ code: 'invalid_output' })
    request.mockResolvedValueOnce(Response.json({ move: { from: 'e2', to: 'e4' } }))
    await expect(executor.execute({ source: 'module.exports = 1', language: 'javascript', input })).resolves.toEqual({ from: 'e2', to: 'e4', promotion: null })
    const payload = JSON.parse(String(request.mock.calls[1]?.[1]?.body))
    expect(payload.limits).toEqual({ timeoutMs: 1200, network: false, secrets: false, memoryMb: 64 })
    expect(request.mock.calls[1]?.[0].toString()).toBe('https://sandbox.example.test/v1/turn')
  })

  it('rejects invalid output, oversized provider responses, and timeout without exposing source', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('x'.repeat(5000)))
    const executor = new HttpCloudBotExecutor({ endpoint: 'https://sandbox.example.test/execute', bearerToken: 'x'.repeat(32) }, request)
    await expect(executor.execute({ source: 'private source', language: 'python', input })).rejects.toMatchObject({ code: 'invalid_output' })
    request.mockRejectedValueOnce(Object.assign(new Error('provider timed out'), { name: 'TimeoutError' }))
    let failure: unknown
    try { await executor.execute({ source: 'private source', language: 'python', input }) } catch (error) { failure = error }
    expect(failure).toBeInstanceOf(CloudExecutionError)
    expect(String(failure)).not.toContain('private source')
  })

  it('fails closed on non-HTTPS configuration and malformed bot input', async () => {
    expect(() => new HttpCloudBotExecutor({ endpoint: 'http://sandbox.test', bearerToken: 'x'.repeat(32) })).toThrow('configuration is unavailable')
    const executor = new HttpCloudBotExecutor({ endpoint: 'https://sandbox.example.test/execute', bearerToken: 'x'.repeat(32) }, vi.fn())
    await expect(executor.execute({ source: 'code', language: 'javascript', input: { ...input, extra: true } as never })).rejects.toMatchObject({ code: 'invalid_input' })
  })
})
