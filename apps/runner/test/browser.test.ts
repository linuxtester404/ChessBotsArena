import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const controller = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../src/host-controller.js', () => ({ LocalJsBotRunner: class { run = controller.run } }))
let handler: (event: { origin: string; source: unknown; data: unknown }) => Promise<void>
const parent = { postMessage: vi.fn() }
const appOrigin = 'https://app.example.test'
const request = { type: 'run-js-bot', runId: 'opaque', source: 'export function chooseMove() {}', input: { fen: 'position', color: 'white', legalMoves: [], moveNumber: 1, timeRemainingMs: 1, opponentTimeRemainingMs: 1, seed: 'seed' } }
beforeEach(async () => {
  vi.clearAllMocks(); vi.resetModules(); vi.stubEnv('VITE_APP_ORIGIN', appOrigin)
  vi.stubGlobal('window', { parent, addEventListener: (_: string, fn: typeof handler) => { handler = fn } })
  controller.run.mockResolvedValue({ type: 'js-bot-result', runId: 'opaque', ok: false, error: { code: 'runtime-error', message: 'Bot execution failed.' } })
  await import('../src/browser')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
it('announces readiness only to the configured parent origin', () => {
  expect(parent.postMessage).toHaveBeenCalledWith({ type: 'runner-ready' }, appOrigin)
})
it.each(['origin','window'])('ignores wrong parent %s', async (kind) => {
  await handler({ origin: kind === 'origin' ? 'https://evil.test' : appOrigin, source: kind === 'window' ? {} : parent, data: request })
  expect(controller.run).not.toHaveBeenCalled()
  expect(parent.postMessage).toHaveBeenCalledTimes(1)
})
it.each([null, {}, { ...request, userId: 'not-allowed' }, { ...request, source: 1 }])('rejects malformed parent request %# before execution', async (data) => {
  await handler({ origin: appOrigin, source: parent, data })
  expect(controller.run).not.toHaveBeenCalled()
})
it('forwards only the validated request and result at an exact origin', async () => {
  await handler({ origin: appOrigin, source: parent, data: request })
  expect(controller.run).toHaveBeenCalledWith(request)
  expect(parent.postMessage.mock.calls.at(-1)?.[1]).toBe(appOrigin)
  expect(parent.postMessage.mock.calls.some((call) => call[1] === '*')).toBe(false)
})
it('contains a controller rejection within the browser bridge', async () => {
  controller.run.mockRejectedValue(new Error('PRIVATE host path'))
  await expect(handler({ origin: appOrigin, source: parent, data: request })).resolves.toBeUndefined()
  expect(parent.postMessage.mock.calls.at(-1)?.[0]).toMatchObject({ ok: false, error: { code: 'runner-error' } })
  expect(JSON.stringify(parent.postMessage.mock.calls)).not.toContain('PRIVATE')
})
