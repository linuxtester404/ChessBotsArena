import { validateBotMove } from '@chessbots-arena/bot-api'
import { failure, LOCAL_VALIDATION_TIMEOUT_MS, type JsBotErrorCode, type JsBotRunRequest, type JsBotRunResult, validateJsBotRunRequest } from './types.js'

export type RunnerWorker = {
  postMessage(message: JsBotRunRequest): void
  terminate(): void
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}

export type RunnerWorkerFactory = () => RunnerWorker

function defaultWorkerFactory(): RunnerWorker {
  return new Worker(new URL('./quickjs-worker.ts', import.meta.url), { type: 'module', name: 'cba-js-bot-runner' })
}

const errorCodes = new Set<JsBotErrorCode>(['invalid-request', 'syntax-error', 'missing-entrypoint', 'runtime-error', 'timeout', 'invalid-output', 'move-not-in-legal-moves', 'runner-error'])

function isMatchingResult(value: unknown, request: JsBotRunRequest): value is JsBotRunResult {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (record.type !== 'js-bot-result' || record.runId !== request.runId || typeof record.ok !== 'boolean') return false
  if (record.ok) {
    if (Object.keys(record).some((key) => !['type', 'runId', 'ok', 'move'].includes(key))) return false
    return validateBotMove(record.move).ok
  }
  if (Object.keys(record).some((key) => !['type', 'runId', 'ok', 'error'].includes(key))) return false
  const error = record.error
  return typeof error === 'object' && error !== null
    && Object.keys(error as Record<string, unknown>).every((key) => key === 'code' || key === 'message')
    && errorCodes.has((error as { code?: unknown }).code as JsBotErrorCode)
    && typeof (error as { message?: unknown }).message === 'string'
    && (error as { message: string }).message.length <= 256
}

/** Creates one Worker per run and always terminates it after its single response. */
export class LocalJsBotRunner {
  constructor(
    private readonly workerFactory: RunnerWorkerFactory = defaultWorkerFactory,
    private readonly timeoutMs = LOCAL_VALIDATION_TIMEOUT_MS,
  ) {}

  run(candidate: unknown): Promise<JsBotRunResult> {
    const request = validateJsBotRunRequest(candidate)
    if (!request.ok) return Promise.resolve(failure(request.runId, 'invalid-request', request.message))

    return new Promise((resolve) => {
      const worker = this.workerFactory()
      let finished = false
      const finish = (result: JsBotRunResult) => {
        if (finished) return
        finished = true
        clearTimeout(timeout)
        worker.terminate()
        resolve(result)
      }
      const timeout = setTimeout(() => finish(failure(request.value.runId, 'timeout', 'Local validation exceeded its technical timeout.')), this.timeoutMs)
      worker.onmessage = (event) => {
        if (!isMatchingResult(event.data, request.value)) return
        finish(event.data)
      }
      worker.onerror = () => finish(failure(request.value.runId, 'runner-error', 'Runner worker failed.'))
      worker.postMessage(request.value)
    })
  }
}
