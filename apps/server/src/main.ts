import { createApp } from './app'
import { createDatabaseFromEnv, createPostgresRegistrationStore, listPublicUsers } from './identity/postgres'
import { createLoginRateLimiter } from './identity/login'
import { createRecoveryRateLimiter, createRecoveryService } from './identity/recovery'
import { createRegistrationService } from './identity/registration'
import { createIdentityService } from './identity/service'
import { MatchService } from './match/service'
import { MatchmakingService } from './match/matchmaking'
import { createPostgresMatchRepository } from './match/persistence'
import { createPostgresMatchmakingRepository } from './match/matchmaking'
import { createCompetitiveService } from './competitive/service'
import { createPublicReadService } from './public/service'
import { careerStats, ratingEvents, ratingProfiles, seasonStats } from './identity/schema'
import { TournamentService } from './tournament/service'
import { createPostgresTournamentRepository } from './tournament/persistence'
import { readServerConfig } from './config'

const config = readServerConfig()
const database = createDatabaseFromEnv()
const store = createPostgresRegistrationStore(database.db)
const registration = createRegistrationService(store)
const session = createIdentityService(store)
const loginRateLimiter = createLoginRateLimiter(store)
const recoveryRateLimiter = createRecoveryRateLimiter(store)
const recovery = createRecoveryService(store)
const matchRepository = createPostgresMatchRepository(database.db)
const competitive = createCompetitiveService(database.db)
const publicReads = createPublicReadService({
  listMatches: () => matchRepository.listAll(),
  listUsers: async () => (await listPublicUsers(database.db)).map((row) => ({ userId: row.userId, username: row.username, botName: row.botName, status: row.status })),
  listRatings: async () => (await database.db.select().from(ratingProfiles)).map((row: any) => ({ userId: row.userId, pool: row.pool, rating: row.rating, matches: row.matches, wins: row.wins, draws: row.draws, losses: row.losses, lastRatedAt: row.lastRatedAt ? new Date(row.lastRatedAt) : null })),
  listRatingEvents: async () => (await database.db.select().from(ratingEvents)).map((row: any) => ({ matchId: row.matchId, userId: row.userId, pool: row.pool, before: row.before, after: row.after, delta: row.delta })),
  listCareerStats: async () => (await database.db.select().from(careerStats)).map((row: any) => ({ userId: row.userId, matches: row.matches, wins: row.wins, draws: row.draws, losses: row.losses })),
  currentSeason: async () => { const row = await competitive.currentSeason(); return row ? { id: row.id, name: row.name, startsAt: new Date(row.startsAt), endsAt: new Date(row.endsAt), status: row.status } : null },
  listSeasonStats: async (seasonId) => (await database.db.select().from(seasonStats)).filter((row: any) => row.seasonId === seasonId).map((row: any) => ({ seasonId: row.seasonId, userId: row.userId, pool: row.pool, matches: row.matches, wins: row.wins, draws: row.draws, losses: row.losses })),
})
async function start() {
  let publicUsers = await listPublicUsers(database.db)
  const refreshUsers = setInterval(() => { void listPublicUsers(database.db).then((rows) => { publicUsers = rows }).catch(() => undefined) }, 5_000); refreshUsers.unref?.()
  const matches = new MatchService(undefined, undefined, undefined, true, matchRepository)
  await matches.restoreAll()
  matches.subscribeDurableCompletion((snapshot) => { if (snapshot.mode === 'ranked') void competitive.settle(snapshot.id).catch(() => undefined) })
  await competitive.retryPending()
  const retrySettlements = setInterval(() => { void competitive.retryPending().catch(() => undefined) }, 30_000); retrySettlements.unref?.()
  const matchmaking = new MatchmakingService(matches, () => publicUsers, undefined, createPostgresMatchmakingRepository(database.db))
  await matchmaking.restoreAll()
  const tournaments = new TournamentService(matches, () => publicUsers, undefined, createPostgresTournamentRepository(database.db))
  await tournaments.restoreAll()
  const retryTournamentProgress = setInterval(() => { void tournaments.reconcileCompleted().catch(() => undefined) }, 30_000); retryTournamentProgress.unref?.()
  const app = createApp({ appOrigin: config.appOrigin, production: config.environment === 'production', crossSiteCookies: config.crossSiteCookies, logLevel: config.logLevel, readiness: database.ready, registration, session, loginRateLimiter, recovery, recoveryRateLimiter, matches, matchmaking, competitive, publicReads, tournaments, opponents: async (query, userId) => publicUsers.filter((user) => user.userId !== userId && user.status === 'active' && `${user.username} ${user.botName}`.toLowerCase().includes(query.toLowerCase())).slice(0, 20) })
  await app.listen({ port: config.port, host: config.host })
}
start().catch(() => { console.error('Server startup failed; check configuration and dependency readiness.'); process.exit(1) })
