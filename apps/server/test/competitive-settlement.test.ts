import { describe, expect, it } from 'vitest'
import { createCompetitiveService } from '../src/competitive/service'
import { careerStats, matches, ratingEvents, ratingProfiles, ratingSettlements, seasons, seasonStats } from '../src/identity/schema'

type MatchRow = { id: string; whiteUserId: string; blackUserId: string; status: string; mode: string; ratingPool: string | null; result: string | null; reason: string | null; startedAt: Date | null; completedAt: Date | null }
const completed = (id: string, whiteUserId: string, blackUserId: string, result: 'white' | 'black' | 'draw' = 'white', ratingPool = 'blitz'): MatchRow => ({ id, whiteUserId, blackUserId, status: 'completed', mode: 'ranked', ratingPool, result, reason: result === 'draw' ? 'stalemate' : 'checkmate', startedAt: new Date('2026-01-01'), completedAt: new Date('2026-01-02') })
const key = (userId: string, pool: string) => `${userId}:${pool}`

/** A transaction-shaped in-memory database. It serializes transactions and
 * rolls back every table on failure; the production adapter uses row locks. */
class TransactionDatabase {
  matches = new Map<string, MatchRow>()
  profiles = new Map<string, any>()
  settlements = new Map<string, any>()
  events: any[] = []
  career = new Map<string, any>()
  seasonRows = new Map<string, any>()
  activeSeason: { id: string; status: string; startsAt: Date; endsAt: Date; activatedAt: Date; completedAt: Date | null } | null = null
  failEventOnce = false
  private sequence: string[] = []
  private chain: Promise<void> = Promise.resolve()
  select() { return { from: (table: unknown) => { const builder = { where: () => builder, limit: () => builder, then: (resolve: (rows: any[]) => void) => Promise.resolve(table === matches ? [...this.matches.values()] : table === ratingEvents ? this.events : []).then(resolve) }; return builder } } }
  enqueueMatch(id: string) { this.sequence.push(id) }
  async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    let release!: () => void
    const prior = this.chain
    this.chain = new Promise<void>((resolve) => { release = resolve })
    await prior
    const id = this.sequence.shift()!
    const backup = structuredClone({ profiles: this.profiles, settlements: this.settlements, events: this.events, career: this.career, seasonRows: this.seasonRows })
    let selectedUser = ''
    let selectedPool = ''
    let profileUpdateIndex = 0
    const executeInsert = (table: unknown, row: any) => {
      if (table === ratingProfiles) { selectedUser = row.userId; selectedPool = row.pool; if (!this.profiles.has(key(row.userId, row.pool))) this.profiles.set(key(row.userId, row.pool), { ...row, matches: 0, wins: 0, draws: 0, losses: 0 }) }
      if (table === ratingSettlements) this.settlements.set(row.matchId, row)
      if (table === ratingEvents) {
        if (this.failEventOnce) { this.failEventOnce = false; throw new Error('transient persistence failure') }
        this.events.push(row)
        const profile = this.profiles.get(key(row.userId, row.pool))
        profile.matches++
        profile[row.score === 2 ? 'wins' : row.score === 1 ? 'draws' : 'losses']++
      }
      if (table === careerStats || table === seasonStats) {
        const target = table === careerStats ? this.career : this.seasonRows
        const id = table === careerStats ? row.userId : `${row.seasonId}:${row.userId}:${row.pool}`
        const old = target.get(id)
        target.set(id, old ? { ...row, matches: old.matches + row.matches, wins: old.wins + row.wins, draws: old.draws + row.draws, losses: old.losses + row.losses } : row)
      }
    }
    const rowsFor = (table: unknown) => table === matches ? [this.matches.get(id)].filter(Boolean) : table === ratingSettlements ? [this.settlements.get(id)].filter(Boolean) : table === ratingProfiles ? [this.profiles.get(key(selectedUser, selectedPool))].filter(Boolean) : table === seasons ? [this.activeSeason].filter(Boolean) : []
    const tx = {
      select: () => ({ from: (table: unknown) => { const builder = { where: () => builder, orderBy: () => builder, for: () => builder, limit: () => builder, then: (resolve: (rows: any[]) => void) => Promise.resolve(rowsFor(table)).then(resolve) }; return builder } }),
      insert: (table: unknown) => ({ values: (row: any) => { const builder = { onConflictDoNothing: () => builder, onConflictDoUpdate: () => builder, then: (resolve: (value: unknown) => void) => { executeInsert(table, row); return Promise.resolve().then(resolve) } }; return builder } }),
      update: (table: unknown) => ({ set: (value: any) => ({ where: () => ({ then: (resolve: (value: unknown) => void) => { if (table === ratingProfiles) { const userId = profileUpdateIndex++ === 0 ? this.matches.get(id)!.whiteUserId : this.matches.get(id)!.blackUserId; this.profiles.get(key(userId, selectedPool)).rating = value.rating } return Promise.resolve().then(resolve) } }) }) }),
    }
    try { return await fn(tx) } catch (error) { this.profiles = backup.profiles; this.settlements = backup.settlements; this.events = backup.events; this.career = backup.career; this.seasonRows = backup.seasonRows; throw error } finally { release() }
  }
}

