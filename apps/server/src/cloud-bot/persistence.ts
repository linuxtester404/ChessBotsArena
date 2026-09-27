import { and, desc, eq } from 'drizzle-orm'
import type { createDatabase } from '../identity/postgres.js'
import { autoRivalryState, cloudBotVersions } from '../identity/schema.js'
import type { CloudBotRepository, CloudBotVersion } from './service.js'

type Database = ReturnType<typeof createDatabase>['db']

/** SQL contains metadata and random object references only; source bytes stay encrypted in private object storage. */
export function createPostgresCloudBotRepository(db: Database): CloudBotRepository {
  return {
    async list(ownerId) {
      return db.select().from(cloudBotVersions).where(eq(cloudBotVersions.ownerId, ownerId)).orderBy(desc(cloudBotVersions.createdAt)) as Promise<CloudBotVersion[]>
    },
    async find(ownerId, versionId) {
      const [version] = await db.select().from(cloudBotVersions).where(and(eq(cloudBotVersions.ownerId, ownerId), eq(cloudBotVersions.id, versionId))).limit(1)
      return (version as CloudBotVersion | undefined) ?? null
    },
    async replace(version) {
      await db.transaction(async (tx) => {
        await tx.update(cloudBotVersions).set({ enabled: false, autoRivalry: false, updatedAt: version.updatedAt }).where(eq(cloudBotVersions.ownerId, version.ownerId))
        await tx.insert(cloudBotVersions).values(version)
        await tx.insert(autoRivalryState).values({ cloudBotVersionId: version.id, ownerId: version.ownerId, windowStartedAt: version.createdAt, nextEligibleAt: version.createdAt, updatedAt: version.updatedAt })
      })
    },
    async setEnabled(ownerId, versionId, enabled, updatedAt) {
      return db.transaction(async (tx) => {
        if (enabled) await tx.update(cloudBotVersions).set({ enabled: false, autoRivalry: false, updatedAt }).where(eq(cloudBotVersions.ownerId, ownerId))
        const [version] = await tx.update(cloudBotVersions).set({ enabled, autoRivalry: enabled ? undefined : false, updatedAt })
          .where(and(eq(cloudBotVersions.ownerId, ownerId), eq(cloudBotVersions.id, versionId))).returning()
        return (version as CloudBotVersion | undefined) ?? null
      })
    },
    async setAutoRivalry(ownerId, versionId, enabled, updatedAt) {
      const clauses = [eq(cloudBotVersions.ownerId, ownerId), eq(cloudBotVersions.id, versionId)]
      if (enabled) clauses.push(eq(cloudBotVersions.enabled, true))
      return db.transaction(async (tx) => {
        const [version] = await tx.update(cloudBotVersions).set({ autoRivalry: enabled, updatedAt }).where(and(...clauses)).returning()
        if (!version) return null
        if (enabled) await tx.update(autoRivalryState).set({ failureCount: 0, nextEligibleAt: updatedAt, leaseToken: null, leaseUntil: null, updatedAt }).where(eq(autoRivalryState.cloudBotVersionId, versionId))
        return version as CloudBotVersion
      })
    },
    async delete(ownerId, versionId) {
      await db.delete(cloudBotVersions).where(and(eq(cloudBotVersions.ownerId, ownerId), eq(cloudBotVersions.id, versionId)))
    },
  }
}
