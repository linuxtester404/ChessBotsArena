import { afterEach, expect, it } from 'vitest'
import type { WebSocket } from 'ws'
import { createApp } from '../src/app'
import { MatchService } from '../src/match/service'
import { MatchmakingService } from '../src/match/matchmaking'
import { TournamentService } from '../src/tournament/service'

const origin = 'https://app.example.test'
const publicUsers = [{ userId: 'white-user', username: 'white', botName: 'white-bot', status: 'active' }, { userId: 'black-user', username: 'black', botName: 'black-bot', status: 'active' }]
function fixture() {
  const matches = new MatchService({ initialTimeMs: 100_000, invalidMoveLimit: 3, runnerFailureLimit: 3 }, () => 0, () => new Date(0), false)
  const id = matches.create('white-user', 'black-user')
  const app = createApp({ appOrigin: origin, matches, registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }, session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => token === 'white' ? { id: 'white-user', username: 'w', botName: 'wb' } : token === 'black' ? { id: 'black-user', username: 'b', botName: 'bb' } : token === 'outsider' ? { id: 'outsider', username: 'x', botName: 'xb' } : null } })
  return { app, matches, id }
}
const opened: { close: () => Promise<void> }[] = []
afterEach(async () => { await Promise.all(opened.splice(0).map((app) => app.close())) })
function observe(ws: WebSocket) {
  const messages: any[] = []
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())))
  const wait = async (type: string, from = 0) => {
    for (let i = 0; i < 100; i++) {
      const message = messages.slice(from).find((item) => item.type === type)
      if (message) return message
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error(`Missing ${type}: ${JSON.stringify(messages)}`)
  }
  return { messages, wait, send: (message: unknown) => ws.send(JSON.stringify(message)) }
}

