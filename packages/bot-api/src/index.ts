/** Canonical ChessBots Arena bot-facing contract for V1. */
export const BOT_API_VERSION = 1 as const

export type BotColor = 'white' | 'black'
export type BotPromotion = 'q' | 'r' | 'b' | 'n'

/** A structured move proposed by a bot. Omitted promotion is normalized to null. */
export type BotMove = {
  from: string
  to: string
  promotion?: BotPromotion | null
}

/** A platform-approved candidate move supplied in BotInput. */
export type BotLegalMove = {
  from: string
  to: string
  promotion: BotPromotion | null
}

/**
 * The bounded V1 input provided to a bot's conceptual chooseMove operation.
 *
 * moveNumber is the FEN fullmove number: it starts at 1 and increments after
 * Black's move. The color field identifies which side is choosing this turn.
 */
export type BotInput = {
  fen: string
  color: BotColor
  legalMoves: readonly BotLegalMove[]
  moveNumber: number
  timeRemainingMs: number
  opponentTimeRemainingMs: number
  seed: string
}

export type BotValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: readonly string[] }

const chessSquarePattern = /^[a-h][1-8]$/
const colors = new Set<BotColor>(['white', 'black'])
const promotions = new Set<BotPromotion>(['q', 'r', 'b', 'n'])
const inputKeys = new Set<keyof BotInput>([
  'fen',
  'color',
  'legalMoves',
  'moveNumber',
  'timeRemainingMs',
  'opponentTimeRemainingMs',
  'seed',
])
const moveKeys = new Set<keyof BotMove>(['from', 'to', 'promotion'])

function success<T>(value: T): BotValidationResult<T> {
  return { ok: true, value }
}

function failure<T>(...errors: string[]): BotValidationResult<T> {
  return { ok: false, errors }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwn(record: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function hasOnlyKeys(record: Record<string, unknown>, allowedKeys: ReadonlySet<string>) {
  return Object.keys(record).every((key) => allowedKeys.has(key))
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0
}

function validateMoveObject(value: unknown, requirePromotion: boolean, label: string): BotValidationResult<BotMove> {
  if (!isRecord(value)) return failure(`${label} must be an object.`)
  if (!hasOwn(value, 'from') || !hasOwn(value, 'to')) return failure(`${label} must contain from and to.`)
  if (requirePromotion && !hasOwn(value, 'promotion')) return failure(`${label} must contain promotion.`)
  if (!hasOnlyKeys(value, moveKeys)) return failure(`${label} contains unsupported fields.`)
  if (!isChessSquare(value.from)) return failure(`${label}.from must be a chess square from a1 through h8.`)
  if (!isChessSquare(value.to)) return failure(`${label}.to must be a chess square from a1 through h8.`)

  const promotion = value.promotion
  if (promotion !== undefined && promotion !== null && !isBotPromotion(promotion)) {
    return failure(`${label}.promotion must be null, q, r, b, or n.`)
  }

  return success({ from: value.from, to: value.to, promotion: promotion ?? null })
}

export function isChessSquare(value: unknown): value is string {
  return typeof value === 'string' && chessSquarePattern.test(value)
}

export function isBotColor(value: unknown): value is BotColor {
  return typeof value === 'string' && colors.has(value as BotColor)
}

export function isBotPromotion(value: unknown): value is BotPromotion {
  return typeof value === 'string' && promotions.has(value as BotPromotion)
}

/** Validates only the output shape; it does not establish chess legality. */
export function validateBotMove(value: unknown): BotValidationResult<BotMove> {
  return validateMoveObject(value, false, 'Bot move')
}

/** Validates the bounded V1 bot input shape; FEN is checked only as a nonempty string here. */
export function validateBotInput(value: unknown): BotValidationResult<BotInput> {
  if (!isRecord(value)) return failure('Bot input must be an object.')
  if (!hasOnlyKeys(value, inputKeys)) return failure('Bot input contains unsupported fields.')

  const requiredKeys: (keyof BotInput)[] = [
    'fen',
    'color',
    'legalMoves',
    'moveNumber',
    'timeRemainingMs',
    'opponentTimeRemainingMs',
    'seed',
  ]
  if (!requiredKeys.every((key) => hasOwn(value, key))) return failure('Bot input is missing required fields.')
  if (!isNonEmptyString(value.fen)) return failure('fen must be a nonempty string.')
  if (!isBotColor(value.color)) return failure('color must be white or black.')
  if (!Array.isArray(value.legalMoves)) return failure('legalMoves must be an array.')
  if (!isNonNegativeInteger(value.moveNumber) || value.moveNumber < 1) return failure('moveNumber must be a positive integer.')
  if (!isNonNegativeInteger(value.timeRemainingMs)) return failure('timeRemainingMs must be a nonnegative integer.')
  if (!isNonNegativeInteger(value.opponentTimeRemainingMs)) return failure('opponentTimeRemainingMs must be a nonnegative integer.')
  if (!isNonEmptyString(value.seed)) return failure('seed must be a nonempty string.')

  const legalMoves: BotLegalMove[] = []
  for (const [index, move] of value.legalMoves.entries()) {
    const result = validateMoveObject(move, true, `legalMoves[${index}]`)
    if (!result.ok) return failure(...result.errors)
    legalMoves.push({
      from: result.value.from,
      to: result.value.to,
      promotion: result.value.promotion ?? null,
    })
  }

  return success({
    fen: value.fen,
    color: value.color,
    legalMoves,
    moveNumber: value.moveNumber,
    timeRemainingMs: value.timeRemainingMs,
    opponentTimeRemainingMs: value.opponentTimeRemainingMs,
    seed: value.seed,
  })
}

/**
 * Compares a proposed move to the platform-provided candidates. This is a
 * membership helper only; full chess legality remains server/chess-core work.
 */
export function isMoveInLegalMoves(move: BotMove, legalMoves: readonly BotLegalMove[]) {
  const promotion = move.promotion ?? null
  return legalMoves.some((legalMove) =>
    legalMove.from === move.from
    && legalMove.to === move.to
    && legalMove.promotion === promotion,
  )
}
