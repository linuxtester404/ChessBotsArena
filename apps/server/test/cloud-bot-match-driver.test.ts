import { describe, expect, it } from 'vitest'
import type { CloudBotService } from '../src/cloud-bot/service.js'
import { CloudBotMatchDriver } from '../src/cloud-bot/match-driver.js'
import { MatchService } from '../src/match/service.js'
import { CloudExecutionError } from '../src/cloud-bot/executor.js'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('Cloud Bot match driver', () => {
  it('runs only authoritative turn requests and routes moves through MatchService', async () => {
    const matches = new MatchService(undefined, undefined, undefined, false)
    const botReads: string[] = []
    const bots = { readForExecution: async (ownerId: string, versionId: string) => { botReads.push(`${ownerId}:${versionId}`); return { language: 'javascript' as const, source: 'private source' } } } as unknown as CloudBotService
    let runs = 0
    const driver = new CloudBotMatchDriver(matches, bots, { execute: async ({ input }) => {
      runs++
      if (runs === 1) return input.legalMoves[0]!
      throw new CloudExecutionError('timeout')
    } })
    const matchId = await matches.createDurable(id(1), id(2), { mode: 'ranked', ratingPool: 'blitz', origin: 'auto-rivalry', whiteCloudVersionId: id(11), blackCloudVersionId: id(12) })
    await matches.readyAutomated(matchId)
    await driver.drain()
    const state = matches.state(matchId)!
    expect(runs).toBe(4)
    expect(botReads).toHaveLength(4)
    expect(state.history).toHaveLength(1)
    expect(state.status).toBe('completed')
    expect(JSON.stringify(state)).not.toContain('private source')
    driver.close()
  })
})
