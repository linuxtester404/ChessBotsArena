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
import { readCloudBotConfig } from './cloud-bot/config'
import { CloudBotService } from './cloud-bot/service'
import { EnvironmentCloudBotKeyProvider, S3CompatibleEncryptedObjectStore } from './cloud-bot/source'
import { createPostgresCloudBotRepository } from './cloud-bot/persistence'
import { HttpCloudBotExecutor } from './cloud-bot/executor'
import { CloudBotMatchDriver } from './cloud-bot/match-driver'
import { AutoRivalryScheduler } from './cloud-bot/auto-rivalry'
import { createPostgresAutoRivalryRepository } from './cloud-bot/auto-rivalry-persistence'
import { eq } from 'drizzle-orm'
import { readStreamingConfig } from './streaming/config.js'
import { StreamingIntegrationService } from './streaming/service.js'
import { createPostgresStreamingRepository } from './streaming/persistence.js'

const config = readServerConfig()
const cloudBotConfig = readCloudBotConfig()
const streamingConfig = readStreamingConfig()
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
  const cloudExecutor = cloudBotConfig?.executor ? new HttpCloudBotExecutor(cloudBotConfig.executor) : undefined
  const cloudBots = cloudBotConfig ? new CloudBotService(createPostgresCloudBotRepository(database.db),
    new S3CompatibleEncryptedObjectStore(cloudBotConfig.storage), new EnvironmentCloudBotKeyProvider(cloudBotConfig.sourceKey), undefined, !!cloudExecutor) : undefined
  const streaming = streamingConfig ? new StreamingIntegrationService(createPostgresStreamingRepository(database.db), new EnvironmentCloudBotKeyProvider(streamingConfig.tokenKey), streamingConfig) : undefined
  const autoRivalry = cloudBots && cloudExecutor ? new AutoRivalryScheduler(createPostgresAutoRivalryRepository(database.db), matches) : undefined
  matches.subscribeDurableCompletion((snapshot) => {
    if (snapshot.mode === 'ranked') void competitive.settle(snapshot.id).catch(() => undefined)
    if (snapshot.origin === 'auto-rivalry' && autoRivalry) void autoRivalry.onCompletion(snapshot).catch(() => undefined)
  })
  if (cloudBots && cloudExecutor && autoRivalry) {
    cloudBots.setAutoRivalryReady(true)
    new CloudBotMatchDriver(matches, cloudBots, cloudExecutor)
    for (const snapshot of await matchRepository.listAll()) {
      if (snapshot.origin !== 'auto-rivalry') continue
      if (snapshot.status === 'completed') await autoRivalry.onCompletion(snapshot)
      else if (snapshot.status === 'waiting') await autoRivalry.recoverWaiting(snapshot)
    }
    await matches.resumeAutomatedMatches()
    const scheduleAutoRivalry = setInterval(() => { void autoRivalry.runOnce().catch(() => undefined) }, 30_000); scheduleAutoRivalry.unref?.()
    void autoRivalry.runOnce().catch(() => undefined)
  }
  await competitive.retryPending()
  const retrySettlements = setInterval(() => { void competitive.retryPending().catch(() => undefined) }, 30_000); retrySettlements.unref?.()
  const matchmaking = new MatchmakingService(matches, () => publicUsers, undefined, createPostgresMatchmakingRepository(database.db))
  await matchmaking.restoreAll()
  const tournaments = new TournamentService(matches, () => publicUsers, undefined, createPostgresTournamentRepository(database.db))
  await tournaments.restoreAll()
  const retryTournamentProgress = setInterval(() => { void tournaments.reconcileCompleted().catch(() => undefined) }, 30_000); retryTournamentProgress.unref?.()
  const app = createApp({ appOrigin: config.appOrigin, production: config.environment === 'production', crossSiteCookies: config.crossSiteCookies, logLevel: config.logLevel, readiness: database.ready, registration, session, loginRateLimiter, recovery, recoveryRateLimiter, matches, matchmaking, competitive, publicReads, tournaments, cloudBots,
    autoRivalrySummary: async (userId) => {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
      const completed = (await matchRepository.listAll()).filter((match) => match.origin === 'auto-rivalry' && match.status === 'completed' && match.completedAt && new Date(match.completedAt) >= since && (match.whiteId === userId || match.blackId === userId))
      const eventRows = completed.length ? await database.db.select().from(ratingEvents).where(eq(ratingEvents.userId, userId)) : []
      const deltas = new Map(eventRows.filter((event: any) => completed.some((match) => match.id === event.matchId)).map((event: any) => [event.matchId, event.delta as number]))
      const names = new Map(publicUsers.map((entry) => [entry.userId, entry.botName]))
      const summary = completed.map((match) => {
        const side = match.whiteId === userId ? 'white' : 'black'
        return { matchId: match.id, opponent: names.get(side === 'white' ? match.blackId : match.whiteId) ?? 'Opponent bot', result: match.result === 'draw' ? 'draw' as const : match.result === side ? 'win' as const : 'loss' as const, ratingDelta: deltas.get(match.id) ?? null, completedAt: match.completedAt! }
      }).sort((a, b) => b.completedAt.localeCompare(a.completedAt))
      const settlementsPending = completed.filter((match) => !deltas.has(match.id)).length
      return { since: since.toISOString(), games: completed.length, wins: summary.filter((match) => match.result === 'win').length, draws: summary.filter((match) => match.result === 'draw').length, losses: summary.filter((match) => match.result === 'loss').length, ratingMovement: settlementsPending ? null : [...deltas.values()].reduce((sum, delta) => sum + delta, 0), settlementsPending, recent: summary.slice(0, 5) }
    },
    streaming,
    opponents: async (query, userId) => publicUsers.filter((user) => user.userId !== userId && user.status === 'active' && `${user.username} ${user.botName}`.toLowerCase().includes(query.toLowerCase())).slice(0, 20) })
  await app.listen({ port: config.port, host: config.host })
}
start().catch(() => { console.error('Server startup failed; check configuration and dependency readiness.'); process.exit(1) })
