import { describe, expect, it } from 'vitest'
import { MatchService } from '../src/match/service.js'
import { InMemoryMatchRepository } from '../src/match/persistence.js'

describe('auto-rivalry authoritative match metadata', () => {
  it('persists match origin and both Cloud Bot versions without putting them in public state', async () => {
    const repository = new InMemoryMatchRepository()
    const matches = new MatchService(undefined, undefined, undefined, false, repository)
    const whiteVersion = '11111111-1111-4111-8111-111111111111'
    const blackVersion = '22222222-2222-4222-8222-222222222222'
    const id = await matches.createDurable('white-owner', 'black-owner', { mode: 'ranked', ratingPool: 'blitz', origin: 'auto-rivalry', whiteCloudVersionId: whiteVersion, blackCloudVersionId: blackVersion })
    expect(matches.state(id)).not.toHaveProperty('origin')
    expect(await repository.load(id)).toMatchObject({ origin: 'auto-rivalry', whiteCloudVersionId: whiteVersion, blackCloudVersionId: blackVersion })
    const restored = new MatchService(undefined, undefined, undefined, false, repository)
    await restored.restoreAll()
    expect(restored.automation(id)).toEqual({ whiteId: 'white-owner', blackId: 'black-owner', whiteCloudVersionId: whiteVersion, blackCloudVersionId: blackVersion })
  })

  it('rejects automation metadata on manual matches and requires both source versions for automation', () => {
    const matches = new MatchService(undefined, undefined, undefined, false)
    expect(() => matches.create('w', 'b', undefined, { mode: 'ranked', ratingPool: 'blitz', origin: 'manual', whiteCloudVersionId: 'id' })).toThrow('Invalid match origin')
    expect(() => matches.create('w', 'b', undefined, { mode: 'ranked', ratingPool: 'blitz', origin: 'auto-rivalry' })).toThrow('Invalid match origin')
  })
})
