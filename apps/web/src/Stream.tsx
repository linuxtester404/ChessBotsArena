import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { isServerMessage, type PublicMatchState } from '@chessbots-arena/protocol'
import { publicApi, type PublicBot, type Tournament } from './api'
import { ChessBoard } from './ChessBoard'
import { webSocketUrl } from './endpoints'
import { PublicMetadata } from './PublicMetadata'
import { ShareAction } from './ShareAction'
import './stream.css'

type Player = { bot: string; owner: string; rating: number | null; rank: string | null }
type Layout = 'full' | 'compact' | 'board' | 'tournament'
type StreamState = Pick<PublicMatchState, 'whiteId' | 'blackId' | 'ratingPool' | 'fen' | 'clocks' | 'status' | 'result' | 'history'> & { sideToMove: 'white' | 'black'; moveNumber: number }
const clock = (value: number) => `${Math.floor(value / 60000)}:${String(Math.max(0, Math.ceil(value / 1000) % 60)).padStart(2, '0')}`

export function Stream() {
  const { matchId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const initial = params.get('layout')
  const layout: Layout = initial === 'compact' || initial === 'board' || initial === 'tournament' ? initial : 'full'
  const [state, setState] = useState<StreamState | null>(null)
  const [players, setPlayers] = useState<{ white: Player; black: Player }>({ white: { bot: 'White bot', owner: 'Owner', rating: null, rank: null }, black: { bot: 'Black bot', owner: 'Owner', rating: null, rank: null } })
  const [event, setEvent] = useState<Tournament | null>(null)
  const [status, setStatus] = useState('Connecting to public match state…')
  const [error, setError] = useState('')

  useEffect(() => {
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let delay = 750
    let socket: WebSocket | undefined
    let completed = false
    const syncCompleted = async () => {
      try {
        const match = await publicApi.match(matchId)
        if (stopped || match.mode !== 'ranked' || !match.completedAt) return
        const fields = match.fen.split(' ')
        setState({
          whiteId: match.white.userId, blackId: match.black.userId, ratingPool: match.ratingPool,
          fen: match.fen, clocks: match.clocks, status: 'completed', result: match.result,
          history: match.history, sideToMove: fields[1] === 'b' ? 'black' : 'white',
          moveNumber: Number(fields[5]) || 1,
        })
        completed = true
        setStatus('Completed public match state loaded.')
        setError('')
      } catch { /* Private, unranked, and unavailable matches stay unavailable. */ }
    }
    const connect = () => {
      if (stopped || completed) return
      setStatus('Connecting to public match state…')
      socket = new WebSocket(webSocketUrl(`/spectate/${encodeURIComponent(matchId)}/ws`))
      socket.onopen = () => { delay = 750; setError(''); setStatus('Connected to authoritative public state.') }
      socket.onmessage = (message) => {
        try {
          const value: unknown = JSON.parse(String(message.data))
          if (isServerMessage(value) && value.type === 'spectator-state') setState(value.state)
        } catch { setError('A live update could not be read safely.') }
      }
      socket.onerror = () => { setError('This match is not available to stream publicly.'); void syncCompleted() }
      socket.onclose = () => {
        if (!stopped && !completed) {
          void syncCompleted()
          setStatus('Connection paused; reconnecting to current public state…')
          retry = setTimeout(connect, delay)
          delay = Math.min(delay * 2, 15000)
        }
      }
    }
    connect()
    return () => { stopped = true; if (retry) clearTimeout(retry); socket?.close() }
  }, [matchId])

  useEffect(() => {
    if (!state) return
    let active = true
    void Promise.all([publicApi.bot(state.whiteId), publicApi.bot(state.blackId)]).then(([white, black]) => {
      if (active) setPlayers({ white: playerFor(white, state.ratingPool), black: playerFor(black, state.ratingPool) })
    }).catch(() => undefined)
    return () => { active = false }
  }, [state?.whiteId, state?.blackId, state?.ratingPool])

  useEffect(() => {
    let active = true
    void publicApi.tournaments().then(({ items }) => {
      const found = items.find((item) => item.rounds.some((round) => round.pairings.some((pairing) => pairing.matchId === matchId)))
      if (active) setEvent(found ?? null)
    }).catch(() => undefined)
    return () => { active = false }
  }, [matchId])

  const setLayout = (value: Layout) => {
    const next = new URLSearchParams(params)
    next.set('layout', value)
    setParams(next, { replace: true })
  }
  const lastMove = state?.history.at(-1)?.move
  const title = `${players.white.bot} vs ${players.black.bot} · ChessBots Arena`
  const description = state ? `Public ${state.status} chess match. Live state, clocks, and results are server authoritative.` : 'Public ChessBots Arena stream view.'
  const publicPath = `/stream/${encodeURIComponent(matchId)}${layout === 'full' ? '' : `?layout=${layout}`}`
  const boardOnly = layout === 'board'
  return <main className={`stream-page stream-${layout}`} aria-labelledby="stream-title"><PublicMetadata title={title} description={description} path={publicPath} />
    <header className="stream-header"><Link className="brand" to="/"><i>♞</i>ChessBots <b>Arena</b></Link>{!boardOnly ? <div><p className="eyebrow">PUBLIC STREAM VIEW</p><h1 id="stream-title">{players.white.bot} vs {players.black.bot}</h1><p>{event ? event.name : state?.ratingPool ? `${state.ratingPool} match` : 'ChessBots Arena match'}</p></div> : <h1 className="sr-only" id="stream-title">ChessBots Arena stream board</h1>}</header>
    {!boardOnly && <nav className="stream-tools" aria-label="Streamer layout"><span>Layout</span>{(['full', 'compact', 'board', 'tournament'] as const).map((choice) => <button type="button" key={choice} aria-pressed={layout === choice} onClick={() => setLayout(choice)}>{choice === 'full' ? '16:9 scene' : choice === 'compact' ? 'Compact overlay' : choice === 'board' ? 'Board only' : 'Tournament'}</button>)}<ShareAction share={{ path: publicPath, title, text: `Watch ${players.white.bot} vs ${players.black.bot} on ChessBots Arena.` }} /></nav>}
    {error && <p role="alert" className="error">{error}</p>}
    <section className="stream-stage">
      {!boardOnly && <article className={`stream-player stream-white${state?.sideToMove === 'white' ? ' stream-active' : ''}`}><p className="eyebrow">WHITE</p><h2>{players.white.bot}</h2><p>{players.white.owner}</p><strong>{players.white.rating ?? 'Unestablished'}{players.white.rank ? ` · ${players.white.rank}` : ''}</strong><time>{state ? clock(state.clocks.white) : '—:—'}</time></article>}
      <div className="stream-board">{state ? <ChessBoard fen={state.fen} label={`Read-only public stream board; ${state.sideToMove} to move`} /> : <div className="board-unavailable" role="status">Waiting for eligible public match state…</div>}<p className="stream-move" role="status" aria-live="polite">{state ? `${state.status.toUpperCase()} · Move ${state.moveNumber} · ${state.sideToMove} to move${lastMove ? ` · ${lastMove.from}–${lastMove.to}` : ''}` : status}</p></div>
      {!boardOnly && <article className={`stream-player stream-black${state?.sideToMove === 'black' ? ' stream-active' : ''}`}><p className="eyebrow">BLACK</p><h2>{players.black.bot}</h2><p>{players.black.owner}</p><strong>{players.black.rating ?? 'Unestablished'}{players.black.rank ? ` · ${players.black.rank}` : ''}</strong><time>{state ? clock(state.clocks.black) : '—:—'}</time></article>}
    </section>
    {!boardOnly && <footer className="stream-footer"><span>ChessBots Arena · Read only · No bot source included</span><span role="status" aria-live="polite">{status}</span></footer>}
  </main>
}

function playerFor(bot: PublicBot, pool: PublicMatchState['ratingPool']): Player {
  const rating = bot.ratings.find((item) => item.pool === pool && item.established)
  return { bot: bot.botName, owner: bot.username, rating: rating?.rating ?? null, rank: rating?.rank ?? null }
}
