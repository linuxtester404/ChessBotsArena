import type { InferSelectModel } from 'drizzle-orm'
import type { authRateLimits, pendingRecoveries, pendingRegistrations, sessions, users } from './schema'

export type IdentityUser = InferSelectModel<typeof users>
export type IdentitySession = InferSelectModel<typeof sessions>
export type PendingRegistration = InferSelectModel<typeof pendingRegistrations>
export type PendingRecovery = InferSelectModel<typeof pendingRecoveries>
export type AuthRateLimit = InferSelectModel<typeof authRateLimits>

export type NewIdentityUser = Pick<IdentityUser, 'username' | 'botName' | 'loginIdDigest' | 'recoveryKeyDigest'>
export type NewIdentitySession = Pick<
  IdentitySession,
  'userId' | 'tokenDigest' | 'issuedAt' | 'createdAt' | 'lastSeenAt' | 'expiresAt' | 'revokedAt'
>
export type NewPendingRegistration = Pick<
  PendingRegistration,
  'loginIdDigest' | 'recoveryKeyDigest' | 'continuationTokenDigest' | 'credentialsAcknowledgedAt' | 'expiresAt' | 'createdAt'
>
export type NewPendingRecovery = Pick<
  PendingRecovery,
  'userId' | 'newLoginIdDigest' | 'newRecoveryKeyDigest' | 'continuationTokenDigest' | 'expiresAt' | 'createdAt'
>

export interface IdentityQueries {
  createUser(user: NewIdentityUser): Promise<IdentityUser>
  findUserByLoginDigest(digest: string): Promise<IdentityUser | null>
  findUserByRecoveryDigest(digest: string): Promise<IdentityUser | null>
  findSessionByTokenDigest(digest: string): Promise<IdentitySession | null>
  createSession(session: NewIdentitySession): Promise<IdentitySession>
  listActiveSessions(userId: string, now: Date, idleCutoff: Date): Promise<IdentitySession[]>
  revokeSession(sessionId: string, now: Date): Promise<void>
  revokeAllSessions(userId: string, now: Date): Promise<void>
  touchSession(sessionId: string, now: Date): Promise<void>
  replaceCredentialDigests(userId: string, loginDigest: string, recoveryDigest: string, now: Date): Promise<void>
}

export interface IdentityTransaction extends IdentityQueries {
  /** Serialize all session and credential mutations for this account. */
  lockUser(userId: string): Promise<IdentityUser | null>
}

export interface IdentityStore extends IdentityQueries {
  transaction<T>(work: (tx: IdentityTransaction) => Promise<T>): Promise<T>
}

export interface RegistrationQueries {
  createPendingRegistration(registration: NewPendingRegistration): Promise<PendingRegistration>
  findPendingByContinuationDigest(digest: string): Promise<PendingRegistration | null>
  acknowledgePendingRegistration(id: string, now: Date): Promise<void>
  deleteExpiredPendingRegistrations(now: Date): Promise<void>
  consumeRateLimit(scope: string, keyDigest: string, limit: number, windowMs: number, now: Date): Promise<boolean>
  createPendingRecovery(recovery: NewPendingRecovery): Promise<PendingRecovery>
  findPendingRecoveryByContinuationDigest(digest: string): Promise<PendingRecovery | null>
  deletePendingRecoveryForUser(userId: string): Promise<void>
  deleteExpiredPendingRecoveries(now: Date): Promise<void>
}

export interface RegistrationTransaction extends IdentityTransaction, RegistrationQueries {
  lockPendingRegistration(id: string): Promise<PendingRegistration | null>
  deletePendingRegistration(id: string): Promise<void>
  lockPendingRecovery(id: string): Promise<PendingRecovery | null>
  deletePendingRecovery(id: string): Promise<void>
}

export interface RegistrationStore extends IdentityStore, RegistrationQueries {
  transaction<T>(work: (tx: RegistrationTransaction) => Promise<T>): Promise<T>
}
