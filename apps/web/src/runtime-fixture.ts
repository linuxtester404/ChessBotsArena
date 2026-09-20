import type { BotInput } from '@chessbots-arena/bot-api'
const moves = ['a2-a3','a2-a4','b2-b3','b2-b4','c2-c3','c2-c4','d2-d3','d2-d4','e2-e3','e2-e4','f2-f3','f2-f4','g2-g3','g2-g4','h2-h3','h2-h4','b1-a3','b1-c3','g1-f3','g1-h3']
export const LOCAL_RUNTIME_FIXTURE: BotInput = { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', color: 'white', legalMoves: moves.map((move) => ({ from: move.slice(0,2), to: move.slice(3), promotion: null })), moveNumber: 1, timeRemainingMs: 300_000, opponentTimeRemainingMs: 300_000, seed: 'local-runtime-smoke-v1' }
export type LocalRuntimeFixture = { id: string; name: string; description: string; input: BotInput }
export const LOCAL_RUNTIME_FIXTURES: LocalRuntimeFixture[] = [
  { id: 'opening', name: 'Opening fixture', description: 'White opening move contract', input: LOCAL_RUNTIME_FIXTURE },
  { id: 'black-contract', name: 'Black-to-move contract', description: 'Contract validation fixture for black-to-move input', input: { fen: '8/8/8/8/8/8/8/8 b - - 0 1', color: 'black', legalMoves: [{ from: 'e7', to: 'e5', promotion: null }, { from: 'g8', to: 'f6', promotion: null }], moveNumber: 1, timeRemainingMs: 300_000, opponentTimeRemainingMs: 300_000, seed: 'local-runtime-black-v1' } },
  { id: 'promotion', name: 'Promotion contract', description: 'Contract validation fixture for promotion output', input: { fen: '8/4P3/8/8/8/8/8/8 w - - 0 1', color: 'white', legalMoves: [{ from: 'e7', to: 'e8', promotion: 'q' }, { from: 'e7', to: 'e8', promotion: 'n' }], moveNumber: 1, timeRemainingMs: 300_000, opponentTimeRemainingMs: 300_000, seed: 'local-runtime-promotion-v1' } },
]
