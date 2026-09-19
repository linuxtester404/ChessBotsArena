import { defineConfig } from 'drizzle-kit'

// No fallback DATABASE_URL may be embedded in production source. The value
// must come exclusively from the environment. Migration generation is offline
// (schema-only) and does not require it; operations that do require a
// connection fail clearly when it is absent.
const databaseUrl = process.env.DATABASE_URL

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/identity/schema.ts',
  out: './drizzle',
  dbCredentials:
    databaseUrl === undefined || databaseUrl.length === 0
      ? undefined
      : { url: databaseUrl },
})
