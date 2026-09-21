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

const database = createDatabaseFromEnv()
const store = createPostgresRegistrationStore(database.db)
const registration = createRegistrationService(store)
const session = createIdentityService(store)
const loginRateLimiter = createLoginRateLimiter(store)
const recoveryRateLimiter = createRecoveryRateLimiter(store)
const recovery = createRecoveryService(store)
const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '127.0.0.1'

async function start() {
  let publicUsers = await listPublicUsers(database.db)
  const refreshUsers = setInterval(() => { void listPublicUsers(database.db).then((rows) => { publicUsers = rows }).catch(() => undefined) }, 5_000); refreshUsers.unref?.()
  const matches = new MatchService(undefined, undefined, undefined, true, createPostgresMatchRepository(database.db))
  await matches.restoreAll()
  const competitive = createCompetitiveService(database.db)
  matches.subscribeDurableCompletion((snapshot) => { if (snapshot.mode === 'ranked') void competitive.settle(snapshot.id).catch(() => undefined) })
  await competitive.retryPending()
  const retrySettlements = setInterval(() => { void competitive.retryPending().catch(() => undefined) }, 30_000); retrySettlements.unref?.()
  const matchmaking = new MatchmakingService(matches, () => publicUsers, undefined, createPostgresMatchmakingRepository(database.db))
  await matchmaking.restoreAll()
  const app = createApp({ appOrigin: process.env.CBA_APP_ORIGIN ?? '', registration, session, loginRateLimiter, recovery, recoveryRateLimiter, matches, matchmaking, competitive, opponents: async (query, userId) => publicUsers.filter((user) => user.userId !== userId && user.status === 'active' && `${user.username} ${user.botName}`.toLowerCase().includes(query.toLowerCase())).slice(0, 20) })
  await app.listen({ port, host })
}
start().catch((error) => { console.error(error); process.exit(1) })
