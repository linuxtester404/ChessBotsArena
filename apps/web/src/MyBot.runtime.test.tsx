import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MyBot } from './MyBot'
import { LOCAL_RUNTIME_FIXTURE } from './runtime-fixture'
import type { RunnerResult } from './runner-bridge'
const bridge = vi.hoisted(() => ({ run: vi.fn(), dispose: vi.fn() }))
vi.mock('./runner-bridge', () => ({ createRunnerBridge: () => bridge }))
const source = 'export function chooseMove(input) { return input.legalMoves[0] } // PRIVATE'
const success: RunnerResult = { type: 'js-bot-result', runId: 'test', ok: true, move: { from: 'e2', to: 'e4' } }
beforeEach(() => { vi.clearAllMocks(); bridge.run.mockResolvedValue(success) })
afterEach(cleanup)
function page() { return render(<MemoryRouter><MyBot user={{ id: 'id', username: 'name', botName: 'bot' }} logout={async () => {}} /></MemoryRouter>) }
async function select(name = 'bot.js') {
  const file = new File([source], name)
  Object.defineProperty(file, 'text', { value: vi.fn().mockResolvedValue(source) })
  fireEvent.change(screen.getByLabelText('Select Bot File'), { target: { files: [file] } })
  await screen.findByText('Local file checks passed.')
}
async function run() { fireEvent.click(screen.getByRole('button', { name: 'Run Runtime Validation' })); await screen.findByText(/Runtime validation passed/) }
it('requires explicit action, disables duplicate runs, and displays a bounded success', async () => {
  let finish!: (result: RunnerResult) => void
  bridge.run.mockImplementation(() => new Promise<RunnerResult>((resolve) => { finish = resolve }))
  page(); await select()
  expect(bridge.run).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Run Runtime Validation' }))
  const running = await screen.findByRole('button', { name: 'Running…' }) as HTMLButtonElement
  expect(running.disabled).toBe(true)
  fireEvent.click(running)
  expect(bridge.run).toHaveBeenCalledTimes(1)
  expect(bridge.run).toHaveBeenCalledWith(source, LOCAL_RUNTIME_FIXTURE)
  await act(async () => finish(success))
  expect(screen.getByText(/Returned move: e2 → e4/)).toBeTruthy()
  expect(screen.getByText(/does not yet make the bot competition-ready/)).toBeTruthy()
  expect(screen.queryByText(source)).toBeNull()
})
it('runs Python through the isolated runtime after an explicit click', async () => {
  page(); await select('bot.py')
  expect(screen.getByText('Runtime validation is available locally.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Run Runtime Validation' }))
  expect(await screen.findByText(/Runtime validation passed/)).toBeTruthy()
  expect(bridge.run).toHaveBeenCalledWith(source, LOCAL_RUNTIME_FIXTURE, 'Python')
})
it.each([
  ['syntax-error', 'Your bot contains a syntax error.'],
  ['missing-entrypoint', 'Your bot is missing its required entrypoint.'],
  ['runtime-error', 'Your bot stopped with a runtime error.'],
  ['timeout', 'Your bot exceeded the local validation time limit.'],
  ['invalid-output', 'Your bot returned an invalid move format.'],
  ['move-not-in-legal-moves', 'Your bot returned a move that was not allowed by the validation position.'],
  ['runtime-unavailable', 'The local runtime could not be initialized.'],
  ['runner-error', 'Runtime validation could not be completed.'],
])('maps %s without rendering raw errors', async (code, text) => {
  bridge.run.mockResolvedValue({ type: 'js-bot-result', runId: 'test', ok: false, error: { code, message: 'PRIVATE stack C:/private/bot.js' } })
  page(); await select(); fireEvent.click(screen.getByRole('button', { name: 'Run Runtime Validation' }))
  expect(await screen.findByText(text)).toBeTruthy()
  expect(document.body.textContent).not.toContain('PRIVATE')
})
it.each(['remove', 'replace', 'other.js', 'other.py'])('clears success on %s', async (change) => {
  page(); await select(); await run()
  if (change === 'remove') fireEvent.click(screen.getByRole('button', { name: 'Remove file' }))
  else if (change === 'replace') fireEvent.click(screen.getByRole('button', { name: 'Replace file' }))
  else await select(change)
  expect(screen.queryByText(/Runtime validation passed/)).toBeNull()
})
it('ignores late results after file changes', async () => {
  let finish!: (result: RunnerResult) => void
  bridge.run.mockImplementation(() => new Promise<RunnerResult>((resolve) => { finish = resolve }))
  page(); await select(); fireEvent.click(screen.getByRole('button', { name: 'Run Runtime Validation' }))
  await screen.findByRole('button', { name: 'Running…' })
  await select('other.py')
  await act(async () => finish(success))
  expect(screen.queryByText(/Runtime validation passed/)).toBeNull()
  expect(screen.getByText('Runtime validation is available locally.')).toBeTruthy()
})
it('disposes the bridge on unmount and ignores a late runtime result', async () => {
  let finish!: (result: RunnerResult) => void
  bridge.run.mockImplementation(() => new Promise<RunnerResult>((resolve) => { finish = resolve }))
  const view = page()
  await select()
  fireEvent.click(screen.getByRole('button', { name: 'Run Runtime Validation' }))
  await screen.findByRole('button', { name: 'Running…' })
  view.unmount()
  await act(async () => finish(success))
  expect(bridge.dispose).toHaveBeenCalled()
  expect(bridge.run).toHaveBeenCalledTimes(1)
})
