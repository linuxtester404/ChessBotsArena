import { validateBotMove } from '@chessbots-arena/bot-api'
import { LOCAL_VALIDATION_TIMEOUT_MS } from './types.js'
import { PYTHON_INITIALIZATION_TIMEOUT_MS, pythonFailure, type PythonBotErrorCode, type PythonBotRunRequest, type PythonBotRunResult, validatePythonBotRunRequest } from './python-types.js'

export type PythonRunnerWorker = {
  postMessage(message: PythonBotRunRequest): void
  terminate(): void
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}

export type PythonRunnerWorkerFactory = () => PythonRunnerWorker

const defaultWorkerFactory = (): PythonRunnerWorker => new Worker(new URL('./python-worker.ts', import.meta.url), { type: 'module', name: 'cba-python-bot-runner' })
const errorCodes = new Set<PythonBotErrorCode>(['invalid-request', 'syntax-error', 'missing-entrypoint', 'runtime-error', 'timeout', 'invalid-output', 'move-not-in-legal-moves', 'runner-error', 'runtime-unavailable'])

function matchingResult(value: unknown, request: PythonBotRunRequest): value is PythonBotRunResult {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (record.type !== 'python-bot-result' || record.runId !== request.runId || typeof record.ok !== 'boolean') return false
  if (record.ok) return Object.keys(record).every((key) => ['type', 'runId', 'ok', 'move'].includes(key)) && validateBotMove(record.move).ok
  const error = record.error as Record<string, unknown> | undefined
  return Object.keys(record).every((key) => ['type', 'runId', 'ok', 'error'].includes(key))
    && typeof error === 'object' && error !== null && Object.keys(error).every((key) => key === 'code' || key === 'message')
    && errorCodes.has(error.code as PythonBotErrorCode) && typeof error.message === 'string' && error.message.length <= 256
}

/** Starts a fresh Pyodide Worker for every run; Worker termination is the hard execution timeout. */
export class LocalPythonBotRunner {
  constructor(
    private readonly workerFactory: PythonRunnerWorkerFactory = defaultWorkerFactory,
    private readonly executionTimeoutMs = LOCAL_VALIDATION_TIMEOUT_MS,
    private readonly initializationTimeoutMs = PYTHON_INITIALIZATION_TIMEOUT_MS,
  ) {}

  run(candidate: unknown): Promise<PythonBotRunResult> {
    const request = validatePythonBotRunRequest(candidate)
    if (!request.ok) return Promise.resolve(pythonFailure(request.runId, 'invalid-request', request.message))
    return new Promise((resolve) => {
      const worker = this.workerFactory()
      let finished = false
      let executionTimer: ReturnType<typeof setTimeout> | undefined
      const finish = (result: PythonBotRunResult) => {
        if (finished) return
        finished = true
        clearTimeout(initializationTimer)
        if (executionTimer) clearTimeout(executionTimer)
        worker.terminate()
        resolve(result)
      }
      const initializationTimer = setTimeout(() => finish(pythonFailure(request.value.runId, 'runtime-unavailable', 'Python runtime could not be initialized.')), this.initializationTimeoutMs)
      worker.onmessage = (event) => {
        if (typeof event.data === 'object' && event.data !== null && (event.data as { type?: unknown }).type === 'python-worker-ready') {
          clearTimeout(initializationTimer)
          executionTimer = setTimeout(() => finish(pythonFailure(request.value.runId, 'timeout', 'Local validation exceeded its technical timeout.')), this.executionTimeoutMs)
          worker.postMessage(request.value)
          return
        }
        if (typeof event.data === 'object' && event.data !== null && (event.data as { type?: unknown }).type === 'python-worker-init-failed') {
          finish(pythonFailure(request.value.runId, 'runtime-unavailable', 'Python runtime could not be initialized.'))
          return
        }
        if (matchingResult(event.data, request.value)) finish(event.data)
      }
      worker.onerror = () => finish(pythonFailure(request.value.runId, 'runner-error', 'Python runner worker failed.'))
    })
  }
}
