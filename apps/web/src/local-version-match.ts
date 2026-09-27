import { applyMove, createGame, getFen, getFullmoveNumber, getGameOutcome, getLegalMoves, getSideToMove } from '@chessbots-arena/chess-core'
import type { BotColor, BotInput } from '@chessbots-arena/bot-api'
import type { RunnerResult } from './runner-bridge'

export type LocalVersion = { label: string; source: string; language: 'JavaScript' | 'Python' }
export type LocalMatchRunner = { run(source: string, input: BotInput, language: LocalVersion['language']): Promise<RunnerResult>; dispose(): void }
export type LocalVersionMatchOptions = { versionA: LocalVersion; versionB: LocalVersion; games: number; maxGames?: number; maxPlies?: number; runner: () => LocalMatchRunner }
export type LocalGameResult = { winner: 'A' | 'B' | null; winnerColor: BotColor | null; plies: number; reason: 'checkmate' | 'stalemate' | 'insufficient-material' | 'threefold-repetition' | 'fifty-move-rule' | 'draw' | 'move-limit' | 'illegal-move' | 'runner-failure' | 'timeout'; failedVersion?: 'A' | 'B' }
export type LocalVersionMatchResult = { games: LocalGameResult[]; versionAWins: number; versionBWins: number; draws: number; colorBreakdown: { aWhite: number; aBlack: number; bWhite: number; bBlack: number }; averageGameLength: number; illegalMoves: number; runnerFailures: number; timeouts: number }

export const LOCAL_VERSION_MATCH_MAX_GAMES = 50
export const LOCAL_VERSION_MATCH_MAX_PLIES = 160

const competitorFor = (side: BotColor, aIsWhite: boolean): 'A' | 'B' => (side === 'white') === aIsWhite ? 'A' : 'B'
const other = (version: 'A' | 'B'): 'A' | 'B' => version === 'A' ? 'B' : 'A'

function inputFor(game: ReturnType<typeof createGame>, seed: string): BotInput {
  const side = getSideToMove(game)
  return { fen: getFen(game), color: side, legalMoves: getLegalMoves(game), moveNumber: getFullmoveNumber(game), timeRemainingMs: 300_000, opponentTimeRemainingMs: 300_000, seed }
}

async function playGame(options: LocalVersionMatchOptions, index: number): Promise<LocalGameResult> {
  const game = createGame(); const aIsWhite = index % 2 === 0
  const runners = { A: options.runner(), B: options.runner() }
  try {
    for (let ply = 0; ply < (options.maxPlies ?? LOCAL_VERSION_MATCH_MAX_PLIES); ply++) {
      const outcome = getGameOutcome(game)
      if (outcome.status === 'completed') {
        const winner = outcome.winner === null ? null : competitorFor(outcome.winner, aIsWhite)
        return { winner, winnerColor: outcome.winner, plies: ply, reason: outcome.reason }
      }
      const side = getSideToMove(game); const version = competitorFor(side, aIsWhite)
      const bot = version === 'A' ? options.versionA : options.versionB
      const result = await runners[version].run(bot.source, inputFor(game, `local-version-match:${index}:${ply}`), bot.language)
      if (!result.ok) {
        const reason = result.error.code === 'timeout' ? 'timeout' : 'runner-failure'
        return { winner: other(version), winnerColor: side === 'white' ? 'black' : 'white', plies: ply, reason, failedVersion: version }
      }
      if (!applyMove(game, result.move)) return { winner: other(version), winnerColor: side === 'white' ? 'black' : 'white', plies: ply, reason: 'illegal-move', failedVersion: version }
    }
    return { winner: null, winnerColor: null, plies: options.maxPlies ?? LOCAL_VERSION_MATCH_MAX_PLIES, reason: 'move-limit' }
  } finally { runners.A.dispose(); runners.B.dispose() }
}

export async function runLocalVersionMatch(options: LocalVersionMatchOptions): Promise<LocalVersionMatchResult> {
  const games = Math.min(Math.max(options.games, 1), options.maxGames ?? LOCAL_VERSION_MATCH_MAX_GAMES)
  const results: LocalGameResult[] = []
  for (let index = 0; index < games; index++) results.push(await playGame(options, index))
  const versionAWins = results.filter((result) => result.winner === 'A').length
  const versionBWins = results.filter((result) => result.winner === 'B').length
  const draws = results.filter((result) => result.winner === null).length
  return {
    games: results, versionAWins, versionBWins, draws,
    colorBreakdown: { aWhite: results.filter((result, index) => index % 2 === 0 && result.winner === 'A').length, aBlack: results.filter((result, index) => index % 2 !== 0 && result.winner === 'A').length, bWhite: results.filter((result, index) => index % 2 !== 0 && result.winner === 'B').length, bBlack: results.filter((result, index) => index % 2 === 0 && result.winner === 'B').length },
    averageGameLength: results.length ? Math.round(results.reduce((sum, result) => sum + result.plies, 0) / results.length) : 0,
    illegalMoves: results.filter((result) => result.reason === 'illegal-move').length,
    runnerFailures: results.filter((result) => result.reason === 'runner-failure').length,
    timeouts: results.filter((result) => result.reason === 'timeout').length,
  }
}
