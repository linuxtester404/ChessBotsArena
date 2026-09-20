import { isServerMessage, type ClientMessage, type PublicMatchState, type ServerMessage } from '@chessbots-arena/protocol'
import { createRunnerBridge } from './runner-bridge'

type Language = 'JavaScript' | 'Python'
type Socket = Pick<WebSocket, 'send' | 'close'> & { addEventListener(type: 'message', listener: (event: MessageEvent) => void): void; removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void }
type Runner = ReturnType<typeof createRunnerBridge>
export function createLocalMatchClient(options: { matchId: string; userId: string; file: File; language: Language; socket: Socket; runner?: () => Runner; onState?: (state: PublicMatchState) => void; onError?: (message: string) => void }) {
  let state: PublicMatchState | null = null
  let disposed = false
  let generation = 0
  let lastTurn: string | null = null
  let activeRunner: Runner | null = null
  const runnerFactory = options.runner ?? createRunnerBridge
  const send = (message: ClientMessage) => { if (!disposed) options.socket.send(JSON.stringify(message)) }
  const receive = (event: MessageEvent) => { void (async () => {
    let candidate: unknown
    try { candidate = JSON.parse(String(event.data)) } catch { return }
    if (!isServerMessage(candidate)) return
    const message: ServerMessage = candidate
    if (message.type === 'match-state' || message.type === 'match-completed') {
      if (message.state.matchId !== options.matchId || (state && message.state.sequence < state.sequence)) return
      if (state && (message.state.sequence !== state.sequence || message.state.fen !== state.fen || message.state.status !== state.status)) {
        generation++; activeRunner?.dispose(); activeRunner = null
      }
      state = message.state; options.onState?.(state)
      if (state.status !== 'active') { generation++; activeRunner?.dispose(); activeRunner = null }
      return
    }
    if (message.type === 'protocol-error') { options.onError?.('The match connection rejected a message.'); return }
    if (message.type !== 'turn-request' || message.matchId !== options.matchId || !state || state.status !== 'active' || message.sequence !== state.sequence) return
    const ownSide = state.whiteId === options.userId ? 'white' : state.blackId === options.userId ? 'black' : null
    if (!ownSide || ownSide !== state.sideToMove || message.input.color !== ownSide || message.input.fen !== state.fen || message.input.moveNumber !== state.moveNumber) return
    const key = `${message.sequence}:${message.turnId}`
    if (key === lastTurn) return
    lastTurn = key
    const version = ++generation
    activeRunner?.dispose()
    const runner = runnerFactory(); activeRunner = runner
    try {
      const source = await options.file.text()
      if (disposed || version !== generation) return
      const result = await runner.run(source, message.input, options.language)
      if (disposed || version !== generation) return
      if (result.ok) send({ type: 'submit-move', matchId: options.matchId, sequence: message.sequence, turnId: message.turnId, move: result.move })
      else send({ type: 'runner-failure', matchId: options.matchId, sequence: message.sequence, turnId: message.turnId, code: result.error.code === 'timeout' ? 'timeout' : result.error.code === 'invalid-output' || result.error.code === 'move-not-in-legal-moves' ? 'invalid-output' : 'runner-error' })
    } catch { if (!disposed && version === generation) send({ type: 'runner-failure', matchId: options.matchId, sequence: message.sequence, turnId: message.turnId, code: 'runner-error' }) }
    finally { runner.dispose(); if (activeRunner === runner) activeRunner = null }
  })() }
  options.socket.addEventListener('message', receive)
  send({ type: 'join-match', matchId: options.matchId })
  return {
    ready: () => send({ type: 'client-ready', matchId: options.matchId }),
    resync: () => send({ type: 'resync-request', matchId: options.matchId }),
    dispose: () => { disposed = true; generation++; activeRunner?.dispose(); activeRunner = null; options.socket.removeEventListener('message', receive); options.socket.close() },
  }
}
