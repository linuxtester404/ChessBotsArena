import { describe, expect, it } from 'vitest'
import type { BotInput } from '@chessbots-arena/bot-api'
import { runLocalVersionMatch } from './local-version-match'

const bot = { label: 'local', source: 'function chooseMove() {}', language: 'JavaScript' as const }
const pythonBot = { label: 'local-python', source: 'def choose_move(input): return input.legalMoves[0]', language: 'Python' as const }
const success = (input: BotInput) => ({ type: 'js-bot-result' as const, runId: 'run', ok: true as const, move: input.legalMoves[0]! })

describe('local V1 versus V2 matches', () => {
  it('bounds the requested game count and alternates colors fairly', async () => {
    let runnerNumber = 0
    const result = await runLocalVersionMatch({ versionA: bot, versionB: bot, games: 99, maxGames: 2, maxPlies: 8, runner: () => {
      const isA = runnerNumber++ % 2 === 0
      return { run: async (source, input) => isA ? success(input) : { type: 'js-bot-result' as const, runId: 'run', ok: false as const, error: { code: 'runner-error', message: 'hidden' } }, dispose() {} }
    } })
    expect(result.games).toHaveLength(2)
    expect(result.versionAWins).toBe(2)
    expect(result.colorBreakdown).toMatchObject({ aWhite: 1, aBlack: 1 })
    expect(result.runnerFailures).toBe(2)
  })

  it('records a timeout as a bounded local test result without preserving source', async () => {
    let runnerNumber = 0
    const result = await runLocalVersionMatch({ versionA: bot, versionB: bot, games: 1, runner: () => {
      const isA = runnerNumber++ % 2 === 0
      return { run: async (source, input) => isA ? { type: 'js-bot-result' as const, runId: 'run', ok: false as const, error: { code: 'timeout', message: 'private source detail' } } : success(input), dispose() {} }
    } })
    expect(result.timeouts).toBe(1)
    expect(result.games[0]).toMatchObject({ winner: 'B', failedVersion: 'A', reason: 'timeout' })
    expect(JSON.stringify(result)).not.toContain('private source detail')
  })

  it('passes each selected language only to its local runner', async () => {
    const languages: string[] = []
    const result = await runLocalVersionMatch({ versionA: bot, versionB: pythonBot, games: 1, maxPlies: 2, runner: () => ({
      run: async (_source, input, language) => { languages.push(language); return success(input) },
      dispose() {},
    }) })
    expect(languages).toEqual(['JavaScript', 'Python'])
    expect(result.games[0]).toMatchObject({ reason: 'move-limit', winner: null })
  })
})
