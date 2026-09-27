import { useEffect, useRef, useState } from 'react'
import { ApiError, cloudBotApi, type CloudBotVersion } from './api'

type Selected = { file: File; language: CloudBotVersion['language'] }
const safeFailure = (error: unknown) => error instanceof ApiError && error.status === 503
  ? 'Cloud Bot storage or execution is not configured.'
  : 'Cloud Bot could not complete that request. Try again when the service is available.'

export function CloudBotPanel() {
  const [versions, setVersions] = useState<CloudBotVersion[]>([])
  const [selected, setSelected] = useState<Selected | null>(null)
  const [label, setLabel] = useState('')
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const refresh = async () => {
    setLoading(true); setError('')
    try { setVersions((await cloudBotApi.list()).versions) }
    catch (cause) { setError(safeFailure(cause)) }
    finally { setLoading(false) }
  }
  useEffect(() => { void refresh() }, [])

  const pickFile = (file?: File) => {
    setSelected(null); setConsent(false); setError(''); setMessage('')
    if (!file) return
    const extension = file.name.toLowerCase().split('.').pop()
    if (extension !== 'js' && extension !== 'py') { setError('Choose one .js or .py source file.'); return }
    if (file.size > 32 * 1024) { setError('Cloud Bot source is limited to 32 KB.'); return }
    setSelected({ file, language: extension === 'js' ? 'javascript' : 'python' })
    if (!label) setLabel(file.name)
  }

  const upload = async () => {
    if (!selected || !consent || busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      const source = await selected.file.text()
      if (!source.trim() || new TextEncoder().encode(source).byteLength > 32 * 1024) { setError('Choose a nonempty source file no larger than 32 KB.'); return }
      const { version } = await cloudBotApi.upload({ consent: true, label: label.trim(), language: selected.language, source })
      setVersions((current) => [version, ...current.map((item) => ({ ...item, enabled: false, autoRivalry: false }))])
      setSelected(null); setConsent(false); setLabel(''); if (input.current) input.current.value = ''
      setMessage('Encrypted Cloud Bot version uploaded. Enable it when you are ready.')
    } catch (cause) { setError(safeFailure(cause)) }
    finally { setBusy(false) }
  }

  const update = async (version: CloudBotVersion, operation: 'enable' | 'disable' | 'auto' | 'delete', enabled?: boolean) => {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      if (operation === 'delete') {
        await cloudBotApi.delete(version.id)
        setVersions((current) => current.filter((item) => item.id !== version.id)); setDeleteId(null)
        setMessage('Cloud Bot version deleted.')
      } else {
        const changed = operation === 'enable' ? await cloudBotApi.enable(version.id)
          : operation === 'disable' ? await cloudBotApi.disable(version.id)
            : await cloudBotApi.autoRivalry(version.id, !!enabled)
        setVersions((current) => current.map((item) => item.id === version.id ? changed : operation === 'enable' ? { ...item, enabled: false, autoRivalry: false } : item))
        setMessage(operation === 'auto' ? `Auto Rivalry ${enabled ? 'enabled' : 'disabled'}.` : `Cloud Bot ${operation === 'enable' ? 'enabled' : 'disabled'}.`)
      }
    } catch (cause) { setError(safeFailure(cause)); if (operation !== 'delete') void refresh() }
    finally { setBusy(false) }
  }

  return <section className="cloud-bot-panel" aria-labelledby="cloud-bot-title">
    <header><p className="eyebrow">PRIVATE, OPT-IN EXECUTION</p><h2 id="cloud-bot-title">Cloud Bot</h2><p>Local Bot source stays on this device. A Cloud Bot copy is uploaded only after you select it and confirm the consent notice below.</p></header>
    <aside className="cloud-consent-notice"><strong>Before upload</strong><p>The selected source leaves this device and is privately encrypted for unattended execution. You can disable or delete the Cloud Bot version at any time. Local Bot behavior does not change. Public profiles, matches, streams, and shares never include source.</p></aside>
    <div className="cloud-upload-fields">
      <label>Version label<input value={label} maxLength={64} onChange={(event) => setLabel(event.target.value)} /></label>
      <label>Source file<input ref={input} type="file" accept=".js,.py" onChange={(event) => pickFile(event.currentTarget.files?.[0])} /></label>
      {selected && <p>Selected {selected.file.name} · {selected.language} · {selected.file.size.toLocaleString()} bytes</p>}
      <label className="cloud-consent-check"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />I understand this source leaves my device, is stored privately, and may run while I am offline. I can disable or delete it later.</label>
      <button type="button" className="action-button" disabled={!selected || !consent || !label.trim() || busy} onClick={() => void upload()}>{busy ? 'Working…' : 'Upload Cloud Bot version'}</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}{message && <p role="status" className="validation-message">{message}</p>}
    <section className="cloud-versions" aria-labelledby="cloud-versions-title"><h3 id="cloud-versions-title">Versions</h3>
      {loading ? <p role="status">Loading Cloud Bot status…</p> : error && versions.length === 0 ? <p>Cloud Bot status is unavailable. Local Bot remains available on this device.</p> : versions.length === 0 ? <p>No Cloud Bot version uploaded.</p> : <ul>{versions.map((version) => <li key={version.id}>
        <div><strong>{version.label}</strong><span>{version.language} · {version.sourceBytes.toLocaleString()} bytes · {version.enabled ? 'Enabled' : 'Disabled'}</span><code>SHA-256 {version.checksum}</code></div>
        {version.enabled ? <button type="button" className="subtle-button" disabled={busy} onClick={() => void update(version, 'disable')}>Disable</button> : <button type="button" className="subtle-button" disabled={busy} onClick={() => void update(version, 'enable')}>Enable</button>}
        <label className="cloud-toggle"><input type="checkbox" checked={version.autoRivalry} disabled={busy || !version.enabled} onChange={(event) => void update(version, 'auto', event.target.checked)} />Auto Rivalry</label>
        {deleteId === version.id ? <span><button type="button" disabled={busy} onClick={() => void update(version, 'delete')}>Confirm delete</button><button type="button" onClick={() => setDeleteId(null)}>Cancel</button></span> : <button type="button" className="subtle-button" disabled={busy} onClick={() => setDeleteId(version.id)}>Delete</button>}
      </li>)}</ul>}
    </section>
  </section>
}
