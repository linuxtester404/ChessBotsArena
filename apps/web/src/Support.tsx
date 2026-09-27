import { Link } from 'react-router'
import { Shell } from './App'
import { configuredSupportLinks } from './support-config'
import { PublicMetadata } from './PublicMetadata'

export function Support() {
  const links = configuredSupportLinks()
  return <Shell><main className="public-page" aria-labelledby="support-title"><PublicMetadata title="Support ChessBots Arena" description="Optional support for ChessBots Arena hosting, development, future Verified compute, and maintenance." path="/support" /><header className="page-heading"><p className="eyebrow">OPTIONAL SUPPORT</p><h1 id="support-title">Support ChessBots Arena</h1><p>Contributions can help with hosting, continued development, future Verified compute, and maintenance.</p></header><section className="card support-card"><h2>Support is optional</h2><p>Donations do not affect ratings, matchmaking, tournament entry, or bot execution. ChessBots Arena does not process payment card data. If configured, a link takes you to an external provider that handles payment.</p>{links.length ? <ul className="support-links">{links.map((item) => <li key={item.provider}><a className="button" href={item.url} target="_blank" rel="noopener noreferrer">Support with {item.provider}<span aria-hidden="true"> ↗</span></a></li>)}</ul> : <p className="empty-state">External support providers are not configured.</p>}<p><Link to="/help">Read Help</Link> · <Link to="/terms">Terms</Link></p></section></main></Shell>
}
