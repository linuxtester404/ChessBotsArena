import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TestRoom } from './TestRoom'
import { LOCAL_RUNTIME_FIXTURES } from './runtime-fixture'
import type { RunnerResult } from './runner-bridge'
const bridge = vi.hoisted(() => ({ run: vi.fn(), dispose: vi.fn() }))
const createBridge = vi.hoisted(() => vi.fn(() => bridge))
vi.mock('./runner-bridge', () => ({ createRunnerBridge: createBridge }))
const user = { id: 'id', username: 'owner', botName: 'bot' }
beforeEach(() => {
  vi.clearAllMocks()
  bridge.run.mockImplementation((_source: string, input: typeof LOCAL_RUNTIME_FIXTURES[number]['input']): Promise<RunnerResult> => Promise.resolve({ type: 'python-bot-result', runId: 'run', ok: true, move: input.legalMoves[0]! }))
})
afterEach(cleanup)
function page() { return render(<MemoryRouter><TestRoom user={user} logout={async () => {}} /></MemoryRouter>) }
it('accepts a local Python file and runs fixtures sequentially', async () => {
  page()
  const file = new File(['def choose_move(input):\n    return {"from":"e2","to":"e4"}'], 'bot.py')
  Object.defineProperty(file, 'text', { value: vi.fn().mockResolvedValue('def choose_move(input):\n    return {"from":"e2","to":"e4"}') })
  fireEvent.change(screen.getByLabelText('Select Test Room Bot File'), { target: { files: [file] } })
  await screen.findByText(/Local file checks passed/)
  fireEvent.click(screen.getByRole('button', { name: 'Run Test Suite' }))
  expect(await screen.findByText('3 / 3 local runtime checks passed')).toBeTruthy()
  expect(bridge.run).toHaveBeenCalledTimes(LOCAL_RUNTIME_FIXTURES.length)
  expect(createBridge).toHaveBeenCalledTimes(LOCAL_RUNTIME_FIXTURES.length + 1)
  expect(bridge.run.mock.calls.every((call: unknown[]) => call[2] === 'Python')).toBe(true)
  expect(screen.queryByText(/def choose_move/)).toBeNull()
})
it('rejects unsupported and empty files without running the suite', async () => {
  page()
  const file = new File([''], 'notes.txt')
  fireEvent.change(screen.getByLabelText('Select Test Room Bot File'), { target: { files: [file] } })
  expect(await screen.findByText('Choose exactly one .js or .py file.')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Run Test Suite' }) as HTMLButtonElement).disabled).toBe(true)
})

it('keeps version files local while allowing each version to be replaced or removed', async () => {
  page()
  const a = new File(['export function chooseMove() {}'], 'version-a.js')
  const b = new File(['def choose_move(input): return input.legalMoves[0]'], 'version-b.py')
  Object.defineProperty(a, 'text', { value: vi.fn().mockResolvedValue('export function chooseMove() {}') })
  Object.defineProperty(b, 'text', { value: vi.fn().mockResolvedValue('def choose_move(input): return input.legalMoves[0]') })
  fireEvent.change(screen.getByLabelText('Select Version A Bot File'), { target: { files: [a] } })
  expect(await screen.findByText(/Version A is ready locally/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Select Version B Bot File'), { target: { files: [b] } })
  expect(await screen.findByText(/Version B is ready locally/)).toBeTruthy()
  expect(screen.getByLabelText('Replace Version A Bot File')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove Version B' }))
  expect(screen.getByLabelText('Select Version B Bot File')).toBeTruthy()
  expect(screen.queryByText('export function chooseMove() {}')).toBeNull()
})

it('reports a bounded partial failure without exposing runner details', async () => {
  bridge.run.mockImplementation((_source: string, input: typeof LOCAL_RUNTIME_FIXTURES[number]['input']) => input === LOCAL_RUNTIME_FIXTURES[1]?.input
    ? Promise.resolve({ type: 'js-bot-result', runId: 'run', ok: false, error: { code: 'runtime-error', message: 'PRIVATE traceback' } } as RunnerResult)
    : Promise.resolve({ type: 'js-bot-result', runId: 'run', ok: true, move: input.legalMoves[0]! } as RunnerResult))
  page()
  const file = new File(['export function chooseMove(input) { return input.legalMoves[0] }'], 'bot.js')
  Object.defineProperty(file, 'text', { value: vi.fn().mockResolvedValue('export function chooseMove(input) { return input.legalMoves[0] }') })
  fireEvent.change(screen.getByLabelText('Select Test Room Bot File'), { target: { files: [file] } })
  await screen.findByText(/Local file checks passed/)
  fireEvent.click(screen.getByRole('button', { name: 'Run Test Suite' }))
  expect(await screen.findByText('2 / 3 local runtime checks passed')).toBeTruthy()
  expect(screen.getByText('Your bot stopped with a runtime error.')).toBeTruthy()
  expect(screen.queryByText('PRIVATE traceback')).toBeNull()
})
