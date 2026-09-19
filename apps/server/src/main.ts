import { createApp } from './app'
import { createDatabaseFromEnv, createPostgresRegistrationStore } from './identity/postgres'
import { createRegistrationService } from './identity/registration'

const database = createDatabaseFromEnv()
const registration = createRegistrationService(createPostgresRegistrationStore(database.db))
const app = createApp({ appOrigin: process.env.CBA_APP_ORIGIN ?? '', registration })

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '127.0.0.1'

app.listen({ port, host }).catch((error) => {
  app.log.error(error)
  process.exit(1)
})
