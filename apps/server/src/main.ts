import { createApp } from './app'
import { createDatabaseFromEnv, createPostgresRegistrationStore } from './identity/postgres'
import { createLoginRateLimiter } from './identity/login'
import { createRegistrationService } from './identity/registration'
import { createIdentityService } from './identity/service'

const database = createDatabaseFromEnv()
const store = createPostgresRegistrationStore(database.db)
const registration = createRegistrationService(store)
const session = createIdentityService(store)
const loginRateLimiter = createLoginRateLimiter(store)
const app = createApp({ appOrigin: process.env.CBA_APP_ORIGIN ?? '', registration, session, loginRateLimiter })

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '127.0.0.1'

app.listen({ port, host }).catch((error) => {
  app.log.error(error)
  process.exit(1)
})
