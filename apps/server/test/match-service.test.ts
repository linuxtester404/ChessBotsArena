import { expect, it } from 'vitest'
import { MatchService } from '../src/match/service'

function setup(initialTimeMs = 1000, invalidMoveLimit = 3, runnerFailureLimit = 3) {
  let now = 0
  const service = new MatchService({ initialTimeMs, invalidMoveLimit, runnerFailureLimit }, () => now, () => new Date(1_700_000_000_000 + now), false)
  const id = service.create('white-user', 'black-user')
  return { service, id, advance: (ms: number) => { now += ms } }
}
async function start(ctx: ReturnType<typeof setup>) {
  await ctx.service.ready(ctx.id, 'white-user')
  await ctx.service.ready(ctx.id, 'black-user')
  const state = ctx.service.state(ctx.id)!
  const turns: { sequence: number; turnId: string; input: { fen: string; color: string; moveNumber: number; legalMoves: readonly { from: string; to: string }[] } }[] = []
  return { state, turns }
}
it('creates two distinct sides and generates authoritative opening input', async () => {
  const ctx = setup()
  const events: unknown[] = []
  ctx.service.subscribe((event) => events.push(event))
  expect(ctx.service.sideFor(ctx.id, 'white-user')).toBe('white')
  expect(ctx.service.sideFor(ctx.id, 'black-user')).toBe('black')
  expect(ctx.service.sideFor(ctx.id, 'outsider')).toBeNull()
  expect(ctx.service.state(ctx.id)?.status).toBe('waiting')
  await start(ctx)
  const turn = events.find((event: any) => event.message.type === 'turn-request') as any
  expect(turn.side).toBe('white')
  expect(turn.message.input).toMatchObject({ color: 'white', moveNumber: 1, timeRemainingMs: 1000, opponentTimeRemainingMs: 1000 })
  expect(turn.message.input.legalMoves).toHaveLength(20)
})
it('debits server time, switches side, and records move history', async () => {
  const ctx = setup()
  let turn: any
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
  await start(ctx); ctx.advance(125)
  const result = await ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'e2', to: 'e4' })
  expect(result.type).toBe('move-accepted')
  const state = ctx.service.state(ctx.id)!
  expect(state.clocks).toEqual({ white: 875, black: 1000 })
  expect(state.sideToMove).toBe('black')
  expect(state.moveNumber).toBe(1)
  expect(state.history[0]).toMatchObject({ ply: 1, move: { from: 'e2', to: 'e4', promotion: null }, clocks: { white: 875, black: 1000 } })
  expect(await ctx.service.submit(ctx.id, 'black-user', turn.sequence, turn.turnId, { from: 'e7', to: 'e5' })).toMatchObject({ type: 'move-accepted' })
  expect(ctx.service.state(ctx.id)?.moveNumber).toBe(2)
})
it('rejects wrong side, stale moves, and simultaneous duplicate submissions', async () => {
  const ctx = setup(); let turn: any
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
  await start(ctx)
  expect(await ctx.service.submit(ctx.id, 'black-user', turn.sequence, turn.turnId, { from: 'e7', to: 'e5' })).toMatchObject({ type: 'move-rejected', code: 'unauthorized' })
  const a = ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'e2', to: 'e4' })
  const b = ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'd2', to: 'd4' })
  const results = await Promise.all([a, b])
  expect(results.map((result) => result.type)).toEqual(['move-accepted', 'move-rejected'])
  expect(ctx.service.state(ctx.id)?.history).toHaveLength(1)
  expect(ctx.service.state(ctx.id)?.sequence).toBe(turn.sequence)
})
it('counts illegal moves and runner failures with configurable technical forfeits', async () => {
  const ctx = setup(1000, 2, 2); let turn: any
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
  await start(ctx)
  expect(await ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'a2', to: 'a8' })).toMatchObject({ code: 'illegal' })
  expect(ctx.service.state(ctx.id)?.status).toBe('active')
  await ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'a2', to: 'a8' })
  expect(ctx.service.state(ctx.id)).toMatchObject({ status: 'completed', result: 'black', reason: 'invalid-moves' })
  const next = setup(1000, 3, 2); let nextTurn: any
  next.service.subscribe((event) => { if (event.message.type === 'turn-request') nextTurn = event.message })
  await start(next)
  await next.service.runnerFailure(next.id, 'white-user', nextTurn.sequence, nextTurn.turnId, 'timeout')
  await next.service.runnerFailure(next.id, 'white-user', nextTurn.sequence, nextTurn.turnId, 'runner-error')
  expect(next.service.state(next.id)).toMatchObject({ status: 'completed', result: 'black', reason: 'runner-failures' })
})
it('ends on server timeout and rejects later moves', async () => {
  const ctx = setup(); let turn: any
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
  await start(ctx); ctx.advance(1001)
  expect(await ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'e2', to: 'e4' })).toMatchObject({ code: 'inactive' })
  expect(ctx.service.state(ctx.id)).toMatchObject({ status: 'completed', result: 'black', reason: 'timeout', clocks: { white: 0, black: 1000 } })
  expect(await ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'e2', to: 'e4' })).toMatchObject({ code: 'inactive' })
})
it('supports reconnect state and reissues a sequence current turn', async () => {
  const ctx = setup(); const requests: { side?: string; message: any }[] = []
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') requests.push({ side: event.side, message: event.message }) })
  await start(ctx)
  const old = requests.at(-1)!.message
  const before = ctx.service.state(ctx.id)!
  await ctx.service.connect(ctx.id, 'white-user')
  expect(ctx.service.state(ctx.id)?.connections.white).toBe(true)
  const fresh = requests.at(-1)!
  expect(fresh.side).toBe('white')
  expect(fresh.message.sequence).toBe(before.sequence + 1)
  expect(fresh.message.turnId).toBe(old.turnId)
  expect(ctx.service.state(ctx.id)).toMatchObject({ fen: before.fen, clocks: before.clocks, sideToMove: before.sideToMove, history: [] })
  expect(await ctx.service.submit(ctx.id, 'white-user', old.sequence, old.turnId, { from: 'e2', to: 'e4' })).toMatchObject({ code: 'stale' })
  expect(ctx.service.state(ctx.id)?.history).toHaveLength(0)
  expect((await ctx.service.submit(ctx.id, 'white-user', fresh.message.sequence, fresh.message.turnId, { from: 'e2', to: 'e4' })).type).toBe('move-accepted')
  expect(ctx.service.state(ctx.id)?.history).toHaveLength(1)
  await ctx.service.disconnect(ctx.id, 'white-user')
  expect(ctx.service.state(ctx.id)?.connections.white).toBe(false)
  expect((await ctx.service.resync(ctx.id, 'white-user'))?.status).toBe('active')
  expect(await ctx.service.resync(ctx.id, 'outsider')).toBeNull()
  expect(requests.at(-1)?.side).toBe('black')
})
it('returns completed state on reconnect without issuing another turn', async () => {
  const ctx = setup(); const requests: unknown[] = []
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') requests.push(event.message) })
  await start(ctx); await ctx.service.forfeit(ctx.id, 'white-user')
  const count = requests.length
  const completed = await ctx.service.connect(ctx.id, 'white-user')
  expect(completed).toMatchObject({ status: 'completed', result: 'black' })
  expect(requests).toHaveLength(count)
})
it('debits reconnect time and completes a timed-out match without issuing a turn', async () => {
  const ctx = setup(); const requests: unknown[] = []
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') requests.push(event.message) })
  await start(ctx)
  const before = requests.length
  ctx.advance(125)
  expect((await ctx.service.connect(ctx.id, 'white-user'))?.clocks.white).toBe(875)
  expect(requests).toHaveLength(before + 1)
  ctx.advance(876)
  expect(await ctx.service.connect(ctx.id, 'white-user')).toMatchObject({ status: 'completed', result: 'black', reason: 'timeout' })
  expect(requests).toHaveLength(before + 1)
})
it('serializes duplicate and mixed concurrent proposals without double mutation', async () => {
  for (const second of [{ from: 'e2', to: 'e4' }, { from: 'a2', to: 'a8' }]) {
    const ctx = setup(); let turn: any
    ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
    await start(ctx)
    const current = turn
    const before = ctx.service.state(ctx.id)!
    ctx.advance(40)
    const [first, other] = await Promise.all([
      ctx.service.submit(ctx.id, 'white-user', current.sequence, current.turnId, { from: 'e2', to: 'e4' }),
      ctx.service.submit(ctx.id, 'white-user', current.sequence, current.turnId, second),
    ])
    expect(first.type).toBe('move-accepted')
    expect(other).toMatchObject({ type: 'move-rejected', code: 'stale' })
    const after = ctx.service.state(ctx.id)!
    expect(after.history).toHaveLength(1)
    expect(after.sequence).toBe(before.sequence + 1)
    expect(after.sideToMove).toBe('black')
    expect(after.clocks).toEqual({ white: 960, black: 1000 })
    expect(after.fen).not.toBe(before.fen)
    expect(after.fen.split(' ')).toHaveLength(6)
  }
})
it('serializes stale and wrong-participant races with the current move', async () => {
  const ctx = setup(); let turn: any
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
  await start(ctx)
  const current = turn
  const [stale, wrong, valid] = await Promise.all([
    ctx.service.submit(ctx.id, 'white-user', current.sequence - 1, current.turnId, { from: 'd2', to: 'd4' }),
    ctx.service.submit(ctx.id, 'black-user', current.sequence, current.turnId, { from: 'e7', to: 'e5' }),
    ctx.service.submit(ctx.id, 'white-user', current.sequence, current.turnId, { from: 'e2', to: 'e4' }),
  ])
  expect(stale).toMatchObject({ type: 'move-rejected', code: 'stale' })
  expect(wrong).toMatchObject({ type: 'move-rejected', code: 'unauthorized' })
  expect(valid.type).toBe('move-accepted')
  expect(ctx.service.state(ctx.id)).toMatchObject({ sideToMove: 'black', sequence: current.sequence + 1 })
  expect(ctx.service.state(ctx.id)?.history).toHaveLength(1)
})
it('cancels waiting matches and concludes checkmate from actual chess moves', async () => {
  const waiting = setup(); expect(await waiting.service.cancel(waiting.id)).toBe(true)
  expect(waiting.service.state(waiting.id)?.reason).toBe('cancelled')
  const ctx = setup(10000); let turn: any
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
  await start(ctx)
  for (const [user, move] of [['white-user', { from: 'f2', to: 'f3' }], ['black-user', { from: 'e7', to: 'e5' }], ['white-user', { from: 'g2', to: 'g4' }], ['black-user', { from: 'd8', to: 'h4' }]] as const) {
    expect((await ctx.service.submit(ctx.id, user, turn.sequence, turn.turnId, move)).type).toBe('move-accepted')
  }
  expect(ctx.service.state(ctx.id)).toMatchObject({ status: 'completed', result: 'black', reason: 'checkmate' })
  expect(ctx.service.state(ctx.id)?.history).toHaveLength(4)
})
it('never requests a move from a terminal starting position', async () => {
  const ctx = setup(); const terminalId = ctx.service.create('white-user', 'black-user', '7k/5K2/6Q1/8/8/8/8/8 b - - 0 1')
  const requests: unknown[] = []
  ctx.service.subscribe((event) => { if (event.matchId === terminalId && event.message.type === 'turn-request') requests.push(event.message) })
  await ctx.service.ready(terminalId, 'white-user')
  await ctx.service.ready(terminalId, 'black-user')
  expect(ctx.service.state(terminalId)).toMatchObject({ status: 'completed', result: 'draw', reason: 'stalemate' })
  expect(requests).toHaveLength(0)
})
it('keeps authoritative mutation independent of a failing event subscriber', async () => {
  const ctx = setup(); let turn: any
  ctx.service.subscribe(() => { throw new Error('observer failed') })
  ctx.service.subscribe((event) => { if (event.message.type === 'turn-request') turn = event.message })
  await start(ctx)
  expect((await ctx.service.submit(ctx.id, 'white-user', turn.sequence, turn.turnId, { from: 'e2', to: 'e4' })).type).toBe('move-accepted')
  expect(ctx.service.state(ctx.id)?.history).toHaveLength(1)
})
