import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import type { PublicIdentity } from './api'
import { AppShell } from './AppShell'
import './my-bot.css'

type Language = 'JavaScript' | 'Python'
type LocalFile = { filename: string; language: Language; size: number }
type Validation = { state: 'initial' | 'passed' | 'attention'; message: string }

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
  const navigate = useNavigate()
  const [selectedFile, setSelectedFile] = useState<LocalFile | null>(null)
  const [validation, setValidation] = useState<Validation>({ state: 'initial', message: 'No local bot file selected.' })
  const [busy, setBusy] = useState(false)

  const clearFile = () => {
    setSelectedFile(null)
    setValidation({ state: 'initial', message: 'No local bot file selected.' })
    if (inputRef.current) inputRef.current.value = ''
  }

  const chooseFile = () => {
    if (inputRef.current) {
      inputRef.current.value = ''
      inputRef.current.click()
    }
  }

  const validateFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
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
      if (!source.trim()) {
        setSelectedFile(null)
        setValidation({ state: 'attention', message: 'Bot file is empty.' })
        return
      }

      setSelectedFile({ filename: file.name, language, size: file.size })
      setValidation({ state: 'passed', message: 'Local file checks passed.' })
    } catch {
      setSelectedFile(null)
      setValidation({ state: 'attention', message: 'Unable to read the selected file.' })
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

        <section className="bot-privacy" aria-label="Bot source privacy">
          <span>◈</span>
          <div>
            <strong>Your source file stays on this device.</strong>
            <p>ChessBots Arena does not permanently store your bot source. Only match results and approved bot metadata will be stored by the platform.</p>
          </div>
        </section>

        <section className="my-bot-grid">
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
            <p className="panel-copy">Runtime validation is not available yet. These checks confirm only the selected file can be read, is nonempty, and is JavaScript or Python.</p>
          </section>

          <section className="next-panel" aria-labelledby="what-next-title">
            <p className="eyebrow">WHAT HAPPENS NEXT</p>
            <h2 id="what-next-title">More checks will follow</h2>
            <ol>
              <li><b>1</b><span>Local file checks<small>Current phase</small></span></li>
              <li><b>2</b><span>Bot API and runtime validation<small>Next phase</small></span></li>
              <li><b>3</b><span>Test match<small>Future phase</small></span></li>
              <li><b>4</b><span>Competitive eligibility<small>Future phase</small></span></li>
            </ol>
          </section>
        </section>
      </section>
    </AppShell>
  )
}
