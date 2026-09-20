import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LOCAL_RUNTIME_FIXTURE as input } from './runtime-fixture'

const origin = 'https://runner.example.test'
let bridge: ReturnType<typeof import('./runner-bridge')['createRunnerBridge']>
let frame: HTMLIFrameElement
let post: ReturnType<typeof vi.spyOn>
beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubEnv('VITE_RUNNER_ORIGIN', origin)
  vi.resetModules()
  bridge = (await import('./runner-bridge')).createRunnerBridge()
  frame = document.querySelector('iframe')!
  post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
})
afterEach(() => { bridge.dispose(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })
function message(data: unknown, from = origin, source: MessageEventSource | null = frame.contentWindow) {
  window.dispatchEvent(new MessageEvent('message', { data, origin: from, source }))
}
function ready() { message({ type: 'runner-ready' }) }
function result(runId: string) { return { type: 'js-bot-result', runId, ok: true, move: { from: 'e2', to: 'e4' } } }

it('preserves a real separate origin in its sandbox for exact-origin messaging', () => {
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin')
  expect(frame.src).toBe(`${origin}/`)
})
it('withholds source until readiness and bounds readiness failure', async () => {
  const pending = bridge.run('private source', input)
  expect(post).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(await pending).toMatchObject({ ok: false, error: { code: 'runner-error' } })
})
it('uses exact origin and fresh opaque correlation IDs after readiness', async () => {
  ready()
  const first = bridge.run('private source', input)
  const request = post.mock.calls[0]![0] as { type: string; runId: string; source: string; input: unknown }
  expect(post.mock.calls[0]![1]).toBe(origin)
  expect(request.runId).toMatch(/^[a-f0-9]{32}$/)
  expect(Object.keys(request).sort()).toEqual(['input','runId','source','type'])
  message(result(request.runId))
  expect(await first).toMatchObject({ ok: true })
  const next = bridge.run('private source', input)
  const nextRequest = post.mock.calls[1]![0] as { runId: string }
  expect(nextRequest.runId).not.toBe(request.runId)
  bridge.dispose()
  expect(await next).toMatchObject({ ok: false })
  expect(vi.getTimerCount()).toBe(0)
})
it.each(['origin', 'window', 'runId', 'null', 'move', 'extra', 'error'])('rejects %s response defects and still accepts a valid response', async (defect) => {
  ready()
  const pending = bridge.run('private source', input)
  const runId = (post.mock.calls[0]![0] as { runId: string }).runId
  const resolved = vi.fn(); void pending.then(resolved)
  if (defect === 'origin') message(result(runId), 'https://other.example.test')
  else if (defect === 'window') message(result(runId), origin, window)
  else if (defect === 'runId') message(result('old-run'))
  else if (defect === 'null') message(null)
  else if (defect === 'move') message({ ...result(runId), move: {} })
  else if (defect === 'extra') message({ ...result(runId), commands: [] })
  else message({ type: 'js-bot-result', runId, ok: false, error: null })
  await Promise.resolve()
  expect(resolved).not.toHaveBeenCalled()
  message(result(runId))
  expect(await pending).toMatchObject({ ok: true })
})
it('ignores readiness from a wrong origin or window', async () => {
  message({ type: 'runner-ready' }, 'https://other.example.test')
  message({ type: 'runner-ready' }, origin, window)
  const pending = bridge.run('private source', input)
  expect(post).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(await pending).toMatchObject({ ok: false })
})
it('bounds execution and removes listeners and timers on disposal', async () => {
  ready()
  const remove = vi.spyOn(window, 'removeEventListener')
  const pending = bridge.run('private source', input)
  await vi.runAllTimersAsync()
  expect(await pending).toMatchObject({ ok: false })
  bridge.dispose()
  expect(remove).toHaveBeenCalled()
  expect(document.querySelector('iframe')).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})
