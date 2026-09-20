import { describe, expect, it } from 'vitest'
import { executeJsBotInQuickJs } from '../src/quickjs-executor.js'
import { LocalJsBotRunner, type RunnerWorker } from '../src/host-controller.js'
import { JS_BOT_REQUEST_TYPE, JS_BOT_RESULT_TYPE, type JsBotRunRequest } from '../src/types.js'

const input = {
  fen: '8/8/8/8/8/8/8/8 w - - 0 1', color: 'white' as const,
  legalMoves: [{ from: 'e2', to: 'e4', promotion: null }, { from: 'e7', to: 'e8', promotion: 'q' as const }, { from: 'e7', to: 'e8', promotion: 'n' as const }],
  moveNumber: 1, timeRemainingMs: 300_000, opponentTimeRemainingMs: 300_000, seed: 'local-seed',
}
const request = (source: string, runId = 'run-1'): JsBotRunRequest => ({ type: JS_BOT_REQUEST_TYPE, runId, source, input })
const bot = (body: string) => `export function chooseMove(input) { ${body} }`
const errorCode = async (candidate: unknown) => {
  const result = await executeJsBotInQuickJs(candidate)
  return result.ok ? undefined : result.error.code
}

describe('QuickJS local executor', () => {
  it('runs an ordinary legal move in QuickJS', async () => expect(await executeJsBotInQuickJs(request(bot("return { from: 'e2', to: 'e4' }")))).toMatchObject({ ok: true, move: { from: 'e2', to: 'e4', promotion: null } }))
  it.each(['q', 'n'])('accepts legal %s promotion', async (promotion) => expect(await executeJsBotInQuickJs(request(bot(`return { from: 'e7', to: 'e8', promotion: '${promotion}' }`)))).toMatchObject({ ok: true }))
  it('rejects missing and wrong entrypoints', async () => {
    expect(await errorCode(request('export function move() {}'))).toBe('missing-entrypoint')
    expect(await errorCode(request('function chooseMove() {}'))).toBe('missing-entrypoint')
  })
  it('returns bounded syntax and runtime failures', async () => {
    expect(await errorCode(request('export function chooseMove( {'))).toBe('syntax-error')
    const result = await executeJsBotInQuickJs(request(bot("throw new Error('secret source must not escape')")))
    expect(result).toMatchObject({ ok: false, error: { code: 'runtime-error', message: 'Bot execution failed.' } })
    expect(JSON.stringify(result)).not.toContain('secret source')
  })
  it('rejects malformed, authoritative, Promise, and nonmember output', async () => {
    expect(await errorCode(request(bot('return 1')))).toBe('invalid-output')
    expect(await errorCode(request(bot("return { from: 'e2', to: 'e4', winner: 'white' }")))).toBe('invalid-output')
    expect(await errorCode(request("export async function chooseMove() { return { from: 'e2', to: 'e4' } }"))).toBe('invalid-output')
    expect(await errorCode(request(bot("return { from: 'd2', to: 'd4' }")))).toBe('move-not-in-legal-moves')
  })
  it('rejects invalid input and source before guest execution', async () => {
    expect(await errorCode({ ...request(bot('return {}')), input: { ...input, seed: '' } })).toBe('invalid-request')
    expect(await errorCode({ ...request(''), source: '' })).toBe('invalid-request')
  })
  it('does not preserve global state between disposable executions', async () => {
    const source = `let count = 0; export function chooseMove() { count += 1; return count === 1 ? { from: 'e2', to: 'e4' } : { from: 'd2', to: 'd4' }; }`
    expect((await executeJsBotInQuickJs(request(source, 'first'))).ok).toBe(true)
    expect((await executeJsBotInQuickJs(request(source, 'second'))).ok).toBe(true)
  })
  it('interrupts a blocked guest and leaves the next disposable run usable', async () => {
    expect(await errorCode(request(bot('while (true) {}'), 'blocked'))).toBe('timeout')
    expect((await executeJsBotInQuickJs(request(bot("return { from: 'e2', to: 'e4' }"), 'after-blocked'))).ok).toBe(true)
  })
  it.each(['fetch', 'WebSocket', 'XMLHttpRequest', 'document', 'window', 'navigator', 'location', 'localStorage', 'sessionStorage', 'indexedDB', 'process', 'require'])('removes guest %s', async (name) => {
    const result = await executeJsBotInQuickJs(request(bot(`return typeof ${name} === 'undefined' ? { from: 'e2', to: 'e4' } : { from: 'd2', to: 'd4' }`)))
    expect(result.ok).toBe(true)
  })
  it('blocks imports and Math.random', async () => {
    expect(await errorCode(request("import x from 'https://example.test/x'; export function chooseMove() {}"))).toBe('syntax-error')
    expect(await errorCode(request("export function chooseMove() { return import('https://example.test/x') }"))).toBe('syntax-error')
    expect(await errorCode(request(bot("Math.random(); return { from: 'e2', to: 'e4' }")))).toBe('runtime-error')
  })
})

class FakeWorker implements RunnerWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminated = false
  postMessage(message: JsBotRunRequest) { this.onmessage?.({ data: { type: JS_BOT_RESULT_TYPE, runId: 'stale', ok: true, move: { from: 'e2', to: 'e4' } } } as MessageEvent); setTimeout(() => this.onmessage?.({ data: { type: JS_BOT_RESULT_TYPE, runId: message.runId, ok: true, move: { from: 'e2', to: 'e4' } } } as MessageEvent), 1) }
  terminate() { this.terminated = true }
}

describe('Worker controller', () => {
  it('preserves runId, ignores stale messages, and terminates the disposable Worker', async () => {
    const worker = new FakeWorker()
    const result = await new LocalJsBotRunner(() => worker, 50).run(request(bot("return { from: 'e2', to: 'e4' }"), 'correlation-id'))
    expect(result).toMatchObject({ runId: 'correlation-id', ok: true })
    expect(worker.terminated).toBe(true)
  })
  it('terminates an unresponsive Worker at the technical timeout', async () => {
    const worker = new FakeWorker()
    worker.postMessage = () => {}
    const result = await new LocalJsBotRunner(() => worker, 1).run(request(bot('return {}'), 'timeout-id'))
    expect(result).toMatchObject({ ok: false, error: { code: 'timeout' } })
    expect(worker.terminated).toBe(true)
  })
  it('terminates a Worker error and rejects malformed matching responses', async () => {
    const errored = new FakeWorker()
    errored.postMessage = () => setTimeout(() => errored.onerror?.({} as ErrorEvent), 1)
    const errorResult = await new LocalJsBotRunner(() => errored, 50).run(request(bot('return {}'), 'worker-error'))
    expect(errorResult).toMatchObject({ ok: false, error: { code: 'runner-error' } })
    expect(errored.terminated).toBe(true)

    const malformed = new FakeWorker()
    malformed.postMessage = (message) => malformed.onmessage?.({ data: { type: JS_BOT_RESULT_TYPE, runId: message.runId, ok: true, move: 'not-a-move' } } as MessageEvent)
    const malformedResult = await new LocalJsBotRunner(() => malformed, 1).run(request(bot('return {}'), 'malformed-response'))
    expect(malformedResult).toMatchObject({ ok: false, error: { code: 'timeout' } })
    expect(malformed.terminated).toBe(true)
  })
})
