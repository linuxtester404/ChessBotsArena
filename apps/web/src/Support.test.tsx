import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { Support } from './Support'

describe('support page', () => {
  it('does not invent provider accounts or offer competitive advantages', () => {
    render(<MemoryRouter><Support /></MemoryRouter>)
    expect(screen.getByText('External support providers are not configured.')).toBeTruthy()
    expect(screen.getByText(/Donations do not affect ratings, matchmaking, tournament entry, or bot execution/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: /support with/i })).toBeNull()
  })
})
