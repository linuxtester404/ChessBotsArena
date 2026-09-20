import { expect, it } from 'vitest'
import { applyMove, createGame, getFen, getFullmoveNumber, getGameOutcome, getLegalMoves, getSideToMove } from '../src/index'

it('generates the twenty legal opening moves and applies both sides authoritatively', () => {
  const game = createGame()
  expect(getLegalMoves(game)).toHaveLength(20)
  expect(getFullmoveNumber(game)).toBe(1)
  expect(applyMove(game, { from: 'e2', to: 'e4' })).toBe(true)
  expect(getFen(game)).toContain(' b KQkq - 0 1')
  expect(getSideToMove(game)).toBe('black')
  expect(getFullmoveNumber(game)).toBe(1)
  expect(applyMove(game, { from: 'e7', to: 'e5' })).toBe(true)
  expect(getFullmoveNumber(game)).toBe(2)
  expect(getSideToMove(game)).toBe('white')
  expect(applyMove(game, { from: 'e2', to: 'e4' })).toBe(false)
})
it('requires exact legal promotion', () => {
  const game = createGame('k7/4P3/8/8/8/8/8/4K3 w - - 0 1')
  expect(getLegalMoves(game).filter((move) => move.from === 'e7')).toHaveLength(4)
  expect(applyMove(game, { from: 'e7', to: 'e8' })).toBe(false)
  expect(applyMove(game, { from: 'e7', to: 'e8', promotion: 'q' })).toBe(true)
})
it('recognizes checkmate, stalemate, and insufficient material', () => {
  const game = createGame()
  for (const move of [{ from: 'f2', to: 'f3' }, { from: 'e7', to: 'e5' }, { from: 'g2', to: 'g4' }, { from: 'd8', to: 'h4' }]) expect(applyMove(game, move)).toBe(true)
  expect(getGameOutcome(game)).toEqual({ status: 'completed', winner: 'black', reason: 'checkmate' })
  expect(getGameOutcome(createGame('7k/5K2/6Q1/8/8/8/8/8 b - - 0 1'))).toEqual({ status: 'completed', winner: null, reason: 'stalemate' })
  expect(getGameOutcome(createGame('7k/8/8/8/8/8/8/K7 w - - 0 1'))).toEqual({ status: 'completed', winner: null, reason: 'insufficient-material' })
})
it('rejects malformed FEN', () => expect(() => createGame('not a FEN')).toThrow('Invalid FEN'))
it('recognizes threefold repetition and the fifty-move rule', () => {
  const repeated = createGame()
  for (let round = 0; round < 2; round++) {
    for (const move of [{ from: 'g1', to: 'f3' }, { from: 'g8', to: 'f6' }, { from: 'f3', to: 'g1' }, { from: 'f6', to: 'g8' }]) expect(applyMove(repeated, move)).toBe(true)
  }
  expect(getGameOutcome(repeated)).toEqual({ status: 'completed', winner: null, reason: 'threefold-repetition' })
  expect(getGameOutcome(createGame('7k/8/8/8/8/8/8/K6R w - - 100 51'))).toEqual({ status: 'completed', winner: null, reason: 'fifty-move-rule' })
})
