import { describe, expect, it } from 'vitest'
import { autoRivalryCompletionUpdate, AUTO_RIVALRY_POLICY, AutoRivalryScheduler, type AutoRivalryRepository, type AutoRivalryReservation } from '../src/cloud-bot/auto-rivalry.js'
import type { MatchSnapshot } from '../src/match/persistence.js'
import { InMemoryMatchRepository } from '../src/match/persistence.js'
import { MatchService } from '../src/match/service.js'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

class AtomicReservationRepository implements AutoRivalryRepository {
  claimed = false
  attached: string[] = []
  released = 0
  reservedPolicy: typeof AUTO_RIVALRY_POLICY | undefined
  async reservePair(_now: Date, policy: typeof AUTO_RIVALRY_POLICY, token: string): Promise<AutoRivalryReservation | null> {
    this.reservedPolicy = policy
    if (this.claimed) return null
    this.claimed = true
    return { token, whiteOwnerId: id(1), blackOwnerId: id(2), whiteVersionId: id(11), blackVersionId: id(12) }
  }
  async attachMatch(_reservation: AutoRivalryReservation, matchId: string) { this.attached.push(matchId); return true }
  async isAttached(matchId: string) { return this.attached.includes(matchId) }
  async release() { this.released++ }
  async complete() {}
}

describe('Auto Rivalry scheduling', () => {
  it('creates a single ranked authoritative match when concurrent invocations race', async () => {
    const repository = new AtomicReservationRepository()
    const matches = new MatchService(undefined, undefined, undefined, false)
    const scheduler = new AutoRivalryScheduler(repository, matches, () => new Date('2026-09-27T12:00:00Z'))
    const result = await Promise.all([scheduler.runOnce(), scheduler.runOnce()])
    const matchId = result.find((value) => value !== null)!
    expect(result.filter(Boolean)).toHaveLength(1)
    expect(repository.attached).toEqual([matchId])
    expect(matches.state(matchId)).toMatchObject({ mode: 'ranked', ratingPool: 'blitz', status: 'active' })
    expect(JSON.stringify(matches.state(matchId))).not.toContain('CloudVersion')
    expect(repository.reservedPolicy).toMatchObject({ maxMatchesPerWindow: 5, cooldownMs: 15 * 60 * 1000, leaseMs: 5 * 60 * 1000 })
  })

  it('fails closed if a scheduling lease expires before the match is attached', async () => {
    const repository = new AtomicReservationRepository()
    repository.attachMatch = async () => false
    const matches = new MatchService(undefined, undefined, undefined, false)
    const scheduler = new AutoRivalryScheduler(repository, matches)
    await expect(scheduler.runOnce()).resolves.toBeNull()
    expect(repository.released).toBe(1)
  })

  it('resumes a claimed waiting match after restart and cancels an orphan before it can run', async () => {
    const repository = new AtomicReservationRepository()
    const durable = new InMemoryMatchRepository()
    const beforeRestart = new MatchService(undefined, undefined, undefined, false, durable)
    const classification = { mode: 'ranked' as const, ratingPool: 'blitz' as const, origin: 'auto-rivalry' as const, whiteCloudVersionId: id(11), blackCloudVersionId: id(12) }
    const claimedId = await beforeRestart.createDurable(id(1), id(2), classification)
    const orphanId = await beforeRestart.createDurable(id(3), id(4), classification)
    repository.attached.push(claimedId)
    const restored = new MatchService(undefined, undefined, undefined, false, durable)
    await restored.restoreAll()
    const scheduler = new AutoRivalryScheduler(repository, restored)
    await scheduler.recoverWaiting((await durable.load(claimedId))!)
    await scheduler.recoverWaiting((await durable.load(orphanId))!)
    expect(restored.state(claimedId)?.status).toBe('active')
    expect(restored.state(orphanId)?.status).toBe('cancelled')
    expect((await durable.load(orphanId))?.status).toBe('cancelled')
    await scheduler.recoverWaiting((await durable.load(claimedId))!)
    expect(restored.state(claimedId)?.status).toBe('active')
  })

  it('uses exponential capped backoff only for the Cloud Bot responsible for a technical loss', () => {
    const snapshot = { id: id(20), reason: 'runner-failures', result: 'white', whiteCloudVersionId: id(11), blackCloudVersionId: id(12) } as MatchSnapshot
    expect(autoRivalryCompletionUpdate(snapshot, id(12), 0)).toEqual({ failureCount: 1, retryDelayMs: 2 * 60 * 1000, disable: false })
    expect(autoRivalryCompletionUpdate(snapshot, id(12), 2)).toEqual({ failureCount: 3, retryDelayMs: 8 * 60 * 1000, disable: false })
    expect(autoRivalryCompletionUpdate(snapshot, id(12), 4)).toEqual({ failureCount: 5, retryDelayMs: 32 * 60 * 1000, disable: true })
    expect(autoRivalryCompletionUpdate(snapshot, id(12), 30).retryDelayMs).toBe(AUTO_RIVALRY_POLICY.retryMaxMs)
    expect(autoRivalryCompletionUpdate(snapshot, id(11), 4)).toEqual({ failureCount: 0, retryDelayMs: AUTO_RIVALRY_POLICY.cooldownMs, disable: false })
  })

  it('resets a Cloud Bot failure streak after a non-technical completed result', () => {
    const snapshot = { id: id(21), reason: 'checkmate', result: 'white', whiteCloudVersionId: id(11), blackCloudVersionId: id(12) } as MatchSnapshot
    expect(autoRivalryCompletionUpdate(snapshot, id(12), 4)).toEqual({ failureCount: 0, retryDelayMs: AUTO_RIVALRY_POLICY.cooldownMs, disable: false })
  })
})
