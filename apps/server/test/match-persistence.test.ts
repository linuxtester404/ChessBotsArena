import { expect, it } from 'vitest'
import { InMemoryMatchRepository } from '../src/match/persistence'
import { MatchService } from '../src/match/service'

it('persists authoritative moves and reconstructs active state with its sequence', async () => {
  const repository = new InMemoryMatchRepository(); const first = new MatchService(undefined, undefined, undefined, false, repository); const id = first.create('white', 'black')
  await first.ready(id, 'white'); await first.ready(id, 'black')
  const turn = first.state(id)!
  let request: any; first.subscribe((event) => { if (event.message.type === 'turn-request') request = event.message })
  await first.ready(id, 'white'); const oldRequest = { ...request }; await first.submit(id, 'white', request.sequence, request.turnId, { from: 'e2', to: 'e4' })
  const saved = await repository.load(id); expect(saved?.history).toHaveLength(1); expect(saved?.sequence).toBeGreaterThan(turn.sequence)
  const second = new MatchService(undefined, undefined, undefined, false, repository); await second.restoreAll()
  expect(second.state(id)).toMatchObject({ fen: saved?.fen, history: saved?.history, status: 'active' }); expect(second.state(id)!.sequence).toBe(saved!.sequence + 1)
  expect(await second.submit(id, 'black', oldRequest.sequence, oldRequest.turnId, { from: 'e7', to: 'e5' })).toMatchObject({ code: 'stale' })
})

it('preserves completed match results across reconstruction', async () => {
  const repository = new InMemoryMatchRepository(); const service = new MatchService(undefined, undefined, undefined, false, repository); const id = service.create('white', 'black'); await service.ready(id, 'white'); await service.ready(id, 'black'); await service.forfeit(id, 'white')
  const restored = new MatchService(undefined, undefined, undefined, false, repository); await restored.restoreAll(); expect(restored.state(id)).toMatchObject({ status: 'completed', result: 'black', reason: 'forfeit' })
})

it('resumes an automated match with one fresh turn request and no state mutation', async () => {
  const repository = new InMemoryMatchRepository()
  const first = new MatchService(undefined, () => 0, () => new Date('2026-09-27T12:00:00Z'), false, repository)
  const id = await first.createDurable('white', 'black', { mode: 'ranked', ratingPool: 'blitz', origin: 'auto-rivalry', whiteCloudVersionId: '11111111-1111-4111-8111-111111111111', blackCloudVersionId: '22222222-2222-4222-8222-222222222222' })
  await first.readyAutomated(id)
  const started = first.state(id)!
  const whiteTurn = { sequence: started.sequence, turnId: (await repository.load(id))!.turnId! }
  await first.submit(id, 'white', whiteTurn.sequence, whiteTurn.turnId, { from: 'e2', to: 'e4' })
  const saved = await repository.load(id)
  const restored = new MatchService(undefined, () => 0, () => new Date('2026-09-27T12:01:00Z'), false, repository)
  await restored.restoreAll()
  const requests: { side?: string; sequence: number; turnId: string }[] = []
  restored.subscribe((event) => { if (event.message.type === 'turn-request') requests.push({ side: event.side, sequence: event.message.sequence, turnId: event.message.turnId }) })
  await restored.resumeAutomatedMatches()

  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ side: 'black', sequence: saved!.sequence + 1 })
  expect(requests[0]!.turnId).not.toBe(saved!.turnId)
  expect(restored.state(id)).toMatchObject({ fen: saved!.fen, history: saved!.history, clocks: saved!.clocks, status: 'active' })
  expect(restored.state(id)!.history).toHaveLength(1)
})
