import { describe, expect, it } from 'vitest'
import { executePythonBotInPyodide } from '../src/python-executor.js'
import { LocalPythonBotRunner, type PythonRunnerWorker } from '../src/python-host-controller.js'
import { PYTHON_BOT_REQUEST_TYPE, PYTHON_BOT_RESULT_TYPE, type PythonBotRunRequest } from '../src/python-types.js'

const input = {
  fen: '8/8/8/8/8/8/8/8 w - - 0 1', color: 'white' as const,
  legalMoves: [{ from: 'e2', to: 'e4', promotion: null }, { from: 'e7', to: 'e8', promotion: 'q' as const }, { from: 'e7', to: 'e8', promotion: 'n' as const }],
  moveNumber: 1, timeRemainingMs: 300_000, opponentTimeRemainingMs: 300_000, seed: 'local-seed',
}
const request = (source: string, runId = 'python-1'): PythonBotRunRequest => ({ type: PYTHON_BOT_REQUEST_TYPE, runId, source, input })
const bot = (body: string) => `def choose_move(input):\n    ${body}`
const errorCode = async (candidate: unknown) => {
  const result = await executePythonBotInPyodide(candidate)
  return result.ok ? undefined : result.error.code
}

describe('Pyodide local executor', () => {
  it('runs ordinary moves and exact legal promotions through real Python', async () => {
    expect(await executePythonBotInPyodide(request(bot("return {'from': 'e2', 'to': 'e4'}")))).toMatchObject({ ok: true, move: { from: 'e2', to: 'e4', promotion: null } })
    expect(await executePythonBotInPyodide(request(bot("return {'from': 'e7', 'to': 'e8', 'promotion': 'q'}"), 'promotion'))).toMatchObject({ ok: true })
  })
  it('requires only choose_move(input)', async () => {
    expect(await errorCode(request('def move(input):\n    return {}'))).toBe('missing-entrypoint')
    expect(await errorCode(request('def chooseMove(input):\n    return {}'))).toBe('missing-entrypoint')
  })
  it('sanitizes syntax and runtime failures without source or traceback', async () => {
    expect(await errorCode(request('def choose_move(:\n    pass'))).toBe('syntax-error')
    const result = await executePythonBotInPyodide(request(bot("raise Exception('PRIVATE C:/bots/source.py')")))
    expect(result).toMatchObject({ ok: false, error: { code: 'runtime-error', message: 'Bot execution failed.' } })
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it('rejects malformed, non-JSON, asynchronous, and unauthorized output', async () => {
    expect(await errorCode(request(bot("return {'from': 'e2'}")))).toBe('invalid-output')
    expect(await errorCode(request(bot("return {'from': 'e2', 'to': 'e4', 'winner': 'white'}")))).toBe('invalid-output')
    expect(await errorCode(request(bot('return set()')))).toBe('invalid-output')
    expect(await errorCode(request('async def choose_move(input):\n    return {\'from\': \'e2\', \'to\': \'e4\'}'))).toBe('invalid-output')
  }, 30_000)
  it('checks legalMoves membership and exact promotion', async () => {
    expect(await errorCode(request(bot("return {'from': 'd2', 'to': 'd4'}")))).toBe('move-not-in-legal-moves')
    expect(await errorCode(request(bot("return {'from': 'e7', 'to': 'e8', 'promotion': 'r'}")))).toBe('move-not-in-legal-moves')
    expect(await errorCode(request(bot("return {'from': 'e7', 'to': 'e8', 'promotion': 'x'}")))).toBe('invalid-output')
  })
  it('rejects malformed input before Python execution', async () => expect(await errorCode({ ...request(bot('return {}')), input: { ...input, seed: '' } })).toBe('invalid-request'))
  it('creates a fresh Python environment for each run', async () => {
    const source = `counter = 0\ndef choose_move(input):\n    global counter\n    counter += 1\n    return {'from': 'e2', 'to': 'e4'} if counter == 1 else {'from': 'd2', 'to': 'd4'}`
    expect((await executePythonBotInPyodide(request(source, 'first'))).ok).toBe(true)
    expect((await executePythonBotInPyodide(request(source, 'second'))).ok).toBe(true)
  })
  it.each(['js', 'pyodide', 'micropip', 'urllib.request', 'http.client', 'socket', 'random', 'os', 'pathlib', 'sys', 'importlib'])('denies Python bridge, network, randomness, and filesystem module %s', async (moduleName) => {
    expect(await errorCode(request(`import ${moduleName}\n${bot("return {'from': 'e2', 'to': 'e4'}")}`))).toBe('runtime-error')
  })
  it('blocks __import__, importlib, aliases, and sys.modules bypass paths', async () => {
    expect(await errorCode(request(`__import__('js')\n${bot("return {'from': 'e2', 'to': 'e4'}")}`))).toBe('runtime-error')
    expect(await errorCode(request(`__import__('sys')\n${bot("return {'from': 'e2', 'to': 'e4'}")}`))).toBe('runtime-error')
    expect(await errorCode(request(`__import__('importlib')\n${bot("return {'from': 'e2', 'to': 'e4'}")}`))).toBe('runtime-error')
    expect(await errorCode(request(`import importlib\nimportlib.import_module('pyodide')\n${bot("return {'from': 'e2', 'to': 'e4'}")}`))).toBe('runtime-error')
    expect(await errorCode(request(`import sys\nsys.modules['js']\n${bot("return {'from': 'e2', 'to': 'e4'}")}`))).toBe('runtime-error')
  }, 90_000)
  it('denies direct JS fetch bridge and virtual filesystem access', async () => {
    expect(await errorCode(request(`from js import fetch\n${bot("return {'from': 'e2', 'to': 'e4'}")}`))).toBe('runtime-error')
    expect(await errorCode(request(bot("open('/tmp/private', 'w')")))).toBe('runtime-error')
  })
})

class FakePythonWorker implements PythonRunnerWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminated = false
  constructor(private readonly behavior: 'result' | 'blocked' | 'init-failed' = 'result') { queueMicrotask(() => this.emit({ type: behavior === 'init-failed' ? 'python-worker-init-failed' : 'python-worker-ready' })) }
  postMessage(message: PythonBotRunRequest) {
    if (this.behavior !== 'result') return
    this.emit({ type: PYTHON_BOT_RESULT_TYPE, runId: 'stale', ok: true, move: { from: 'e2', to: 'e4', promotion: null } })
    queueMicrotask(() => this.emit({ type: PYTHON_BOT_RESULT_TYPE, runId: message.runId, ok: true, move: { from: 'e2', to: 'e4', promotion: null } }))
  }
  terminate() { this.terminated = true }
  private emit(data: unknown) { this.onmessage?.({ data } as MessageEvent) }
}

describe('Python Worker controller', () => {
  it('waits for initialization, preserves correlation, and terminates the Worker', async () => {
    const worker = new FakePythonWorker()
    const result = await new LocalPythonBotRunner(() => worker, 50, 50).run(request(bot("return {'from': 'e2', 'to': 'e4'}"), 'correlation'))
    expect(result).toMatchObject({ runId: 'correlation', ok: true })
    expect(worker.terminated).toBe(true)
  })
  it('uses a distinct initialization failure and hard execution timeout', async () => {
    const unavailable = await new LocalPythonBotRunner(() => new FakePythonWorker('init-failed'), 50, 50).run(request(bot('return {}')))
    expect(unavailable).toMatchObject({ ok: false, error: { code: 'runtime-unavailable' } })
    const blocked = new FakePythonWorker('blocked')
    const timedOut = await new LocalPythonBotRunner(() => blocked, 1, 50).run(request(bot('while True:\n        pass')))
    expect(timedOut).toMatchObject({ ok: false, error: { code: 'timeout' } })
    expect(blocked.terminated).toBe(true)
    expect((await new LocalPythonBotRunner(() => new FakePythonWorker(), 50, 50).run(request(bot("return {'from': 'e2', 'to': 'e4'}"), 'after-timeout'))).ok).toBe(true)
  })
})
