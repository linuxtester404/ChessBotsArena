import { describe, expect, it } from 'vitest'
import { calculateRatingChange, rankFor, RANK_THRESHOLDS, RATING_POLICY, TIME_CONTROL_MS } from '../src/competitive/policy'
import { isRatingEligible, seasonContainsCompletion } from '../src/competitive/service'
import { MatchService } from '../src/match/service'
import { InMemoryMatchRepository } from '../src/match/persistence'
import { readFileSync } from 'node:fs'

describe('provisional Elo policy', () => {
  it('centralizes initial, K, floor, and time controls', () => {
    expect(RATING_POLICY).toEqual({ initial: 1200, kFactor: 32, floor: 0 })
    expect(TIME_CONTROL_MS).toEqual({ blitz: 300_000, rapid: 600_000, long: 1_800_000 })
  })
  it.each([['win', 1, 1216], ['loss', 0, 1184], ['draw', 0.5, 1200]] as const)('handles equal-rating %s', (_label, score, after) => {
    expect(calculateRatingChange(1200, 1200, score).after).toBe(after)
  })
  it('rewards an upset more than an expected win', () => {
    expect(calculateRatingChange(1000, 1400, 1).delta).toBeGreaterThan(calculateRatingChange(1400, 1000, 1).delta)
  })
  it('keeps both players on the floor and uses deterministic integer rounding', () => {
    expect(calculateRatingChange(0, 1200, 0).after).toBe(0)
    expect(calculateRatingChange(1200, 1200, 1).after).toBe(1216)
    expect(calculateRatingChange(1000, 1000, 1, { initial: 1000, kFactor: 1, floor: 0 }).after).toBe(1001)
    expect(calculateRatingChange(1000, 1000, 0, { initial: 1000, kFactor: 1, floor: 0 }).after).toBe(1000)
  })
  it.each([NaN, Infinity, -1, 1.5])('rejects invalid rating %s', (value) => {
    expect(() => calculateRatingChange(value, 1200, 1)).toThrow()
  })
  it('rejects invalid scores and policies', () => {
    expect(() => calculateRatingChange(1200, 1200, 0.2 as 0)).toThrow()
    expect(() => calculateRatingChange(1200, 1200, 1, { initial: 1200, kFactor: 0, floor: 0 })).toThrow()
  })
})

describe('rank thresholds', () => {
  it.each(RANK_THRESHOLDS)('%s starts at its exact threshold', (rank) => {
    expect(rankFor(rank.minimum)).toBe(rank.name)
  })
  it('maps every value just below a threshold to the previous rank', () => {
    for (let i = 1; i < RANK_THRESHOLDS.length; i++) expect(rankFor(RANK_THRESHOLDS[i].minimum - 1)).toBe(RANK_THRESHOLDS[i - 1].name)
  })
  it('keeps the highest rank and rejects invalid input', () => {
    expect(rankFor(9999)).toBe('Grandmaster')
    expect(() => rankFor(NaN)).toThrow()
  })
})

