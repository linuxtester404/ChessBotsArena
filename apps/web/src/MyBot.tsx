import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import type { PublicIdentity } from './api'
import { AppShell } from './AppShell'
import { CloudBotPanel } from './CloudBotPanel'
import { createRunnerBridge } from './runner-bridge'
import { LOCAL_RUNTIME_FIXTURE } from './runtime-fixture'
import './my-bot.css'

type Language = 'JavaScript' | 'Python'
type LocalFile = { filename: string; language: Language; size: number }
type Validation = { state: 'initial' | 'passed' | 'attention'; message: string }
type Runtime = { state: 'initial' | 'running' | 'passed' | 'attention'; message: string; move?: string }
const runtimeMessage: Record<string, string> = { 'syntax-error': 'Your bot contains a syntax error.', 'missing-entrypoint': 'Your bot is missing its required entrypoint.', 'runtime-error': 'Your bot stopped with a runtime error.', timeout: 'Your bot exceeded the local validation time limit.', 'invalid-output': 'Your bot returned an invalid move format.', 'move-not-in-legal-moves': 'Your bot returned a move that was not allowed by the validation position.', 'runtime-unavailable': 'The local runtime could not be initialized.', 'runner-error': 'Runtime validation could not be completed.' }

function identifyLanguage(filename: string): Language | null {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.js')) return 'JavaScript'
  if (lower.endsWith('.py')) return 'Python'
  return null
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} bytes`
  return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
}

export function MyBot({ user, logout }: { user: PublicIdentity; logout: () => Promise<void> }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<File | null>(null)
  const bridgeRef = useRef<ReturnType<typeof createRunnerBridge> | null>(null)
  const generation = useRef(0)
  const runningRef = useRef(false)
  const navigate = useNavigate()
  const [selectedFile, setSelectedFile] = useState<LocalFile | null>(null)
  const [validation, setValidation] = useState<Validation>({ state: 'initial', message: 'No local bot file selected.' })
  const [busy, setBusy] = useState(false)
  const [runtime, setRuntime] = useState<Runtime>({ state: 'initial', message: 'Not run.' })
  const [mode, setMode] = useState<'local' | 'cloud'>('local')

  useEffect(() => {
    bridgeRef.current = createRunnerBridge()
    return () => {
      generation.current += 1
      fileRef.current = null
      bridgeRef.current?.dispose()
      bridgeRef.current = null
    }
  }, [])

  const invalidate = () => {
    generation.current += 1
    runningRef.current = false
    fileRef.current = null
    bridgeRef.current?.dispose()
    bridgeRef.current = createRunnerBridge()
    setRuntime({ state: 'initial', message: 'Not run.' })
  }

  const clearFile = () => {
    invalidate()
    fileRef.current = null
    setSelectedFile(null)
    setValidation({ state: 'initial', message: 'No local bot file selected.' })
    setRuntime({ state: 'initial', message: 'Not run.' })
    if (inputRef.current) inputRef.current.value = ''
  }

  const chooseFile = () => {
    // Keep the current file details visible until the picker yields a replacement.
    // In-flight runtime work is still invalidated before the picker opens.
    invalidate()
    if (inputRef.current) {
      inputRef.current.value = ''
      inputRef.current.click()
    }
  }

  const validateFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    invalidate()
    const version = generation.current
    setSelectedFile(null)
    const files = Array.from(event.target.files ?? [])
    if (files.length !== 1) {
      setSelectedFile(null)
      setValidation({ state: 'attention', message: 'Select one local bot file.' })
      return
    }

    const file = files[0]
    if (!file) return
    const language = identifyLanguage(file.name)
    if (!language) {
      setSelectedFile(null)
      setValidation({ state: 'attention', message: 'Unsupported file type. Choose a .js or .py file.' })
      return
    }

    try {
      const source = await file.text()
      if (version !== generation.current) return
      if (!source.trim()) {
        setSelectedFile(null)
        setValidation({ state: 'attention', message: 'Bot file is empty.' })
        return
      }

      fileRef.current = file
      setSelectedFile({ filename: file.name, language, size: file.size })
      setValidation({ state: 'passed', message: 'Local file checks passed.' })
      setRuntime({ state: 'initial', message: 'Runtime validation is available locally.' })
    } catch {
      if (version !== generation.current) return
      setSelectedFile(null)
      setValidation({ state: 'attention', message: 'Unable to read the selected file.' })
    }
  }

  const runRuntimeValidation = async () => {
    const file = fileRef.current
    if (!file || !selectedFile || runningRef.current) return
    const version = generation.current
    runningRef.current = true
    setRuntime({ state: 'running', message: 'Running' })
    try {
      const source = await file.text()
      if (version !== generation.current) return
      const result = selectedFile.language === 'Python'
        ? await bridgeRef.current?.run(source, LOCAL_RUNTIME_FIXTURE, 'Python')
        : await bridgeRef.current?.run(source, LOCAL_RUNTIME_FIXTURE)
      if (version !== generation.current) return
      if (!result) { setRuntime({ state: 'attention', message: 'Runtime validation could not be completed.' }); return }
      if (result.ok) { setRuntime({ state: 'passed', message: 'Runtime validation passed', move: `${result.move.from} → ${result.move.to}` }); return }
      setRuntime({ state: 'attention', message: result.error.message.includes('Math.random') ? 'Math.random is unavailable in the validation runner. Use the platform seed for deterministic behavior.' : (runtimeMessage[result.error.code] ?? 'Runtime validation could not be completed.') })
    } catch {
      if (version === generation.current) setRuntime({ state: 'attention', message: 'Runtime validation could not be completed.' })
    } finally {
      if (version === generation.current) runningRef.current = false
    }
  }

  const signOut = async () => {
    setBusy(true)
    navigate('/', { replace: true })
    await logout()
    setBusy(false)
  }

  return (
    <AppShell user={user} busy={busy} logout={signOut}>
      <section className="my-bot-page" aria-labelledby="my-bot-title">
        <header className="my-bot-intro">
          <p className="eyebrow">BOT SETUP</p>
          <h1 id="my-bot-title">My <em>Bot</em></h1>
          <p><b>{user.botName}</b> is owned by <b>{user.username}</b>.</p>
        </header>

        <nav className="bot-mode-switch" aria-label="Bot execution mode">
          <button type="button" aria-pressed={mode === 'local'} onClick={() => setMode('local')}>Local Bot</button>
          <button type="button" aria-pressed={mode === 'cloud'} onClick={() => setMode('cloud')}>Cloud Bot</button>
        </nav>

        <section className="bot-privacy" aria-label="Bot source privacy">
          <span>◈</span>
          <div>
            <strong>Local Bot source stays on this device.</strong>
            <p>Cloud Bot is separate and uploads selected source only after explicit consent. Public profiles, matches, streams, and share links never include source.</p>
          </div>
        </section>

        {mode === 'cloud' ? <CloudBotPanel /> : <section className="my-bot-grid">
          <section className="local-file-panel" aria-labelledby="local-file-title">
            <p className="eyebrow">LOCAL BOT FILE</p>
            <h2 id="local-file-title">{selectedFile ? selectedFile.filename : 'Choose your bot file'}</h2>
            {selectedFile ? (
              <dl className="file-metadata">
                <div><dt>FILE</dt><dd>{selectedFile.filename}</dd></div>
                <div><dt>LANGUAGE</dt><dd>{selectedFile.language}</dd></div>
                <div><dt>SIZE</dt><dd>{formatSize(selectedFile.size)}</dd></div>
              </dl>
            ) : (
              <p className="panel-copy">Choose one JavaScript or Python file from this device. The file remains only in this browser session.</p>
            )}
            <input ref={inputRef} className="file-input" id="bot-file" type="file" accept=".js,.py" aria-label="Select Bot File" onChange={validateFile} />
            <div className="file-actions">
              {selectedFile ? (
                <>
                  <button type="button" className="action-button" onClick={chooseFile}>Replace file</button>
                  <button type="button" className="subtle-button" onClick={clearFile}>Remove file</button>
                </>
              ) : <button type="button" className="action-button" onClick={chooseFile}>Select Bot File</button>}
            </div>
          </section>

          <section className={`checks-panel ${validation.state}`} aria-labelledby="local-checks-title">
            <p className="eyebrow">LOCAL CHECKS</p>
            <h2 id="local-checks-title">{validation.state === 'passed' ? 'Passed' : validation.state === 'attention' ? 'Needs attention' : 'Waiting for a file'}</h2>
            <p className="validation-message" role="status" aria-live="polite">{validation.message}</p>
            <p className="panel-copy">These checks confirm the file is readable, nonempty, and uses a supported language. Runtime validation then executes it in the isolated local runner.</p>
            {selectedFile && validation.state === 'passed' && <button type="button" className="action-button" onClick={runRuntimeValidation} disabled={runtime.state === 'running'}>{runtime.state === 'running' ? 'Running…' : 'Run Runtime Validation'}</button>}
            {selectedFile && <p className="validation-message" role="status" aria-live="polite">{runtime.message}{runtime.move ? <><br />Returned move: {runtime.move}<br /><small>Your {selectedFile.language} bot executed successfully in the local isolated runner and returned a move accepted by the validation fixture. This does not yet make the bot competition-ready.</small></> : null}</p>}
            <button type="button" className="action-button" onClick={() => navigate('/test-room')}>Open Test Room</button>
          </section>

          <section className="next-panel" aria-labelledby="what-next-title">
            <p className="eyebrow">READY TO CONTINUE</p>
            <h2 id="what-next-title">From validation to play</h2>
            <ol>
              <li><b>1</b><span>Local file checks<small>Confirm file and language</small></span></li>
              <li><b>2</b><span>Runtime validation<small>Run in the isolated browser runner</small></span></li>
              <li><b>3</b><span>Test Room<small>Exercise controlled Bot API fixtures</small></span></li>
              <li><b>4</b><span>Play<small>Choose the local file again for a match</small></span></li>
            </ol>
            <button type="button" className="action-button" onClick={() => navigate('/play')}>Go to Play</button>
          </section>
        </section>}
      </section>
    </AppShell>
  )
}
