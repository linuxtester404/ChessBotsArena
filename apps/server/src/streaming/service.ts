import { createHash, randomBytes } from 'node:crypto'
import { AesGcmCloudBotEncryption, type CloudBotKeyProvider } from '../cloud-bot/source.js'
import type { OAuthProviderConfig, StreamProvider, StreamingConfig } from './config.js'

type Tokens = { accessToken: string; refreshToken: string; expiresAt: number }
type PendingOAuth = { ownerId: string; provider: StreamProvider; stateDigest: string; verifierCiphertext: string; expiresAt: Date }
type StreamingConnection = { ownerId: string; provider: StreamProvider; externalUserId: string; displayName: string; encryptedTokens: string; connectedAt: Date }
export interface StreamingRepository {
  createPending(pending: PendingOAuth): Promise<void>
  consumePending(stateDigest: string, provider: StreamProvider, ownerId: string, now: Date): Promise<PendingOAuth | null>
  saveConnection(connection: StreamingConnection): Promise<void>
  getConnection(ownerId: string, provider: StreamProvider): Promise<StreamingConnection | null>
  deleteConnection(ownerId: string, provider: StreamProvider): Promise<void>
}

export type StreamConnectionStatus = { provider: StreamProvider; configured: boolean; connected: boolean; displayName: string | null; connectedAt: string | null }
export class StreamingIntegrationError extends Error { constructor(readonly code: 'unconfigured' | 'unauthorized' | 'invalid_callback' | 'provider_unavailable') { super(code) } }

/** OAuth tokens are encrypted in SQL; the browser only receives connection metadata. */
export class StreamingIntegrationService {
  private readonly encryption: AesGcmCloudBotEncryption
  constructor(private readonly repository: StreamingRepository, keys: CloudBotKeyProvider, private readonly config: StreamingConfig | null, private readonly now = () => new Date(), private readonly request: typeof fetch = fetch) {
    this.encryption = new AesGcmCloudBotEncryption(keys)
  }

  async status(ownerId: string): Promise<{ providers: StreamConnectionStatus[] }> {
    const providers = await Promise.all((['twitch', 'kick'] as const).map(async (provider) => {
      const connection = await this.repository.getConnection(ownerId, provider)
      return { provider, configured: !!this.config?.providers[provider], connected: !!connection, displayName: connection?.displayName ?? null, connectedAt: connection?.connectedAt.toISOString() ?? null }
    }))
    return { providers }
  }

