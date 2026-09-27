import type { MatchService } from '../match/service.js'
import type { CloudBotService } from './service.js'
import type { CloudBotExecutor } from './executor.js'

/** Executes only authoritative turn requests for Cloud Bot participants in an Auto Rivalry match. */
export class CloudBotMatchDriver {
  private readonly pending = new Set<Promise<void>>()
  private readonly seen = new Set<string>()
  private readonly unsubscribe: () => void

  constructor(private readonly matches: MatchService, private readonly bots: CloudBotService, private readonly executor: CloudBotExecutor) {
    this.unsubscribe = matches.subscribe((event) => {
      if (event.message.type !== 'turn-request' || !event.side || !matches.automation(event.matchId)) return
      const key = `${event.matchId}:${event.message.sequence}:${event.message.turnId}`
      if (this.seen.has(key)) return
      this.seen.add(key)
      if (this.seen.size > 10_000) this.seen.delete(this.seen.values().next().value!)
      const task = this.run(event.matchId, event.side, event.message.sequence, event.message.turnId, event.message.input)
      this.pending.add(task)
      void task.finally(() => this.pending.delete(task))
    })
  }

  close() { this.unsubscribe() }

  /** Exposed for deterministic shutdown and tests; it never returns bot source or executor output. */
  async drain() { while (this.pending.size) await Promise.all([...this.pending]) }

  private async run(matchId: string, side: 'white' | 'black', sequence: number, turnId: string, input: Parameters<CloudBotExecutor['execute']>[0]['input']) {
    const participants = this.matches.automation(matchId)
    if (!participants) return
    const ownerId = side === 'white' ? participants.whiteId : participants.blackId
    const versionId = side === 'white' ? participants.whiteCloudVersionId : participants.blackCloudVersionId
    try {
      const bot = await this.bots.readForExecution(ownerId, versionId)
      const move = await this.executor.execute({ ...bot, input })
      await this.matches.submit(matchId, ownerId, sequence, turnId, move)
    } catch {
      await this.matches.runnerFailure(matchId, ownerId, sequence, turnId, 'runner-error').catch(() => undefined)
    }
  }
}
