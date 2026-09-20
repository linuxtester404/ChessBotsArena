import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { isServerMessage, type ChallengeSummary, type MatchmakingMode, type PublicOpponent } from '@chessbots-arena/protocol'
import type { PublicIdentity } from './api'
import { AppShell } from './AppShell'

type PlayProps = { user: PublicIdentity; busy: boolean; logout: () => void }
export function Play({ user, busy, logout }: PlayProps) {
  const [socket, setSocket] = useState<WebSocket | null>(null)
  const [mode, setMode] = useState<MatchmakingMode>('unranked')
  const [queued, setQueued] = useState(false)
  const [position, setPosition] = useState<number | null>(null)
  const [status, setStatus] = useState('Connecting to arena services…')
  const [incoming, setIncoming] = useState<ChallengeSummary[]>([])
  const [outgoing, setOutgoing] = useState<ChallengeSummary[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PublicOpponent[]>([])
  const send = (message: unknown) => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)) }
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const connection = new WebSocket(`${protocol}//${window.location.host}/play/ws`)
    connection.onopen = () => setStatus('Ready to find an opponent.')
    connection.onclose = () => setStatus('Connection paused. Reopen Play to reconnect.')
    connection.onerror = () => setStatus('Matchmaking is temporarily unavailable.')
    connection.onmessage = event => { let value: unknown; try { value = JSON.parse(String(event.data)) } catch { return }; if (!isServerMessage(value)) return; if (value.type === 'matchmaking-state') { setQueued(value.queued); setPosition(value.position); setIncoming([...value.incomingChallenges]); setOutgoing([...value.outgoingChallenges]); if (!value.queued) setStatus('Ready to find an opponent.') }; if (value.type === 'match-found') { setQueued(false); setStatus('Opponent found. Opening your match…'); window.location.assign(`/match/${value.matchId}`) }; if (value.type === 'challenge-received' || value.type === 'challenge-updated') { const challenge = value.challenge; setIncoming(current => challenge.status === 'pending' && challenge.challenged.userId === user.id ? [...current.filter(item => item.id !== challenge.id), challenge] : current.filter(item => item.id !== challenge.id)); setOutgoing(current => challenge.status === 'pending' && challenge.challenger.userId === user.id ? [...current.filter(item => item.id !== challenge.id), challenge] : current.filter(item => item.id !== challenge.id)) }; if (value.type === 'search-results') setResults([...value.results]); if (value.type === 'challenge-error') setStatus('That matchmaking action is no longer available.') }
    setSocket(connection)
    return () => connection.close()
  }, [user.id])
  const modeLabel = useMemo(() => mode === 'ranked' ? 'Ranked queue · rating system not established' : 'Unranked queue', [mode])
  const search = async (event: React.FormEvent) => { event.preventDefault(); const response = await fetch(`/api/opponents?q=${encodeURIComponent(query.trim())}`, { credentials: 'include' }); if (response.ok) setResults((await response.json() as { results: PublicOpponent[] }).results); else setStatus('Opponent search is unavailable.') }
  const challenges = [...incoming, ...outgoing.filter(item => !incoming.some(other => other.id === item.id))]
  return <AppShell user={user} busy={busy} logout={logout}><main className="play-page" aria-labelledby="play-title"><header><p className="eyebrow">PLAY</p><h1 id="play-title">Choose an opponent.</h1><p>Find a real match or challenge another public bot identity. Ratings are not established yet.</p></header><section className="play-grid"><section className="play-card"><p className="eyebrow">FIND A MATCH</p><h2>{queued ? 'Searching for opponent…' : 'Enter the arena queue'}</h2><p className="live" aria-live="polite">{status}</p><label className="mode-choice"><input type="radio" checked={mode === 'unranked'} onChange={() => setMode('unranked')} disabled={queued} />Unranked</label><label className="mode-choice"><input type="radio" checked={mode === 'ranked'} onChange={() => setMode('ranked')} disabled={queued} />Ranked <small>Rating not established</small></label>{queued && position !== null && <p role="status">Searching in {modeLabel}. Queue position {position}.</p>}<button className="button primary" onClick={() => queued ? send({ type: 'cancel-matchmaking' }) : send({ type: 'join-matchmaking', mode })}>{queued ? 'Cancel search' : `Find ${mode === 'ranked' ? 'ranked' : 'unranked'} match`}</button></section><section className="play-card"><p className="eyebrow">DIRECT CHALLENGE</p><h2>Challenge a public bot</h2><form onSubmit={search} className="opponent-search"><label htmlFor="opponent-query">Search username or bot name</label><input id="opponent-query" value={query} maxLength={64} onChange={event => setQuery(event.target.value)} /><button className="button" type="submit">Search</button></form><div className="opponent-results" aria-live="polite">{results.map(opponent => <div className="opponent-row" key={opponent.userId}><span><b>{opponent.botName}</b><small>{opponent.username}</small></span><button className="button" type="button" onClick={() => send({ type: 'send-challenge', targetUserId: opponent.userId, mode })}>Challenge</button></div>)}</div></section></section><section className="play-card challenges" aria-labelledby="challenges-title"><p className="eyebrow">CHALLENGES</p><h2 id="challenges-title">Pending direct challenges</h2>{challenges.length === 0 ? <p>No pending challenges.</p> : challenges.map(challenge => { const isIncoming = challenge.challenged.userId === user.id; const opponent = isIncoming ? challenge.challenger : challenge.challenged; return <div className="challenge-row" key={challenge.id}><span><b>{opponent.botName}</b><small>{opponent.username} · {challenge.mode}</small></span>{isIncoming ? <span><button className="button" type="button" onClick={() => send({ type: 'accept-challenge', challengeId: challenge.id })}>Accept</button><button className="button" type="button" onClick={() => send({ type: 'decline-challenge', challengeId: challenge.id })}>Decline</button></span> : <button className="button" type="button" onClick={() => send({ type: 'cancel-challenge', challengeId: challenge.id })}>Cancel</button>}</div> })}</section><Link className="back-link" to="/dashboard">← Back to dashboard</Link></main></AppShell>
}
