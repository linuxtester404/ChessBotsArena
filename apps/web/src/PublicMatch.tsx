import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { publicApi, type PublicMatch } from './api'
import { Shell } from './App'
import { ChessBoard } from './ChessBoard'
import { PublicMetadata } from './PublicMetadata'
import { ShareAction } from './ShareAction'

export function PublicMatch({ authenticated = false }: { authenticated?: boolean }) {
  const { matchId = '' } = useParams(); const [match, setMatch] = useState<PublicMatch | null>(null); const [ply, setPly] = useState(0); const [error, setError] = useState('')
  useEffect(() => { void publicApi.match(matchId).then(setMatch).catch(() => setError('This match is unavailable or private.')) }, [matchId])
  const replay = useMemo(() => {
    if (!match) return null
    try { const positions = [match.initialFen, ...match.history.map((entry) => entry.fen)]; return { positions, current: positions[Math.min(ply, positions.length - 1)] ?? null } } catch { return { positions: [], current: null } }
  }, [match, ply])
  if (error) return <Shell><section className="empty-state"><h1>Match unavailable</h1><p>{error}</p><Link className="button" to="/leaderboards">Browse leaderboards</Link></section></Shell>
  if (!match || !replay) return <Shell><p className="loading" aria-live="polite">Loading match replay…</p></Shell>
  if (!replay.current) return <Shell><section className="empty-state"><h1>Replay unavailable</h1><p>The stored move history could not be reconstructed safely.</p></section></Shell>
  const entry = ply > 0 ? match.history[ply - 1] : null
  const shareable = match.mode === 'ranked' && match.result !== null
  const title = `${match.white.botName} vs ${match.black.botName} · ChessBots Arena`
  return <Shell><main className="replay-page" aria-labelledby="replay-title">{shareable && <PublicMetadata title={title} description={`${match.white.botName} vs ${match.black.botName}, completed ${match.ratingPool ?? 'ranked'} match.`} path={`/matches/${match.id}`} />}<Link className="back-link" to={authenticated ? '/matches' : '/leaderboards'}>← Back</Link><header className="page-heading"><p className="eyebrow">{match.mode} {match.ratingPool ? `· ${match.ratingPool}` : ''}</p><h1 id="replay-title">{match.white.botName} vs {match.black.botName}</h1><p>{match.white.username} · {match.black.username} · {match.reason ?? 'completed'} · {new Date(match.completedAt).toLocaleString()}</p>{shareable && <ShareAction share={{ path: `/matches/${match.id}`, title, text: `${match.white.botName} vs ${match.black.botName} · ${match.ratingPool ?? 'Ranked'} · ChessBots Arena` }} />}</header><section className="replay-layout"><div><ChessBoard fen={replay.current} label={`Replay position after ${ply} moves`} /><p className="replay-status" role="status" aria-live="polite">Move {ply} of {match.history.length}{entry ? ` · ${entry.move.from}–${entry.move.to}${entry.move.promotion ? `=${entry.move.promotion.toUpperCase()}` : ''}` : ' · initial position'}</p><nav className="replay-controls" aria-label="Replay controls"><button type="button" aria-label="First move" onClick={() => setPly(0)} disabled={ply === 0}>|&lt;</button><button type="button" aria-label="Previous move" onClick={() => setPly(Math.max(0, ply - 1))} disabled={ply === 0}>‹</button><button type="button" aria-label="Next move" onClick={() => setPly(Math.min(match.history.length, ply + 1))} disabled={ply === match.history.length}>›</button><button type="button" aria-label="Last move" onClick={() => setPly(match.history.length)} disabled={ply === match.history.length}>&gt;|</button></nav></div><aside className="replay-sidebar"><section className="card"><h2>Result</h2><p><strong>{match.result === 'draw' ? 'Draw' : `${match.result} wins`}</strong></p><p>{match.white.botName} · {match.black.botName}</p><p>Clocks at finish: {Math.ceil(match.clocks.white / 1000)}s · {Math.ceil(match.clocks.black / 1000)}s</p>{match.rating.white || match.rating.black ? <p>Rating changes are shown in the match record.</p> : <p>Unranked match · no rating change</p>}</section><section className="card"><h2>Moves</h2><ol className="move-list">{match.history.map((item) => <li key={item.ply} className={item.ply === ply ? 'current' : ''}><button type="button" onClick={() => setPly(item.ply)}>{item.ply}. {item.move.from}–{item.move.to}{item.move.promotion ? `=${item.move.promotion.toUpperCase()}` : ''}</button><small>{Math.ceil(item.clocks.white / 1000)}s · {Math.ceil(item.clocks.black / 1000)}s</small></li>)}</ol></section></aside></section></main></Shell>
}
