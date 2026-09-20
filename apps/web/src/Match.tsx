import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import type { PublicIdentity } from './api'
import { AppShell } from './AppShell'
import { createLocalMatchClient } from './match-client'

export function Match({ user, logout }: { user: PublicIdentity; logout: () => void }) {
  const { matchId = '' } = useParams(); const [file, setFile] = useState<File | null>(null); const [language, setLanguage] = useState<'JavaScript' | 'Python'>('JavaScript'); const [status, setStatus] = useState('Choose your bot file to join the match.'); const [connected, setConnected] = useState(false); const client = useRef<ReturnType<typeof createLocalMatchClient> | null>(null)
  useEffect(() => () => client.current?.dispose(), [])
  const connect = () => {
    if (!file || !matchId) return
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'; const socket = new WebSocket(`${protocol}//${window.location.host}/matches/${matchId}/ws`)
    socket.onopen = () => { client.current = createLocalMatchClient({ matchId, userId: user.id, file, language, socket, onState: state => setStatus(`${state.status} · ${state.sideToMove} to move`), onError: message => setStatus(message) }); setConnected(true); setStatus('Connected. Ready to start your bot.') }
    socket.onerror = () => setStatus('Match connection unavailable.')
  }
  return <AppShell user={user} busy={false} logout={logout}><main className="play-page" aria-labelledby="match-title"><p className="eyebrow">MATCH</p><h1 id="match-title">Authoritative arena match</h1><p>{status}</p><section className="play-card"><label>Bot file<input type="file" accept=".js,.py" onChange={event => { const selected = event.target.files?.[0] ?? null; setFile(selected); setLanguage(selected?.name.endsWith('.py') ? 'Python' : 'JavaScript') }} /></label><button className="button primary" type="button" disabled={!file || connected} onClick={connect}>{connected ? 'Connected' : 'Join match'}</button><button className="button" type="button" disabled={!connected} onClick={() => client.current?.ready()}>Ready</button></section></main></AppShell>
}
