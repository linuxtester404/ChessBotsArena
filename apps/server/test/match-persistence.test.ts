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
