import { randomUUID } from 'node:crypto'
import type { MatchService } from '../match/service.js'
import type { MatchSnapshot } from '../match/persistence.js'

export const AUTO_RIVALRY_POLICY = Object.freeze({
  pool: 'blitz' as const,
  windowMs: 24 * 60 * 60 * 1000,
  maxMatchesPerWindow: 5,
  cooldownMs: 15 * 60 * 1000,
  leaseMs: 5 * 60 * 1000,
  retryBaseMs: 2 * 60 * 1000,
  retryMaxMs: 6 * 60 * 60 * 1000,
  disableAfterFailures: 5,
})

export type AutoRivalryReservation = { token: string; whiteOwnerId: string; blackOwnerId: string; whiteVersionId: string; blackVersionId: string }
export function autoRivalryCompletionUpdate(snapshot: MatchSnapshot, versionId: string, currentFailureCount: number, policy = AUTO_RIVALRY_POLICY) {
  const failedVersionId = (snapshot.reason === 'runner-failures' || snapshot.reason === 'invalid-moves')
    ? snapshot.result === 'white' ? snapshot.blackCloudVersionId : snapshot.result === 'black' ? snapshot.whiteCloudVersionId : null
    : null
  const failureCount = failedVersionId === versionId ? currentFailureCount + 1 : 0
  const retryDelayMs = failedVersionId === versionId
    ? Math.min(policy.retryMaxMs, policy.retryBaseMs * 2 ** Math.max(0, failureCount - 1))
    : policy.cooldownMs
  return { failureCount, retryDelayMs, disable: failureCount >= policy.disableAfterFailures }
}

export interface AutoRivalryRepository {
  reservePair(now: Date, policy: typeof AUTO_RIVALRY_POLICY, token: string): Promise<AutoRivalryReservation | null>
  attachMatch(reservation: AutoRivalryReservation, matchId: string): Promise<boolean>
  isAttached(matchId: string, whiteVersionId: string, blackVersionId: string): Promise<boolean>
  release(reservation: AutoRivalryReservation, retryAt: Date): Promise<void>
  complete(snapshot: MatchSnapshot, now: Date, policy: typeof AUTO_RIVALRY_POLICY): Promise<void>
}

/** One invocation is safe to call from a worker, queue consumer, or cron boundary. */
export class AutoRivalryScheduler {
  constructor(private readonly repository: AutoRivalryRepository, private readonly matches: MatchService, private readonly now = () => new Date()) {}

  async runOnce(): Promise<string | null> {
    const now = this.now()
    const reservation = await this.repository.reservePair(now, AUTO_RIVALRY_POLICY, randomUUID())
    if (!reservation) return null
    let matchId: string | null = null
    try {
      matchId = await this.matches.createDurable(reservation.whiteOwnerId, reservation.blackOwnerId, {
        mode: 'ranked', ratingPool: AUTO_RIVALRY_POLICY.pool, origin: 'auto-rivalry',
        whiteCloudVersionId: reservation.whiteVersionId, blackCloudVersionId: reservation.blackVersionId,
      })
      if (!await this.repository.attachMatch(reservation, matchId)) {
        await this.matches.cancel(matchId)
        await this.repository.release(reservation, new Date(now.getTime() + AUTO_RIVALRY_POLICY.retryBaseMs))
        return null
      }
      await this.matches.readyAutomated(matchId)
      return matchId
    } catch (error) {
      if (matchId) await this.matches.cancel(matchId).catch(() => false)
      await this.repository.release(reservation, new Date(now.getTime() + AUTO_RIVALRY_POLICY.retryBaseMs)).catch(() => undefined)
      throw error
    }
  }

  async onCompletion(snapshot: MatchSnapshot) {
    if (snapshot.origin === 'auto-rivalry' && snapshot.whiteCloudVersionId && snapshot.blackCloudVersionId)
      await this.repository.complete(snapshot, this.now(), AUTO_RIVALRY_POLICY)
  }

  /** Finish or discard matches left waiting by an interrupted scheduling attempt. */
  async recoverWaiting(snapshot: MatchSnapshot) {
    if (snapshot.origin !== 'auto-rivalry' || snapshot.status !== 'waiting' || !snapshot.whiteCloudVersionId || !snapshot.blackCloudVersionId) return
    if (await this.repository.isAttached(snapshot.id, snapshot.whiteCloudVersionId, snapshot.blackCloudVersionId))
      await this.matches.readyAutomated(snapshot.id)
    else await this.matches.cancel(snapshot.id)
  }
}
