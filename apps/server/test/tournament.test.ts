import { describe, expect, it } from 'vitest'
import { MatchService } from '../src/match/service'
import type { MatchSnapshot } from '../src/match/persistence'
import { InMemoryTournamentRepository, TournamentService } from '../src/tournament/service'

const users = ['a', 'b', 'c', 'd'].map((userId) => ({ userId, username: userId, botName: `bot-${userId}`, status: 'active' }))
function completed(id: string, whiteId: string, blackId: string, result: 'white' | 'black' | 'draw'): MatchSnapshot { return { id, whiteId, blackId, initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', mode: 'ranked', ratingPool: 'blitz', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', status: 'completed', result, reason: 'draw', sequence: 1, clocks: { white: 1, black: 1 }, turnId: null, seed: null, ready: { white: true, black: true }, invalid: { white: 0, black: 0 }, failures: { white: 0, black: 0 }, history: [], createdAt: new Date(0).toISOString(), startedAt: new Date(0).toISOString(), completedAt: new Date(0).toISOString() } }

describe('official tournament authority', () => {
  it('prevents duplicate/capacity registration and freezes metadata without source', async () => {
    const service = new TournamentService(new MatchService(undefined, undefined, undefined, false), () => users)
    const event = await service.create({ name: 'Open', ratingPool: 'blitz', maxParticipants: 2 }); await service.openRegistration(event.id)
    await service.register(event.id, 'a', 'v1', 'ab12'); await expect(service.register(event.id, 'a')).rejects.toMatchObject({ code: 'duplicate' }); await service.register(event.id, 'b')
    await expect(service.register(event.id, 'c')).rejects.toMatchObject({ code: 'full' })
    expect(service.detail(event.id).participants[0]).toEqual(expect.objectContaining({ declaredVersion: 'v1', sourceFingerprint: 'ab12' }))
    expect(JSON.stringify(service.detail(event.id))).not.toContain('sourceCode')
  })
  it('creates server-classified ranked Swiss pairings and advances only once on authoritative completion', async () => {
    const matches = new MatchService(undefined, undefined, undefined, false); const service = new TournamentService(matches, () => users)
    const event = await service.create({ name: 'Open', ratingPool: 'blitz', swissRounds: 1, knockoutSize: 2 }); await service.openRegistration(event.id); for (const user of users) await service.register(event.id, user.userId); await service.start(event.id)
    const first = service.detail(event.id); const pair = first.rounds[0]!.pairings.find((entry) => entry.matchId)!; const snapshot = completed(pair.matchId!, pair.whiteUserId, pair.blackUserId!, 'white')
    await service.recordCompletion(snapshot); await service.recordCompletion(snapshot)
    for (const other of first.rounds[0]!.pairings.filter((entry) => entry.matchId && entry.matchId !== pair.matchId)) await service.recordCompletion(completed(other.matchId!, other.whiteUserId, other.blackUserId!, 'white'))
    const after = service.detail(event.id); expect(after.rounds[0]!.pairings.filter((entry) => entry.matchId === pair.matchId)).toHaveLength(1); expect(after.rounds.some((round) => round.stage === 'knockout')).toBe(true)
  })
  it('requires a new authoritative knockout match after a draw', async () => {
    const matches = new MatchService(undefined, undefined, undefined, false); const service = new TournamentService(matches, () => users)
    const event = await service.create({ name: 'Open', ratingPool: 'rapid', swissRounds: 1, knockoutSize: 2 }); await service.openRegistration(event.id); await service.register(event.id, 'a'); await service.register(event.id, 'b'); await service.start(event.id)
    const swiss = service.detail(event.id).rounds[0]!.pairings[0]!; await service.recordCompletion(completed(swiss.matchId!, 'a', 'b', 'white')); const knockout = service.detail(event.id).rounds.find((round) => round.stage === 'knockout')!.pairings[0]!; await service.recordCompletion(completed(knockout.matchId!, 'a', 'b', 'draw'))
    const rematch = service.detail(event.id).rounds.find((round) => round.stage === 'knockout')!.pairings.find((pair) => pair.rematchOfId === knockout.id); expect(rematch?.matchId).not.toBe(knockout.matchId); expect(service.detail(event.id).status).toBe('active')
  })
  it('restores registrations and pairings through the repository boundary without source payloads', async () => {
    const repository = new InMemoryTournamentRepository(); const matches = new MatchService(undefined, undefined, undefined, false); const first = new TournamentService(matches, () => users, undefined, repository)
    const event = await first.create({ name: 'Restart', ratingPool: 'long', maxParticipants: 2, knockoutSize: 2 }); await first.openRegistration(event.id); await first.register(event.id, 'a', 'v2', 'abcd'); await first.register(event.id, 'b'); await first.start(event.id)
    const second = new TournamentService(matches, () => users, undefined, repository); await second.restoreAll(); const restored = second.detail(event.id)
    expect(restored.participants).toHaveLength(2); expect(restored.rounds[0]!.pairings[0]!.matchId).toEqual(expect.any(String)); expect(JSON.stringify(restored)).not.toContain('sourceCode')
  })
  it('allows authenticated prediction changes only before the first authoritative move', async () => {
    const matches = new MatchService({ initialTimeMs: 100000, invalidMoveLimit: 3, runnerFailureLimit: 3 }, () => 0, () => new Date(0), false); const service = new TournamentService(matches, () => users)
    const event = await service.create({ name: 'Prediction', ratingPool: 'blitz', maxParticipants: 2, knockoutSize: 2 }); await service.openRegistration(event.id); await service.register(event.id, 'a'); await service.register(event.id, 'b'); await service.start(event.id)
    const pair = service.detail(event.id).rounds[0]!.pairings[0]!; const id = pair.matchId!; let turn: { sequence: number; turnId: string } | null = null
    matches.subscribe(({ message }) => { if (message.type === 'turn-request') turn = message })
    await matches.connect(id, 'a'); await matches.connect(id, 'b'); await matches.ready(id, 'a'); await matches.ready(id, 'b')
    expect(await service.predict(id, 'c', 'white')).toMatchObject({ prediction: 'white', locked: false }); expect(await service.predict(id, 'c', 'black')).toMatchObject({ prediction: 'black' })
    expect(service.prediction(id, 'c')).toMatchObject({ prediction: 'black', locked: false })
    const state = matches.state(id)!; await matches.submit(id, state.whiteId, turn!.sequence, turn!.turnId, { from: 'e2', to: 'e4' })
    await expect(service.predict(id, 'c', 'white')).rejects.toMatchObject({ code: 'closed' })
    expect(service.prediction(id, 'c')).toMatchObject({ prediction: 'black', locked: true })
    const casual = matches.create('a', 'b'); await expect(service.predict(casual, 'c', 'white')).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('does not publish a registration or pairing when persistence fails', async () => {
    class FailingRepository extends InMemoryTournamentRepository {
      failNext = false
      override async save(state: Parameters<InMemoryTournamentRepository['save']>[0]) {
        if (this.failNext) { this.failNext = false; throw new Error('database unavailable') }
        await super.save(state)
      }
    }
    const repository = new FailingRepository()
    const matches = new MatchService(undefined, undefined, undefined, false)
    const service = new TournamentService(matches, () => users, undefined, repository)
    const event = await service.create({ name: 'Durability', ratingPool: 'blitz', maxParticipants: 2, knockoutSize: 2 })
    await service.openRegistration(event.id)
    repository.failNext = true
    await expect(service.register(event.id, 'a')).rejects.toThrow('database unavailable')
    expect(service.detail(event.id).participants).toHaveLength(0)
    await service.register(event.id, 'a'); await service.register(event.id, 'b')
    repository.failNext = true
    await expect(service.start(event.id)).rejects.toThrow('database unavailable')
    expect(service.detail(event.id).status).toBe('registration')
    expect(service.detail(event.id).rounds).toHaveLength(0)
    expect((await repository.list())[0]?.status).toBe('registration')
  })
})
