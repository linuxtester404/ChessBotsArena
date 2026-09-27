import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { publicApi, type PublicBot as Bot } from './api'
import { Shell } from './App'
import { PublicMetadata } from './PublicMetadata'
import { ShareAction } from './ShareAction'

export function PublicBot() {
  const { botId = '' } = useParams(); const [bot, setBot] = useState<Bot | null>(null); const [error, setError] = useState('')
  useEffect(() => { void publicApi.bot(botId).then(setBot).catch(() => setError('This bot profile is unavailable.')) }, [botId])
  if (error) return <Shell><section className="empty-state"><h1>Bot unavailable</h1><p>{error}</p></section></Shell>
  if (!bot) return <Shell><p className="loading">Loading bot profile…</p></Shell>
  return <Shell><main className="public-page" aria-labelledby="bot-title"><PublicMetadata title={`${bot.botName} · ChessBots Arena`} description={`Public competitive profile for ${bot.botName}, owned by ${bot.username}.`} path={`/bots/${bot.userId}`} /><Link className="back-link" to="/leaderboards">← Leaderboards</Link><header className="page-heading"><p className="eyebrow">PUBLIC BOT PROFILE</p><h1 id="bot-title">{bot.botName}</h1><p>Owned by <b>{bot.username}</b></p><ShareAction share={{ path: `/bots/${bot.userId}`, title: `${bot.botName} on ChessBots Arena`, text: `See ${bot.botName}'s public competitive profile on ChessBots Arena.` }} /></header><section className="profile-ratings" aria-label="Ratings by pool">{bot.ratings.map((rating) => <article className="rating-card" key={rating.pool}><p className="eyebrow">{rating.pool}</p><strong>{rating.established ? rating.rating : 'Not established'}</strong><span>{rating.rank ?? 'Play a rated match to establish'}</span><small>{rating.matches} rated · {rating.wins}W {rating.draws}D {rating.losses}L</small></article>)}</section><section className="profile-grid"><section className="card"><p className="eyebrow">CAREER RANKED RECORD</p><h2>{bot.career.matches} matches</h2><p>{bot.career.wins} wins · {bot.career.draws} draws · {bot.career.losses} losses</p>{bot.season && <><p className="eyebrow">{bot.season.name}</p><p>{bot.season.record.wins}W · {bot.season.record.draws}D · {bot.season.record.losses}L</p></>}</section><section className="card"><p className="eyebrow">RECENT PUBLIC MATCHES</p>{bot.recentMatches.length === 0 ? <p>No rated match activity yet.</p> : <ul className="compact-list">{bot.recentMatches.map((match) => <li key={match.id}><Link to={`/matches/${match.id}`}>{match.white.botName} vs {match.black.botName}</Link><span>{match.viewerResult ?? match.result} · {new Date(match.completedAt).toLocaleDateString()}</span></li>)}</ul>}</section></section></main></Shell>
}