  async start(ownerId: string, provider: StreamProvider): Promise<string> {
    const config = this.provider(provider)
    const state = randomBytes(32).toString('base64url')
    const stateDigest = digest(state)
    const verifier = provider === 'kick' ? randomBytes(32).toString('base64url') : ''
    let verifierCiphertext: string
    try { verifierCiphertext = Buffer.from(await this.encryption.encrypt(verifier, `${ownerId}/${provider}/${stateDigest}`)).toString('base64url') }
    catch { throw new StreamingIntegrationError('provider_unavailable') }
    await this.repository.createPending({ ownerId, provider, stateDigest, verifierCiphertext, expiresAt: new Date(this.now().getTime() + 10 * 60_000) })
    const url = new URL(provider === 'twitch' ? 'https://id.twitch.tv/oauth2/authorize' : 'https://id.kick.com/oauth/authorize')
    url.searchParams.set('response_type', 'code'); url.searchParams.set('client_id', config.clientId); url.searchParams.set('redirect_uri', config.redirectUri); url.searchParams.set('state', state)
    if (provider === 'kick') { url.searchParams.set('scope', 'user:read'); url.searchParams.set('code_challenge_method', 'S256'); url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url')) }
    return url.toString()
  }

  async complete(provider: StreamProvider, state: string, code: string, sessionOwnerId: string | null) {
    if (!sessionOwnerId || !/^[A-Za-z0-9_-]{32,256}$/.test(state) || !/^[A-Za-z0-9._~-]{1,2048}$/.test(code)) throw new StreamingIntegrationError('invalid_callback')
    const pending = await this.repository.consumePending(digest(state), provider, sessionOwnerId, this.now())
    if (!pending || pending.ownerId !== sessionOwnerId || pending.expiresAt <= this.now()) throw new StreamingIntegrationError('invalid_callback')
    const config = this.provider(provider)
    let verifier = ''
    try { verifier = await this.encryption.decrypt(Buffer.from(pending.verifierCiphertext, 'base64url'), `${pending.ownerId}/${provider}/${pending.stateDigest}`) }
    catch { throw new StreamingIntegrationError('provider_unavailable') }
    const tokens = await this.exchange(provider, config, code, verifier)
    const profile = await this.profile(provider, config, tokens.accessToken)
    const aad = `${pending.ownerId}/${provider}/${profile.id}`
    const encryptedTokens = Buffer.from(await this.encryption.encrypt(JSON.stringify(tokens), aad)).toString('base64url')
    await this.repository.saveConnection({ ownerId: pending.ownerId, provider, externalUserId: profile.id, displayName: profile.name, encryptedTokens, connectedAt: this.now() })
  }

  async disconnect(ownerId: string, provider: StreamProvider) {
    const connection = await this.repository.getConnection(ownerId, provider)
    if (!connection) return
    try {
      const tokens = JSON.parse(await this.encryption.decrypt(Buffer.from(connection.encryptedTokens, 'base64url'), `${ownerId}/${provider}/${connection.externalUserId}`)) as Tokens
      const config = this.provider(provider)
      const url = provider === 'twitch' ? 'https://id.twitch.tv/oauth2/revoke' : 'https://id.kick.com/oauth/revoke'
      const body = new URLSearchParams()
      if (provider === 'twitch') { body.set('client_id', config.clientId); body.set('token', tokens.accessToken) }
      else { body.set('token', tokens.refreshToken || tokens.accessToken); body.set('token_hint_type', tokens.refreshToken ? 'refresh_token' : 'access_token') }
      await this.request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(3000) })
    } catch { /* Local disconnection remains authoritative if revocation is unavailable. */ }
    await this.repository.deleteConnection(ownerId, provider)
  }

  private provider(provider: StreamProvider): OAuthProviderConfig {
    const config = this.config?.providers[provider]
    if (!config) throw new StreamingIntegrationError('unconfigured')
    return config
  }

  private async exchange(provider: StreamProvider, config: OAuthProviderConfig, code: string, verifier: string): Promise<Tokens> {
    const url = provider === 'twitch' ? 'https://id.twitch.tv/oauth2/token' : 'https://id.kick.com/oauth/token'
    const body = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, code, grant_type: 'authorization_code', redirect_uri: config.redirectUri })
    if (provider === 'kick') body.set('code_verifier', verifier)
    const value = await this.providerJson(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body })
    if (!isRecord(value) || typeof value.access_token !== 'string' || typeof value.refresh_token !== 'string' || typeof value.expires_in !== 'number' || !Number.isSafeInteger(value.expires_in) || value.expires_in <= 0) throw new StreamingIntegrationError('provider_unavailable')
    return { accessToken: value.access_token, refreshToken: value.refresh_token, expiresAt: this.now().getTime() + Number(value.expires_in) * 1000 }
  }

  private async profile(provider: StreamProvider, config: OAuthProviderConfig, accessToken: string): Promise<{ id: string; name: string }> {
    const url = provider === 'twitch' ? 'https://api.twitch.tv/helix/users' : 'https://api.kick.com/public/v1/users'
    const headers: Record<string, string> = { authorization: `Bearer ${accessToken}`, accept: 'application/json' }
    if (provider === 'twitch') headers['client-id'] = config.clientId
    const value = await this.providerJson(url, { headers })
    const data = isRecord(value) && Array.isArray(value.data) ? value.data[0] : null
    if (!isRecord(data)) throw new StreamingIntegrationError('provider_unavailable')
    const id = String(provider === 'twitch' ? data.id ?? '' : data.user_id ?? data.id ?? '')
    const name = String(provider === 'twitch' ? data.display_name ?? data.login ?? '' : data.name ?? data.username ?? '')
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !name || name.length > 128) throw new StreamingIntegrationError('provider_unavailable')
    return { id, name }
  }

  private async providerJson(url: string, init: RequestInit) {
    let response: Response
    try { response = await this.request(url, { ...init, signal: AbortSignal.timeout(5000) }) }
    catch { throw new StreamingIntegrationError('provider_unavailable') }
    if (!response.ok) throw new StreamingIntegrationError('provider_unavailable')
    try {
      const reader = response.body?.getReader()
      if (!reader) throw new Error()
      const chunks: Uint8Array[] = []; let size = 0
      while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 16_384) { await reader.cancel(); throw new Error() }; chunks.push(part.value) }
      return JSON.parse(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')) as unknown
    } catch { throw new StreamingIntegrationError('provider_unavailable') }
  }
}

function digest(value: string) { return createHash('sha256').update(value).digest('hex') }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }
