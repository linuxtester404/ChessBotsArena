import { expect, it, vi } from 'vitest'
import { MatchService } from '../src/match/service'
import { InMemoryMatchmakingRepository, MatchmakingError, MatchmakingService } from '../src/match/matchmaking'

const users = [
  { userId: 'u1', username: 'one', botName: 'bot-one', status: 'active' },
  { userId: 'u2', username: 'two', botName: 'bot-two', status: 'active' },
  { userId: 'u3', username: 'three', botName: 'bot-three', status: 'active' },
]
function setup() { const matches = new MatchService(undefined, undefined, undefined, false); const repo = new InMemoryMatchmakingRepository(); const service = new MatchmakingService(matches, () => users, () => new Date(1_700_000_000_000), repo, 1000); return { matches, repo, service } }

it('pairs FIFO users in one mode and emits exactly one real match', async () => {
  const { service, matches } = setup(); const events: any[] = []; service.subscribe((event) => events.push(event))
  await service.enqueue('u1', 'unranked'); await service.enqueue('u2', 'unranked')
  const found = events.filter((event) => event.message.type === 'match-found')
  expect(found).toHaveLength(2); expect(found[0].message.matchId).toBe(found[1].message.matchId); expect(new Set(found.map((event) => event.message.side))).toEqual(new Set(['white', 'black']))
  expect(matches.sideFor(found[0].message.matchId, 'u1')).toBe(found[0].message.side)
  expect(service.state('u1').queued).toBe(false)
})

it('pairs ranked users only within the same authoritative rating pool', async () => {
  const { service, matches } = setup(); const events: any[] = []; service.subscribe((event) => events.push(event))
  await service.enqueue('u1', 'ranked', 'rapid')
  await service.enqueue('u2', 'ranked', 'blitz')
  expect(service.state('u1')).toMatchObject({ queued: true, ratingPool: 'rapid', position: 1 })
  expect(service.state('u2')).toMatchObject({ queued: true, ratingPool: 'blitz', position: 1 })
  await service.enqueue('u3', 'ranked', 'rapid')
  const found = events.filter((event) => event.message.type === 'match-found')
  expect(found).toHaveLength(2)
  expect(matches.state(found[0].message.matchId)).toMatchObject({ mode: 'ranked', ratingPool: 'rapid', clocks: { white: 600_000, black: 600_000 } })
  expect(service.state('u2').queued).toBe(true)
})

it('serializes duplicate enqueue, cancellation, and mode separation', async () => {
  const { service } = setup()
  await service.enqueue('u1', 'ranked')
  await expect(service.enqueue('u1', 'ranked')).rejects.toBeInstanceOf(MatchmakingError)
  await service.enqueue('u2', 'unranked')
  expect(service.state('u1').mode).toBe('ranked'); expect(service.state('u2').mode).toBe('unranked')
  await service.cancel('u1'); expect(service.state('u1').queued).toBe(false)
})

it('accepts a challenge once and protects every transition by participant', async () => {
  const { service, matches } = setup(); const events: any[] = []; service.subscribe((event) => events.push(event))
  const challenge = await service.sendChallenge('u1', 'u2', 'ranked')
  expect(challenge.challenger.username).toBe('one'); expect(events.some((event) => event.userId === 'u2' && event.message.type === 'challenge-received')).toBe(true)
  await expect(service.acceptChallenge('u3', challenge.id)).rejects.toMatchObject({ code: 'unauthorized' })
  const accepted = await service.acceptChallenge('u2', challenge.id)
  expect(accepted.status).toBe('accepted'); expect(accepted.matchId).toBeTruthy()
  await expect(service.acceptChallenge('u2', challenge.id)).rejects.toMatchObject({ code: 'stale' })
  expect(matches.sideFor(accepted.matchId!, 'u1')).not.toBeNull(); expect(events.filter((event) => event.message.type === 'match-found')).toHaveLength(2)
})

it('expires pending challenges and never exposes private fields', async () => {
  let now = 1_700_000_000_000; const { service } = (() => { const matches = new MatchService(undefined, undefined, undefined, false); const repo = new InMemoryMatchmakingRepository(); return { service: new MatchmakingService(matches, () => users, () => new Date(now), repo, 50) } })()
  const challenge = await service.sendChallenge('u1', 'u2', 'unranked'); now += 51
  expect(service.state('u2').incomingChallenges).toHaveLength(0)
  expect(service.state('u1').outgoingChallenges).toHaveLength(0)
  expect(JSON.stringify(challenge)).not.toMatch(/login|recovery|session|source/i)
})

it('restores queued users and pending challenges from the repository', async () => {
  const first = setup(); await first.service.enqueue('u1', 'ranked'); await first.service.sendChallenge('u2', 'u3', 'unranked')
  const second = new MatchmakingService(first.matches, () => users, () => new Date(1_700_000_000_000), first.repo); await second.restoreAll()
  expect(second.state('u1').mode).toBe('ranked'); expect(second.state('u3').incomingChallenges).toHaveLength(1)
})

it('allows exactly one concurrent queue entry and one concurrent challenge acceptance', async () => {
  const first = setup(); const queued = await Promise.allSettled([first.service.enqueue('u1', 'unranked'), first.service.enqueue('u1', 'unranked')]); expect(queued.filter((result) => result.status === 'fulfilled')).toHaveLength(1); expect(queued.filter((result) => result.status === 'rejected')).toHaveLength(1)
  const challenge = await first.service.sendChallenge('u2', 'u3', 'unranked'); const accepted = await Promise.allSettled([first.service.acceptChallenge('u3', challenge.id), first.service.acceptChallenge('u3', challenge.id)]); expect(accepted.filter((result) => result.status === 'fulfilled')).toHaveLength(1); expect(accepted.filter((result) => result.status === 'rejected')).toHaveLength(1)
})

it('keeps a queued account during a short disconnect grace, then removes the ghost entry', async () => {
  vi.useFakeTimers()
  try {
    const { service } = setup(); await service.enqueue('u1', 'unranked'); service.connected('u1'); service.disconnected('u1'); expect(service.state('u1').queued).toBe(true); vi.advanceTimersByTime(29_999); expect(service.state('u1').queued).toBe(true); await vi.advanceTimersByTimeAsync(1); expect(service.state('u1').queued).toBe(false)
  } finally { vi.useRealTimers() }
})
