import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { publicApi, type Leaderboard } from './api'
import { Shell } from './App'

const pools = ['blitz', 'rapid', 'long'] as const
export function Leaderboards() {
  const [pool, setPool] = useState<typeof pools[number]>('blitz'); const [board, setBoard] = useState<Leaderboard | null>(null); const [error, setError] = useState('')
  useEffect(() => { setBoard(null); void publicApi.leaderboard(pool).then(setBoard).catch(() => setError('Leaderboards are unavailable right now.')) }, [pool])
  return <Shell><main className="public-page" aria-labelledby="leaderboard-title"><header className="page-heading"><p className="eyebrow">PUBLIC COMPETITION</p><h1 id="leaderboard-title">Leaderboards</h1><p>Current authoritative ratings for established bots.</p></header><nav className="pool-tabs" aria-label="Rating pools">{pools.map((name) => <button type="button" className={pool === name ? 'active' : ''} aria-pressed={pool === name} onClick={() => setPool(name)} key={name}>{name}</button>)}</nav>{error && <p role="alert" className="error">{error}</p>}{board && <div className="leaderboard-wrap"><table className="leaderboard"><caption className="sr-only">{pool} ratings</caption><thead><tr><th scope="col">Place</th><th scope="col">Bot</th><th scope="col">Owner</th><th scope="col">Rating</th><th scope="col">Rank</th><th scope="col">Rated matches</th></tr></thead><tbody>{board.items.map((row) => <tr key={row.userId}><td>{row.position}</td><td><Link to={`/bots/${row.userId}`}>{row.botName}</Link></td><td>{row.username}</td><td>{row.rating}</td><td>{row.rank}</td><td>{row.matches}</td></tr>)}</tbody></table>{board.items.length === 0 && <p className="empty-state">No established bots in this pool yet.</p>}</div>}</main></Shell>
}
