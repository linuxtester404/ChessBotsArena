import { useEffect, useState } from 'react'
import { competitiveApi, type CompetitiveProfile as Profile, type RankedRecord } from './api'

const labels = { blitz: 'Blitz', rapid: 'Rapid', long: 'Long' }
const recordText = (record: RankedRecord) => `${record.wins} win${record.wins === 1 ? '' : 's'}, ${record.draws} draw${record.draws === 1 ? '' : 's'}, ${record.losses} loss${record.losses === 1 ? '' : 'es'}`

export function CompetitiveProfile() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => { let active = true; competitiveApi.profile().then((value) => { if (active) setProfile(value) }).catch(() => { if (active) setError(true) }); return () => { active = false } }, [])
  return <>
    <section className="dashboard-card profile-card" aria-labelledby="profile-title">
      <p className="eyebrow">COMPETITIVE PROFILE</p><h2 id="profile-title">Ratings and ranks</h2>
      {error ? <p role="status">Competitive profile is temporarily unavailable.</p> : !profile ? <p role="status">Loading competitive profile…</p> : <div className="competitive-pools">{profile.pools.map((item) => <section key={item.pool} aria-label={`${labels[item.pool]} rating`}><h3>{labels[item.pool]}</h3><dl><div><dt>Rating</dt><dd>{item.established ? item.rating : 'Not established'}</dd></div><div><dt>Rank</dt><dd>{item.established ? item.rank : 'Not established'}</dd></div></dl></section>)}</div>}
    </section>
    <section className="dashboard-card" aria-labelledby="season-title"><p className="eyebrow">SEASON</p><h2 id="season-title">{profile?.season?.name ?? (error ? 'Season unavailable' : profile ? 'No active season' : 'Loading season…')}</h2>{profile?.season ? <p>Ranked record: {recordText(profile.season.record)}.</p> : profile ? <p>Season statistics will appear when a season is active.</p> : null}</section>
    <section className="dashboard-card" aria-labelledby="career-title"><p className="eyebrow">CAREER</p><h2 id="career-title">Ranked record</h2><p>{profile ? recordText(profile.career) : error ? 'Ranked record unavailable.' : 'Loading ranked record…'}</p></section>
  </>
}
