import { isMoveInLegalMoves, validateBotInput, validateBotMove, type BotInput, type BotMove } from '@chessbots-arena/bot-api'

export type RunnerResult =
  | { type: 'js-bot-result'; runId: string; ok: true; move: BotMove }
  | { type: 'js-bot-result'; runId: string; ok: false; error: { code: string; message: string } }
  | { type: 'python-bot-result'; runId: string; ok: true; move: BotMove }
  | { type: 'python-bot-result'; runId: string; ok: false; error: { code: string; message: string } }
const codes = new Set(['invalid-request', 'syntax-error', 'missing-entrypoint', 'runtime-error', 'timeout', 'invalid-output', 'move-not-in-legal-moves', 'runtime-unavailable', 'runner-error'])
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const keys = (value: Record<string, unknown>, expected: string[]) => Object.keys(value).length === expected.length && expected.every((key) => Object.hasOwn(value, key))
const unavailable = (runId: string): RunnerResult => ({ type: 'js-bot-result', runId, ok: false, error: { code: 'runner-error', message: 'Runtime validation could not be completed.' } })

function parseResult(value: unknown, runId: string, input: BotInput, language: 'JavaScript' | 'Python'): RunnerResult | null {
  const resultType = language === 'Python' ? 'python-bot-result' : 'js-bot-result'
  if (!record(value) || value.type !== resultType || value.runId !== runId) return null
  if (value.ok === true && keys(value, ['type', 'runId', 'ok', 'move'])) {
    const move = validateBotMove(value.move)
    return move.ok && isMoveInLegalMoves(move.value, input.legalMoves)
      ? { type: resultType, runId, ok: true, move: move.value } : null
  }
  if (value.ok !== false || !keys(value, ['type', 'runId', 'ok', 'error']) || !record(value.error)) return null
  const error = value.error
  if (!keys(error, ['code', 'message']) || typeof error.code !== 'string' || !codes.has(error.code) || typeof error.message !== 'string' || error.message.length > 256) return null
  // Never forward arbitrary guest/worker text to UI.
  return { type: resultType, runId, ok: false, error: { code: error.code, message: 'Runtime validation failed.' } }
}

export function createRunnerBridge() {
  let origin: string | undefined
  try {
    const configured = import.meta.env.VITE_RUNNER_ORIGIN
    const url = new URL(configured)
    // Host-only auth cookies are shared across ports: require a different hostname too.
    if (configured === url.origin && ['https:', 'http:'].includes(url.protocol)
      && url.origin !== window.location.origin && url.hostname !== window.location.hostname) origin = url.origin
  } catch { /* Missing/invalid configuration fails closed. */ }
  const frame = document.createElement('iframe')
  // A true separate host is enforced above. This token preserves exact-origin messaging and Worker loading.
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.hidden = true
  frame.title = 'Local bot runner'
  let ready = false
  let disposed = false
  let active: { send: () => void; finish: (result: RunnerResult) => void; runId: string; input: BotInput; sent: boolean; language: 'JavaScript' | 'Python' } | null = null
  const listener = (event: MessageEvent<unknown>) => {
    if (!origin || event.origin !== origin || event.source !== frame.contentWindow || !record(event.data)) return
    if (keys(event.data, ['type']) && event.data.type === 'runner-ready') {
      ready = true
      active?.send()
    } else if (active?.sent) {
      const result = parseResult(event.data, active.runId, active.input, active.language)
      if (result) active.finish(result)
    }
  }
  window.addEventListener('message', listener)
  frame.onerror = () => { if (active) active.finish(unavailable(active.runId)) }
  if (origin) { frame.src = origin; document.body.append(frame) }

  return {
    run(source: string, input: BotInput, language: 'JavaScript' | 'Python' = 'JavaScript'): Promise<RunnerResult> {
      const runId = id()
      const validated = validateBotInput(input)
      if (!origin || disposed || active || !validated.ok || !source.trim() || source.length > 256_000) return Promise.resolve(unavailable(runId))
      return new Promise((resolve) => {
        let sourceToSend: string | null = source
        let timer: ReturnType<typeof setTimeout>
        const finish = (result: RunnerResult) => {
          clearTimeout(timer)
          sourceToSend = null
          active = null
          resolve(result)
        }
        const send = () => {
          if (!active || active.sent || !ready || !origin) return
          const target = frame.contentWindow
          if (!target) { finish(unavailable(runId)); return }
          active.sent = true
          clearTimeout(timer)
          timer = setTimeout(() => finish(unavailable(runId)), language === 'Python' ? 22_000 : 3_000)
          try { target.postMessage({ type: language === 'Python' ? 'run-python-bot' : 'run-js-bot', runId, source: sourceToSend, input: validated.value }, origin) }
          catch { finish(unavailable(runId)) }
          sourceToSend = null
        }
        active = { send, finish, runId, input: validated.value, sent: false, language }
        timer = setTimeout(() => finish(unavailable(runId)), 3_000)
        send()
      })
    },
    dispose() {
      disposed = true
      if (active) active.finish(unavailable(active.runId))
      window.removeEventListener('message', listener)
      frame.onerror = null
      frame.remove()
    },
  }
}
