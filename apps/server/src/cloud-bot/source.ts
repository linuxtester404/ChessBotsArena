import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'

export const CLOUD_BOT_SOURCE_MAX_BYTES = 32 * 1024
export type SourceKey = { id: string; key: Uint8Array }
export interface CloudBotKeyProvider { activeKey(): Promise<SourceKey>; keyById(id: string): Promise<SourceKey | null> }
export interface EncryptedObjectStore { put(key: string, bytes: Uint8Array): Promise<void>; get(key: string): Promise<Uint8Array | null>; delete(key: string): Promise<void>; exists(key: string): Promise<boolean> }

export class FixedTestKeyProvider implements CloudBotKeyProvider {
  constructor(private readonly fixed: SourceKey = { id: 'test-v1', key: new Uint8Array(32).fill(7) }) {}
  async activeKey() { return { id: this.fixed.id, key: new Uint8Array(this.fixed.key) } }
  async keyById(id: string) { return id === this.fixed.id ? this.activeKey() : null }
}

/** A deployment secret is the initial provider-neutral key source; production never generates or defaults a key. */
export class EnvironmentCloudBotKeyProvider implements CloudBotKeyProvider {
  private readonly fixed: SourceKey
  constructor(value = process.env.CBA_CLOUD_BOT_SOURCE_KEY) {
    if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('Cloud Bot key configuration is unavailable')
    const key = Buffer.from(value, 'base64url')
    if (key.length !== 32) throw new Error('Cloud Bot key configuration is unavailable')
    this.fixed = { id: 'environment-v1', key }
  }
  async activeKey() { return { id: this.fixed.id, key: new Uint8Array(this.fixed.key) } }
  async keyById(id: string) { return id === this.fixed.id ? this.activeKey() : null }
}

type Envelope = { v: 1; keyId: string; nonce: string; tag: string; ciphertext: string }
export class AesGcmCloudBotEncryption {
  constructor(private readonly keys: CloudBotKeyProvider) {}
  async encrypt(source: string, aad: string) {
    if (Buffer.byteLength(source, 'utf8') > CLOUD_BOT_SOURCE_MAX_BYTES) throw new Error('Cloud Bot source is too large')
    const key = await this.keys.activeKey()
    if (key.key.byteLength !== 32) throw new Error('Cloud Bot key configuration is unavailable')
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key.key, nonce)
    cipher.setAAD(Buffer.from(aad, 'utf8'))
    const ciphertext = Buffer.concat([cipher.update(source, 'utf8'), cipher.final()])
    const envelope: Envelope = { v: 1, keyId: key.id, nonce: nonce.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), ciphertext: ciphertext.toString('base64url') }
    return Buffer.from(JSON.stringify(envelope), 'utf8')
  }
  async decrypt(bytes: Uint8Array, aad: string) {
    if (bytes.byteLength > CLOUD_BOT_SOURCE_MAX_BYTES + 4096) throw new Error('Cloud Bot source is unavailable')
    let envelope: Envelope
    try { envelope = JSON.parse(Buffer.from(bytes).toString('utf8')) as Envelope } catch { throw new Error('Cloud Bot source is unavailable') }
    if (envelope.v !== 1 || !/^[A-Za-z0-9_-]{1,64}$/.test(envelope.keyId) || !/^[A-Za-z0-9_-]{16}$/.test(envelope.nonce) || !/^[A-Za-z0-9_-]{22}$/.test(envelope.tag) || !/^[A-Za-z0-9_-]*$/.test(envelope.ciphertext) || envelope.ciphertext.length > Math.ceil(CLOUD_BOT_SOURCE_MAX_BYTES * 4 / 3)) throw new Error('Cloud Bot source is unavailable')
    const key = await this.keys.keyById(envelope.keyId)
    if (!key || key.key.byteLength !== 32) throw new Error('Cloud Bot source is unavailable')
    try {
      const decipher = createDecipheriv('aes-256-gcm', key.key, Buffer.from(envelope.nonce, 'base64url'))
      decipher.setAAD(Buffer.from(aad, 'utf8'))
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'))
      const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()])
      if (plaintext.byteLength > CLOUD_BOT_SOURCE_MAX_BYTES) throw new Error('Cloud Bot source is unavailable')
      return plaintext.toString('utf8')
    } catch { throw new Error('Cloud Bot source is unavailable') }
  }
}

