import { and, asc, eq, inArray, isNull, lte, lt, or } from 'drizzle-orm'
import type { createDatabase } from '../identity/postgres.js'
import { autoRivalryState, cloudBotVersions, matches, users } from '../identity/schema.js'
import { autoRivalryCompletionUpdate, type AutoRivalryRepository, type AutoRivalryReservation } from './auto-rivalry.js'
import type { MatchSnapshot } from '../match/persistence.js'

type Database = ReturnType<typeof createDatabase>['db']

/** Claims candidate versions and their owners under row locks; plaintext source is never queried here. */
export function createPostgresAutoRivalryRepository(db: Database): AutoRivalryRepository {
  return {
    async reservePair(now, policy, token) {
      return db.transaction(async (tx) => {
        const windowCutoff = new Date(now.getTime() - policy.windowMs)
        const joined = await tx.select({ state: autoRivalryState, version: cloudBotVersions, user: users })
          .from(autoRivalryState)
          .innerJoin(cloudBotVersions, eq(cloudBotVersions.id, autoRivalryState.cloudBotVersionId))
          .innerJoin(users, eq(users.id, autoRivalryState.ownerId))
          .where(and(eq(cloudBotVersions.enabled, true), eq(cloudBotVersions.autoRivalry, true), eq(users.status, 'active'),
            lte(autoRivalryState.nextEligibleAt, now), or(isNull(autoRivalryState.leaseUntil), lte(autoRivalryState.leaseUntil, now)),
            isNull(autoRivalryState.activeMatchId), or(lt(autoRivalryState.windowStartedAt, windowCutoff), lt(autoRivalryState.scheduledInWindow, policy.maxMatchesPerWindow))))
          .orderBy(asc(autoRivalryState.nextEligibleAt), asc(autoRivalryState.scheduledInWindow), asc(autoRivalryState.ownerId))
          .limit(64).for('update', { skipLocked: true })
        if (joined.length < 2) return null
        const owners = [...new Set(joined.map(({ user }) => user.id))]
        const active = owners.length ? await tx.select({ white: matches.whiteUserId, black: matches.blackUserId }).from(matches)
          .where(and(inArray(matches.status, ['waiting', 'active']), or(inArray(matches.whiteUserId, owners), inArray(matches.blackUserId, owners)))) : []
        const busy = new Set(active.flatMap((row) => [row.white, row.black]))
        const candidates = joined.filter(({ user }) => !busy.has(user.id))
        let pair: typeof joined = []
        for (let i = 0; i < candidates.length && pair.length === 0; i++) {
          const opponent = candidates.find((candidate, j) => j > i && candidate.user.id !== candidates[i]!.user.id)
          if (opponent) pair = [candidates[i]!, opponent]
        }
        if (pair.length !== 2) return null
        const cutoff = new Date(now.getTime() - policy.windowMs)
        for (const candidate of pair) {
          const staleWindow = candidate.state.windowStartedAt < cutoff
          await tx.update(autoRivalryState).set({
            windowStartedAt: staleWindow ? now : candidate.state.windowStartedAt,
            scheduledInWindow: staleWindow ? 1 : candidate.state.scheduledInWindow + 1,
            leaseToken: token,
            leaseUntil: new Date(now.getTime() + policy.leaseMs),
            nextEligibleAt: new Date(now.getTime() + policy.cooldownMs),
            updatedAt: now,
          }).where(eq(autoRivalryState.cloudBotVersionId, candidate.version.id))
        }
        return { token, whiteOwnerId: pair[0]!.user.id, whiteVersionId: pair[0]!.version.id, blackOwnerId: pair[1]!.user.id, blackVersionId: pair[1]!.version.id }
      })
    },
    async attachMatch(reservation, matchId) {
      return db.transaction(async (tx) => {
        const updated = await tx.update(autoRivalryState).set({ activeMatchId: matchId, leaseToken: null, leaseUntil: null, updatedAt: new Date() })
          .where(and(inArray(autoRivalryState.cloudBotVersionId, [reservation.whiteVersionId, reservation.blackVersionId]), eq(autoRivalryState.leaseToken, reservation.token))).returning({ id: autoRivalryState.cloudBotVersionId })
        if (updated.length !== 2) throw new Error('Auto Rivalry reservation expired')
        return true
      })
    },
    async isAttached(matchId, whiteVersionId, blackVersionId) {
      const states = await db.select({ versionId: autoRivalryState.cloudBotVersionId, activeMatchId: autoRivalryState.activeMatchId })
        .from(autoRivalryState).where(inArray(autoRivalryState.cloudBotVersionId, [whiteVersionId, blackVersionId]))
      return states.length === 2 && states.every((state) => state.activeMatchId === matchId)
    },
    async release(reservation, retryAt) {
      await db.update(autoRivalryState).set({ leaseToken: null, leaseUntil: null, nextEligibleAt: retryAt, updatedAt: new Date() })
        .where(and(inArray(autoRivalryState.cloudBotVersionId, [reservation.whiteVersionId, reservation.blackVersionId]), eq(autoRivalryState.leaseToken, reservation.token)))
    },
    async complete(snapshot: MatchSnapshot, now, policy) {
      const versions = [snapshot.whiteCloudVersionId, snapshot.blackCloudVersionId].filter((value): value is string => !!value)
      if (versions.length !== 2) return
      for (const versionId of versions) {
        await db.transaction(async (tx) => {
          const [state] = await tx.select().from(autoRivalryState).where(eq(autoRivalryState.cloudBotVersionId, versionId)).for('update').limit(1)
          if (!state || state.activeMatchId !== snapshot.id || state.lastCompletedMatchId === snapshot.id) return
          const update = autoRivalryCompletionUpdate(snapshot, versionId, state.failureCount, policy)
          await tx.update(autoRivalryState).set({ activeMatchId: null, lastCompletedMatchId: snapshot.id, failureCount: update.failureCount, nextEligibleAt: new Date(now.getTime() + update.retryDelayMs), updatedAt: now }).where(eq(autoRivalryState.cloudBotVersionId, versionId))
          if (update.disable) await tx.update(cloudBotVersions).set({ autoRivalry: false, updatedAt: now }).where(eq(cloudBotVersions.id, versionId))
        })
      }
    },
  }
}
