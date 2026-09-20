import { expect, it, vi } from 'vitest'
import { createLocalMatchClient } from './match-client'
import type { PublicMatchState } from '@chessbots-arena/protocol'

class Socket {
  sent: string[] = []
  listener?: (event: MessageEvent) => void
  send(value: string) { this.sent.push(value) }
  close() {}
  addEventListener(_type: 'message', listener: (event: MessageEvent) => void) { this.listener = listener }
  removeEventListener() { this.listener = undefined }
  receive(value: unknown) { this.listener?.({ data: JSON.stringify(value) } as MessageEvent) }
}
const state: PublicMatchState = { matchId: 'match-1', whiteId: 'white-user', blackId: 'black-user', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', sideToMove: 'white', moveNumber: 1, clocks: { white: 1000, black: 1000 }, status: 'active', result: null, reason: null, sequence: 2, history: [], connections: { white: true, black: true }, createdAt: '2026-09-20T00:00:00.000Z', startedAt: '2026-09-20T00:00:00.000Z', completedAt: null }
const input = { fen: state.fen, color: 'white', legalMoves: [{ from: 'e2', to: 'e4', promotion: null }], moveNumber: 1, timeRemainingMs: 1000, opponentTimeRemainingMs: 1000, seed: 'server-seed' }
const file = new File(['PRIVATE BOT SOURCE'], 'bot.py')
Object.defineProperty(file, 'text', { value: vi.fn().mockResolvedValue('PRIVATE BOT SOURCE') })
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }

it('runs only an authoritative own-side turn and sends only a proposed move', async () => {
  const socket = new Socket()
  const run = vi.fn().mockResolvedValue({ type: 'python-bot-result', ok: true, move: { from: 'e2', to: 'e4', promotion: null } })
  const client = createLocalMatchClient({ matchId: 'match-1', userId: 'white-user', file, language: 'Python', socket, runner: () => ({ run, dispose: vi.fn() }) as any })
  socket.receive({ type: 'match-state', state })
  socket.receive({ type: 'turn-request', matchId: 'match-1', sequence: 1, turnId: 'old', input })
  socket.receive({ type: 'turn-request', matchId: 'match-1', sequence: 2, turnId: 'turn-2', input })
  socket.receive({ type: 'turn-request', matchId: 'match-1', sequence: 2, turnId: 'turn-2', input })
  await flush()
  expect(run).toHaveBeenCalledTimes(1)
  expect(run).toHaveBeenCalledWith('PRIVATE BOT SOURCE', input, 'Python')
  const messages = socket.sent.map((message) => JSON.parse(message))
  expect(messages.at(-1)).toEqual({ type: 'submit-move', matchId: 'match-1', sequence: 2, turnId: 'turn-2', move: { from: 'e2', to: 'e4', promotion: null } })
  expect(socket.sent.join(' ')).not.toContain('PRIVATE BOT SOURCE')
  client.dispose()
})

it('reports bounded runner failure and ignores opponent turns', async () => {
  const socket = new Socket()
  const run = vi.fn().mockResolvedValue({ type: 'js-bot-result', ok: false, error: { code: 'timeout', message: 'PRIVATE STACK' } })
  const client = createLocalMatchClient({ matchId: 'match-1', userId: 'white-user', file, language: 'JavaScript', socket, runner: () => ({ run, dispose: vi.fn() }) as any })
  socket.receive({ type: 'match-state', state: { ...state, sideToMove: 'black' } })
  socket.receive({ type: 'turn-request', matchId: 'match-1', sequence: 2, turnId: 'wrong-side', input: { ...input, color: 'black' } })
  await flush(); expect(run).not.toHaveBeenCalled()
  socket.receive({ type: 'match-state', state: { ...state, sequence: 3 } })
  socket.receive({ type: 'turn-request', matchId: 'match-1', sequence: 3, turnId: 'turn-3', input })
  await flush()
  expect(socket.sent.map((item) => JSON.parse(item)).at(-1)).toEqual({ type: 'runner-failure', matchId: 'match-1', sequence: 3, turnId: 'turn-3', code: 'timeout' })
  expect(socket.sent.join(' ')).not.toContain('PRIVATE STACK')
  client.dispose()
})

it('cancels an in-flight runner when a reconnect advances authoritative sequence', async () => {
  const socket = new Socket()
  let complete!: (value: unknown) => void
  const run = vi.fn().mockImplementation(() => new Promise((resolve) => { complete = resolve }))
  const dispose = vi.fn()
  const client = createLocalMatchClient({ matchId: 'match-1', userId: 'white-user', file, language: 'JavaScript', socket, runner: () => ({ run, dispose }) as any })
  socket.receive({ type: 'match-state', state })
  socket.receive({ type: 'turn-request', matchId: 'match-1', sequence: 2, turnId: 'old-turn', input })
  await flush()
  expect(run).toHaveBeenCalledTimes(1)
  socket.receive({ type: 'match-state', state: { ...state, sequence: 3 } })
  expect(dispose).toHaveBeenCalled()
  complete({ ok: true, move: { from: 'e2', to: 'e4', promotion: null } })
  await flush()
  expect(socket.sent.map((value) => JSON.parse(value)).filter((value) => value.type === 'submit-move')).toHaveLength(0)
  client.dispose()
})
