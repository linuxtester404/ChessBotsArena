import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import appSource from './App.tsx?raw'
import apiSource from './api.ts?raw'
import myBotSource from './MyBot.tsx?raw'

const publicIdentity = { id: 'u1', username: 'KALI', botName: 'PHANTOM' }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function mockFetch(handler: (path: string) => Response | Promise<Response>, autoRivalryResponse?: Response) {
  vi.stubGlobal('fetch', vi.fn((input: string | URL | Request) => {
    if (String(input) === '/competitive/me') return json({ pools: ['blitz', 'rapid', 'long'].map(pool => ({ pool, established: false, rating: null, rank: null, record: { matches: 0, wins: 0, draws: 0, losses: 0 }, lastRatedAt: null })), season: null, career: { matches: 0, wins: 0, draws: 0, losses: 0 } })
    if (String(input) === '/auto-rivalry/me') return autoRivalryResponse ?? json({ since: '2026-09-27T00:00:00.000Z', games: 0, wins: 0, draws: 0, losses: 0, ratingMovement: 0, settlementsPending: 0, recent: [] })
    if (String(input) === '/streaming/status') return json({ providers: ['twitch', 'kick'].map((provider) => ({ provider, configured: false, connected: false, displayName: null, connectedAt: null })) })
    return handler(String(input))
  }))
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

  it('explains when browser cookie restrictions block continuation', async () => {
    mockFetch((path) => {
      if (path.endsWith('/start')) return json({ loginId: 'cba_secret', recoveryKey: 'cbar_secret', expiresAt: '2026-09-19T12:30:00Z' })
      if (path.endsWith('/acknowledge')) return json({ error: 'registration_unavailable' }, 500)
      return new Response(null, { status: 204 })
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /create your arena identity/i }))
    fireEvent.click(screen.getByRole('button', { name: /generate my credentials/i }))
    await screen.findByText('LOGIN ID')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /I saved them/i }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/browser cookie restrictions may be blocking/i)
    expect(screen.getByRole('button', { name: /generate my credentials/i })).toBeTruthy()
  })

  it('continues from completed registration to the authenticated dashboard', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('link', { name: /create your arena identity/i }))
    fireEvent.click(screen.getByRole('button', { name: /generate my credentials/i }))
    await screen.findByText('LOGIN ID')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /I saved them/i }))
    fireEvent.change(await screen.findByLabelText('Public username'), { target: { value: 'KALI' } })
    fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'PHANTOM' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    fireEvent.click(await screen.findByRole('link', { name: /continue to dashboard/i }))
    expect(await screen.findByRole('heading', { name: /welcome back, kali/i })).toBeTruthy()
    expect(window.location.pathname).toBe('/dashboard')
  })
})

function localBotFile(filename: string, source: string) {
  const file = new File([source], filename, { type: 'text/plain' })
  Object.defineProperty(file, 'text', { configurable: true, value: () => Promise.resolve(source) })
  return file
}

