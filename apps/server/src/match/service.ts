import { randomBytes, randomUUID } from 'node:crypto'
import { applyMove, createGame, getFen, getFullmoveNumber, getGameOutcome, getLegalMoves, getSideToMove, type ChessGame } from '@chessbots-arena/chess-core'
import { validateBotMove, type BotColor, type BotInput, type BotMove } from '@chessbots-arena/bot-api'
import type { PublicMatchState, ServerMessage, MatchReason } from '@chessbots-arena/protocol'
import type { MatchRepository, MatchSnapshot } from './persistence'
import { TIME_CONTROL_MS, type RatingPool } from '../competitive/policy'

type Side = BotColor
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
type Match = { id: string; whiteId: string; blackId: string; initialFen: string; mode: 'ranked' | 'unranked'; ratingPool: RatingPool | null; origin: 'manual' | 'auto-rivalry'; whiteCloudVersionId: string | null; blackCloudVersionId: string | null; game: ChessGame; status: PublicMatchState['status']; result: PublicMatchState['result']; reason: MatchReason | null; sequence: number; clocks: { white: number; black: number }; turnStarted: number | null; turnId: string | null; seed: string | null; ready: { white: boolean; black: boolean }; connections: { white: number; black: number }; invalid: { white: number; black: number }; failures: { white: number; black: number }; history: PublicMatchState['history'][number][]; createdAt: Date; startedAt: Date | null; completedAt: Date | null; timer?: ReturnType<typeof setTimeout> }
export type MatchPolicy = { initialTimeMs: number; invalidMoveLimit: number; runnerFailureLimit: number }
export const DEFAULT_MATCH_POLICY: MatchPolicy = { initialTimeMs: 300_000, invalidMoveLimit: 3, runnerFailureLimit: 3 }
type Event = { matchId: string; side?: Side; message: ServerMessage }
const opposite = (side: Side): Side => side === 'white' ? 'black' : 'white'
const bounded = (value: number) => Math.max(0, Math.ceil(value))

