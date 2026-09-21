import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { competitiveApi, type PublicIdentity } from './api'
import type { PublicMatchState } from '@chessbots-arena/protocol'
import { AppShell } from './AppShell'
import { createLocalMatchClient } from './match-client'

export function Match({ user, logout }: { user: PublicIdentity; logout: () => void }) {
  const { matchId = '' } = useParams(); const [file, setFile] = useState<File | null>(null); const [language, setLanguage] = useState<'JavaScript' | 'Python'>('JavaScript'); const [status, setStatus] = useState('Choose your bot file to join the match.'); const [rating, setRating] = useState(''); const [connected, setConnected] = useState(false); const client = useRef<ReturnType<typeof createLocalMatchClient> | null>(null); const ratingTimer = useRef<ReturnType<typeof setTimeout> | null>(null); const ratingRequested = useRef<string | null>(null)
  useEffect(() => () => { client.current?.dispose(); if (ratingTimer.current) clearTimeout(ratingTimer.current) }, [])
  const showState = (state: PublicMatchState) => {
    setStatus(state.status === 'completed' ? `Completed · ${state.result === 'draw' ? 'Draw' : `${state.result} wins`}` : `${state.status} · ${state.sideToMove} to move`)
    if (state.status !== 'completed' || state.mode !== 'ranked') return
    if (ratingRequested.current === state.matchId) return
    ratingRequested.current = state.matchId
    setRating('Rating update pending')
    const readRating = () => { void competitiveApi.matchRating(state.matchId).then((result) => { if (result.status === 'settled') setRating(`${result.pool} rating: ${result.before} ${result.delta >= 0 ? '+' : ''}${result.delta} → ${result.after} · ${result.rank}`); else if (result.status === 'pending') ratingTimer.current = setTimeout(readRating, 3000); else setRating('This result was not rated.') }).catch(() => { setRating('Rating update pending'); ratingTimer.current = setTimeout(readRating, 3000) }) }
    readRating()
  }
  const connect = () => {
    if (!file || !matchId) return
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'; const socket = new WebSocket(`${protocol}//${window.location.host}/matches/${matchId}/ws`)
    socket.onopen = () => { client.current = createLocalMatchClient({ matchId, userId: user.id, file, language, socket, onState: showState, onError: message => setStatus(message) }); setConnected(true); setStatus('Connected. Ready to start your bot.') }
    socket.onerror = () => setStatus('Match connection unavailable.')
  }
  return <AppShell user={user} busy={false} logout={logout}><main className="play-page" aria-labelledby="match-title"><p className="eyebrow">MATCH</p><h1 id="match-title">Authoritative arena match</h1><p>{status}</p>{rating && <p role="status" aria-live="polite">{rating}</p>}<section className="play-card"><label>Bot file<input type="file" accept=".js,.py" onChange={event => { const selected = event.target.files?.[0] ?? null; setFile(selected); setLanguage(selected?.name.endsWith('.py') ? 'Python' : 'JavaScript') }} /></label><button className="button primary" type="button" disabled={!file || connected} onClick={connect}>{connected ? 'Connected' : 'Join match'}</button><button className="button" type="button" disabled={!connected} onClick={() => client.current?.ready()}>Ready</button></section></main></AppShell>
}