describe('local My Bot setup', () => {
  const authenticate = () => mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : new Response(null, { status: 204 }))

  it('keeps My Bot hidden while auth is checking', () => {
    mockFetch(() => new Promise<Response>(() => {}))
    window.history.replaceState({}, '', '/my-bot')
    render(<App />)

    expect(screen.getByText(/checking your session/i)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /^my bot$/i })).toBeNull()
  })

  it('redirects an unauthenticated My Bot request to Login', async () => {
    window.history.replaceState({}, '', '/my-bot')
    render(<App />)

    expect(await screen.findByLabelText('Login ID')).toBeTruthy()
    expect(window.location.pathname).toBe('/login')
    expect(screen.queryByText(/your source file stays on this device/i)).toBeNull()
  })

  it('navigates to the initial My Bot state with its privacy statement', async () => {
    authenticate()
    window.history.replaceState({}, '', '/dashboard')
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /my bot$/i }))

    expect(await screen.findByRole('heading', { name: /^my bot$/i })).toBeTruthy()
    expect(window.location.pathname).toBe('/my-bot')
    expect(screen.getByText(/local bot source stays on this device/i)).toBeTruthy()
    expect(screen.getByText('No local bot file selected.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Select Bot File' })).toBeTruthy()
    expect(screen.getByLabelText('Select Bot File').getAttribute('accept')).toBe('.js,.py')
    expect(screen.getByRole('link', { name: /my bot$/i }).getAttribute('aria-current')).toBe('page')
  })

  it('checks a JavaScript file locally without sending source over the network', async () => {
    authenticate()
    window.history.replaceState({}, '', '/my-bot')
    render(<App />)

    const input = await screen.findByLabelText('Select Bot File')
    const callsBeforeSelection = (fetch as ReturnType<typeof vi.fn>).mock.calls.length
    fireEvent.change(input, { target: { files: [localBotFile('alpha.js', 'export function move() { return "e2e4" }')] } })

    expect(await screen.findByText('Local file checks passed.')).toBeTruthy()
    expect(screen.getAllByText('alpha.js').length).toBeGreaterThan(0)
    expect(screen.getByText('JavaScript')).toBeTruthy()
    expect((fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBeforeSelection)
  })

  it('identifies a Python file from its extension', async () => {
    authenticate()
    window.history.replaceState({}, '', '/my-bot')
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Select Bot File'), { target: { files: [localBotFile('bravo.py', 'def move():\n    return "e2e4"')] } })

    expect(await screen.findByText('Local file checks passed.')).toBeTruthy()
    expect(screen.getAllByText('bravo.py').length).toBeGreaterThan(0)
    expect(screen.getByText('Python')).toBeTruthy()
  })

  it('rejects unsupported and empty files without executing source', async () => {
    authenticate()
    window.history.replaceState({}, '', '/my-bot')
    render(<App />)

    const input = await screen.findByLabelText('Select Bot File')
    fireEvent.change(input, { target: { files: [localBotFile('not-a-bot.txt', 'ignored')] } })
    expect(await screen.findByText(/unsupported file type/i)).toBeTruthy()

    fireEvent.change(input, { target: { files: [localBotFile('empty.js', '')] } })
    expect(await screen.findByText('Bot file is empty.')).toBeTruthy()

    fireEvent.change(input, { target: { files: [localBotFile('whitespace.py', '   \n')] } })
    expect(await screen.findByText('Bot file is empty.')).toBeTruthy()
    expect(myBotSource).not.toMatch(/\beval\s*\(|new\s+Function|QuickJS|Pyodide|new\s+Worker/)
  })

  it('replaces and removes local file metadata', async () => {
    authenticate()
    window.history.replaceState({}, '', '/my-bot')
    render(<App />)

    const input = await screen.findByLabelText('Select Bot File')
    const firstFile = localBotFile('first.js', 'export default {}')
    const secondFile = localBotFile('second.py', 'print("ready")')
    fireEvent.change(input, { target: { files: [firstFile] } })
    await screen.findByText('Local file checks passed.')

    fireEvent.click(screen.getByRole('button', { name: 'Replace file' }))
    expect(screen.getAllByText('first.js').length).toBeGreaterThan(0)
    fireEvent.change(input, { target: { files: [firstFile] } })
    expect(await screen.findByText('JavaScript')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Replace file' }))
    fireEvent.change(input, { target: { files: [secondFile] } })
    expect(await screen.findByText('Python')).toBeTruthy()
    expect(screen.getAllByText('second.py').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Remove file' }))
    expect(screen.getByText('No local bot file selected.')).toBeTruthy()
    expect(screen.queryByText('second.py')).toBeNull()
    expect(screen.getByRole('button', { name: 'Select Bot File' })).toBeTruthy()

    fireEvent.change(input, { target: { files: [secondFile] } })
    expect(await screen.findByText('Python')).toBeTruthy()
    expect(screen.getAllByText('second.py').length).toBeGreaterThan(0)
  })

  it('opens My Bot while keeping completed Dashboard actions available', async () => {
    authenticate()
    window.history.replaceState({}, '', '/dashboard')
    render(<App />)

    const setupActions = await screen.findAllByRole('link', { name: /^prepare bot/i })
    expect(setupActions).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Find Opponent' }).getAttribute('href')).toBe('/play')
    expect(screen.getByRole('link', { name: 'View Matches' }).getAttribute('href')).toBe('/matches')
    const primarySetupAction = setupActions[0]
    if (!primarySetupAction) throw new Error('Expected a Dashboard setup action.')
    fireEvent.click(primarySetupAction)

    expect(await screen.findByRole('heading', { name: /^my bot$/i })).toBeTruthy()
    expect(window.location.pathname).toBe('/my-bot')
    expect(screen.queryByRole('link', { name: /find opponent|view matches/i })).toBeNull()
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
    expect(screen.getAllByText('PHANTOM').length).toBeGreaterThan(0)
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

  it('distinguishes a temporary sign-in service failure from bad credentials', async () => {
    mockFetch((path) => path.endsWith('/me')
      ? json({ error: 'unauthenticated' }, 401)
      : json({ error: 'internal_error' }, 503))
    render(<App />)
    fireEvent.click(await screen.findByRole('link', { name: /sign in with login id/i }))
    fireEvent.change(screen.getByLabelText('Login ID'), { target: { value: 'cba_private' } })
    fireEvent.click(screen.getByRole('button', { name: /^sign in/i }))

    expect((await screen.findByRole('alert')).textContent).toContain('Sign-in service is temporarily unavailable.')
    expect((screen.getByLabelText('Login ID') as HTMLInputElement).value).toBe('cba_private')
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
    const frontendSource = `${appSource}\n${apiSource}\n${myBotSource}`

    expect(frontendSource).not.toMatch(/\b(localStorage|sessionStorage|indexedDB)\b/i)
    expect(frontendSource).not.toMatch(/console\.(log|info|warn|error)/)
    expect(frontendSource).not.toMatch(/URLSearchParams|location\.(search|hash)/)
    expect(apiSource).toContain("export type PublicIdentity = { id: string; username: string; botName: string }")
  })
})

describe('two-step recovery', () => {
  const replacement = { loginId: 'cba_new_login', recoveryKey: 'cbar_new_recovery', expiresAt: '2026-09-19T12:30:00Z' }

  it('opens the labelled Recovery Key form from Login', async () => {
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /sign in with login id/i }))
    fireEvent.click(screen.getByRole('link', { name: /use recovery key/i }))

    expect(window.location.pathname).toBe('/recovery')
    expect(screen.getByLabelText('Recovery Key')).toBeTruthy()
    expect(screen.getByText(/not used for normal sign-in/i)).toBeTruthy()
  })

  it('starts recovery with only the Recovery Key and requires acknowledgement before confirmation', async () => {
    mockFetch((path) => {
      if (path.endsWith('/me')) return json({ error: 'unauthenticated' }, 401)
      if (path.endsWith('/auth/recovery/start')) return json(replacement)
      return new Response(null, { status: 204 })
    })
    window.history.replaceState({}, '', '/recovery')
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Recovery Key'), { target: { value: 'cbar_current_private' } })
    fireEvent.click(screen.getByRole('button', { name: /create replacement credentials/i }))

    expect(await screen.findByText('cba_new_login')).toBeTruthy()
    expect(screen.getByText('cbar_new_recovery')).toBeTruthy()
    expect(screen.getByText(/not active yet/i)).toBeTruthy()
    expect(screen.queryByLabelText('Recovery Key')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Copy' }).length).toBe(2)
    expect(screen.getByRole('button', { name: /copy both credentials/i })).toBeTruthy()
    const startCall = (fetch as ReturnType<typeof vi.fn>).mock.calls.find(([path]) => path === '/auth/recovery/start')
    expect(startCall).toBeTruthy()
    const request = startCall?.[1] as RequestInit
    expect(request).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(JSON.parse(request.body as string)).toStrictEqual({ recoveryKey: 'cbar_current_private' })
    expect((screen.getByRole('button', { name: /confirm replacement/i }) as HTMLButtonElement).disabled).toBe(true)
    expect((fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([path]) => path === '/auth/recovery/confirm').length).toBe(0)
  })

  it('confirms the replacement, clears secrets and clears authenticated identity', async () => {
    mockFetch((path) => {
      if (path.endsWith('/me')) return json({ user: publicIdentity })
      if (path.endsWith('/auth/recovery/start')) return json(replacement)
      if (path.endsWith('/auth/recovery/confirm')) return json({ ok: true })
      return new Response(null, { status: 204 })
    })
    window.history.replaceState({}, '', '/recovery')
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Recovery Key'), { target: { value: 'cbar_current_private' } })
    fireEvent.click(screen.getByRole('button', { name: /create replacement credentials/i }))
    await screen.findByText('cba_new_login')
    fireEvent.click(screen.getByRole('checkbox', { name: /i saved my new login id/i }))
    fireEvent.click(screen.getByRole('button', { name: /confirm replacement/i }))

    expect(await screen.findByText('Credentials replaced')).toBeTruthy()
    expect(screen.queryByText('cba_new_login')).toBeNull()
    expect(screen.queryByText('cbar_new_recovery')).toBeNull()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/auth/recovery/confirm', expect.objectContaining({ method: 'POST', credentials: 'include' })))
    expect(screen.getByRole('link', { name: /go to login/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: /chessbots arena/i }))
    expect(await screen.findByRole('link', { name: /create your arena identity/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Logout' })).toBeNull()
  })

  it('shows a generic start failure without revealing the submitted Recovery Key', async () => {
    mockFetch((path) => path.endsWith('/me') ? json({ error: 'unauthenticated' }, 401) : json({ error: 'recovery_failed' }, 401))
    window.history.replaceState({}, '', '/recovery')
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Recovery Key'), { target: { value: 'cbar_current_private' } })
    fireEvent.click(screen.getByRole('button', { name: /create replacement credentials/i }))

    const error = await screen.findByRole('alert')
    expect(error.textContent).toContain('Recovery could not be started. Check your Recovery Key and try again.')
    expect(error.textContent).not.toContain('cbar_current_private')
    expect((screen.getByLabelText('Recovery Key') as HTMLInputElement).value).toBe('cbar_current_private')
  })

  it('shows the generic rate-limit message for recovery start', async () => {
    mockFetch((path) => path.endsWith('/me') ? json({ error: 'unauthenticated' }, 401) : json({ error: 'too_many_requests' }, 429))
    window.history.replaceState({}, '', '/recovery')
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Recovery Key'), { target: { value: 'cbar_current_private' } })
    fireEvent.click(screen.getByRole('button', { name: /create replacement credentials/i }))

    expect((await screen.findByRole('alert')).textContent).toContain('Too many recovery attempts. Please try again later.')
  })

  it('keeps replacement credentials visible after confirm failure and offers restart', async () => {
    mockFetch((path) => {
      if (path.endsWith('/me')) return json({ error: 'unauthenticated' }, 401)
      if (path.endsWith('/auth/recovery/start')) return json(replacement)
      return json({ error: 'recovery_failed' }, 401)
    })
    window.history.replaceState({}, '', '/recovery')
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Recovery Key'), { target: { value: 'cbar_current_private' } })
    fireEvent.click(screen.getByRole('button', { name: /create replacement credentials/i }))
    await screen.findByText('cba_new_login')
    fireEvent.click(screen.getByRole('checkbox', { name: /i saved my new login id/i }))
    fireEvent.click(screen.getByRole('button', { name: /confirm replacement/i }))

    expect((await screen.findByRole('alert')).textContent).toContain('This recovery is no longer available.')
    expect(screen.getByText('cba_new_login')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /start recovery again/i }))
    const recoveryKey = await screen.findByLabelText('Recovery Key') as HTMLInputElement
    expect(recoveryKey.value).toBe('')
    expect(screen.queryByText('cba_new_login')).toBeNull()
    expect(screen.queryByText('cbar_new_recovery')).toBeNull()
    fireEvent.change(recoveryKey, { target: { value: 'cbar_current_private' } })
    fireEvent.click(screen.getByRole('button', { name: /create replacement credentials/i }))
    await screen.findByText('cba_new_login')
    expect((screen.getByRole('button', { name: /confirm replacement/i }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps authenticated public identity after a failed confirmation', async () => {
    mockFetch((path) => {
      if (path.endsWith('/me')) return json({ user: publicIdentity })
      if (path.endsWith('/auth/recovery/start')) return json(replacement)
      return json({ error: 'recovery_failed' }, 401)
    })
    window.history.replaceState({}, '', '/recovery')
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Recovery Key'), { target: { value: 'cbar_current_private' } })
    fireEvent.click(screen.getByRole('button', { name: /create replacement credentials/i }))
    await screen.findByText('cba_new_login')
    fireEvent.click(screen.getByRole('checkbox', { name: /i saved my new login id/i }))
    fireEvent.click(screen.getByRole('button', { name: /confirm replacement/i }))

    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('link', { name: /chessbots arena/i }))
    expect(await screen.findByText('KALI.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Logout' })).toBeTruthy()
    expect(screen.queryByText('cba_new_login')).toBeNull()
  })
})

describe('authenticated dashboard', () => {
  it('waits for bootstrap without exposing dashboard content', () => {
    mockFetch(() => new Promise<Response>(() => {}))
    window.history.replaceState({}, '', '/dashboard')
    render(<App />)

    expect(screen.getByText(/checking your session/i)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /welcome back/i })).toBeNull()
  })

  it('redirects an unauthenticated dashboard request to Login', async () => {
    window.history.replaceState({}, '', '/dashboard')
    render(<App />)

    expect(await screen.findByLabelText('Login ID')).toBeTruthy()
    expect(window.location.pathname).toBe('/login')
    expect(screen.queryByText(/no match activity yet/i)).toBeNull()
  })

  it('shows a bounded retry state when session bootstrap is unavailable', async () => {
    mockFetch(() => json({ error: 'internal_error' }, 503))
    window.history.replaceState({}, '', '/dashboard')
    render(<App />)

    expect(await screen.findByRole('heading', { name: /could not check your session/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(window.location.pathname).toBe('/dashboard')
    expect(screen.queryByLabelText('Login ID')).toBeNull()
  })

  it('renders the authenticated app shell with honest dashboard states', async () => {
    mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : new Response(null, { status: 204 }))
    window.history.replaceState({}, '', '/dashboard')
    render(<App />)

    expect(await screen.findByRole('heading', { name: /welcome back, kali/i })).toBeTruthy()
    const navigation = screen.getByRole('navigation', { name: 'Application navigation' })
    expect(navigation).toBeTruthy()
    expect(screen.getByRole('link', { name: /dashboard/i }).getAttribute('aria-current')).toBe('page')
    expect(screen.getAllByText('PHANTOM').length).toBeGreaterThan(0)
    expect(screen.getByText('Local file selected when you play')).toBeTruthy()
    expect(screen.getByText('No match activity yet.')).toBeTruthy()
    expect(await screen.findAllByText('Not established')).toHaveLength(6)
    for (const pool of ['Blitz', 'Rapid', 'Long']) expect(screen.getByRole('heading', { name: pool })).toBeTruthy()
    expect(screen.getByText('No active season')).toBeTruthy()
    expect(screen.queryByText(/elo/i)).toBeNull()
    expect(screen.getByRole('link', { name: /my bot/i }).getAttribute('href')).toBe('/my-bot')
    expect(within(navigation).getByRole('link', { name: /matches/i }).getAttribute('href')).toBe('/matches')
    expect(within(navigation).getByRole('link', { name: /leaderboards/i }).getAttribute('href')).toBe('/leaderboards')
    expect(within(navigation).getByRole('link', { name: /tournaments/i }).getAttribute('href')).toBe('/tournaments')
    expect(screen.getByText('Create your account')).toBeTruthy()
    expect(screen.getByText('Validate your local bot')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: /^prepare bot/i })).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Find Opponent' }).getAttribute('href')).toBe('/play')
    expect(screen.getByRole('link', { name: 'View Matches' }).getAttribute('href')).toBe('/matches')
    expect(screen.getAllByText(/Requires provider configuration/)).toHaveLength(2)
    expect((screen.getByRole('button', { name: 'Connect Twitch' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('opens the dashboard from the authenticated landing page', async () => {
    mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : new Response(null, { status: 204 }))
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: /open dashboard/i }))

    expect(await screen.findByRole('heading', { name: /welcome back, kali/i })).toBeTruthy()
    expect(window.location.pathname).toBe('/dashboard')
  })

  it('shows streaming callback status from the protected path', async () => {
    window.history.replaceState({}, '', '/dashboard/streaming/connected')
    mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : new Response(null, { status: 204 }))
    render(<App />)

    expect((await screen.findByRole('alert')).textContent).toBe('Provider account connected.')
  })

  it('reports unsettled Auto Rivalry results as pending without inventing rating movement', async () => {
    window.history.replaceState({}, '', '/dashboard')
    mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : new Response(null, { status: 204 }), json({
      since: '2026-09-27T00:00:00.000Z', games: 1, wins: 1, draws: 0, losses: 0, ratingMovement: null,
      settlementsPending: 1, recent: [{ matchId: 'match-pending', opponent: 'Rival', result: 'win', ratingDelta: null, completedAt: '2026-09-27T00:30:00.000Z' }],
    }))
    render(<App />)

    expect(await screen.findByText('Rating movement: settlement pending')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('1 rating settlement is still processing.')
    expect(screen.getByText(/rating pending/)).toBeTruthy()
  })

  it('logs out from the shell and removes protected dashboard content', async () => {
    mockFetch((path) => path.endsWith('/me') ? json({ user: publicIdentity }) : json({ ok: true }))
    window.history.replaceState({}, '', '/dashboard')
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Logout' }))

    expect(await screen.findByRole('link', { name: /create your arena identity/i })).toBeTruthy()
    expect(window.location.pathname).toBe('/')
    expect(screen.queryByText('No match activity yet.')).toBeNull()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/auth/logout', expect.objectContaining({ method: 'POST', credentials: 'include' })))
  })
})
