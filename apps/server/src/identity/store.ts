import type { InferSelectModel } from 'drizzle-orm'
import type { sessions, users } from './schema'

export type IdentityUser = InferSelectModel<typeof users>
export type IdentitySession = InferSelectModel<typeof sessions>

export type NewIdentityUser = Pick<IdentityUser, 'username' | 'botName' | 'loginIdDigest' | 'recoveryKeyDigest'>
export type NewIdentitySession = Pick<
  IdentitySession,
  'userId' | 'tokenDigest' | 'issuedAt' | 'createdAt' | 'lastSeenAt' | 'expiresAt' | 'revokedAt'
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
