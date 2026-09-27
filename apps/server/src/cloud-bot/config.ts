import type { S3CompatibleConfig } from './source.js'
import type { HttpCloudExecutorConfig } from './executor.js'

export type CloudBotConfig = { sourceKey: string; storage: S3CompatibleConfig; executor: HttpCloudExecutorConfig | null }
const storageNames = ['CBA_CLOUD_BOT_SOURCE_KEY', 'CBA_CLOUD_BOT_S3_ENDPOINT', 'CBA_CLOUD_BOT_S3_BUCKET', 'CBA_CLOUD_BOT_S3_REGION', 'CBA_CLOUD_BOT_S3_ACCESS_KEY_ID', 'CBA_CLOUD_BOT_S3_SECRET_ACCESS_KEY'] as const

/** Cloud Bot is disabled when wholly unconfigured and rejects partial configuration. */
export function readCloudBotConfig(env: Record<string, string | undefined> = process.env): CloudBotConfig | null {
  const configured = storageNames.map((name) => env[name]?.trim() ?? '')
  const executorEndpoint = env.CBA_CLOUD_BOT_EXECUTOR_URL?.trim() ?? ''
  const executorToken = env.CBA_CLOUD_BOT_EXECUTOR_TOKEN?.trim() ?? ''
  if (configured.every((value) => value === '') && !executorEndpoint && !executorToken) return null
  if (configured.some((value) => value === '')) throw new Error('Cloud Bot configuration is incomplete')
  if (!!executorEndpoint !== !!executorToken) throw new Error('Cloud Bot executor configuration is incomplete')
  const [sourceKey, endpoint, bucket, region, accessKeyId, secretAccessKey] = configured as [string, string, string, string, string, string]
  if (!/^[A-Za-z0-9_-]{43}$/.test(sourceKey) || Buffer.from(sourceKey, 'base64url').length !== 32) throw new Error('Cloud Bot key configuration is invalid')
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error()
  } catch { throw new Error('Cloud Bot storage configuration is invalid') }
  if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(bucket) || !/^[a-z0-9-]{1,32}$/.test(region) || accessKeyId.length > 256 || secretAccessKey.length > 512) throw new Error('Cloud Bot storage configuration is invalid')
  let executor: HttpCloudExecutorConfig | null = null
  if (executorEndpoint) {
    try {
      const url = new URL(executorEndpoint)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || executorToken.length < 32) throw new Error()
      executor = { endpoint: executorEndpoint, bearerToken: executorToken }
    } catch { throw new Error('Cloud Bot executor configuration is invalid') }
  }
  return { sourceKey, storage: { endpoint, bucket, region, accessKeyId, secretAccessKey }, executor }
}
