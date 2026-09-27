import { randomUUID } from 'node:crypto'
import { AesGcmCloudBotEncryption, CLOUD_BOT_SOURCE_MAX_BYTES, sourceChecksum, type CloudBotKeyProvider, type EncryptedObjectStore } from './source.js'

export type CloudBotLanguage = 'javascript' | 'python'
export type CloudBotVersion = {
  id: string
  ownerId: string
  label: string
  language: CloudBotLanguage
  checksum: string
  objectKey: string
  sourceBytes: number
  enabled: boolean
  autoRivalry: boolean
  createdAt: Date
  updatedAt: Date
}

export interface CloudBotRepository {
  list(ownerId: string): Promise<CloudBotVersion[]>
  find(ownerId: string, versionId: string): Promise<CloudBotVersion | null>
  replace(version: CloudBotVersion): Promise<void>
  setEnabled(ownerId: string, versionId: string, enabled: boolean, updatedAt: Date): Promise<CloudBotVersion | null>
  setAutoRivalry(ownerId: string, versionId: string, enabled: boolean, updatedAt: Date): Promise<CloudBotVersion | null>
  delete(ownerId: string, versionId: string): Promise<void>
}

export type CloudBotErrorCode = 'consent_required' | 'invalid_source' | 'source_too_large' | 'not_found' | 'storage_unavailable' | 'key_unavailable' | 'execution_unavailable'
export class CloudBotError extends Error {
  constructor(readonly code: CloudBotErrorCode) { super(code) }
}

/** Cloud source leaves the device only through this explicit, authenticated service boundary. */
export class CloudBotService {
  private readonly encryption: AesGcmCloudBotEncryption
  private autoRivalryReady: boolean
  constructor(private readonly repository: CloudBotRepository, private readonly storage: EncryptedObjectStore, keys: CloudBotKeyProvider, private readonly now = () => new Date(), private readonly executionReady = false, autoRivalryReady = false) {
    this.encryption = new AesGcmCloudBotEncryption(keys)
    this.autoRivalryReady = autoRivalryReady
  }

  setAutoRivalryReady(ready: boolean) { this.autoRivalryReady = ready }

  async list(ownerId: string) { return (await this.repository.list(ownerId)).map(publicVersion) }

  async upload(ownerId: string, input: { consent: boolean; label: string; language: CloudBotLanguage; source: string }) {
    if (input.consent !== true) throw new CloudBotError('consent_required')
    if (!validOwner(ownerId) || !validLabel(input.label) || !validLanguage(input.language) || typeof input.source !== 'string' || input.source.trim().length === 0) throw new CloudBotError('invalid_source')
    const sourceBytes = Buffer.byteLength(input.source, 'utf8')
    if (sourceBytes > CLOUD_BOT_SOURCE_MAX_BYTES) throw new CloudBotError('source_too_large')
    const id = randomUUID()
    const objectKey = id
    const timestamp = this.now()
    let encrypted: Uint8Array
    try { encrypted = await this.encryption.encrypt(input.source, `${ownerId}/${id}`) }
    catch { throw new CloudBotError('key_unavailable') }
    try { await this.storage.put(objectKey, encrypted) }
    catch { throw new CloudBotError('storage_unavailable') }
    const version: CloudBotVersion = { id, ownerId, label: input.label.trim(), language: input.language, checksum: sourceChecksum(input.source), objectKey, sourceBytes, enabled: false, autoRivalry: false, createdAt: timestamp, updatedAt: timestamp }
    try { await this.repository.replace(version) }
    catch {
      try { await this.storage.delete(objectKey) } catch { /* An orphaned encrypted object is not executable. */ }
      throw new CloudBotError('storage_unavailable')
    }
    return publicVersion(version)
  }

  async setEnabled(ownerId: string, versionId: string, enabled: boolean) {
    if (enabled && !this.executionReady) throw new CloudBotError('execution_unavailable')
    const current = await this.repository.find(ownerId, versionId)
    if (!current) throw new CloudBotError('not_found')
    if (enabled) {
      try { if (!await this.storage.exists(current.objectKey)) throw new CloudBotError('storage_unavailable') }
      catch (error) { if (error instanceof CloudBotError) throw error; throw new CloudBotError('storage_unavailable') }
    }
    const updated = await this.repository.setEnabled(ownerId, versionId, enabled, this.now())
    if (!updated) throw new CloudBotError('not_found')
    return publicVersion(updated)
  }

  async setAutoRivalry(ownerId: string, versionId: string, enabled: boolean) {
    if (enabled && !this.autoRivalryReady) throw new CloudBotError('execution_unavailable')
    const current = await this.repository.find(ownerId, versionId)
    if (!current) throw new CloudBotError('not_found')
    if (enabled && !current.enabled) throw new CloudBotError('invalid_source')
    const updated = await this.repository.setAutoRivalry(ownerId, versionId, enabled, this.now())
    if (!updated) throw new CloudBotError('not_found')
    return publicVersion(updated)
  }

  /** Mark inactive first, then remove encrypted bytes; failed storage deletion never permits execution. */
  async delete(ownerId: string, versionId: string) {
    const current = await this.repository.find(ownerId, versionId)
    if (!current) throw new CloudBotError('not_found')
    await this.repository.setEnabled(ownerId, versionId, false, this.now())
    try { await this.storage.delete(current.objectKey) }
    catch { throw new CloudBotError('storage_unavailable') }
    await this.repository.delete(ownerId, versionId)
  }

  /** Internal runner boundary only. This method must never be wired to an owner/public HTTP response. */
  async readForExecution(ownerId: string, versionId: string): Promise<{ language: CloudBotLanguage; source: string }> {
    const version = await this.repository.find(ownerId, versionId)
    if (!version || !version.enabled || !validOwner(ownerId)) throw new CloudBotError('not_found')
    let encrypted: Uint8Array | null
    try { encrypted = await this.storage.get(version.objectKey) }
    catch { throw new CloudBotError('storage_unavailable') }
    if (!encrypted) throw new CloudBotError('storage_unavailable')
    let source: string
    try { source = await this.encryption.decrypt(encrypted, `${ownerId}/${versionId}`) }
    catch { throw new CloudBotError('key_unavailable') }
    if (sourceChecksum(source) !== version.checksum || Buffer.byteLength(source, 'utf8') !== version.sourceBytes) throw new CloudBotError('storage_unavailable')
    return { language: version.language, source }
  }
}

function publicVersion({ objectKey: _objectKey, ...version }: CloudBotVersion) { return { ...version } }
function validOwner(value: string) { return /^[0-9a-f-]{36}$/i.test(value) }
function validLabel(value: string) { return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 64 }
function validLanguage(value: string): value is CloudBotLanguage { return value === 'javascript' || value === 'python' }
