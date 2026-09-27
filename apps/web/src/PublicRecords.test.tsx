import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Matches } from './Matches'
import { PublicBot } from './PublicBot'
import { PublicMatch } from './PublicMatch'
import { Leaderboards } from './Leaderboards'
import { boardFromFen } from './ChessBoard'

const user = { id: 'u1', username: 'one', botName: 'Bot One' }
const match = { id: '11111111-1111-4111-8111-111111111111', white: { userId: 'u1', username: 'one', botName: 'Bot One' }, black: { userId: 'u2', username: 'two', botName: 'Bot Two' }, mode: 'ranked', ratingPool: 'blitz', result: 'draw', reason: 'stalemate', completedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', startedAt: '2026-01-01T00:00:00.000Z', initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', clocks: { white: 100, black: 100 }, history: [], rating: { white: null, black: null }, viewerResult: 'draw' }
function response(value: unknown) { return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } }) }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('public competitive records', () => {
  it('loads authenticated history with filters and links to a replay', async () => {
    const fetch = vi.fn(async () => response({ items: [match], nextCursor: null })); vi.stubGlobal('fetch', fetch)
    render(<MemoryRouter><Matches user={user} logout={vi.fn()} /></MemoryRouter>)
    expect(await screen.findByText('Bot Two')).toBeTruthy(); fireEvent.change(screen.getByLabelText('Pool'), { target: { value: 'rapid' } }); await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2)); expect(screen.getByRole('link', { name: 'View replay' }).getAttribute('href')).toContain(match.id)
  })

  it('renders public profile ratings and keeps recent history read-only', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ userId: 'u1', botName: 'Bot One', username: 'one', ratings: [{ pool: 'blitz', established: true, rating: 1400, rank: 'Gold', matches: 4, wins: 2, draws: 1, losses: 1 }, { pool: 'rapid', established: false, rating: null, rank: null, matches: 0, wins: 0, draws: 0, losses: 0 }, { pool: 'long', established: false, rating: null, rank: null, matches: 0, wins: 0, draws: 0, losses: 0 }], career: { matches: 4, wins: 2, draws: 1, losses: 1 }, season: null, recentMatches: [match] })))
    render(<MemoryRouter initialEntries={['/bots/u1']}><Routes><Route path="/bots/:botId" element={<PublicBot />} /></Routes></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'Bot One' })).toBeTruthy(); expect(screen.getByText('Gold')).toBeTruthy(); expect(screen.getByRole('link', { name: /bot one vs bot two/i })).toBeTruthy()
  })

  it('provides deterministic replay controls and accessible board status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(match)))
    render(<MemoryRouter initialEntries={[`/matches/${match.id}`]}><Routes><Route path="/matches/:matchId" element={<PublicMatch />} /></Routes></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: /bot one vs bot two/i })).toBeTruthy(); expect(screen.getByRole('img', { name: /replay position after 0 moves/i })).toBeTruthy(); expect(screen.getByRole('status').textContent).toContain('Move 0 of 0'); expect((screen.getByRole('button', { name: 'First move' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('switches public rating pools on the leaderboard', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ pool: 'blitz', items: [{ position: 1, userId: 'u1', botName: 'Bot One', username: 'one', rating: 1400, rank: 'Gold', matches: 4, wins: 2, draws: 1, losses: 1 }], nextCursor: null })))
    render(<MemoryRouter><Leaderboards /></MemoryRouter>); expect(await screen.findByRole('link', { name: 'Bot One' })).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: 'rapid' })); expect((screen.getByRole('button', { name: 'rapid' }) as HTMLButtonElement).getAttribute('aria-pressed')).toBe('true')
  })

  it('loads bounded leaderboard pages without replacing earlier rows', async () => {
    const fetch = vi.fn(async (input: string | URL | Request) => response(String(input).includes('cursor=next')
      ? { pool: 'blitz', items: [{ position: 2, userId: 'u2', botName: 'Bot Two', username: 'two', rating: 1300, rank: 'Silver', matches: 3, wins: 1, draws: 1, losses: 1 }], nextCursor: null }
      : { pool: 'blitz', items: [{ position: 1, userId: 'u1', botName: 'Bot One', username: 'one', rating: 1400, rank: 'Gold', matches: 4, wins: 2, draws: 1, losses: 1 }], nextCursor: 'next' }))
    vi.stubGlobal('fetch', fetch)
    render(<MemoryRouter><Leaderboards /></MemoryRouter>)
    await screen.findByRole('link', { name: 'Bot One' })
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('link', { name: 'Bot Two' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Bot One' })).toBeTruthy()
  })

  it('rejects malformed FEN instead of rendering a partial board', () => {
    expect(boardFromFen('8/8/8')).toBeNull()
    expect(boardFromFen(match.initialFen)?.flat()).toHaveLength(64)
  })
})
