import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { competitiveApi, publicApi, type PublicIdentity } from './api'
import type { PublicMatchState } from '@chessbots-arena/protocol'
import { AppShell } from './AppShell'
import { createLocalMatchClient } from './match-client'
import { webSocketUrl } from './endpoints'
import { ChessBoard } from './ChessBoard'

const clock = (value: number) => `${Math.floor(value / 60000)}:${String(Math.max(0, Math.ceil(value / 1000) % 60)).padStart(2, '0')}`

export function Match({ user, logout }: { user: PublicIdentity; logout: () => void }) {
  const { matchId = '' } = useParams(); const [file, setFile] = useState<File | null>(null); const [language, setLanguage] = useState<'JavaScript' | 'Python'>('JavaScript'); const [status, setStatus] = useState('Choose your bot file to join the match.'); const [rating, setRating] = useState(''); const [connected, setConnected] = useState(false); const [state, setState] = useState<PublicMatchState | null>(null); const [opponentName, setOpponentName] = useState('Opponent'); const client = useRef<ReturnType<typeof createLocalMatchClient> | null>(null); const ratingTimer = useRef<ReturnType<typeof setTimeout> | null>(null); const ratingRequested = useRef<string | null>(null)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null); const stopped = useRef(false); const completed = useRef(false)
  useEffect(() => { stopped.current = false; return () => { stopped.current = true; if (reconnectTimer.current) clearTimeout(reconnectTimer.current); client.current?.dispose(); if (ratingTimer.current) clearTimeout(ratingTimer.current) } }, [])
  const showState = (state: PublicMatchState) => {
    setState(state)
    completed.current = state.status === 'completed' || state.status === 'cancelled'
    setStatus(state.status === 'completed' ? `Completed · ${state.result === 'draw' ? 'Draw' : `${state.result} wins`}` : `${state.status} · ${state.sideToMove} to move`)
    if (state.status !== 'completed' || state.mode !== 'ranked') return
    if (ratingRequested.current === state.matchId) return
    ratingRequested.current = state.matchId
    setRating('Rating update pending')
    const readRating = () => { if (stopped.current) return; void competitiveApi.matchRating(state.matchId).then((result) => { if (stopped.current) return; if (result.status === 'settled') setRating(`${result.pool} rating: ${result.before} ${result.delta >= 0 ? '+' : ''}${result.delta} → ${result.after} · ${result.rank}`); else if (result.status === 'pending') ratingTimer.current = setTimeout(readRating, 3000); else setRating('This result was not rated.') }).catch(() => { if (stopped.current) return; setRating('Rating update pending'); ratingTimer.current = setTimeout(readRating, 3000) }) }
    readRating()
  }
  useEffect(() => {
    if (!state) return
    const opponentId = state.whiteId === user.id ? state.blackId : state.whiteId
    let active = true
    void publicApi.bot(opponentId).then((bot) => { if (active) setOpponentName(bot.botName) }).catch(() => undefined)
    return () => { active = false }
  }, [state?.whiteId, state?.blackId, user.id])
  const connect = (chosenFile = file, chosenLanguage = language) => {
    if (!chosenFile || !matchId || stopped.current || completed.current) return
    const socket = new WebSocket(webSocketUrl(`/matches/${encodeURIComponent(matchId)}/ws`))
    socket.onopen = () => { if (stopped.current) { socket.close(); return }; client.current = createLocalMatchClient({ matchId, userId: user.id, file: chosenFile, language: chosenLanguage, socket, onState: showState, onError: message => setStatus(message) }); setConnected(true); setStatus('Connected. Waiting for authoritative match state…') }
    socket.onerror = () => { if (!stopped.current) setStatus('Match connection unavailable. Reconnecting…') }
    socket.onclose = () => {
      if (stopped.current) return
      setConnected(false); client.current?.dispose(); client.current = null
      if (completed.current) return
      setStatus('Connection paused. Reconnecting to authoritative match state…')
      reconnectTimer.current = setTimeout(() => connect(chosenFile, chosenLanguage), 2000)
    }
  }
  const yourColor = state?.whiteId === user.id ? 'white' : state ? 'black' : null
  const lastMove = state?.history.at(-1)
  return <AppShell user={user} busy={false} logout={logout}><main className="play-page live-match" aria-labelledby="match-title"><header><p className="eyebrow">SERVER-AUTHORITATIVE MATCH</p><h1 id="match-title">{user.botName} <em>vs</em> {opponentName}</h1><p role="status" aria-live="polite">{status}</p>{rating && <p role="status" aria-live="polite">{rating}</p>}</header><section className="replay-layout"><div>{state ? <ChessBoard fen={state.fen} label={`Live position, ${state.sideToMove} to move`} /> : <div className="board-unavailable" role="status">Authoritative position appears after joining.</div>}{state && <div className="match-summary" aria-label="Authoritative match summary"><strong>{state.sideToMove} to move</strong><span>Move {state.moveNumber}</span><span>Sequence {state.sequence}</span>{lastMove && <span>Last move {lastMove.move.from}–{lastMove.move.to}</span>}</div>}</div><aside className="replay-sidebar"><section className="card match-participants"><h2>Players and clocks</h2><p className={state?.sideToMove === 'white' ? 'active-turn' : ''}><b>White</b> {yourColor === 'white' ? user.botName : opponentName}<strong>{state ? clock(state.clocks.white) : '—'}</strong><small>{state?.connections.white ? 'Connected' : 'Disconnected'}</small></p><p className={state?.sideToMove === 'black' ? 'active-turn' : ''}><b>Black</b> {yourColor === 'black' ? user.botName : opponentName}<strong>{state ? clock(state.clocks.black) : '—'}</strong><small>{state?.connections.black ? 'Connected' : 'Disconnected'}</small></p>{state?.reason && <p>Result reason: {state.reason}</p>}</section><section className="play-card"><h2>Local bot runner</h2><p>Your source stays on this device. Only a move proposal and correlation fields reach the server.</p><label>Bot file<input type="file" accept=".js,.py" onChange={event => { const selected = event.target.files?.[0] ?? null; setFile(selected); setLanguage(selected?.name.toLowerCase().endsWith('.py') ? 'Python' : 'JavaScript') }} /></label><button className="button primary" type="button" disabled={!file || connected} onClick={() => connect()}>{connected ? 'Connected' : 'Join match'}</button><button className="button" type="button" disabled={!connected || !state || state.status !== 'waiting'} onClick={() => client.current?.ready()}>Mark ready</button></section></aside></section></main></AppShell>
}
