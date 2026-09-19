import { describe, expect, it } from 'vitest'
import { getTableColumns } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { authRateLimits, pendingRecoveries, pendingRegistrations, sessions, users } from '../src/identity/schema'

// Schema-shape tests run entirely offline: they assert the approved Phase 2A
// surface and the security-relevant prohibitions without any database.

const PROHIBITED_USER_FIELDS = [
  'email',
  'phone',
  'phoneNumber',
  'realName',
  'fullName',
  'password',
  'passwordHash',
  'botSource',
  'source',
  'sourceCode',
  'sourceBlob',
  'localPath',
  'botPath',
  'filePath',
]

function indexNamesOf(table: Parameters<typeof getTableConfig>[0]): string[] {
  return getTableConfig(table).indexes.map((index) => index.config.name)
}

describe('users schema shape (Phase 2A)', () => {
  it('has exactly the approved identity columns', () => {
    const cols = Object.keys(getTableColumns(users)).sort()
    expect(cols).toEqual(
      [
        'id',
        'username',
        'botName',
        'loginIdDigest',
        'recoveryKeyDigest',
        'status',
        'deletedAt',
        'createdAt',
        'updatedAt',
      ].sort(),
    )
  })

  it('does NOT contain credentials_acknowledged (registration-flow concern, not Phase 2A)', () => {
    const names = Object.keys(getTableColumns(users))
    expect(names).not.toContain('credentialsAcknowledged')
    const config = getTableConfig(users)
    expect(config.columns.some((column) => column.name === 'credentials_acknowledged')).toBe(false)
  })

  it('stores credentials only as digest columns', () => {
    const cols = getTableColumns(users)
    expect(cols.loginIdDigest?.name).toBe('login_id_digest')
    expect(cols.recoveryKeyDigest?.name).toBe('recovery_key_digest')
  })

  it('is tombstone-capable: status present, deleted_at nullable', () => {
    const cols = getTableColumns(users)
    expect(cols.status?.notNull).toBe(true)
    expect(cols.deletedAt?.notNull).toBe(false)
  })

  it('contains no prohibited identity/source fields', () => {
    const names = Object.keys(getTableColumns(users))
    for (const prohibited of PROHIBITED_USER_FIELDS) {
      expect(names).not.toContain(prohibited)
    }
  })

  it('has unique indexes on credential digests and username', () => {
    const names = indexNamesOf(users)
    expect(names).toContain('users_login_id_digest_idx')
    expect(names).toContain('users_recovery_key_digest_idx')
    expect(names).toContain('users_username_idx')
  })
})

describe('sessions schema shape (Phase 2A)', () => {
  it('has exactly the approved session columns', () => {
    const cols = Object.keys(getTableColumns(sessions)).sort()
    expect(cols).toEqual(
      ['id', 'userId', 'tokenDigest', 'issuedAt', 'createdAt', 'lastSeenAt', 'expiresAt', 'revokedAt'].sort(),
    )
  })

  it('contains BOTH issued_at and created_at as distinct columns', () => {
    const config = getTableConfig(sessions)
    const names = config.columns.map((column) => column.name)
    expect(names).toContain('issued_at')
    expect(names).toContain('created_at')
    const issuedAt = config.columns.find((column) => column.name === 'issued_at')
    expect(issuedAt?.notNull).toBe(true)
  })

  it('stores token digests only (no raw token column)', () => {
    const names = Object.keys(getTableColumns(sessions))
    expect(names).toContain('tokenDigest')
    expect(names).not.toContain('token')
    expect(names).not.toContain('sessionToken')
  })

  it('indexes token digest and user lookups', () => {
    const names = indexNamesOf(sessions)
    expect(names).toContain('sessions_token_digest_idx')
    expect(names).toContain('sessions_user_id_idx')
  })

  it('revoked_at is nullable for lifecycle later', () => {
    expect(getTableColumns(sessions).revokedAt?.notNull).toBe(false)
  })
})

describe('credentials-first registration schema (Phase 2B2A)', () => {
  it('keeps only digest and lifecycle concepts in pending registrations', () => {
    expect(Object.keys(getTableColumns(pendingRegistrations)).sort()).toEqual([
      'id', 'loginIdDigest', 'recoveryKeyDigest', 'continuationTokenDigest', 'credentialsAcknowledgedAt', 'expiresAt', 'createdAt',
    ].sort())
  })

  it('uses only a scoped privacy-preserving key and rolling window for auth rate limits', () => {
    expect(Object.keys(getTableColumns(authRateLimits)).sort()).toEqual(['scope', 'keyDigest', 'windowStartedAt', 'count', 'updatedAt'].sort())
  })
})

describe('two-step recovery schema (Phase 2B2C)', () => {
  it('stores only replacement and continuation digests for one pending recovery per user', () => {
    expect(Object.keys(getTableColumns(pendingRecoveries)).sort()).toEqual([
      'id', 'userId', 'newLoginIdDigest', 'newRecoveryKeyDigest', 'continuationTokenDigest', 'expiresAt', 'createdAt',
    ].sort())
    const names = indexNamesOf(pendingRecoveries)
    expect(names).toContain('pending_recoveries_user_id_idx')
    expect(names).toContain('pending_recoveries_continuation_token_digest_idx')
    expect(Object.keys(getTableColumns(pendingRecoveries))).not.toContain('recoveryKey')
    expect(Object.keys(getTableColumns(pendingRecoveries))).not.toContain('continuationToken')
  })
})
