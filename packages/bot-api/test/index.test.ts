import { describe, expect, it } from 'vitest'
import {
  BOT_API_VERSION,
  isBotColor,
  isBotPromotion,
  isChessSquare,
  isMoveInLegalMoves,
  validateBotInput,
  validateBotMove,
  type BotInput,
  type BotLegalMove,
} from '@chessbots-arena/bot-api'

const legalMoves: BotLegalMove[] = [
  { from: 'e2', to: 'e4', promotion: null },
  { from: 'e7', to: 'e8', promotion: 'q' },
]

const validInput: BotInput = {
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  color: 'white',
  legalMoves,
  moveNumber: 1,
  timeRemainingMs: 300_000,
  opponentTimeRemainingMs: 300_000,
  seed: 'match-seed-1',
}

describe('V1 bot contract', () => {
  it('exports version 1 and accepts a complete white input', () => {
    const result = validateBotInput(validInput)

    expect(BOT_API_VERSION).toBe(1)
    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.value.legalMoves).toEqual(legalMoves)
  })

  it('accepts black input with platform clocks and seed', () => {
    const result = validateBotInput({ ...validInput, color: 'black', moveNumber: 24, timeRemainingMs: 0 })

    expect(result).toMatchObject({ ok: true })
  })

  it('rejects unsupported colors, invalid squares, and invalid clock values', () => {
    expect(validateBotInput({ ...validInput, color: 'green' }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, legalMoves: [{ from: 'i4', to: 'e4', promotion: null }] }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, timeRemainingMs: -1 }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, timeRemainingMs: 1.5 }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, timeRemainingMs: Number.NaN }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, opponentTimeRemainingMs: Number.POSITIVE_INFINITY }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, timeRemainingMs: '300000' }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, moveNumber: 1.5 }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, seed: '' }).ok).toBe(false)
  })

  it('rejects malformed legal moves and unknown input fields', () => {
    expect(validateBotInput({ ...validInput, legalMoves: [{ from: 'e2', to: 'e4' }] }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, legalMoves: 'e2e4' }).ok).toBe(false)
    expect(validateBotInput({ ...validInput, matchResult: 'winner' }).ok).toBe(false)
  })

  it.each([
    [{ from: 'e2', to: 'e4' }, null],
    [{ from: 'e7', to: 'e8', promotion: 'q' }, 'q'],
    [{ from: 'e7', to: 'e8', promotion: 'r' }, 'r'],
    [{ from: 'e7', to: 'e8', promotion: 'b' }, 'b'],
    [{ from: 'e7', to: 'e8', promotion: 'n' }, 'n'],
  ])('accepts a valid proposed move with promotion %s', (move, promotion) => {
    const result = validateBotMove(move)

    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.value.promotion).toBe(promotion)
  })

  it.each([
    { from: 'E2', to: 'e4' },
    { from: 'e2', to: 'e44' },
    { from: 'e2', to: 'e4', promotion: 'k' },
    ...['winner', 'result', 'fen', 'board', 'elo', 'rating', 'clock', 'timeRemainingMs', 'opponentMove', 'commands']
      .map((field) => ({ from: 'e2', to: 'e4', [field]: 'unauthorized' })),
  ])('rejects malformed or authoritative output %#', (move) => {
    expect(validateBotMove(move).ok).toBe(false)
  })

  it('distinguishes move membership from shape validation', () => {
    expect(isMoveInLegalMoves({ from: 'e2', to: 'e4' }, legalMoves)).toBe(true)
    expect(isMoveInLegalMoves({ from: 'e7', to: 'e8', promotion: 'q' }, legalMoves)).toBe(true)
    expect(isMoveInLegalMoves({ from: 'e7', to: 'e8', promotion: 'r' }, legalMoves)).toBe(false)
    expect(isMoveInLegalMoves({ from: 'e7', to: 'e8' }, legalMoves)).toBe(false)
    expect(isMoveInLegalMoves({ from: 'd2', to: 'd4' }, legalMoves)).toBe(false)
  })

  it.each(['a1', 'e4', 'h8'])('accepts chess square %s', (square) => {
    expect(isChessSquare(square)).toBe(true)
  })

  it.each(['A1', 'E4', 'i4', 'a0', 'a9', 'e44', ''])('rejects non-square %s', (square) => {
    expect(isChessSquare(square)).toBe(false)
  })

  it('exports the named color and promotion guards', () => {
    expect(isBotColor('white')).toBe(true)
    expect(isBotColor('black')).toBe(true)
    expect(isBotPromotion('q')).toBe(true)
    expect(isBotPromotion('k')).toBe(false)
  })
})
