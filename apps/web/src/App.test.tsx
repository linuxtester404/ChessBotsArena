import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

beforeEach(() => {
  window.history.pushState({}, '', '/')
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const path = String(input)
    if (path.endsWith('/start')) return new Response(JSON.stringify({ loginId: 'cba_secret', recoveryKey: 'cbar_secret', expiresAt: '2026-09-19T12:30:00Z' }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (path.endsWith('/complete')) return new Response(JSON.stringify({ user: { id: 'u1', username: 'KALI', botName: 'PHANTOM' } }), { status: 200, headers: { 'content-type': 'application/json' } })
    return new Response(null, { status: 204 })
  }))
})

describe('credentials-first registration', () => {
  it('requires acknowledgement before public identity inputs appear', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('link', { name: /create your arena identity/i }))
    fireEvent.click(screen.getByRole('button', { name: /generate my credentials/i }))
    expect(await screen.findByText('LOGIN ID')).toBeTruthy()
    expect(screen.getByText('RECOVERY KEY')).toBeTruthy()
    const proceed = screen.getByRole('button', { name: /I saved them/i })
    expect((proceed as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(proceed)
    expect(await screen.findByLabelText('Public username')).toBeTruthy()
    expect(fetch).toHaveBeenCalledWith('/auth/register/acknowledge', expect.objectContaining({ credentials: 'include' }))
  })
})
