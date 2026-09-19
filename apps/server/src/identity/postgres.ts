import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { sessions, users } from './schema'
import type { IdentityQueries, IdentityStore, IdentityTransaction } from './store'

/** Constructing Pool is lazy; no connection is opened until a query runs. */
export function createDatabase(connectionString: string) {
  if (!connectionString) throw new Error('DATABASE_URL is required')
  const pool = new Pool({ connectionString })
  const db = drizzle(pool, { schema: { users, sessions } })
  return { db, close: () => pool.end() }
}

export function createDatabaseFromEnv() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is required')
  return createDatabase(connectionString)
}

type Database = ReturnType<typeof createDatabase>['db']
type Executor = Pick<Database, 'select' | 'insert' | 'update'>

function queries(executor: Executor): IdentityQueries {
  return {
    async createUser(user) {
      const [created] = await executor.insert(users).values(user).returning()
      if (!created) throw new Error('User insert returned no row')
      return created
    },
    async findUserByLoginDigest(digest) {
      const [user] = await executor.select().from(users).where(eq(users.loginIdDigest, digest)).limit(1)
      return user ?? null
    },
    async findUserByRecoveryDigest(digest) {
      const [user] = await executor.select().from(users).where(eq(users.recoveryKeyDigest, digest)).limit(1)
      return user ?? null
    },
    async findSessionByTokenDigest(digest) {
      const [session] = await executor.select().from(sessions).where(eq(sessions.tokenDigest, digest)).limit(1)
      return session ?? null
    },
    async createSession(session) {
      const [created] = await executor.insert(sessions).values(session).returning()
      if (!created) throw new Error('Session insert returned no row')
      return created
    },
    async listActiveSessions(userId, now, idleCutoff) {
      return executor.select().from(sessions).where(and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        gt(sessions.lastSeenAt, idleCutoff),
      )).orderBy(asc(sessions.issuedAt), asc(sessions.id))
    },
    async revokeSession(sessionId, now) {
      await executor.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
    },
    async revokeAllSessions(userId, now) {
      await executor.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    },
    async touchSession(sessionId, now) {
      await executor.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, sessionId))
    },
    async replaceCredentialDigests(userId, loginDigest, recoveryDigest, now) {
      await executor.update(users).set({ loginIdDigest: loginDigest, recoveryKeyDigest: recoveryDigest, updatedAt: now }).where(eq(users.id, userId))
    },
  }
}

export function createPostgresIdentityStore(db: Database): IdentityStore {
  return {
    ...queries(db),
    transaction: (work) => db.transaction(async (tx) => {
      const identityQueries = queries(tx)
      const identityTx: IdentityTransaction = {
        ...identityQueries,
        async lockUser(userId) {
          const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
          return user ?? null
        },
      }
      return work(identityTx)
    }),
  }
}
