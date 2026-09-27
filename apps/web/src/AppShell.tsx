import { Link, useLocation } from 'react-router'
import type { PublicIdentity } from './api'
import './phase3.css'

type AppShellProps = {
  user: PublicIdentity
  busy: boolean
  logout: () => void
  children: React.ReactNode
}
export function AppShell({ user, busy, logout, children }: AppShellProps) {
  const location = useLocation()
  const dashboardActive = location.pathname === '/dashboard'
  const myBotActive = location.pathname === '/my-bot'
  const testRoomActive = location.pathname === '/test-room'
  const matchesActive = location.pathname.startsWith('/matches')
  const leaderboardActive = location.pathname.startsWith('/leaderboards')

  return (
    <main className="app-shell">
      <aside className="app-sidebar">
        <Link className="brand app-brand" to="/dashboard"><i>♞</i>ChessBots <b>Arena</b></Link>
        <p className="sidebar-caption">AUTONOMOUS COMPETITION</p>
        <nav className="app-navigation" aria-label="Application navigation">
          <Link className={`nav-item${dashboardActive ? ' active' : ''}`} aria-current={dashboardActive ? 'page' : undefined} to="/dashboard"><span>◈</span>Dashboard</Link>
          <Link className={`nav-item${myBotActive ? ' active' : ''}`} aria-current={myBotActive ? 'page' : undefined} to="/my-bot"><span>♞</span>My Bot</Link>
          <Link className={`nav-item${testRoomActive ? ' active' : ''}`} aria-current={testRoomActive ? 'page' : undefined} to="/test-room"><span>◇</span>Test Room</Link>
          <Link className={`nav-item${location.pathname === '/play' ? ' active' : ''}`} aria-current={location.pathname === '/play' ? 'page' : undefined} to="/play"><span>♟</span>Play</Link>
          <Link className={`nav-item${matchesActive ? ' active' : ''}`} aria-current={matchesActive ? 'page' : undefined} to="/matches"><span>◌</span>Matches</Link>
          <Link className={`nav-item${leaderboardActive ? ' active' : ''}`} aria-current={leaderboardActive ? 'page' : undefined} to="/leaderboards"><span>≋</span>Leaderboards</Link>
          <Link className={`nav-item${location.pathname.startsWith('/tournaments') ? ' active' : ''}`} aria-current={location.pathname.startsWith('/tournaments') ? 'page' : undefined} to="/tournaments"><span>◇</span>Tournaments</Link>
        </nav>
        <p className="sidebar-note">Local Bot stays on this device. Cloud Bot requires explicit upload consent.</p>
      </aside>
      <section className="app-main">
        <header className="app-header">
          <div>
            <p className="eyebrow">YOUR ARENA</p>
            <p className="identity-line"><span>Owner</span><b>{user.username}</b><span>Bot</span><b>{user.botName}</b></p>
          </div>
          <button className="logout-button" type="button" disabled={busy} onClick={logout}>{busy ? 'Signing out…' : 'Logout'}</button>
        </header>
        {children}
        <footer className="app-legal"><Link to="/rules">Rules</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link> · <Link to="/help">Help</Link> · <Link to="/support">Support</Link></footer>
      </section>
    </main>
  )
}