describe('atomic rating settlement', () => {
  it('applies both players once under concurrent duplicate delivery', async () => {
    const db = new TransactionDatabase(); db.matches.set('m1', completed('m1', 'a', 'b'))
    db.enqueueMatch('m1'); db.enqueueMatch('m1')
    const service = createCompetitiveService(db)
    expect(await Promise.all([service.settle('m1'), service.settle('m1')])).toEqual(['settled', 'already-settled'])
    expect(db.settlements.size).toBe(1)
    expect(db.events).toHaveLength(2)
    expect(db.profiles.get('a:blitz')).toMatchObject({ rating: 1216, matches: 1, wins: 1 })
    expect(db.profiles.get('b:blitz')).toMatchObject({ rating: 1184, matches: 1, losses: 1 })
    expect(db.career.get('a').wins).toBe(1)
  })
  it('rolls back both players and retries after a transient failure', async () => {
    const db = new TransactionDatabase(); db.matches.set('m1', completed('m1', 'a', 'b')); db.failEventOnce = true
    db.enqueueMatch('m1'); const service = createCompetitiveService(db)
    await expect(service.settle('m1')).rejects.toThrow('transient')
    expect(db.profiles.size).toBe(0); expect(db.events).toHaveLength(0); expect(db.settlements.size).toBe(0)
    db.enqueueMatch('m1'); expect(await service.settle('m1')).toBe('settled')
    expect(db.events).toHaveLength(2)
  })
  it('settles two matches sharing a player without losing either update', async () => {
    const db = new TransactionDatabase(); db.matches.set('m1', completed('m1', 'a', 'b')); db.matches.set('m2', completed('m2', 'a', 'c', 'black'))
    db.enqueueMatch('m1'); db.enqueueMatch('m2'); const service = createCompetitiveService(db)
    expect(await Promise.all([service.settle('m1'), service.settle('m2')])).toEqual(['settled', 'settled'])
    expect(db.profiles.get('a:blitz').matches).toBe(2)
    expect(db.career.get('a')).toMatchObject({ matches: 2, wins: 1, losses: 1 })
    expect(db.events).toHaveLength(4)
  })
  it('keeps each rating pool independent and records only active-season stats', async () => {
    const db = new TransactionDatabase(); db.activeSeason = { id: 'season-1', status: 'completed', startsAt: new Date('2026-01-01'), endsAt: new Date('2026-03-01'), activatedAt: new Date('2026-01-01'), completedAt: new Date('2026-02-01') }; db.matches.set('m1', completed('m1', 'a', 'b', 'draw', 'rapid')); db.matches.set('m2', completed('m2', 'a', 'c', 'white', 'long'))
    db.enqueueMatch('m1'); db.enqueueMatch('m2'); const service = createCompetitiveService(db)
    await service.settle('m1'); db.activeSeason = null; await service.settle('m2')
    expect(db.profiles.get('a:rapid').rating).toBe(1200)
    expect(db.profiles.get('a:long').rating).toBe(1216)
    expect(db.profiles.has('a:blitz')).toBe(false)
    expect(db.seasonRows.get('season-1:a:rapid')).toMatchObject({ matches: 1, draws: 1 })
    expect(db.seasonRows.has('season-1:a:long')).toBe(false)
    expect(db.career.get('a')).toMatchObject({ matches: 2, wins: 1, draws: 1 })
  })
  it('never rates cancelled or unranked matches', async () => {
    const db = new TransactionDatabase(); db.matches.set('m1', { ...completed('m1', 'a', 'b'), mode: 'unranked' }); db.matches.set('m2', { ...completed('m2', 'a', 'b'), reason: 'cancelled' })
    db.enqueueMatch('m1'); db.enqueueMatch('m2'); const service = createCompetitiveService(db)
    expect(await service.settle('m1')).toBe('ineligible'); expect(await service.settle('m2')).toBe('ineligible')
    expect(db.profiles.size).toBe(0); expect(db.events).toHaveLength(0)
  })
  it('shows a just-completed ranked result as pending until the durable result and event arrive', async () => {
    const db = new TransactionDatabase(); db.matches.set('m1', { ...completed('m1', 'a', 'b'), status: 'active' })
    const service = createCompetitiveService(db)
    expect(await service.ratingForMatch('m1', 'a')).toEqual({ status: 'pending' })
    expect(await service.ratingForMatch('m1', 'stranger')).toBeNull()
    db.matches.set('m1', completed('m1', 'a', 'b'))
    expect(await service.ratingForMatch('m1', 'a')).toEqual({ status: 'pending' })
    db.enqueueMatch('m1'); await service.settle('m1')
    expect(await service.ratingForMatch('m1', 'a')).toMatchObject({ status: 'settled', before: 1200, after: 1216, delta: 16, rank: 'Silver' })
  })
  it('reads three pools and a permanent ranked career record from one transaction snapshot', async () => {
    const storage = new TransactionDatabase(); storage.matches.set('m1', completed('m1', 'a', 'b', 'white', 'rapid')); storage.enqueueMatch('m1')
    await createCompetitiveService(storage).settle('m1')
    const readDb = { transaction: async (fn: (tx: any) => Promise<unknown>, config: unknown) => {
      expect(config).toEqual({ isolationLevel: 'repeatable read', accessMode: 'read only' })
      const snapshot = structuredClone({ profile: storage.profiles.get('a:rapid'), career: storage.career.get('a') })
      let reads = 0
      return fn({ select: () => ({ from: (table: unknown) => {
        const builder = { where: () => builder, limit: () => builder, then: (resolve: (rows: any[]) => void) => {
          if (++reads === 1) storage.career.set('a', { matches: 999, wins: 999, draws: 0, losses: 0 })
          return Promise.resolve(table === ratingProfiles ? [snapshot.profile] : table === careerStats ? [snapshot.career] : []).then(resolve)
        } }
        return builder
      } }) })
    } }
    const profile = await createCompetitiveService(readDb).profile('a')
    expect(profile.pools.map((row: any) => row.pool)).toEqual(['blitz', 'rapid', 'long'])
    expect(profile.pools[0]).toMatchObject({ established: false, rating: null, rank: null })
    expect(profile.pools[1]).toMatchObject({ established: true, rating: 1216, rank: 'Silver' })
    expect(profile.pools[2]).toMatchObject({ established: false, rating: null, rank: null })
    expect(profile.career).toMatchObject({ matches: 1, wins: 1, draws: 0, losses: 0 })
  })
})

