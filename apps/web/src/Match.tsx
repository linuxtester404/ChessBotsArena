import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { competitiveApi, type PublicIdentity } from './api'
import type { PublicMatchState } from '@chessbots-arena/protocol'
import { AppShell } from './AppShell'
import { createLocalMatchClient } from './match-client'

export function Match({ user, logout }: { user: PublicIdentity; logout: () => void }) {
  const { matchId = '' } = useParams(); const [file, setFile] = useState<File | null>(null); const [language, setLanguage] = useState<'JavaScript' | 'Python'>('JavaScript'); const [status, setStatus] = useState('Choose your bot file to join the match.'); const [rating, setRating] = useState(''); const [connected, setConnected] = useState(false); const client = useRef<ReturnType<typeof createLocalMatchClient> | null>(null); const ratingTimer = useRef<ReturnType<typeof setTimeout> | null>(null); const ratingRequested = useRef<string | null>(null)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null); const stopped = useRef(false); const completed = useRef(false)
  useEffect(() => () => { stopped.current = true; if (reconnectTimer.current) clearTimeout(reconnectTimer.current); client.current?.dispose(); if (ratingTimer.current) clearTimeout(ratingTimer.current) }, [])
  const showState = (state: PublicMatchState) => {
    completed.current = state.status === 'completed' || state.status === 'cancelled'
    setStatus(state.status === 'completed' ? `Completed · ${state.result === 'draw' ? 'Draw' : `${state.result} wins`}` : `${state.status} · ${state.sideToMove} to move`)
    if (state.status !== 'completed' || state.mode !== 'ranked') return
    if (ratingRequested.current === state.matchId) return
    ratingRequested.current = state.matchId
    setRating('Rating update pending')
    const readRating = () => { void competitiveApi.matchRating(state.matchId).then((result) => { if (result.status === 'settled') setRating(`${result.pool} rating: ${result.before} ${result.delta >= 0 ? '+' : ''}${result.delta} → ${result.after} · ${result.rank}`); else if (result.status === 'pending') ratingTimer.current = setTimeout(readRating, 3000); else setRating('This result was not rated.') }).catch(() => { setRating('Rating update pending'); ratingTimer.current = setTimeout(readRating, 3000) }) }
    readRating()
  }
  const connect = (chosenFile = file, chosenLanguage = language) => {
    if (!chosenFile || !matchId || stopped.current || completed.current) return
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'; const socket = new WebSocket(`${protocol}//${window.location.host}/matches/${matchId}/ws`)
    socket.onopen = () => { if (stopped.current) { socket.close(); return }; client.current = createLocalMatchClient({ matchId, userId: user.id, file: chosenFile, language: chosenLanguage, socket, onState: showState, onError: message => setStatus(message) }); setConnected(true); setStatus('Connected. Waiting for authoritative match state…') }
    socket.onerror = () => setStatus('Match connection unavailable. Reconnecting…')
    socket.onclose = () => {
      setConnected(false); client.current?.dispose(); client.current = null
      if (stopped.current || completed.current) return
      setStatus('Connection paused. Reconnecting to authoritative match state…')
      reconnectTimer.current = setTimeout(() => connect(chosenFile, chosenLanguage), 2000)
    }
  }
  return <AppShell user={user} busy={false} logout={logout}><main className="play-page" aria-labelledby="match-title"><p className="eyebrow">MATCH</p><h1 id="match-title">Authoritative arena match</h1><p role="status" aria-live="polite">{status}</p>{rating && <p role="status" aria-live="polite">{rating}</p>}<section className="play-card"><label>Bot file<input type="file" accept=".js,.py" onChange={event => { const selected = event.target.files?.[0] ?? null; setFile(selected); setLanguage(selected?.name.endsWith('.py') ? 'Python' : 'JavaScript') }} /></label><button className="button primary" type="button" disabled={!file || connected} onClick={() => connect()}>{connected ? 'Connected' : 'Join match'}</button><button className="button" type="button" disabled={!connected} onClick={() => client.current?.ready()}>Ready</button></section></main></AppShell>
}
