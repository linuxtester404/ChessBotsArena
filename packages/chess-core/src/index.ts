import { Chess, validateFen, type Square } from 'chess.js'
import type { BotColor, BotLegalMove, BotMove } from '@chessbots-arena/bot-api'

export type GameOutcome = { status: 'active' } | { status: 'completed'; winner: BotColor | null; reason: 'checkmate' | 'stalemate' | 'insufficient-material' | 'threefold-repetition' | 'fifty-move-rule' | 'draw' }
export type ChessGame = { readonly engine: Chess }
const side = (turn: 'w' | 'b'): BotColor => turn === 'w' ? 'white' : 'black'
export function createGame(fen?: string): ChessGame {
  if (fen && !validateFen(fen).ok) throw new Error('Invalid FEN')
  return { engine: new Chess(fen) }
}
export const getFen = (game: ChessGame) => game.engine.fen()
export const getSideToMove = (game: ChessGame): BotColor => side(game.engine.turn())
export const getFullmoveNumber = (game: ChessGame) => Number(getFen(game).split(' ')[5])
export const getLegalMoves = (game: ChessGame): BotLegalMove[] => game.engine.moves({ verbose: true }).map((move) => ({ from: move.from, to: move.to, promotion: (move.promotion ?? null) as BotLegalMove['promotion'] }))
export function applyMove(game: ChessGame, candidate: BotMove): boolean {
  const promotion = candidate.promotion ?? undefined
  if (!getLegalMoves(game).some((move) => move.from === candidate.from && move.to === candidate.to && move.promotion === (promotion ?? null))) return false
  game.engine.move({ from: candidate.from as Square, to: candidate.to as Square, promotion })
  return true
}
export function getGameOutcome(game: ChessGame): GameOutcome {
  const chess = game.engine
  if (chess.isCheckmate()) return { status: 'completed', winner: side(chess.turn() === 'w' ? 'b' : 'w'), reason: 'checkmate' }
  if (chess.isStalemate()) return { status: 'completed', winner: null, reason: 'stalemate' }
  if (chess.isInsufficientMaterial()) return { status: 'completed', winner: null, reason: 'insufficient-material' }
  if (chess.isThreefoldRepetition()) return { status: 'completed', winner: null, reason: 'threefold-repetition' }
  if (chess.isDrawByFiftyMoves()) return { status: 'completed', winner: null, reason: 'fifty-move-rule' }
  if (chess.isDraw()) return { status: 'completed', winner: null, reason: 'draw' }
  return { status: 'active' }
}
