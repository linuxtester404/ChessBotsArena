import { and, eq, lt } from 'drizzle-orm'
import type { createDatabase } from '../identity/postgres.js'
import { pendingStreamingOAuth, streamingConnections } from '../identity/schema.js'
import type { StreamingRepository } from './service.js'
import type { StreamProvider } from './config.js'

type Database = ReturnType<typeof createDatabase>['db']

export function createPostgresStreamingRepository(db: Database): StreamingRepository {
  return {
    async createPending(pending) {
      await db.delete(pendingStreamingOAuth).where(lt(pendingStreamingOAuth.expiresAt, new Date()))
      await db.insert(pendingStreamingOAuth).values(pending)
    },
    async consumePending(stateDigest, provider, ownerId, now) {
      return db.transaction(async (tx) => {
        const [pending] = await tx.select().from(pendingStreamingOAuth).where(and(eq(pendingStreamingOAuth.stateDigest, stateDigest), eq(pendingStreamingOAuth.provider, provider), eq(pendingStreamingOAuth.ownerId, ownerId))).for('update').limit(1)
        if (!pending) return null
        await tx.delete(pendingStreamingOAuth).where(eq(pendingStreamingOAuth.stateDigest, stateDigest))
        return pending.expiresAt > now ? { ...pending, provider: pending.provider as StreamProvider } : null
      })
    },
    async saveConnection(connection) {
      await db.insert(streamingConnections).values(connection).onConflictDoUpdate({ target: [streamingConnections.ownerId, streamingConnections.provider], set: { externalUserId: connection.externalUserId, displayName: connection.displayName, encryptedTokens: connection.encryptedTokens, connectedAt: connection.connectedAt, updatedAt: connection.connectedAt } })
    },
    async getConnection(ownerId, provider) {
      const [connection] = await db.select().from(streamingConnections).where(and(eq(streamingConnections.ownerId, ownerId), eq(streamingConnections.provider, provider))).limit(1)
      return connection ? { ...connection, provider: connection.provider as StreamProvider } : null
    },
    async deleteConnection(ownerId, provider) {
      await db.delete(streamingConnections).where(and(eq(streamingConnections.ownerId, ownerId), eq(streamingConnections.provider, provider)))
    },
  }
}
