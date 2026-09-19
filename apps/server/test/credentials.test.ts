import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  digestCredential,
  digestSessionToken,
  generateLoginId,
  generateRecoveryKey,
  generateSessionToken,
  getPepper,
  resetPepperCacheForTests,
  verifyCredential,
} from '../src/identity/credentials'

const TEST_PEPPER = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64url')

// Pure-function primitive tests only: no PostgreSQL, no HTTP, no services.
describe('Phase 2A crypto primitives (approved 2026-09-19)', () => {
  beforeEach(() => {
    process.env.CBA_CREDENTIAL_PEPPER = TEST_PEPPER
    resetPepperCacheForTests()
  })
  afterEach(() => {
    delete process.env.CBA_CREDENTIAL_PEPPER
    resetPepperCacheForTests()
  })

  it('generates Login IDs with the cba_ prefix and 256-bit entropy', () => {
    const id = generateLoginId()
    expect(id.startsWith('cba_')).toBe(true)
    expect(id).toHaveLength(4 + 43) // prefix + 32 bytes base64url
    expect(id.slice(4)).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('generates Recovery Keys with the cbar_ prefix and 256-bit entropy', () => {
    const key = generateRecoveryKey()
    expect(key.startsWith('cbar_')).toBe(true)
    expect(key).toHaveLength(5 + 43)
  })

  it('generates distinct credentials across calls', () => {
    const seen = new Set([generateLoginId(), generateLoginId(), generateRecoveryKey(), generateSessionToken()])
    expect(seen.size).toBe(4)
  })

  it('session tokens are opaque 256-bit base64url values', () => {
    const token = generateSessionToken()
    expect(token).toHaveLength(43)
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('session token digests are deterministic SHA-256 and differ per token', () => {
    const token = generateSessionToken()
    expect(digestSessionToken(token)).toEqual(digestSessionToken(token))
    expect(digestSessionToken(token)).not.toEqual(digestSessionToken(generateSessionToken()))
    expect(digestSessionToken(token)).toHaveLength(32)
  })

  it('credential digests are deterministic, keyed, and input-sensitive', () => {
    const id = generateLoginId()
    expect(digestCredential(id)).toEqual(digestCredential(id))
    expect(digestCredential(id)).not.toEqual(digestCredential(generateLoginId()))
    expect(digestCredential('x')).toHaveLength(32)
  })

  it('digest is keyed by the pepper (not bare SHA-256)', () => {
    const a = digestCredential('same-input', Buffer.alloc(32, 0xff))
    const b = digestCredential('same-input', Buffer.alloc(32, 0xee))
    expect(a).not.toEqual(b)
  })

  it('pepper fails closed when missing or not 32 bytes', () => {
    delete process.env.CBA_CREDENTIAL_PEPPER
    resetPepperCacheForTests()
    expect(() => getPepper()).toThrow(/CBA_CREDENTIAL_PEPPER/)
    process.env.CBA_CREDENTIAL_PEPPER = Buffer.from('short').toString('base64url')
    resetPepperCacheForTests()
    expect(() => getPepper()).toThrow(/32 bytes/)
  })

  it('verifyCredential accepts the correct secret and rejects wrong ones', () => {
    const secret = generateLoginId()
    const stored = digestCredential(secret).toString('base64url')
    expect(verifyCredential(secret, stored)).toBe(true)
    expect(verifyCredential(generateLoginId(), stored)).toBe(false)
  })

  it('verifyCredential fails safely on malformed stored digests', () => {
    const secret = generateLoginId()
    expect(verifyCredential(secret, 'not-base64url!!')).toBe(false)
    expect(verifyCredential(secret, Buffer.alloc(16).toString('base64url'))).toBe(false) // wrong length
    expect(verifyCredential(secret, '')).toBe(false)
  })
})
