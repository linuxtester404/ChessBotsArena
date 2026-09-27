import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'
import { Stream } from './Stream'
import type { PublicMatchState } from '@chessbots-arena/protocol'

const state: PublicMatchState = { matchId: 'match-1', whiteId: 'u1', blackId: 'u2', mode: 'ranked', ratingPool: 'blitz', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', sideToMove: 'white', moveNumber: 1, clocks: { white: 300000, black: 300000 }, status: 'active', result: null, reason: null, sequence: 2, history: [], connections: { white: true, black: true }, createdAt: '2026-09-20T00:00:00.000Z', startedAt: '2026-09-20T00:00:00.000Z', completedAt: null }
class FakeSocket {
  static OPEN = 1
  readyState = 1
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  sent: string[] = []
  constructor() { queueMicrotask(() => this.onopen?.()) }
  send(value: string) { this.sent.push(value) }
  close() { this.readyState = 3; this.onclose?.() }
  message(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) } as MessageEvent) }
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const response = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })

describe('read-only streamer view', () => {
  it('renders public bot details, authoritative clocks, layout controls, and no move actions', async () => {
    const socket = new FakeSocket()
    vi.stubGlobal('WebSocket', vi.fn(() => socket))
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/tournaments')) return response({ items: [] })
      if (url.endsWith('/bots/u1')) return response({ userId: 'u1', botName: 'Alpha', username: 'owner-one', ratings: [{ pool: 'blitz', established: true, rating: 1350, rank: 'Gold', matches: 8, wins: 4, draws: 1, losses: 3 }], career: { matches: 8, wins: 4, draws: 1, losses: 3 }, season: null, recentMatches: [] })
      return response({ userId: 'u2', botName: 'Beta', username: 'owner-two', ratings: [], career: { matches: 0, wins: 0, draws: 0, losses: 0 }, season: null, recentMatches: [] })
    }))
    render(<MemoryRouter initialEntries={['/stream/match-1']}><Routes><Route path="/stream/:matchId" element={<Stream />} /></Routes></MemoryRouter>)
    socket.message({ type: 'spectator-state', state })
    expect(await screen.findByRole('img', { name: /read-only public stream board/i })).toBeTruthy()
    expect(await screen.findByText('Alpha')).toBeTruthy()
    expect(screen.getByText('owner-one')).toBeTruthy()
    expect(screen.getByText(/1350 · Gold/)).toBeTruthy()
    expect(screen.getAllByText('5:00')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Board only' }))
    expect(screen.getByRole('heading', { name: 'ChessBots Arena stream board' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /move|ready|join/i })).toBeNull()
    expect(socket.sent).toHaveLength(0)
  })

  it('loads completed public ranked state after the live spectator socket closes', async () => {
    const socket = new FakeSocket()
    vi.stubGlobal('WebSocket', vi.fn(() => socket))
    const completed = {
      id: 'match-2', white: { userId: 'u1', username: 'owner-one', botName: 'Alpha' },
      black: { userId: 'u2', username: 'owner-two', botName: 'Beta' }, mode: 'ranked', ratingPool: 'blitz',
      result: 'white', reason: 'checkmate', completedAt: '2026-09-27T00:00:00Z', createdAt: '2026-09-27T00:00:00Z', startedAt: '2026-09-27T00:00:00Z',
      initialFen: state.fen, fen: state.fen, clocks: { white: 200000, black: 180000 }, history: [],
      rating: { white: { before: 1200, after: 1216, delta: 16 }, black: { before: 1200, after: 1184, delta: -16 } }, viewerResult: null,
    }
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/matches/match-2')) return response(completed)
      if (url.includes('/tournaments')) return response({ items: [] })
      return response({ userId: url.endsWith('/bots/u1') ? 'u1' : 'u2', botName: url.endsWith('/bots/u1') ? 'Alpha' : 'Beta', username: 'owner', ratings: [], career: { matches: 0, wins: 0, draws: 0, losses: 0 }, season: null, recentMatches: [] })
    }))
    render(<MemoryRouter initialEntries={['/stream/match-2']}><Routes><Route path="/stream/:matchId" element={<Stream />} /></Routes></MemoryRouter>)
    socket.onerror?.()
    expect(await screen.findByText(/COMPLETED · Move 1 · white to move/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /move|ready|join/i })).toBeNull()
    expect(screen.getByRole('link', { name: /ChessBots Arena/i })).toBeTruthy()
  })
})