/** A single-process authoritative match actor. All mutations for a match enter its queue. */
export class MatchService {
  private readonly matches = new Map<string, Match>()
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly persistenceQueues = new Map<string, Promise<void>>()
  private readonly listeners = new Set<(event: Event) => void>()
  private readonly durableCompletionListeners = new Set<(snapshot: MatchSnapshot) => void>()
  constructor(private readonly policy: MatchPolicy = DEFAULT_MATCH_POLICY, private readonly monotonic = () => performance.now(), private readonly wall = () => new Date(), private readonly schedule = true, private readonly repository?: MatchRepository) {
    if (!Number.isSafeInteger(policy.initialTimeMs) || policy.initialTimeMs < 1 || !Number.isSafeInteger(policy.invalidMoveLimit) || policy.invalidMoveLimit < 1 || !Number.isSafeInteger(policy.runnerFailureLimit) || policy.runnerFailureLimit < 1) throw new Error('Invalid match policy')
  }
  subscribe(listener: (event: Event) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  subscribeDurableCompletion(listener: (snapshot: MatchSnapshot) => void) { this.durableCompletionListeners.add(listener); return () => this.durableCompletionListeners.delete(listener) }
  private emit(match: Match, message: ServerMessage, side?: Side) { for (const listener of this.listeners) { try { listener({ matchId: match.id, side, message }) } catch { /* observers cannot roll back authoritative state */ } } }
  private queue<T>(id: string, work: (match: Match) => T | Promise<T>): Promise<T> {
    const previous = this.queues.get(id) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(async () => { const match = this.matches.get(id); if (!match) throw new Error('Unknown match'); const wasCompleted = match.status === 'completed'; const result = await work(match); await this.persist(match); if (!wasCompleted && match.status === 'completed') for (const listener of this.durableCompletionListeners) { try { listener(this.snapshot(match)) } catch { /* retry scanner handles observer failure */ } } return result })
    this.queues.set(id, next)
    void next.finally(() => { if (this.queues.get(id) === next) this.queues.delete(id) }).catch(() => undefined)
    return next
  }
  create(whiteId: string, blackId: string, fen?: string, classification: { mode: 'ranked' | 'unranked'; ratingPool: RatingPool | null; origin?: 'manual' | 'auto-rivalry'; whiteCloudVersionId?: string | null; blackCloudVersionId?: string | null } = { mode: 'unranked', ratingPool: null }): string {
    if (!whiteId || !blackId || whiteId === blackId) throw new Error('Distinct participants required')
    if ((classification.mode === 'ranked') !== (classification.ratingPool !== null) || (classification.ratingPool !== null && !Object.hasOwn(TIME_CONTROL_MS, classification.ratingPool))) throw new Error('Invalid match classification')
    const origin = classification.origin ?? 'manual'
    const whiteCloudVersionId = classification.whiteCloudVersionId ?? null
    const blackCloudVersionId = classification.blackCloudVersionId ?? null
    const versionId = (value: string | null) => !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    if (origin === 'auto-rivalry' ? classification.mode !== 'ranked' || !versionId(whiteCloudVersionId) || !versionId(blackCloudVersionId) : whiteCloudVersionId !== null || blackCloudVersionId !== null) throw new Error('Invalid match origin')
    const id = randomUUID()
    const initialTime = classification.ratingPool ? TIME_CONTROL_MS[classification.ratingPool] : this.policy.initialTimeMs
    const initialFen = fen ?? START_FEN
    const match: Match = { id, whiteId, blackId, initialFen, mode: classification.mode, ratingPool: classification.ratingPool, origin, whiteCloudVersionId, blackCloudVersionId, game: createGame(fen), status: 'waiting', result: null, reason: null, sequence: 0, clocks: { white: initialTime, black: initialTime }, turnStarted: null, turnId: null, seed: null, ready: { white: false, black: false }, connections: { white: 0, black: 0 }, invalid: { white: 0, black: 0 }, failures: { white: 0, black: 0 }, history: [], createdAt: this.wall(), startedAt: null, completedAt: null }
    this.matches.set(id, match)
    void this.persist(match)
    return id
  }
  /** Tournament scheduling waits for the match row before inserting its FK. */
  async createDurable(whiteId: string, blackId: string, classification: { mode: 'ranked' | 'unranked'; ratingPool: RatingPool | null; origin?: 'manual' | 'auto-rivalry'; whiteCloudVersionId?: string | null; blackCloudVersionId?: string | null }): Promise<string> {
    const id = this.create(whiteId, blackId, undefined, classification)
    try { await this.persistenceQueues.get(id) } catch (error) { this.matches.delete(id); throw error }
    return id
  }
  /** Keep prediction cutoff checks and writes ordered with move submissions. */
  async withState<T>(id: string, work: (state: PublicMatchState) => Promise<T>): Promise<T> {
    return this.queue(id, (match) => work(this.publicState(match)))
  }
  async restoreAll() {
    for (const snapshot of await this.repository?.listAll() ?? []) this.restore(snapshot)
  }
  async resumeAutomatedMatches() {
    const ids = [...this.matches.values()].filter((match) => match.origin === 'auto-rivalry' && match.status === 'active').map((match) => match.id)
    for (const id of ids) await this.queue(id, (match) => { if (match.status === 'active') { this.broadcastState(match); this.requestTurn(match) } })
  }
  restore(snapshot: MatchSnapshot) {
    const resumed = snapshot.status === 'active'
    const match: Match = { id: snapshot.id, whiteId: snapshot.whiteId, blackId: snapshot.blackId, initialFen: snapshot.initialFen ?? START_FEN, mode: snapshot.mode ?? 'unranked', ratingPool: snapshot.ratingPool ?? null, origin: snapshot.origin ?? 'manual', whiteCloudVersionId: snapshot.whiteCloudVersionId ?? null, blackCloudVersionId: snapshot.blackCloudVersionId ?? null, game: createGame(snapshot.fen), status: snapshot.status, result: snapshot.result, reason: snapshot.reason, sequence: resumed ? snapshot.sequence + 1 : snapshot.sequence, clocks: { ...snapshot.clocks }, turnStarted: resumed ? this.monotonic() : null, turnId: resumed ? randomUUID() : snapshot.turnId, seed: resumed ? randomBytes(16).toString('hex') : snapshot.seed, ready: { ...snapshot.ready }, connections: { white: 0, black: 0 }, invalid: { ...snapshot.invalid }, failures: { ...snapshot.failures }, history: snapshot.history.map((entry) => ({ ...entry, clocks: { ...entry.clocks } })), createdAt: new Date(snapshot.createdAt), startedAt: snapshot.startedAt ? new Date(snapshot.startedAt) : null, completedAt: snapshot.completedAt ? new Date(snapshot.completedAt) : null }
    this.matches.set(match.id, match)
    if (match.status === 'active' && this.schedule) { match.timer = setTimeout(() => { void this.tick(match.id) }, match.clocks[getSideToMove(match.game)] + 1); match.timer.unref?.() }
  }
  isParticipantActive(userId: string) { return [...this.matches.values()].some((match) => (match.whiteId === userId || match.blackId === userId) && (match.status === 'waiting' || match.status === 'active')) }
  private persist(match: Match) { if (!this.repository) return Promise.resolve(); const previous = this.persistenceQueues.get(match.id) ?? Promise.resolve(); const next = previous.catch(() => undefined).then(() => this.repository!.save(this.snapshot(match))); this.persistenceQueues.set(match.id, next); void next.finally(() => { if (this.persistenceQueues.get(match.id) === next) this.persistenceQueues.delete(match.id) }).catch(() => undefined); return next }
  sideFor(id: string, userId: string): Side | null { const match = this.matches.get(id); return match?.whiteId === userId ? 'white' : match?.blackId === userId ? 'black' : null }
  state(id: string): PublicMatchState | null { const match = this.matches.get(id); return match ? this.publicState(match) : null }
  automation(id: string) { const match = this.matches.get(id); return match?.origin === 'auto-rivalry' ? { whiteId: match.whiteId, blackId: match.blackId, whiteCloudVersionId: match.whiteCloudVersionId!, blackCloudVersionId: match.blackCloudVersionId! } : null }
  private publicState(match: Match): PublicMatchState { return { matchId: match.id, whiteId: match.whiteId, blackId: match.blackId, mode: match.mode, ratingPool: match.ratingPool, fen: getFen(match.game), sideToMove: getSideToMove(match.game), moveNumber: getFullmoveNumber(match.game), clocks: { ...match.clocks }, status: match.status, result: match.result, reason: match.reason, sequence: match.sequence, history: match.history.map((entry) => ({ ...entry, clocks: { ...entry.clocks } })), connections: { white: match.connections.white > 0, black: match.connections.black > 0 }, createdAt: match.createdAt.toISOString(), startedAt: match.startedAt?.toISOString() ?? null, completedAt: match.completedAt?.toISOString() ?? null } }
  private snapshot(match: Match): MatchSnapshot { const state = this.publicState(match); return { id: match.id, whiteId: match.whiteId, blackId: match.blackId, initialFen: match.initialFen, mode: match.mode, ratingPool: match.ratingPool, ...(match.origin === 'auto-rivalry' ? { origin: match.origin, whiteCloudVersionId: match.whiteCloudVersionId, blackCloudVersionId: match.blackCloudVersionId } : {}), fen: state.fen, status: state.status, result: state.result, reason: state.reason, sequence: state.sequence, clocks: state.clocks, turnId: match.turnId, seed: match.seed, ready: { ...match.ready }, invalid: { ...match.invalid }, failures: { ...match.failures }, history: state.history.map((entry) => ({ ...entry, clocks: { ...entry.clocks } })), createdAt: state.createdAt, startedAt: state.startedAt, completedAt: state.completedAt } }
  private broadcastState(match: Match) { this.emit(match, { type: 'match-state', state: this.publicState(match) }) }
  private turnInput(match: Match): BotInput { const side = getSideToMove(match.game); return { fen: getFen(match.game), color: side, legalMoves: getLegalMoves(match.game), moveNumber: getFullmoveNumber(match.game), timeRemainingMs: match.clocks[side], opponentTimeRemainingMs: match.clocks[opposite(side)], seed: match.seed! } }
  private requestTurn(match: Match) { if (match.status !== 'active') return; const side = getSideToMove(match.game); this.emit(match, { type: 'turn-request', matchId: match.id, sequence: match.sequence, turnId: match.turnId!, input: this.turnInput(match) }, side) }
  private startTurn(match: Match) {
    match.turnStarted = this.monotonic(); match.turnId = randomUUID(); match.seed = randomBytes(16).toString('hex')
    if (match.timer) clearTimeout(match.timer)
    if (this.schedule) { match.timer = setTimeout(() => { void this.tick(match.id) }, match.clocks[getSideToMove(match.game)] + 1); match.timer.unref?.() }
  }
  private finish(match: Match, winner: PublicMatchState['result'], reason: MatchReason) {
    match.status = 'completed'; match.result = winner; match.reason = reason; match.completedAt = this.wall(); match.sequence++; match.turnStarted = null; match.turnId = null
    if (match.timer) clearTimeout(match.timer)
    this.emit(match, { type: 'match-completed', state: this.publicState(match) })
  }
  private debit(match: Match): boolean {
    if (match.status !== 'active' || match.turnStarted === null) return false
    const side = getSideToMove(match.game)
    const now = this.monotonic()
    const elapsed = Math.max(0, now - match.turnStarted)
    if (elapsed >= match.clocks[side]) { match.clocks[side] = 0; this.finish(match, opposite(side), 'timeout'); return true }
    match.clocks[side] = bounded(match.clocks[side] - elapsed)
    match.turnStarted = now
    return false
  }
  async tick(id: string) { return this.queue(id, (match) => { if (!this.debit(match) && match.status === 'active' && this.schedule) { if (match.timer) clearTimeout(match.timer); match.timer = setTimeout(() => { void this.tick(id) }, match.clocks[getSideToMove(match.game)] + 1); match.timer.unref?.() } return this.publicState(match) }) }
  async connect(id: string, userId: string) { return this.queue(id, (match) => { const side = this.sideFor(id, userId); if (!side) return null; this.debit(match); match.connections[side]++; match.sequence++; this.emit(match, { type: 'participant-connection-state', matchId: id, sequence: match.sequence, connections: { white: match.connections.white > 0, black: match.connections.black > 0 } }); this.broadcastState(match); this.requestTurn(match); return this.publicState(match) }) }
  async disconnect(id: string, userId: string) { return this.queue(id, (match) => { const side = this.sideFor(id, userId); if (!side) return; this.debit(match); match.connections[side] = Math.max(0, match.connections[side] - 1); match.sequence++; this.emit(match, { type: 'participant-connection-state', matchId: id, sequence: match.sequence, connections: { white: match.connections.white > 0, black: match.connections.black > 0 } }); this.broadcastState(match); this.requestTurn(match) }) }
  async ready(id: string, userId: string) { return this.queue(id, (match) => { const side = this.sideFor(id, userId); if (!side) return null; if (match.status === 'waiting') { match.ready[side] = true; if (match.ready.white && match.ready.black) { match.startedAt = this.wall(); const outcome = getGameOutcome(match.game); if (outcome.status === 'completed') this.finish(match, outcome.winner ?? 'draw', outcome.reason); else { match.status = 'active'; match.sequence++; this.startTurn(match); this.broadcastState(match); this.requestTurn(match) } } } else if (match.status === 'active' && getSideToMove(match.game) === side) { this.broadcastState(match); this.requestTurn(match) } return this.publicState(match) }) }
  /** Starts a server-owned Cloud Bot match without exposing participant credentials or a public ready action. */
  async readyAutomated(id: string) { return this.queue(id, (match) => {
    if (match.origin !== 'auto-rivalry' || !match.whiteCloudVersionId || !match.blackCloudVersionId) throw new Error('Match is not an automated Cloud Bot match')
    if (match.status !== 'waiting') return this.publicState(match)
    match.ready.white = true; match.ready.black = true; match.startedAt = this.wall()
    const outcome = getGameOutcome(match.game)
    if (outcome.status === 'completed') this.finish(match, outcome.winner ?? 'draw', outcome.reason)
    else { match.status = 'active'; match.sequence++; this.startTurn(match); this.broadcastState(match); this.requestTurn(match) }
    return this.publicState(match)
  }) }
  async resync(id: string, userId: string) { return this.queue(id, (match) => { const side = this.sideFor(id, userId); if (!side) return null; if (this.debit(match)) return this.publicState(match); this.broadcastState(match); if (match.status === 'active' && getSideToMove(match.game) === side) this.requestTurn(match); return this.publicState(match) }) }
  async submit(id: string, userId: string, sequence: number, turnId: string, candidate: BotMove): Promise<ServerMessage> { return this.queue(id, (match) => {
    const side = this.sideFor(id, userId)
    const reject = (code: 'stale' | 'illegal' | 'unauthorized' | 'inactive'): ServerMessage => ({ type: 'move-rejected', matchId: id, sequence: match.sequence, code })
    if (!side) return reject('unauthorized')
    if (match.status !== 'active') return reject('inactive')
    if (sequence !== match.sequence || turnId !== match.turnId) return reject('stale')
    if (getSideToMove(match.game) !== side) return reject('unauthorized')
    if (this.debit(match)) return reject('inactive')
    const move = validateBotMove(candidate)
    if (!move.ok || !applyMove(match.game, move.value)) {
      match.invalid[side]++; match.sequence++
      if (match.invalid[side] >= this.policy.invalidMoveLimit) this.finish(match, opposite(side), 'invalid-moves')
      else { this.broadcastState(match); this.requestTurn(match) }
      return reject('illegal')
    }
    match.invalid[side] = 0; match.failures[side] = 0; match.sequence++
    match.history.push({ ply: match.history.length + 1, move: move.value, fen: getFen(match.game), at: this.wall().toISOString(), clocks: { ...match.clocks }, sequence: match.sequence })
    const accepted: ServerMessage = { type: 'move-accepted', matchId: id, sequence: match.sequence, move: move.value }
    this.emit(match, accepted)
    const outcome = getGameOutcome(match.game)
    if (outcome.status === 'completed') this.finish(match, outcome.winner ?? 'draw', outcome.reason)
    else { this.startTurn(match); this.broadcastState(match); this.requestTurn(match) }
    return accepted
  }) }
  async runnerFailure(id: string, userId: string, sequence: number, turnId: string, _code: 'timeout' | 'runner-error' | 'invalid-output'): Promise<ServerMessage> { return this.queue(id, (match) => {
    const side = this.sideFor(id, userId)
    const reject = (code: 'stale' | 'unauthorized' | 'inactive'): ServerMessage => ({ type: 'move-rejected', matchId: id, sequence: match.sequence, code })
    if (!side) return reject('unauthorized')
    if (match.status !== 'active') return reject('inactive')
    if (sequence !== match.sequence || turnId !== match.turnId) return reject('stale')
    if (getSideToMove(match.game) !== side) return reject('unauthorized')
    if (this.debit(match)) return reject('inactive')
    match.failures[side]++; match.sequence++
    if (match.failures[side] >= this.policy.runnerFailureLimit) this.finish(match, opposite(side), 'runner-failures')
    else { this.broadcastState(match); this.requestTurn(match) }
    return { type: 'move-rejected', matchId: id, sequence: match.sequence, code: 'illegal' }
  }) }
  async forfeit(id: string, userId: string) { return this.queue(id, (match) => { const side = this.sideFor(id, userId); if (!side || match.status !== 'active') return false; this.finish(match, opposite(side), 'forfeit'); return true }) }
  async cancel(id: string) { return this.queue(id, (match) => { if (match.status !== 'waiting') return false; match.status = 'cancelled'; match.reason = 'cancelled'; match.completedAt = this.wall(); match.sequence++; this.broadcastState(match); return true }) }
}
