import { describe, expect, it } from 'vitest'
import { AUTO_RIVALRY_POLICY } from '../src/cloud-bot/auto-rivalry.js'
import { createPostgresAutoRivalryRepository } from '../src/cloud-bot/auto-rivalry-persistence.js'
import { autoRivalryState, cloudBotVersions } from '../src/identity/schema.js'
import type { MatchSnapshot } from '../src/match/persistence.js'

function persistenceFor(states: any[]) {
  const updates: { table: unknown; patch: Record<string, unknown> }[] = []
  let read = 0
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: () => ({ limit: async () => [states[read++]] }) }) }) }),
    update: (table: unknown) => ({ set: (patch: Record<string, unknown>) => ({ where: async () => { updates.push({ table, patch }) } }) }),
  }
  const db = { transaction: async (work: (transaction: typeof tx) => unknown) => work(tx) }
  return { repository: createPostgresAutoRivalryRepository(db as never), updates, states }
}

describe('durable Auto Rivalry completion reconciliation', () => {
  it('does not let an old delayed completion clear a newer active match', async () => {
    const currentMatch = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const oldMatch = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const { repository, updates, states } = persistenceFor([
      { activeMatchId: currentMatch, lastCompletedMatchId: null, failureCount: 0 },
      { activeMatchId: currentMatch, lastCompletedMatchId: null, failureCount: 0 },
    ])
    const oldCompletion = {
      id: oldMatch,
      origin: 'auto-rivalry',
      whiteCloudVersionId: '11111111-1111-4111-8111-111111111111',
      blackCloudVersionId: '22222222-2222-4222-8222-222222222222',
      reason: 'runner-failures', result: 'white',
    } as MatchSnapshot

    await repository.complete(oldCompletion, new Date('2026-09-27T12:00:00Z'), AUTO_RIVALRY_POLICY)

    expect(updates).toEqual([])
    expect(states.map((state) => state.activeMatchId)).toEqual([currentMatch, currentMatch])
  })

  it('only clears the matching lease and attributes technical backoff to the forfeiting Cloud Bot', async () => {
    const activeMatch = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const { repository, updates } = persistenceFor([
      { activeMatchId: activeMatch, lastCompletedMatchId: null, failureCount: 0 },
      { activeMatchId: activeMatch, lastCompletedMatchId: null, failureCount: 1 },
    ])
    const snapshot = {
      id: activeMatch,
      origin: 'auto-rivalry',
      whiteCloudVersionId: '11111111-1111-4111-8111-111111111111',
      blackCloudVersionId: '22222222-2222-4222-8222-222222222222',
      reason: 'runner-failures', result: 'white',
    } as MatchSnapshot
    await repository.complete(snapshot, new Date('2026-09-27T12:00:00Z'), AUTO_RIVALRY_POLICY)

    expect(updates).toHaveLength(2)
    expect(updates[0]).toMatchObject({ table: autoRivalryState, patch: { activeMatchId: null, failureCount: 0, lastCompletedMatchId: activeMatch } })
    expect(updates[1]).toMatchObject({ table: autoRivalryState, patch: { activeMatchId: null, failureCount: 2, lastCompletedMatchId: activeMatch } })
    expect((updates[1]!.patch.nextEligibleAt as Date).getTime()).toBe(new Date('2026-09-27T12:04:00Z').getTime())
    expect(updates.some((update) => update.table === cloudBotVersions)).toBe(false)
  })
})
