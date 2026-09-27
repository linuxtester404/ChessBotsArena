import { validateBotInput, validateBotMove, type BotInput, type BotMove } from '@chessbots-arena/bot-api'
import type { CloudBotLanguage } from './service.js'

export const CLOUD_BOT_EXECUTION_TIMEOUT_MS = 1200
export interface CloudBotExecutor {
  execute(request: { source: string; language: CloudBotLanguage; input: BotInput }): Promise<BotMove>
}
export class CloudExecutionError extends Error { constructor(readonly code: 'unavailable' | 'timeout' | 'invalid_input' | 'invalid_output') { super(code) } }
export type HttpCloudExecutorConfig = { endpoint: string; bearerToken: string }

/** The provider receives one bounded turn only and must enforce network denial, process isolation, memory limits, and forced termination. */
export class HttpCloudBotExecutor implements CloudBotExecutor {
  private readonly endpoint: URL
  constructor(private readonly config: HttpCloudExecutorConfig, private readonly request: typeof fetch = fetch) {
    this.endpoint = new URL(config.endpoint)
    if (this.endpoint.protocol !== 'https:' || this.endpoint.username || this.endpoint.password || this.endpoint.search || this.endpoint.hash || config.bearerToken.length < 32) throw new Error('Cloud Bot executor configuration is unavailable')
  }

  async execute({ source, language, input }: { source: string; language: CloudBotLanguage; input: BotInput }): Promise<BotMove> {
    if (Buffer.byteLength(source, 'utf8') > 32 * 1024 || !source.trim() || (language !== 'javascript' && language !== 'python') || !validateBotInput(input).ok) throw new CloudExecutionError('invalid_input')
    let response: Response
    try {
      response = await this.request(this.endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.config.bearerToken}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ language, source, input, limits: { timeoutMs: CLOUD_BOT_EXECUTION_TIMEOUT_MS, network: false, secrets: false, memoryMb: 64 } }),
        signal: AbortSignal.timeout(CLOUD_BOT_EXECUTION_TIMEOUT_MS + 300),
      })
    } catch (error) { throw new CloudExecutionError(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable') }
    if (!response.ok) throw new CloudExecutionError('unavailable')
    let result: unknown
    try {
      const reader = response.body?.getReader()
      if (!reader) throw new Error()
      const chunks: Uint8Array[] = []
      let size = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 4096) { await reader.cancel(); throw new Error() }
        chunks.push(value)
      }
      result = JSON.parse(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8'))
    } catch { throw new CloudExecutionError('invalid_output') }
    if (!isExactMoveEnvelope(result)) throw new CloudExecutionError('invalid_output')
    const move = validateBotMove(result.move)
    if (!move.ok) throw new CloudExecutionError('invalid_output')
    return move.value
  }
}

function isExactMoveEnvelope(value: unknown): value is { move: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 1 && Object.hasOwn(value, 'move')
}
