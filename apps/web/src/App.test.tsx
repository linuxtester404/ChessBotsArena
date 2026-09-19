import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import appSource from './App.tsx?raw'
import apiSource from './api.ts?raw'

const publicIdentity = { id: 'u1', username: 'KALI', botName: 'PHANTOM' }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function mockFetch(handler: (path: string) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn((input: string | URL | Request) => handler(String(input))))
}

function mockUnauthenticatedApp() {
  mockFetch((path) => {
    if (path.endsWith('/start')) return json({ loginId: 'cba_secret', recoveryKey: 'cbar_secret', expiresAt: '2026-09-19T12:30:00Z' })
    if (path.endsWith('/complete')) return json({ user: publicIdentity })
    if (path.endsWith('/me')) return json({ error: 'unauthenticated' }, 401)
    return new Response(null, { status: 204 })
  })
}

beforeEach(() => {
  window.history.replaceState({}, '', '/')
  mockUnauthenticatedApp()
})

afterEach(() => cleanup())

describe('credentials-first registration', () => {
  it('requires acknowledgement before public identity inputs appear', async () => {
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /create your arena identity/i }))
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

describe('login and authenticated state', () => {
  it('routes to a labelled Login ID form and submits only the Login ID', async () => {
    mockFetch((path) => {
      if (path.endsWith('/me')) return json({ error: 'unauthenticated' }, 401)
      if (path.endsWith('/login')) return json({ user: publicIdentity })
      return new Response(null, { status: 204 })
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /sign in with login id/i }))
    const field = screen.getByLabelText('Login ID') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'cba_private' } })
    fireEvent.click(screen.getByRole('button', { name: /^sign in/i }))

    await screen.findByText('KALI.')
    const loginCall = (fetch as ReturnType<typeof vi.fn>).mock.calls.find(([path]) => path === '/auth/login')
    expect(loginCall).toBeTruthy()
    const request = loginCall?.[1] as RequestInit
    expect(request).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(JSON.parse(request.body as string)).toStrictEqual({ loginId: 'cba_private' })
    expect(window.location.pathname).toBe('/')
    expect(screen.queryByLabelText('Login ID')).toBeNull()
    expect(screen.getByText('PHANTOM')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Logout' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /create your arena identity/i })).toBeNull()
    expect(screen.queryByRole('link', { name: /sign in with login id/i })).toBeNull()
  })

  it('keeps the form usable and shows a generic error after a rejected login', async () => {
    mockFetch((path) => path.endsWith('/me')
      ? json({ error: 'unauthenticated' }, 401)
      : json({ error: 'authentication_failed' }, 401))
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /sign in with login id/i }))
    const field = screen.getByLabelText('Login ID') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'cba_private' } })
    fireEvent.click(screen.getByRole('button', { name: /^sign in/i }))

    const error = await screen.findByRole('alert')
    expect(error.textContent).toContain('Sign-in failed. Check your Login ID and try again.')
    expect(error.textContent).not.toContain('cba_private')
    expect(field.value).toBe('cba_private')
    expect((screen.getByRole('button', { name: /^sign in/i }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Logout' })).toBeNull()
  })

  it('shows a generic retry-later message for a rate-limited login', async () => {
    mockFetch((path) => path.endsWith('/me')
      ? json({ error: 'unauthenticated' }, 401)
      : json({ error: 'too_many_attempts' }, 429))
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /sign in with login id/i }))
    fireEvent.change(screen.getByLabelText('Login ID'), { target: { value: 'cba_private' } })
    fireEvent.click(screen.getByRole('button', { name: /^sign in/i }))

    const error = await screen.findByRole('alert')
    expect(error.textContent).toContain('Too many attempts. Please try again later.')
    expect(error.textContent).not.toContain('too_many_attempts')
  })

  it('disables the accessible submit control while sign-in is pending', async () => {
    let resolveLogin: (response: Response) => void = () => {}
    mockFetch((path) => {
      if (path.endsWith('/me')) return json({ error: 'unauthenticated' }, 401)
      if (path.endsWith('/login')) return new Promise<Response>((resolve) => { resolveLogin = resolve })
      return new Response(null, { status: 204 })
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /sign in with login id/i }))
    fireEvent.change(screen.getByLabelText('Login ID'), { target: { value: 'cba_private' } })
    fireEvent.click(screen.getByRole('button', { name: /^sign in/i }))

    expect((screen.getByRole('button', { name: /signing in/i }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getAllByText('Signing in…').length).toBeGreaterThan(0)

    resolveLogin(json({ user: publicIdentity }))
    expect(await screen.findByText('KALI.')).toBeTruthy()
  })

  it('shows a neutral checking state before session bootstrap resolves', () => {
    mockFetch(() => new Promise<Response>(() => {}))
    render(<App />)

    expect(screen.getByText(/checking your session/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Logout' })).toBeNull()
    expect(screen.queryByRole('link', { name: /create your arena identity/i })).toBeNull()
    expect(screen.queryByRole('link', { name: /sign in with login id/i })).toBeNull()
  })

  it('bootstraps only public identity and shows authenticated controls', async () => {
    mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : new Response(null, { status: 204 }))
    render(<App />)

    expect(screen.getByText(/checking your session/i)).toBeTruthy()
    expect(await screen.findByText('KALI.')).toBeTruthy()
    expect(screen.getByText('PHANTOM')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Logout' })).toBeTruthy()
  })

  it('treats an unauthenticated bootstrap as a normal signed-out landing state', async () => {
    render(<App />)

    expect(await screen.findByRole('link', { name: /create your arena identity/i })).toBeTruthy()
    expect(screen.getByRole('link', { name: /sign in with login id/i })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('logs out through the API and clears the public identity', async () => {
    mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : json({ ok: true }))
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Logout' }))
    expect(await screen.findByRole('link', { name: /create your arena identity/i })).toBeTruthy()
    expect(screen.getByRole('link', { name: /sign in with login id/i })).toBeTruthy()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/auth/logout', expect.objectContaining({ method: 'POST', credentials: 'include' })))
  })

  it('does not persist or expose authentication secrets in frontend source', () => {
    const frontendSource = `${appSource}\n${apiSource}`

    expect(frontendSource).not.toMatch(/\b(localStorage|sessionStorage|indexedDB)\b/i)
    expect(frontendSource).not.toMatch(/console\.(log|info|warn|error)/)
    expect(frontendSource).not.toMatch(/URLSearchParams|location\.(search|hash)/)
    expect(frontendSource).not.toMatch(/function\s+(Recovery|Dashboard)\b/)
    expect(apiSource).toContain("export type PublicIdentity = { id: string; username: string; botName: string }")
  })
})
