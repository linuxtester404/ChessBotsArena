import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'
import { StrictMode } from 'react'
import type { PublicMatchState } from '@chessbots-arena/protocol'
import { Match } from './Match'
import { Spectate } from './Spectate'
import { TournamentDetail } from './Tournaments'

const state: PublicMatchState = { matchId: 'match-1', whiteId: 'u1', blackId: 'u2', mode: 'ranked', ratingPool: 'blitz', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', sideToMove: 'white', moveNumber: 1, clocks: { white: 300000, black: 300000 }, status: 'active', result: null, reason: null, sequence: 2, history: [], connections: { white: true, black: true }, createdAt: '2026-09-20T00:00:00.000Z', startedAt: '2026-09-20T00:00:00.000Z', completedAt: null }
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

class FakeWebSocket {
  static OPEN = 1
  readyState = 1
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  sent: string[] = []
  messageListeners = new Set<(event: MessageEvent) => void>()
  constructor() { queueMicrotask(() => this.onopen?.()) }
  send(value: string) { this.sent.push(value) }
  addEventListener(type: string, listener: EventListener) { if (type === 'message') this.messageListeners.add(listener as (event: MessageEvent) => void) }
  removeEventListener(type: string, listener: EventListener) { if (type === 'message') this.messageListeners.delete(listener as (event: MessageEvent) => void) }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.() }
  message(value: unknown) { const event = { data: JSON.stringify(value) } as MessageEvent; this.onmessage?.(event); this.messageListeners.forEach((listener) => listener(event)) }
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('board-first arena views', () => {
  it('renders authoritative live match state with clocks and side to move', async () => {
    const socket = new FakeWebSocket()
    vi.stubGlobal('WebSocket', Object.assign(vi.fn(() => socket), { OPEN: 1 }))
    vi.stubGlobal('fetch', vi.fn(async () => response({ userId: 'u2', botName: 'Rival', username: 'rival', ratings: [], career: { matches: 0, wins: 0, draws: 0, losses: 0 }, season: null, recentMatches: [] })))
    render(<StrictMode><MemoryRouter initialEntries={['/match/match-1']}><Routes><Route path="/match/:matchId" element={<Match user={{ id: 'u1', username: 'one', botName: 'Alpha' }} logout={vi.fn()} />} /></Routes></MemoryRouter></StrictMode>)
    fireEvent.change(screen.getByLabelText('Bot file'), { target: { files: [new File(['export function move() {}'], 'bot.js')] } })
    fireEvent.click(screen.getByRole('button', { name: 'Join match' }))
    socket.onopen?.()
    await screen.findByText(/waiting for authoritative match state/i)
    socket.message({ type: 'match-state', state })
    expect(await screen.findByRole('img', { name: /live position, white to move/i })).toBeTruthy()
    expect(screen.getAllByText('5:00')).toHaveLength(2)
    expect(screen.getByText('White')).toBeTruthy()
  })

  it('renders a strict read-only spectator board with labelled reactions', async () => {
    const socket = new FakeWebSocket()
    vi.stubGlobal('WebSocket', vi.fn(() => socket))
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const path = String(input)
      if (path.includes('/prediction')) return response({ matchId: 'match-1', prediction: null, locked: false, outcome: null })
      if (path.endsWith('/bots/u1')) return response({ userId: 'u1', botName: 'Alpha', username: 'one', ratings: [], career: { matches: 0, wins: 0, draws: 0, losses: 0 }, season: null, recentMatches: [] })
      return response({ userId: 'u2', botName: 'Rival', username: 'two', ratings: [], career: { matches: 0, wins: 0, draws: 0, losses: 0 }, season: null, recentMatches: [] })
    }))
    render(<MemoryRouter initialEntries={['/spectate/match-1']}><Routes><Route path="/spectate/:matchId" element={<Spectate />} /></Routes></MemoryRouter>)
    socket.message({ type: 'spectator-state', state })
    expect(await screen.findByRole('img', { name: /live spectator position, white to move/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'React with applause' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /submit move/i })).toBeNull()
  })
})

it('shows tournament bot names and honest pre-round empty states', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => response({ id: 'event-1', name: 'Arena Cup', description: '', status: 'registration', format: 'swiss-knockout', ratingPool: 'blitz', maxParticipants: 16, swissRounds: 3, knockoutSize: 4, participants: [{ userId: 'u1', username: 'one', botName: 'Alpha', declaredVersion: '', sourceFingerprint: '', registeredAt: '2026-09-20T00:00:00.000Z' }], standings: [], rounds: [] })))
  render(<MemoryRouter initialEntries={['/tournaments/event-1']}><Routes><Route path="/tournaments/:tournamentId" element={<TournamentDetail authenticated={false} />} /></Routes></MemoryRouter>)
  expect(await screen.findByRole('heading', { name: 'Arena Cup' })).toBeTruthy()
  expect(screen.getByText('No standings are available before play begins.')).toBeTruthy()
  expect(screen.getByText('Pairings will appear when the event begins.')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Sign in to enter' }).getAttribute('href')).toBe('/login')
})
