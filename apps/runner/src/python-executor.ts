import { loadPyodide, type PyodideAPI } from 'pyodide'
import { isMoveInLegalMoves, validateBotMove } from '@chessbots-arena/bot-api'
import { pythonFailure, type PythonBotRunRequest, type PythonBotRunResult, validatePythonBotRunRequest } from './python-types.js'

const entrypointPattern = /\bdef\s+choose_move\s*\(/

const setupProgram = `
import builtins as __cba_builtins
import json as __cba_json
import inspect as __cba_inspect

__cba_blocked_imports = frozenset((
    'js', 'pyodide', 'micropip', 'urllib', 'http', 'socket', 'ssl',
    'ftplib', 'telnetlib', 'requests', 'aiohttp', 'webbrowser', 'os',
    'pathlib', 'shutil', 'subprocess', 'io', 'random', 'secrets', 'sys',
    'importlib'
))
__cba_original_import = __cba_builtins.__import__
def __cba_restricted_import(name, globals=None, locals=None, fromlist=(), level=0):
    if name.split('.', 1)[0] in __cba_blocked_imports:
        raise ImportError('This module is unavailable in local bot validation.')
    return __cba_original_import(name, globals, locals, fromlist, level)
def __cba_no_file_access(*args, **kwargs):
    raise PermissionError('File access is unavailable in local bot validation.')
__cba_builtins.__import__ = __cba_restricted_import
__cba_builtins.open = __cba_no_file_access
__cba_builtins.input = __cba_no_file_access
`

function programFor(request: PythonBotRunRequest) {
  const input = JSON.stringify(JSON.stringify(request.input))
  const source = JSON.stringify(request.source)
  return `__cba_source = ${source}
__cba_bot_globals = {'__builtins__': dict(__cba_builtins.__dict__)}
exec(__cba_source, __cba_bot_globals, __cba_bot_globals)
__cba_choose_move = __cba_bot_globals.get('choose_move')
if not callable(__cba_choose_move):
    raise NameError('missing choose_move entrypoint')
__cba_input = __cba_json.loads(${input})
__cba_result = __cba_choose_move(__cba_input)
if __cba_inspect.isawaitable(__cba_result):
    raise TypeError('Async choose_move is unsupported.')
try:
    __cba_serialized = __cba_json.dumps(__cba_result, ensure_ascii=True, separators=(',', ':'))
except (TypeError, ValueError):
    raise TypeError('non-json-output')
__cba_serialized`
}

function failureFromException(request: PythonBotRunRequest, error: unknown): PythonBotRunResult {
  const text = error instanceof Error ? error.message : ''
  if (text.includes('SyntaxError')) return pythonFailure(request.runId, 'syntax-error', 'Bot source could not be parsed.')
  if (text.includes('missing choose_move')) return pythonFailure(request.runId, 'missing-entrypoint', 'Bot must define choose_move(input).')
  if (text.includes('Async choose_move')) return pythonFailure(request.runId, 'invalid-output', 'Bot must synchronously return a JSON-safe move object.')
  if (text.includes('non-json-output')) return pythonFailure(request.runId, 'invalid-output', 'Bot must synchronously return a JSON-safe move object.')
  return pythonFailure(request.runId, 'runtime-error', 'Bot execution failed.')
}

export type PythonBotExecutor = { execute(candidate: unknown): Promise<PythonBotRunResult> }

export async function createPythonBotExecutor(): Promise<PythonBotExecutor> {
  const runtime = globalThis as { process?: { versions?: { node?: string } } }
  // Vitest transforms this module, so Node needs an explicit local asset base.
  // Browser Workers retain Pyodide's own bundler-resolved asset location.
  const indexURL = runtime.process?.versions?.node
    ? 'node_modules/pyodide'
    : new URL('.', import.meta.url).href
  const pyodide = await loadPyodide({ indexURL, jsglobals: Object.create(null), env: {}, stdout: () => {}, stderr: () => {} })
  await pyodide.runPythonAsync(setupProgram, { filename: '<runner-policy>' })
  return { execute: (candidate) => executePythonBotWithPyodide(pyodide, candidate) }
}

export async function executePythonBotWithPyodide(pyodide: PyodideAPI, candidate: unknown): Promise<PythonBotRunResult> {
  const request = validatePythonBotRunRequest(candidate)
  if (!request.ok) return pythonFailure(request.runId, 'invalid-request', request.message)
  if (!entrypointPattern.test(request.value.source)) return pythonFailure(request.value.runId, 'missing-entrypoint', 'Bot must define choose_move(input).')
  try {
    const serialized = await pyodide.runPythonAsync(programFor(request.value), { filename: '<bot>' })
    if (typeof serialized !== 'string') return pythonFailure(request.value.runId, 'invalid-output', 'Bot must synchronously return a JSON-safe move object.')
    let raw: unknown
    try { raw = JSON.parse(serialized) } catch { return pythonFailure(request.value.runId, 'invalid-output', 'Bot returned malformed output.') }
    const move = validateBotMove(raw)
    if (!move.ok) return pythonFailure(request.value.runId, 'invalid-output', 'Bot returned an invalid move object.')
    if (!isMoveInLegalMoves(move.value, request.value.input.legalMoves)) return pythonFailure(request.value.runId, 'move-not-in-legal-moves', 'Bot move is not in the supplied legal moves.')
    return { type: 'python-bot-result', runId: request.value.runId, ok: true, move: move.value }
  } catch (error) {
    return failureFromException(request.value, error)
  }
}

/** Uses a fresh Pyodide runtime. Browser production execution uses the dedicated Worker. */
export async function executePythonBotInPyodide(candidate: unknown): Promise<PythonBotRunResult> {
  const request = validatePythonBotRunRequest(candidate)
  if (!request.ok) return pythonFailure(request.runId, 'invalid-request', request.message)
  try {
    const executor = await createPythonBotExecutor()
    return executor.execute(request.value)
  } catch {
    return pythonFailure(request.value.runId, 'runtime-unavailable', 'Python runtime could not be initialized.')
  }
}
