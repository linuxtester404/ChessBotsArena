import {
  validateBotInput,
  type BotInput,
  type BotMove,
} from '@chessbots-arena/bot-api'

export const JS_BOT_REQUEST_TYPE = 'run-js-bot' as const
export const JS_BOT_RESULT_TYPE = 'js-bot-result' as const
export const LOCAL_VALIDATION_TIMEOUT_MS = 1_000
export const MAX_RUN_ID_LENGTH = 128
export const MAX_SOURCE_LENGTH = 256_000

export type JsBotErrorCode =
  | 'invalid-request'
  | 'syntax-error'
  | 'missing-entrypoint'
  | 'runtime-error'
  | 'timeout'
  | 'invalid-output'
  | 'move-not-in-legal-moves'
  | 'runner-error'

export type JsBotRunRequest = {
  type: typeof JS_BOT_REQUEST_TYPE
  runId: string
  source: string
  input: BotInput
}

export type JsBotRunResult =
  | { type: typeof JS_BOT_RESULT_TYPE; runId: string; ok: true; move: BotMove }
  | { type: typeof JS_BOT_RESULT_TYPE; runId: string; ok: false; error: { code: JsBotErrorCode; message: string } }

type RequestValidation = { ok: true; value: JsBotRunRequest } | { ok: false; runId: string; message: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function safeRunId(value: unknown) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_RUN_ID_LENGTH ? value : 'invalid-run'
}

export function failure(runId: string, code: JsBotErrorCode, message: string): JsBotRunResult {
  return { type: JS_BOT_RESULT_TYPE, runId, ok: false, error: { code, message } }
}

export function validateJsBotRunRequest(value: unknown): RequestValidation {
  if (!isRecord(value)) return { ok: false, runId: 'invalid-run', message: 'Runner request must be an object.' }
  const runId = safeRunId(value.runId)
  const keys = ['type', 'runId', 'source', 'input']
  if (Object.keys(value).some((key) => !keys.includes(key))) return { ok: false, runId, message: 'Runner request contains unsupported fields.' }
  if (value.type !== JS_BOT_REQUEST_TYPE) return { ok: false, runId, message: 'Runner request type is invalid.' }
  if (runId === 'invalid-run') return { ok: false, runId, message: 'Runner request runId is invalid.' }
  if (typeof value.source !== 'string' || value.source.length === 0 || value.source.length > MAX_SOURCE_LENGTH) return { ok: false, runId, message: 'Runner source is invalid.' }
  const input = validateBotInput(value.input)
  if (!input.ok) return { ok: false, runId, message: 'Runner input is invalid.' }
  return { ok: true, value: { type: JS_BOT_REQUEST_TYPE, runId, source: value.source, input: input.value } }
}
