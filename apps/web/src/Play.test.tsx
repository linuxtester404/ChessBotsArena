import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { Play } from './Play'

class FakeWebSocket {
  static OPEN = 1; readyState = 1; onopen?: () => void; onclose?: () => void; onerror?: () => void; onmessage?: (event: MessageEvent) => void; sent: string[] = []
  constructor() { queueMicrotask(() => this.onopen?.()) }
  send(value: string) { this.sent.push(value) }
  close() { this.readyState = 3; this.onclose?.() }
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('presents pool-specific ranked queues and direct public challenges', async () => {
  const socket = new FakeWebSocket(); const MockWebSocket = Object.assign(vi.fn(() => socket), { OPEN: 1 }); vi.stubGlobal('WebSocket', MockWebSocket); vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 })))
  render(<MemoryRouter><Play user={{ id: 'u1', username: 'one', botName: 'bot-one' }} busy={false} logout={vi.fn()} /></MemoryRouter>)
  expect(screen.getByRole('heading', { name: 'Choose an opponent.' })).toBeTruthy()
  expect(screen.getByText(/separate Blitz, Rapid, and Long ratings/i)).toBeTruthy()
  await screen.findByText('Ready to find an opponent.')
  fireEvent.click(screen.getByRole('radio', { name: /Ranked/ }))
  fireEvent.change(screen.getByLabelText('Ranked time control'), { target: { value: 'rapid' } })
  fireEvent.click(screen.getByRole('button', { name: 'Find ranked match' }))
  expect(socket.sent.map(value => JSON.parse(value))).toContainEqual({ type: 'join-matchmaking', mode: 'ranked', ratingPool: 'rapid' })
})

it('reconnects matchmaking after a temporary connection loss', async () => {
  vi.useFakeTimers()
  const sockets: FakeWebSocket[] = []
  const MockWebSocket = Object.assign(vi.fn(() => { const socket = new FakeWebSocket(); sockets.push(socket); return socket }), { OPEN: 1 })
  vi.stubGlobal('WebSocket', MockWebSocket)
  render(<MemoryRouter><Play user={{ id: 'u1', username: 'one', botName: 'bot-one' }} busy={false} logout={vi.fn()} /></MemoryRouter>)
  await Promise.resolve()
  expect(sockets).toHaveLength(1)
  act(() => sockets[0]!.close())
  expect(screen.getByText('Connection paused. Reconnecting…')).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(sockets).toHaveLength(2)
})
