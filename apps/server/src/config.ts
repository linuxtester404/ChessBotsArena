export type ServerConfig = {
  environment: 'development' | 'test' | 'production'
  deploymentTier: 'staging' | 'production' | null
  stagingTournamentOperatorEnabled: boolean
  stagingTournamentOperatorToken: string | null
  appOrigin: string
  runnerOrigin: string | null
  crossSiteCookies: boolean
  databaseUrl: string
  port: number
  host: string
  logLevel: 'silent' | 'error' | 'info'
}

function origin(value: string | undefined, name: string, secure: boolean): URL {
  if (!value || value.includes('*')) throw new Error(`${name} must be an exact origin`)
  let url: URL
  try { url = new URL(value) } catch { throw new Error(`${name} must be an exact origin`) }
  if (url.origin !== value || url.username || url.password || !['http:', 'https:'].includes(url.protocol) || (secure && url.protocol !== 'https:')) throw new Error(`${name} must be an exact${secure ? ' HTTPS' : ''} origin`)
  return url
}

/** Validate all startup inputs before constructing services or opening a pool. */
export function readServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const environment = env.NODE_ENV ?? 'development'
  if (!['development', 'test', 'production'].includes(environment)) throw new Error('NODE_ENV is invalid')
  const production = environment === 'production'
  const deploymentTier = env.CBA_DEPLOYMENT_TIER
  if (deploymentTier !== undefined && deploymentTier !== 'staging' && deploymentTier !== 'production') throw new Error('CBA_DEPLOYMENT_TIER is invalid')
  const operatorEnabledValue = env.CBA_STAGING_TOURNAMENT_OPERATOR_ENABLED
  if (operatorEnabledValue !== undefined && operatorEnabledValue !== 'true' && operatorEnabledValue !== 'false') throw new Error('CBA_STAGING_TOURNAMENT_OPERATOR_ENABLED is invalid')
  const stagingTournamentOperatorEnabled = operatorEnabledValue === 'true'
  const stagingTournamentOperatorToken = env.CBA_STAGING_TOURNAMENT_OPERATOR_TOKEN ?? null
  if (stagingTournamentOperatorEnabled && (deploymentTier !== 'staging' || env.CBA_APP_ORIGIN !== 'https://staging.chessbotsarena.com' || !stagingTournamentOperatorToken || !/^[A-Za-z0-9_-]{43}$/.test(stagingTournamentOperatorToken) || Buffer.from(stagingTournamentOperatorToken, 'base64url').length !== 32)) {
    throw new Error('The staging tournament operator requires the staging deployment tier, exact staging origin, and a 32-byte token')
  }
  const crossSiteCookies = env.CBA_CROSS_SITE_COOKIES === 'true'
  if (env.CBA_CROSS_SITE_COOKIES !== undefined && env.CBA_CROSS_SITE_COOKIES !== 'true' && env.CBA_CROSS_SITE_COOKIES !== 'false') throw new Error('CBA_CROSS_SITE_COOKIES is invalid')
  if (crossSiteCookies && !production) throw new Error('CBA_CROSS_SITE_COOKIES requires production')
  const appOrigin = origin(env.CBA_APP_ORIGIN, 'CBA_APP_ORIGIN', production)
  const runnerOrigin = env.CBA_RUNNER_ORIGIN ? origin(env.CBA_RUNNER_ORIGIN, 'CBA_RUNNER_ORIGIN', production) : null
  if (production && (!runnerOrigin || runnerOrigin.hostname === appOrigin.hostname)) throw new Error('CBA_RUNNER_ORIGIN must use a separate HTTPS hostname')
  const databaseUrl = env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL is required')
  let database: URL
  try { database = new URL(databaseUrl) } catch { throw new Error('DATABASE_URL is invalid') }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !database.hostname) throw new Error('DATABASE_URL must be PostgreSQL')
  const pepper = env.CBA_CREDENTIAL_PEPPER
  if (!pepper || !/^[A-Za-z0-9_-]{43}$/.test(pepper) || Buffer.from(pepper, 'base64url').length !== 32) throw new Error('CBA_CREDENTIAL_PEPPER must be a 32-byte base64url secret')
  const port = Number(env.PORT ?? 3000)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('PORT is invalid')
  const host = env.HOST ?? '127.0.0.1'
  if (!host || /\s/.test(host)) throw new Error('HOST is invalid')
  if (env.CBA_TRUST_PROXY && env.CBA_TRUST_PROXY !== 'false') throw new Error('Trust proxy requires an approved deployment topology')
  const logLevel = env.CBA_LOG_LEVEL ?? (production ? 'info' : 'silent')
  if (!['silent', 'error', 'info'].includes(logLevel)) throw new Error('CBA_LOG_LEVEL is invalid')
  return { environment: environment as ServerConfig['environment'], deploymentTier: deploymentTier ?? null, stagingTournamentOperatorEnabled, stagingTournamentOperatorToken: stagingTournamentOperatorEnabled ? stagingTournamentOperatorToken : null, appOrigin: appOrigin.origin, runnerOrigin: runnerOrigin?.origin ?? null, crossSiteCookies, databaseUrl, port, host, logLevel: logLevel as ServerConfig['logLevel'] }
}
