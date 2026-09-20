import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten'
import { isMoveInLegalMoves, validateBotMove } from '@chessbots-arena/bot-api'
import { failure, type JsBotRunRequest, type JsBotRunResult, validateJsBotRunRequest } from './types.js'

const entrypointPattern = /\bexport\s+(?:async\s+)?function\s+chooseMove\s*\(/
const importPattern = /\bimport\s*(?:\(|[\s{*])/

function programFor(request: JsBotRunRequest) {
  const source = request.source.replace(/\bexport\s+((?:async\s+)?function\s+chooseMove\s*\()/, '$1')
  const input = JSON.stringify(JSON.stringify(request.input))
  return `
"use strict";
const __cba_parse = JSON.parse;
const __cba_stringify = JSON.stringify;
Object.defineProperty(Math, "random", { value: () => { throw new Error("Math.random is unavailable; use the platform seed."); }, configurable: false, writable: false });
globalThis.fetch = undefined;
globalThis.WebSocket = undefined;
globalThis.XMLHttpRequest = undefined;
globalThis.window = undefined;
globalThis.document = undefined;
globalThis.navigator = undefined;
globalThis.location = undefined;
globalThis.localStorage = undefined;
globalThis.sessionStorage = undefined;
globalThis.indexedDB = undefined;
globalThis.process = undefined;
globalThis.require = undefined;
${source}
const __cba_value = chooseMove(__cba_parse(${input}));
const __cba_promise = __cba_value !== null && (typeof __cba_value === "object" || typeof __cba_value === "function") && typeof __cba_value.then === "function";
({ promise: __cba_promise, json: __cba_promise ? null : __cba_stringify(__cba_value) });`
}

export async function executeJsBotInQuickJs(candidate: unknown, interruptAfterMs = 900): Promise<JsBotRunResult> {
  const request = validateJsBotRunRequest(candidate)
  if (!request.ok) return failure(request.runId, 'invalid-request', request.message)
  if (importPattern.test(request.value.source)) return failure(request.value.runId, 'syntax-error', 'Imports are unavailable in V1 JavaScript bots.')
  if (!entrypointPattern.test(request.value.source)) return failure(request.value.runId, 'missing-entrypoint', 'Bot must export chooseMove(input).')

  let runtime: ReturnType<(Awaited<ReturnType<typeof getQuickJS>>)['newRuntime']> | undefined
  let context: ReturnType<(Awaited<ReturnType<typeof getQuickJS>>)['newContext']> | undefined
  const deadline = Date.now() + interruptAfterMs
  try {
    const QuickJS = await getQuickJS()
    runtime = QuickJS.newRuntime()
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(deadline))
    context = runtime.newContext()
    const evaluated = context.evalCode(programFor(request.value))
    if (evaluated.error) {
      const errorHandle = evaluated.error
      const error = context.dump(errorHandle) as { name?: unknown }
      errorHandle.dispose()
      if (Date.now() >= deadline) return failure(request.value.runId, 'timeout', 'Local validation exceeded its technical timeout.')
      return failure(request.value.runId, error.name === 'SyntaxError' ? 'syntax-error' : 'runtime-error', error.name === 'SyntaxError' ? 'Bot source could not be parsed.' : 'Bot execution failed.')
    }
    if (!evaluated.value) return failure(request.value.runId, 'runner-error', 'Runner did not produce a result.')
    const valueHandle = evaluated.value
    const envelope = context.dump(valueHandle) as { promise?: unknown; json?: unknown }
    valueHandle.dispose()
    if (envelope.promise === true || typeof envelope.json !== 'string') return failure(request.value.runId, 'invalid-output', 'Bot must synchronously return a JSON-safe move object.')
    let raw: unknown
    try { raw = JSON.parse(envelope.json) } catch { return failure(request.value.runId, 'invalid-output', 'Bot returned malformed output.') }
    const move = validateBotMove(raw)
    if (!move.ok) return failure(request.value.runId, 'invalid-output', 'Bot returned an invalid move object.')
    if (!isMoveInLegalMoves(move.value, request.value.input.legalMoves)) return failure(request.value.runId, 'move-not-in-legal-moves', 'Bot move is not in the supplied legal moves.')
    return { type: 'js-bot-result', runId: request.value.runId, ok: true, move: move.value }
  } catch {
    return failure(request.value.runId, 'runtime-error', 'Bot execution failed.')
  } finally {
    context?.dispose()
    runtime?.dispose()
  }
}
