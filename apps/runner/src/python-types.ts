import { validateBotInput, type BotInput, type BotMove } from '@chessbots-arena/bot-api'
import { MAX_RUN_ID_LENGTH, MAX_SOURCE_LENGTH } from './types.js'

export const PYTHON_BOT_REQUEST_TYPE = 'run-python-bot' as const
export const PYTHON_BOT_RESULT_TYPE = 'python-bot-result' as const
export const PYTHON_INITIALIZATION_TIMEOUT_MS = 20_000

export type PythonBotErrorCode =
  | 'invalid-request'
  | 'syntax-error'
  | 'missing-entrypoint'
  | 'runtime-error'
  | 'timeout'
  | 'invalid-output'
  | 'move-not-in-legal-moves'
  | 'runner-error'
  | 'runtime-unavailable'

export type PythonBotRunRequest = {
  type: typeof PYTHON_BOT_REQUEST_TYPE
  runId: string
  source: string
  input: BotInput
}

export type PythonBotRunResult =
  | { type: typeof PYTHON_BOT_RESULT_TYPE; runId: string; ok: true; move: BotMove }
  | { type: typeof PYTHON_BOT_RESULT_TYPE; runId: string; ok: false; error: { code: PythonBotErrorCode; message: string } }

type RequestValidation = { ok: true; value: PythonBotRunRequest } | { ok: false; runId: string; message: string }

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const safeRunId = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= MAX_RUN_ID_LENGTH ? value : 'invalid-run'

export function pythonFailure(runId: string, code: PythonBotErrorCode, message: string): PythonBotRunResult {
  return { type: PYTHON_BOT_RESULT_TYPE, runId, ok: false, error: { code, message } }
}

export function validatePythonBotRunRequest(value: unknown): RequestValidation {
  if (!record(value)) return { ok: false, runId: 'invalid-run', message: 'Runner request must be an object.' }
  const runId = safeRunId(value.runId)
  const expected = ['type', 'runId', 'source', 'input']
  if (Object.keys(value).some((key) => !expected.includes(key))) return { ok: false, runId, message: 'Runner request contains unsupported fields.' }
  if (value.type !== PYTHON_BOT_REQUEST_TYPE) return { ok: false, runId, message: 'Runner request type is invalid.' }
  if (runId === 'invalid-run') return { ok: false, runId, message: 'Runner request runId is invalid.' }
  if (typeof value.source !== 'string' || value.source.length === 0 || value.source.length > MAX_SOURCE_LENGTH) return { ok: false, runId, message: 'Runner source is invalid.' }
  const input = validateBotInput(value.input)
  if (!input.ok) return { ok: false, runId, message: 'Runner input is invalid.' }
  return { ok: true, value: { type: PYTHON_BOT_REQUEST_TYPE, runId, source: value.source, input: input.value } }
}