class SeasonDatabase {
  rows = new Map<string, any>()
  target = ''
  private selected = 0
  private query = (inside: boolean) => ({
    from: (_table: unknown) => {
      const builder = { where: () => builder, for: () => builder, limit: () => builder, then: (resolve: (rows: any[]) => void) => {
        const row = inside && this.selected++ === 0 ? this.rows.get(this.target) : [...this.rows.values()].find((season) => season.status === 'active')
        return Promise.resolve(row ? [row] : []).then(resolve)
      } }
      return builder
    },
  })
  select() { return this.query(false) }
  insert(_table: unknown) { return { values: (row: any) => ({ returning: async () => { const created = { id: `season-${this.rows.size + 1}`, ...row }; this.rows.set(created.id, created); return [created] } }) } }
  async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    this.selected = 0
    const tx = { select: () => this.query(true), update: (_table: unknown) => ({ set: (value: any) => ({ where: () => ({ then: (resolve: (value: unknown) => void) => { Object.assign(this.rows.get(this.target), value); return Promise.resolve().then(resolve) } }) }) }) }
    return fn(tx)
  }
}

it('creates, activates, and completes seasons without resetting continuous Elo', async () => {
  const db = new SeasonDatabase(); const service = createCompetitiveService(db)
  const first = await service.createSeason('Season One', new Date('2026-01-01'), new Date('2026-03-01'))
  const second = await service.createSeason('Season Two', new Date('2026-03-01'), new Date('2026-06-01'))
  db.target = first.id; await service.activateSeason(first.id)
  expect((await service.currentSeason())?.id).toBe(first.id)
  db.target = second.id; await expect(service.activateSeason(second.id)).rejects.toThrow('already active')
  db.target = first.id; await service.completeSeason(first.id)
  expect(await service.currentSeason()).toBeNull()
  db.target = second.id; await service.activateSeason(second.id)
  expect((await service.currentSeason())?.id).toBe(second.id)
  expect(db.rows.get(first.id).status).toBe('completed')
  await expect(service.createSeason('Invalid', new Date('2026-03-01'), new Date('2026-01-01'))).rejects.toThrow('Invalid season')
})
