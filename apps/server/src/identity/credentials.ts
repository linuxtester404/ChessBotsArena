import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// Approved (2026-09-19): credentials and session tokens are CSPRNG 32-byte
// (256-bit) secrets in base64url-style encoding with readable prefixes.
// Presentation formatting must not reduce entropy. Node built-in crypto only.

const LOGIN_ID_PREFIX = 'cba_'
const RECOVERY_KEY_PREFIX = 'cbar_'

/** 32 cryptographically secure random bytes, base64url-encoded (43 chars). */
function randomSecret(): string {
  return randomBytes(32).toString('base64url')
}

/** New Login ID: `cba_` + 43 base64url chars (256-bit entropy). */
export function generateLoginId(): string {
  return LOGIN_ID_PREFIX + randomSecret()
}

/** New Recovery Key: `cbar_` + 43 base64url chars (256-bit entropy). */
export function generateRecoveryKey(): string {
  return RECOVERY_KEY_PREFIX + randomSecret()
}

/** New opaque session token (no prefix; cookie-only secret, 256-bit). */
export function generateSessionToken(): string {
  return randomSecret()
}

/**
 * Server pepper. It must never live in PostgreSQL, never be sent to the
 * browser, never be logged, and never be committed to Git: it comes from the
 * environment (deployment/provider secret storage) and this module fails
 * closed if it is absent or not 32 bytes of usable material.
 */
let pepperCache: Buffer | undefined

export function getPepper(): Buffer {
  if (pepperCache !== undefined) return pepperCache
  const raw = process.env.CBA_CREDENTIAL_PEPPER
  if (raw === undefined || raw.length === 0) {
    throw new Error('CBA_CREDENTIAL_PEPPER is not configured; refusing to start (fail closed)')
  }
  const pepper = Buffer.from(raw, 'base64url')
  if (pepper.length !== 32) {
    throw new Error('CBA_CREDENTIAL_PEPPER must decode to exactly 32 bytes (256-bit secret)')
  }
  pepperCache = pepper
  return pepper
}

/** Test-only: reset the cached pepper between configurations. */
export function resetPepperCacheForTests(): void {
  pepperCache = undefined
}

/** HMAC-SHA-256(secret, pepper) — the only credential representation stored. */
export function digestCredential(secret: string, pepper: Buffer = getPepper()): Buffer {
  return createHmac('sha256', pepper).update(secret, 'utf8').digest()
}

/**
 * Constant-time credential verification against a stored base64url digest.
 * Malformed or wrong-length stored digests fail safely (return false) instead
 * of throwing, so a corrupt row can never crash an authentication path.
 */
export function verifyCredential(presentedSecret: string, storedDigestBase64url: string, pepper: Buffer = getPepper()): boolean {
  const expected = Buffer.from(storedDigestBase64url, 'base64url')
  if (expected.length !== 32) return false
  const actual = digestCredential(presentedSecret, pepper)
  return timingSafeEqual(actual, expected)
}

/** SHA-256 digest of a session token — the only session representation stored. */
export function digestSessionToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest()
}

/** Temporary registration continuation secret; separate from every credential. */
export function generateContinuationToken(): string {
  return randomSecret()
}

export function digestRateLimitIp(ip: string, pepper: Buffer = getPepper()): string {
  const rateLimitKey = createHmac('sha256', pepper).update('chessbots-arena:rate-limit:v1').digest()
  return createHmac('sha256', rateLimitKey).update(ip, 'utf8').digest('base64url')
}

export function digestLoginRateLimitFingerprint(loginId: string, pepper: Buffer = getPepper()): string {
  const rateLimitKey = createHmac('sha256', pepper).update('chessbots-arena:rate-limit:login-credential:v1').digest()
  return createHmac('sha256', rateLimitKey).update(loginId, 'utf8').digest('base64url')
}