it('authenticates exact origin and participant before WebSocket upgrade', async () => {
  const { app, id } = fixture(); opened.push(app); await app.ready()
  await expect(app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=invalid' } })).rejects.toThrow()
  await expect(app.injectWS(`/matches/${id}/ws`, { headers: { origin: 'https://other.test', cookie: '__Host-cba_session=white' } })).rejects.toThrow()
  await expect(app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=outsider' } })).rejects.toThrow()
})

it('keeps private matches off the public spectator transport', async () => {
  const { app, id } = fixture(); opened.push(app); await app.ready()
  await expect(app.injectWS(`/spectate/${id}/ws`, { headers: { origin } })).rejects.toThrow()
})

it('allows read-only spectator state for an active tournament pairing', async () => {
  const matches = new MatchService(undefined, undefined, undefined, false)
  const users = publicUsers
  const tournaments = new TournamentService(matches, () => users)
  const event = await tournaments.create({ name: 'Public event', ratingPool: 'blitz', maxParticipants: 2, knockoutSize: 2 })
  await tournaments.openRegistration(event.id)
  await tournaments.register(event.id, 'white-user')
  await tournaments.register(event.id, 'black-user')
  await tournaments.start(event.id)
  const matchId = tournaments.detail(event.id).rounds[0]!.pairings[0]!.matchId!
  const app = createApp({ appOrigin: origin, matches, tournaments }); opened.push(app); await app.ready()
  await expect(app.injectWS(`/spectate/${matchId}/ws`, { headers: { origin: 'https://other.test' } })).rejects.toThrow()
  const socket = await app.injectWS(`/spectate/${matchId}/ws`, { headers: { origin } })
  const client = observe(socket)
  await matches.connect(matchId, 'white-user')
  expect((await client.wait('spectator-state')).state.matchId).toBe(matchId)
  client.send({ type: 'submit-move', matchId, sequence: 0, turnId: 'fake', move: { from: 'e2', to: 'e4' } })
  expect((await client.wait('protocol-error')).code).toBe('malformed')
  expect(matches.state(matchId)?.history).toHaveLength(0)
  socket.terminate()
})

it('joins two participants, sends authoritative turns, rejects stale and malformed proposals, and resyncs', async () => {
  const { app, matches, id } = fixture(); opened.push(app); await app.ready()
  const white = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=white' } })
  const black = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=black' } })
  const w = observe(white), b = observe(black)
  w.send({ type: 'join-match', matchId: id }); w.send({ type: 'client-ready', matchId: id })
  b.send({ type: 'join-match', matchId: id }); b.send({ type: 'client-ready', matchId: id })
  await w.wait('match-state'); await b.wait('match-state')
  const turn = await w.wait('turn-request')
  expect(turn.input).toMatchObject({ color: 'white', moveNumber: 1 })
  expect(turn.input.legalMoves).toHaveLength(20)
  expect(b.messages.some((message) => message.type === 'turn-request')).toBe(false)
  w.send({ type: 'submit-move', matchId: id, sequence: turn.sequence, turnId: turn.turnId, move: { from: 'e2', to: 'e4' }, fen: 'client lie' })
  await w.wait('protocol-error')
  expect(matches.state(id)?.history).toHaveLength(0)
  w.send({ type: 'submit-move', matchId: id, sequence: turn.sequence, turnId: turn.turnId, move: { from: 'e2', to: 'e4' } })
  await w.wait('move-accepted')
  expect(matches.state(id)?.history).toHaveLength(1)
  const blackTurn = await b.wait('turn-request')
  expect(blackTurn.input.color).toBe('black')
  w.send({ type: 'submit-move', matchId: id, sequence: turn.sequence, turnId: turn.turnId, move: { from: 'e2', to: 'e4' } })
  expect((await w.wait('move-rejected')).code).toMatch(/stale|unauthorized/)
  const beforeResync = b.messages.length
  b.send({ type: 'resync-request', matchId: id })
  expect((await b.wait('match-state', beforeResync)).state.fen).toBe(matches.state(id)?.fen)
  white.terminate(); black.terminate()
})

it('isolates bad client messages and blocks another match identity', async () => {
  const { app, id } = fixture(); opened.push(app); await app.ready()
  const white = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=white' } })
  const w = observe(white)
  white.send('{')
  await w.wait('protocol-error')
  w.send({ type: 'join-match', matchId: 'another-match' })
  await w.wait('protocol-error', 1)
  w.send({ type: 'join-match', matchId: id })
  expect((await w.wait('match-state')).state.matchId).toBe(id)
  white.terminate()
})

it('reconnects with current state and a fresh turn sequence while rejecting the old request', async () => {
  const { app, matches, id } = fixture(); opened.push(app); await app.ready()
  const white = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=white' } })
  const black = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=black' } })
  const w = observe(white), b = observe(black)
  w.send({ type: 'join-match', matchId: id }); b.send({ type: 'join-match', matchId: id })
  await w.wait('match-state'); await b.wait('match-state')
  w.send({ type: 'client-ready', matchId: id }); b.send({ type: 'client-ready', matchId: id })
  const old = await w.wait('turn-request')
  white.terminate()
  for (let i = 0; i < 100 && matches.state(id)?.connections.white; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(matches.state(id)?.connections.white).toBe(false)
  const freshSocket = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=white' } })
  const freshClient = observe(freshSocket)
  freshClient.send({ type: 'join-match', matchId: id })
  const current = await freshClient.wait('match-state')
  const fresh = await freshClient.wait('turn-request')
  expect(fresh.sequence).toBe(current.state.sequence)
  expect(fresh.sequence).toBeGreaterThan(old.sequence)
  expect(fresh.turnId).toBe(old.turnId)
  expect(fresh.input.fen).toBe(current.state.fen)
  expect(b.messages.some((message) => message.type === 'turn-request')).toBe(false)
  freshClient.send({ type: 'submit-move', matchId: id, sequence: old.sequence, turnId: old.turnId, move: { from: 'e2', to: 'e4' } })
  expect((await freshClient.wait('move-rejected')).code).toBe('stale')
  expect(matches.state(id)?.history).toHaveLength(0)
  freshClient.send({ type: 'submit-move', matchId: id, sequence: fresh.sequence, turnId: fresh.turnId, move: { from: 'e2', to: 'e4' } })
  await freshClient.wait('move-accepted')
  expect(matches.state(id)?.history).toHaveLength(1)
  freshSocket.terminate(); black.terminate()
})

it('delivers illegal-move rejection and authoritative technical completion', async () => {
  const { app, matches, id } = fixture(); opened.push(app); await app.ready()
  const white = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=white' } })
  const black = await app.injectWS(`/matches/${id}/ws`, { headers: { origin, cookie: '__Host-cba_session=black' } })
  const w = observe(white), b = observe(black)
  w.send({ type: 'join-match', matchId: id }); b.send({ type: 'join-match', matchId: id })
  await w.wait('match-state'); await b.wait('match-state')
  w.send({ type: 'client-ready', matchId: id }); b.send({ type: 'client-ready', matchId: id })
  let index = 0
  for (let attempt = 0; attempt < 3; attempt++) {
    const turn = await w.wait('turn-request', index)
    index = w.messages.length
    w.send({ type: 'submit-move', matchId: id, sequence: turn.sequence, turnId: turn.turnId, move: { from: 'a2', to: 'a8' } })
    expect((await w.wait('move-rejected', index)).code).toBe('illegal')
  }
  const completed = await b.wait('match-completed')
  expect(completed.state).toMatchObject({ status: 'completed', result: 'black', reason: 'invalid-moves' })
  expect(matches.state(id)?.history).toHaveLength(0)
  white.terminate(); black.terminate()
})

it('authenticates play sockets, reports queue state, and delivers one match-found event per account', async () => {
  const matches = new MatchService({ initialTimeMs: 100_000, invalidMoveLimit: 3, runnerFailureLimit: 3 }, () => 0, () => new Date(0), false)
  const matchmaking = new MatchmakingService(matches, () => publicUsers, () => new Date(0))
  const app = createApp({ appOrigin: origin, matches, matchmaking, registration: { start: async () => null, acknowledge: async () => {}, complete: async () => { throw new Error('unused') } }, session: { login: async () => { throw new Error('unused') }, logout: async () => {}, validateSession: async (token) => { const user = publicUsers.find((candidate) => token === candidate.userId); return user ? { id: user.userId, username: user.username, botName: user.botName } : null } } }); opened.push(app); await app.ready()
  const white = await app.injectWS('/play/ws', { headers: { origin, cookie: '__Host-cba_session=white-user' } }); const black = await app.injectWS('/play/ws', { headers: { origin, cookie: '__Host-cba_session=black-user' } }); const w = observe(white); const b = observe(black)
  w.send({ type: 'join-matchmaking', mode: 'ranked' }); b.send({ type: 'join-matchmaking', mode: 'ranked' })
  const foundWhite = await w.wait('match-found'); const foundBlack = await b.wait('match-found')
  expect(foundWhite.matchId).toBe(foundBlack.matchId); expect(foundWhite.mode).toBe('ranked'); expect(new Set([foundWhite.side, foundBlack.side])).toEqual(new Set(['white', 'black']))
  expect((await matchmaking.state('white-user')).queued).toBe(false)
  white.terminate(); black.terminate()
})
