import { useEffect, useRef, useState } from 'react'
import type { PublicIdentity } from './api'
import { AppShell } from './AppShell'
import { createRunnerBridge, type RunnerResult } from './runner-bridge'
import { LOCAL_RUNTIME_FIXTURES, type LocalRuntimeFixture } from './runtime-fixture'
import { LOCAL_VERSION_MATCH_MAX_GAMES, runLocalVersionMatch, type LocalVersionMatchResult } from './local-version-match'
import './my-bot.css'

type Language = 'JavaScript' | 'Python'
type FileState = { name: string; language: Language }
type VersionFileState = FileState & { label: string }
type FixtureState = { fixture: LocalRuntimeFixture; state: 'pending' | 'running' | 'passed' | 'failed'; result?: RunnerResult }
const languageOf = (name: string): Language | null => name.toLowerCase().endsWith('.js') ? 'JavaScript' : name.toLowerCase().endsWith('.py') ? 'Python' : null
const messageFor = (result: RunnerResult) => result.ok ? '' : ({ 'syntax-error': 'Your bot contains a syntax error.', 'missing-entrypoint': 'Your bot is missing its required entrypoint.', 'runtime-error': 'Your bot stopped with a runtime error.', timeout: 'Your bot exceeded the local validation time limit.', 'invalid-output': 'Your bot returned an invalid move format.', 'move-not-in-legal-moves': 'Your bot returned a move outside this fixture.', 'runtime-unavailable': 'The local runtime could not be initialized.', 'runner-error': 'The local runner could not complete this check.' } as Record<string, string>)[result.error.code] ?? 'The local runner returned an unrecognized failure.'

