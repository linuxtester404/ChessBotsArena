export type StreamProvider = 'twitch' | 'kick'
export type OAuthProviderConfig = { clientId: string; clientSecret: string; redirectUri: string }
export type StreamingConfig = { tokenKey: string; providers: Partial<Record<StreamProvider, OAuthProviderConfig>> }

const names = {
  twitch: ['CBA_TWITCH_CLIENT_ID', 'CBA_TWITCH_CLIENT_SECRET', 'CBA_TWITCH_REDIRECT_URI'],
  kick: ['CBA_KICK_CLIENT_ID', 'CBA_KICK_CLIENT_SECRET', 'CBA_KICK_REDIRECT_URI'],
} as const

/** Provider credentials are deployment-only; incomplete sets fail closed. */
export function readStreamingConfig(env: Record<string, string | undefined> = process.env): StreamingConfig | null {
  const key = env.CBA_STREAMING_TOKEN_KEY?.trim() ?? ''
  const providers: StreamingConfig['providers'] = {}
  let configured = false
  for (const provider of ['twitch', 'kick'] as const) {
    const values = names[provider].map((name) => env[name]?.trim() ?? '')
    if (values.every((value) => value === '')) continue
    if (values.some((value) => value === '')) throw new Error(`${provider} streaming configuration is incomplete`)
    const [clientId, clientSecret, redirectUri] = values as [string, string, string]
    let redirect: URL
    try { redirect = new URL(redirectUri) } catch { throw new Error(`${provider} streaming configuration is invalid`) }
    if (redirect.protocol !== 'https:' || redirect.username || redirect.password || redirect.search || redirect.hash || redirect.pathname !== `/streaming/${provider}/callback` || !/^[A-Za-z0-9._-]{1,128}$/.test(clientId) || clientSecret.length < 16 || clientSecret.length > 512) throw new Error(`${provider} streaming configuration is invalid`)
    providers[provider] = { clientId, clientSecret, redirectUri }
    configured = true
  }
  if (!configured && !key) return null
  if (!/^[A-Za-z0-9_-]{43}$/.test(key) || Buffer.from(key, 'base64url').length !== 32) throw new Error('Streaming token encryption key is unavailable')
  return { tokenKey: key, providers }
}
