import { and, asc, eq, gt, isNull, lt, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { authRateLimits, autoRivalryState, challenges, cloudBotVersions, matchMoves, matches, matchmakingQueue, pendingRecoveries, pendingRegistrations, pendingStreamingOAuth, sessions, streamingConnections, users } from './schema'
import type { IdentityQueries, IdentityStore, IdentityTransaction, RegistrationQueries, RegistrationStore, RegistrationTransaction } from './store'

/** Constructing Pool is lazy; no connection is opened until a query runs. */
export function createDatabase(connectionString: string) {
  if (!connectionString) throw new Error('DATABASE_URL is required')
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 })
  const db = drizzle(pool, { schema: { users, sessions, pendingRegistrations, pendingRecoveries, pendingStreamingOAuth, authRateLimits, matches, matchMoves, matchmakingQueue, challenges, cloudBotVersions, autoRivalryState, streamingConnections } })
  return { db, ready: async () => { await pool.query('SELECT 1') }, close: () => pool.end() }
}

export function createDatabaseFromEnv() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is required')
  return createDatabase(connectionString)
}

export async function listPublicUsers(db: Database) {
  return db.select({ userId: users.id, username: users.username, botName: users.botName, status: users.status }).from(users)
}

type Database = ReturnType<typeof createDatabase>['db']
type Executor = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>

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

function registrationQueries(executor: Executor): RegistrationQueries {
  return {
    async createPendingRegistration(registration) {
      const [created] = await executor.insert(pendingRegistrations).values(registration).returning()
      if (!created) throw new Error('Pending registration insert returned no row')
      return created
    },
    async findPendingByContinuationDigest(digest) {
      const [pending] = await executor.select().from(pendingRegistrations)
        .where(eq(pendingRegistrations.continuationTokenDigest, digest)).limit(1)
      return pending ?? null
    },
    async acknowledgePendingRegistration(id, now) {
      await executor.update(pendingRegistrations).set({ credentialsAcknowledgedAt: now })
        .where(and(eq(pendingRegistrations.id, id), isNull(pendingRegistrations.credentialsAcknowledgedAt)))
    },
    async deleteExpiredPendingRegistrations(now) {
      await executor.delete(pendingRegistrations).where(lt(pendingRegistrations.expiresAt, now))
    },
    async consumeRateLimit(scope, keyDigest, limit, windowMs, now) {
      const windowStart = new Date(now.getTime() - windowMs)
      const [row] = await executor.insert(authRateLimits).values({
        scope, keyDigest, windowStartedAt: now, count: 1, updatedAt: now,
      }).onConflictDoUpdate({
        target: [authRateLimits.scope, authRateLimits.keyDigest],
        set: {
          windowStartedAt: sql`case when ${authRateLimits.windowStartedAt} <= ${windowStart} then ${now} else ${authRateLimits.windowStartedAt} end`,
          count: sql`case when ${authRateLimits.windowStartedAt} <= ${windowStart} then 1 else ${authRateLimits.count} + 1 end`,
          updatedAt: now,
        },
      }).returning()
      return (row?.count ?? limit + 1) <= limit
    },
    async createPendingRecovery(recovery) {
      const [created] = await executor.insert(pendingRecoveries).values(recovery).returning()
      if (!created) throw new Error('Pending recovery insert returned no row')
      return created
    },
    async findPendingRecoveryByContinuationDigest(digest) {
      const [pending] = await executor.select().from(pendingRecoveries)
        .where(eq(pendingRecoveries.continuationTokenDigest, digest)).limit(1)
      return pending ?? null
    },
    async deletePendingRecoveryForUser(userId) {
      await executor.delete(pendingRecoveries).where(eq(pendingRecoveries.userId, userId))
    },
    async deleteExpiredPendingRecoveries(now) {
      await executor.delete(pendingRecoveries).where(lt(pendingRecoveries.expiresAt, now))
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

export function createPostgresRegistrationStore(db: Database): RegistrationStore {
  return {
    ...queries(db),
    ...registrationQueries(db),
    transaction: (work) => db.transaction(async (tx) => {
      const identityQueries = queries(tx)
      const pendingQueries = registrationQueries(tx)
      const registrationTx: RegistrationTransaction = {
        ...identityQueries,
        ...pendingQueries,
        async lockUser(userId) {
          const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
          return user ?? null
        },
        async lockPendingRegistration(id) {
          const [pending] = await tx.select().from(pendingRegistrations).where(eq(pendingRegistrations.id, id)).for('update')
          return pending ?? null
        },
        async deletePendingRegistration(id) {
          await tx.delete(pendingRegistrations).where(eq(pendingRegistrations.id, id))
        },
        async lockPendingRecovery(id) {
          const [pending] = await tx.select().from(pendingRecoveries).where(eq(pendingRecoveries.id, id)).for('update')
          return pending ?? null
        },
        async deletePendingRecovery(id) {
          await tx.delete(pendingRecoveries).where(eq(pendingRecoveries.id, id))
        },
      }
      return work(registrationTx)
    }),
  }
}