export function TestRoom({ user, logout }: { user: PublicIdentity; logout: () => Promise<void> }) {
  const bridge = useRef<ReturnType<typeof createRunnerBridge> | null>(null)
  const file = useRef<File | null>(null)
  const versionFiles = useRef<{ A: File | null; B: File | null }>({ A: null, B: null })
  const generation = useRef(0)
  const [selected, setSelected] = useState<FileState | null>(null)
  const [validation, setValidation] = useState('Select one local JavaScript or Python bot file.')
  const [results, setResults] = useState<FixtureState[]>([])
  const [running, setRunning] = useState(false)
  const [versionA, setVersionA] = useState<VersionFileState | null>(null)
  const [versionB, setVersionB] = useState<VersionFileState | null>(null)
  const [matchCount, setMatchCount] = useState(5)
  const [comparison, setComparison] = useState<LocalVersionMatchResult | null>(null)
  const [comparisonStatus, setComparisonStatus] = useState('Choose two local versions to compare.')
  const [comparisonRunning, setComparisonRunning] = useState(false)
  useEffect(() => { bridge.current = createRunnerBridge(); return () => { generation.current++; bridge.current?.dispose(); bridge.current = null; file.current = null; versionFiles.current = { A: null, B: null } } }, [])
  const select = async (event: React.ChangeEvent<HTMLInputElement>) => {
    generation.current++
    const version = generation.current
    bridge.current?.dispose()
    bridge.current = null
    setResults([]); setSelected(null); file.current = null
    const candidate = event.target.files?.length === 1 ? event.target.files[0] : undefined
    const language = candidate && languageOf(candidate.name)
    if (!candidate || !language) { setValidation('Choose exactly one .js or .py file.'); return }
    try {
      const source = await candidate.text()
      if (version !== generation.current) return
      if (!source.trim()) { setValidation('The selected file is empty.'); return }
      file.current = candidate; setSelected({ name: candidate.name, language }); setValidation('Local file checks passed.')
    } catch { if (version === generation.current) setValidation('Unable to read the selected file.') }
  }
  const runSuite = async () => {
    const candidate = file.current
    if (!candidate || !selected || running) return
    const version = generation.current; setRunning(true)
    setResults(LOCAL_RUNTIME_FIXTURES.map((fixture) => ({ fixture, state: 'pending' })))
    try {
      const source = await candidate.text()
      for (let index = 0; index < LOCAL_RUNTIME_FIXTURES.length; index++) {
        if (version !== generation.current) return
        const fixture = LOCAL_RUNTIME_FIXTURES[index]!
        setResults((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, state: 'running' } : item))
        const runner = createRunnerBridge()
        bridge.current = runner
        const result = selected.language === 'Python' ? await runner.run(source, fixture.input, 'Python') : await runner.run(source, fixture.input)
        runner.dispose()
        if (bridge.current === runner) bridge.current = null
        if (version !== generation.current) return
        if (!result) {
          const fallback: RunnerResult = selected.language === 'Python'
            ? { type: 'python-bot-result', runId: 'local-runner', ok: false, error: { code: 'runner-error', message: 'Runtime validation could not be completed.' } }
            : { type: 'js-bot-result', runId: 'local-runner', ok: false, error: { code: 'runner-error', message: 'Runtime validation could not be completed.' } }
          setResults((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, state: 'failed', result: fallback } : item))
          continue
        }
        setResults((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, state: result.ok ? 'passed' : 'failed', result } : item))
      }
    } finally { if (version === generation.current) setRunning(false) }
  }
  const selectVersion = (version: 'A' | 'B') => async (event: React.ChangeEvent<HTMLInputElement>) => {
    const candidate = event.target.files?.length === 1 ? event.target.files[0] : undefined
    const language = candidate && languageOf(candidate.name)
    if (!candidate || !language) { setComparisonStatus(`Version ${version} needs exactly one local .js or .py file.`); return }
    try {
      const source = await candidate.text()
      if (!source.trim()) { setComparisonStatus(`Version ${version} cannot use an empty file.`); return }
      versionFiles.current[version] = candidate
      const next = { name: candidate.name, language, label: candidate.name.replace(/\.(js|py)$/i, '') }
      if (version === 'A') setVersionA(next); else setVersionB(next)
      setComparison(null); setComparisonStatus(`Version ${version} is ready locally. Source is not uploaded.`)
    } catch { setComparisonStatus(`Version ${version} could not be read locally.`) }
  }
  const clearVersion = (version: 'A' | 'B') => { versionFiles.current[version] = null; if (version === 'A') setVersionA(null); else setVersionB(null); setComparison(null); setComparisonStatus(`Version ${version} was removed from this browser session.`) }
  const runComparison = async () => {
    const a = versionFiles.current.A; const b = versionFiles.current.B
    if (!a || !b || !versionA || !versionB || comparisonRunning) return
    setComparisonRunning(true); setComparison(null); setComparisonStatus(`Running ${matchCount} local comparison game${matchCount === 1 ? '' : 's'} with alternating colors…`)
    try {
      const [sourceA, sourceB] = await Promise.all([a.text(), b.text()])
      const result = await runLocalVersionMatch({ versionA: { label: versionA.label, source: sourceA, language: versionA.language }, versionB: { label: versionB.label, source: sourceB, language: versionB.language }, games: matchCount, maxGames: LOCAL_VERSION_MATCH_MAX_GAMES, runner: createRunnerBridge })
      setComparison(result); setComparisonStatus(`${result.games.length} local comparison games completed.`)
    } catch { setComparisonStatus('Local comparison could not complete. Check the selected files and runner availability.') }
    finally { setComparisonRunning(false) }
  }
  const passed = results.filter((result) => result.state === 'passed').length
  return <AppShell user={user} busy={running || comparisonRunning} logout={logout}><section className="dashboard" aria-labelledby="test-room-title"><header className="dashboard-intro"><p className="eyebrow">LOCAL DEVELOPMENT</p><h1 id="test-room-title">Bot <em>Test Room</em></h1><p>Run controlled fixtures locally against your bot, or compare two local versions. Source stays on this device and never reaches the backend.</p></header><section className="bot-privacy" aria-label="Test Room privacy"><strong>Local and isolated</strong><p>These checks use the separate runner origin, a fresh Worker per fixture, and controlled contract fixtures. Passing confirms the local contract fixtures; live matches still enforce legality and clocks on the server.</p></section><section className="dashboard-card" aria-labelledby="test-file-title"><p className="eyebrow">SINGLE BOT VALIDATION</p><h2 id="test-file-title">Choose a bot file</h2><p className="panel-copy">Select one JavaScript or Python file. The fixtures exercise the Bot API locally before you enter an authoritative match.</p><input className="file-input" type="file" accept=".js,.py" aria-label="Select Test Room Bot File" onChange={select} /><p className="validation-message" role="status" aria-live="polite">{validation}{selected ? ` ${selected.name} · ${selected.language}` : ''}</p><button type="button" className="action-button" disabled={!selected || running} onClick={runSuite}>{running ? 'Running suite…' : results.length ? 'Run Again' : 'Run Test Suite'}</button></section>{results.length > 0 && <section className="dashboard-card" aria-labelledby="fixture-results-title"><p className="eyebrow">RESULTS</p><h2 id="fixture-results-title">{running ? 'Running local checks…' : `${passed} / ${results.length} local runtime checks passed`}</h2><p role="status" aria-live="polite">{running ? 'Fixtures run sequentially with a fresh runtime for each check.' : 'Live matches use the same Bot API contract while the server remains authoritative for legal moves, clocks, and results.'}</p><ol>{results.map(({ fixture, state, result }) => <li key={fixture.id}><b>{fixture.name}</b> <span>{state === 'passed' ? 'PASS' : state === 'failed' ? 'FAIL' : state.toUpperCase()}</span>{result?.ok && <small>Returned move: {result.move.from} → {result.move.to}</small>}{result && !result.ok && <small>{messageFor(result)}</small>}</li>)}</ol></section>}<section className="dashboard-card version-match" aria-labelledby="version-match-title"><p className="eyebrow">LOCAL V1 VS V2</p><h2 id="version-match-title">Compare two bot versions</h2><p className="panel-copy">Both files run only in this browser’s isolated local runner. JavaScript and Python versions can be compared in any pairing.</p><div className="version-grid">{(['A', 'B'] as const).map((version) => { const selectedVersion = version === 'A' ? versionA : versionB; return <section key={version}><h3>Version {version}</h3><p>{selectedVersion ? `${selectedVersion.label} · ${selectedVersion.language}` : 'No local file selected.'}</p><label className="action-button">{selectedVersion ? `Replace Version ${version}` : `Select Version ${version}`}<input className="file-input" type="file" accept=".js,.py" aria-label={`${selectedVersion ? 'Replace' : 'Select'} Version ${version} Bot File`} onChange={selectVersion(version)} /></label>{selectedVersion && <><label>Local label<input aria-label={`Version ${version} label`} value={selectedVersion.label} maxLength={64} onChange={event => version === 'A' ? setVersionA({ ...selectedVersion, label: event.target.value }) : setVersionB({ ...selectedVersion, label: event.target.value })} /></label><button type="button" className="subtle-button" onClick={() => clearVersion(version)}>Remove Version {version}</button></>}</section> })}</div><label>Games<select aria-label="Comparison game count" value={matchCount} disabled={comparisonRunning} onChange={event => setMatchCount(Number(event.target.value))}>{[1,5,10,25,50].map((count) => <option key={count} value={count}>{count}</option>)}</select></label><p className="validation-message" role="status" aria-live="polite">{comparisonStatus}</p><button type="button" className="action-button" disabled={!versionA || !versionB || comparisonRunning} onClick={runComparison}>{comparisonRunning ? 'Running local comparison…' : 'Run V1 vs V2'}</button>{comparison && <section className="comparison-results" aria-label="Version comparison results"><h3>{versionA?.label} vs {versionB?.label}</h3><p><b>Version A wins:</b> {comparison.versionAWins} · <b>Version B wins:</b> {comparison.versionBWins} · <b>Draws:</b> {comparison.draws}</p><p>Color wins — A as White: {comparison.colorBreakdown.aWhite}, A as Black: {comparison.colorBreakdown.aBlack}, B as White: {comparison.colorBreakdown.bWhite}, B as Black: {comparison.colorBreakdown.bBlack}</p><p>Average game length: {comparison.averageGameLength} plies · Illegal moves: {comparison.illegalMoves} · Runner failures: {comparison.runnerFailures} · Timeouts: {comparison.timeouts}</p></section>}</section></section></AppShell>
}