describe('authoritative rating eligibility and match classification', () => {
  const completed = { status: 'completed', mode: 'ranked', ratingPool: 'blitz', result: 'white', reason: 'checkmate', startedAt: new Date(), completedAt: new Date() }
  it.each(['checkmate', 'stalemate', 'draw', 'timeout', 'invalid-moves', 'runner-failures', 'forfeit'])('rates an authoritative %s', (reason) => {
    expect(isRatingEligible({ ...completed, reason })).toBe(true)
  })
  it('excludes unranked, cancelled, unfinished, and unclassified results', () => {
    expect(isRatingEligible({ ...completed, mode: 'unranked' })).toBe(false)
    expect(isRatingEligible({ ...completed, reason: 'cancelled' })).toBe(false)
    expect(isRatingEligible({ ...completed, status: 'active' })).toBe(false)
    expect(isRatingEligible({ ...completed, ratingPool: null })).toBe(false)
    expect(isRatingEligible({ ...completed, startedAt: null })).toBe(false)
  })
  it('persists server-assigned pools and time controls without cross-pool changes', async () => {
    const repository = new InMemoryMatchRepository()
    const service = new MatchService(undefined, undefined, undefined, false, repository)
    const ids = (['blitz', 'rapid', 'long'] as const).map((ratingPool) => service.create(`white-${ratingPool}`, `black-${ratingPool}`, undefined, { mode: 'ranked', ratingPool }))
    for (let i = 0; i < ids.length; i++) {
      const pool = (['blitz', 'rapid', 'long'] as const)[i]
      const state = service.state(ids[i])!
      expect(state.ratingPool).toBe(pool)
      expect(state.clocks).toEqual({ white: TIME_CONTROL_MS[pool], black: TIME_CONTROL_MS[pool] })
      await service.resync(ids[i], `white-${pool}`)
      const saved = await repository.load(ids[i])
      expect(saved?.ratingPool).toBe(pool)
    }
    expect(() => service.create('x', 'y', undefined, { mode: 'ranked', ratingPool: null })).toThrow()
  })
  it('notifies only after completed result is durable', async () => {
    const repository = new InMemoryMatchRepository()
    const service = new MatchService(undefined, undefined, undefined, false, repository)
    const id = service.create('white', 'black', undefined, { mode: 'ranked', ratingPool: 'blitz' })
    const seen: string[] = []
    const checks: Promise<void>[] = []
    service.subscribeDurableCompletion((snapshot) => { seen.push(snapshot.id); checks.push(repository.load(snapshot.id).then((row) => { expect(row?.status).toBe('completed') })) })
    await service.ready(id, 'white'); await service.ready(id, 'black'); await service.forfeit(id, 'white')
    await Promise.all(checks)
    expect(seen).toEqual([id])
    await service.resync(id, 'white')
    expect(seen).toEqual([id])
  })
  it('has migration uniqueness for settlement, profiles, events, and one active season', () => {
    const migration = readFileSync(new URL('../drizzle/0004_romantic_nemesis.sql', import.meta.url), 'utf8')
    const constraints = readFileSync(new URL('../drizzle/0005_certain_prima.sql', import.meta.url), 'utf8')
    const attribution = readFileSync(new URL('../drizzle/0006_steady_turbo.sql', import.meta.url), 'utf8')
    expect(migration).toContain('"match_id" uuid PRIMARY KEY')
    expect(migration).toContain('rating_profiles_user_pool_pk')
    expect(migration).toContain('rating_events_match_user_pk')
    expect(migration).toContain("WHERE status = 'active'")
    expect(constraints).toContain('matches_rating_classification_check')
    expect(constraints).toContain('rating_profiles_rating_check')
    expect(attribution).toContain('activated_at')
    expect(attribution).toContain('completed_at')
    expect(migration).not.toMatch(/bot_source|source_code|login_id_digest|recovery_key_digest/i)
  })
})

it('attributes a delayed settlement to the season active at match completion, not retry time', () => {
  const matchCompleted = new Date('2026-01-15')
  const oldSeason = { status: 'completed', startsAt: new Date('2026-01-01'), endsAt: new Date('2026-02-01'), activatedAt: new Date('2026-01-01'), completedAt: new Date('2026-01-20') }
  const newSeason = { status: 'active', startsAt: new Date('2026-01-20'), endsAt: new Date('2026-03-01'), activatedAt: new Date('2026-01-20'), completedAt: null }
  expect(seasonContainsCompletion(oldSeason, matchCompleted)).toBe(true)
  expect(seasonContainsCompletion(newSeason, matchCompleted)).toBe(false)
  expect(seasonContainsCompletion({ ...oldSeason, status: 'scheduled', activatedAt: null }, matchCompleted)).toBe(false)
  expect(seasonContainsCompletion(oldSeason, new Date('2026-02-01'))).toBe(false)
})