export const sourceChecksum = (source: string) => createHash('sha256').update(source, 'utf8').digest('hex')

export type S3CompatibleConfig = { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string }

/** Minimal S3-compatible private object adapter. Uses path-style requests and SigV4; never assigns a public ACL. */
export class S3CompatibleEncryptedObjectStore implements EncryptedObjectStore {
  private readonly endpoint: URL
  constructor(private readonly config: S3CompatibleConfig, private readonly request: typeof fetch = fetch) {
    this.endpoint = new URL(config.endpoint)
    if (this.endpoint.protocol !== 'https:' || this.endpoint.username || this.endpoint.password || this.endpoint.search || this.endpoint.hash || !/^[a-z0-9][a-z0-9.-]{1,62}$/.test(config.bucket) || !/^[a-z0-9-]{1,32}$/.test(config.region) || !config.accessKeyId || !config.secretAccessKey) throw new Error('Cloud Bot storage configuration is unavailable')
  }
  async put(key: string, bytes: Uint8Array) { if (bytes.byteLength > CLOUD_BOT_SOURCE_MAX_BYTES + 4096) throw new Error('Cloud Bot storage is unavailable'); await this.send('PUT', key, bytes) }
  async get(key: string) {
    const response = await this.send('GET', key)
    if (response.status === 404) return null
    if (!response.ok) throw new Error('Cloud Bot storage is unavailable')
    const declaredLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > CLOUD_BOT_SOURCE_MAX_BYTES + 4096) { await response.body?.cancel(); throw new Error('Cloud Bot storage is unavailable') }
    const reader = response.body?.getReader()
    if (!reader) return new Uint8Array()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > CLOUD_BOT_SOURCE_MAX_BYTES + 4096) { await reader.cancel(); throw new Error() }
        chunks.push(value)
      }
      return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
    } catch { throw new Error('Cloud Bot storage is unavailable') }
  }
  async delete(key: string) { const response = await this.send('DELETE', key); if (!response.ok && response.status !== 404) throw new Error('Cloud Bot storage is unavailable') }
  async exists(key: string) { const response = await this.send('HEAD', key); if (response.status === 404) return false; if (!response.ok) throw new Error('Cloud Bot storage is unavailable'); return true }
  private async send(method: string, key: string, bytes?: Uint8Array) {
    if (!/^[0-9a-f-]{36}$/i.test(key)) throw new Error('Cloud Bot storage is unavailable')
    const url = new URL(`${this.endpoint.pathname.replace(/\/$/, '')}/${encodeURIComponent(this.config.bucket)}/${encodeURIComponent(key)}`, this.endpoint)
    const bodyHash = createHash('sha256').update(bytes ?? Buffer.alloc(0)).digest('hex')
    const now = new Date(); const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ''); const date = amzDate.slice(0, 8)
    const headers = { host: url.host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': amzDate }
    const canonicalHeaders = `host:${headers.host}\nx-amz-content-sha256:${bodyHash}\nx-amz-date:${amzDate}\n`
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
    const canonicalRequest = `${method}\n${url.pathname}\n\n${canonicalHeaders}${signedHeaders}\n${bodyHash}`
    const scope = `${date}/${this.config.region}/s3/aws4_request`
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${createHash('sha256').update(canonicalRequest).digest('hex')}`
    const hmac = (keyBytes: Uint8Array | string, data: string) => createHmac('sha256', keyBytes).update(data).digest()
    const kDate = hmac(`AWS4${this.config.secretAccessKey}`, date); const kRegion = hmac(kDate, this.config.region); const kService = hmac(kRegion, 's3'); const kSigning = hmac(kService, 'aws4_request')
    const signature = Buffer.from(hmac(kSigning, stringToSign)).toString('hex')
    const authorization = `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    try { return await this.request(url, { method, headers: { ...headers, authorization }, body: bytes ? Buffer.from(bytes) : undefined, signal: AbortSignal.timeout(10_000) }) }
    catch { throw new Error('Cloud Bot storage is unavailable') }
  }
}
