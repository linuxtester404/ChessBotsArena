import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CompetitiveProfile } from './CompetitiveProfile'
import { competitiveApi, type CompetitiveProfile as Profile } from './api'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const record = { matches: 0, wins: 0, draws: 0, losses: 0 }

it('shows all three unestablished pools and honest empty season/career', async () => {
  vi.spyOn(competitiveApi, 'profile').mockResolvedValue({ pools: ['blitz', 'rapid', 'long'].map(pool => ({ pool, established: false, rating: null, rank: null, record, lastRatedAt: null })) as Profile['pools'], season: null, career: record })
  render(<CompetitiveProfile />)
  expect(await screen.findAllByText('Not established')).toHaveLength(6)
  expect(screen.getByRole('heading', { name: 'No active season' })).toBeTruthy()
  expect(screen.getByText('0 wins, 0 draws, 0 losses')).toBeTruthy()
})

it('renders only server-provided ratings, ranks, and current season record', async () => {
  vi.spyOn(competitiveApi, 'profile').mockResolvedValue({ pools: [
    { pool: 'blitz', established: true, rating: 1468, rank: 'Gold', record: { matches: 1, wins: 1, draws: 0, losses: 0 }, lastRatedAt: null },
    { pool: 'rapid', established: false, rating: null, rank: null, record, lastRatedAt: null },
    { pool: 'long', established: false, rating: null, rank: null, record, lastRatedAt: null },
  ], season: { id: 's1', name: 'Autumn Season With A Long Name', startsAt: '2026-09-01', endsAt: '2026-12-01', record: { matches: 1, wins: 1, draws: 0, losses: 0 } }, career: { matches: 1, wins: 1, draws: 0, losses: 0 } })
  render(<CompetitiveProfile />)
  expect(await screen.findByText('1468')).toBeTruthy()
  expect(screen.getByText('Gold')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Autumn Season With A Long Name' })).toBeTruthy()
  expect(screen.getByText('Ranked record: 1 win, 0 draws, 0 losses.')).toBeTruthy()
})
