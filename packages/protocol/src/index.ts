import { validateBotInput, validateBotMove, type BotColor, type BotInput, type BotMove } from '@chessbots-arena/bot-api'

export type MatchStatus = 'waiting' | 'active' | 'completed' | 'cancelled'
export type MatchReason = 'checkmate' | 'stalemate' | 'insufficient-material' | 'threefold-repetition' | 'fifty-move-rule' | 'draw' | 'timeout' | 'forfeit' | 'invalid-moves' | 'runner-failures' | 'cancelled'
export type MatchmakingMode = 'unranked' | 'ranked'
export type RatingPool = 'blitz' | 'rapid' | 'long'
export type PublicMatchState = { matchId: string; whiteId: string; blackId: string; mode?: MatchmakingMode; ratingPool?: RatingPool | null; fen: string; sideToMove: BotColor; moveNumber: number; clocks: { white: number; black: number }; status: MatchStatus; result: BotColor | 'draw' | null; reason: MatchReason | null; sequence: number; history: readonly { ply: number; move: BotMove; fen: string; at: string; clocks: { white: number; black: number }; sequence: number }[]; connections: { white: boolean; black: boolean }; createdAt: string; startedAt: string | null; completedAt: string | null }
export type ClientMessage =
  | { type: 'join-matchmaking'; mode: MatchmakingMode; ratingPool?: RatingPool }
  | { type: 'cancel-matchmaking' }
  | { type: 'search-opponent'; query: string }
  | { type: 'send-challenge'; targetUserId: string; mode: MatchmakingMode; ratingPool?: RatingPool }
  | { type: 'cancel-challenge'; challengeId: string }
  | { type: 'accept-challenge'; challengeId: string }
  | { type: 'decline-challenge'; challengeId: string }
  | { type: 'join-match'; matchId: string }
  | { type: 'client-ready'; matchId: string }
  | { type: 'resync-request'; matchId: string }
  | { type: 'submit-move'; matchId: string; sequence: number; turnId: string; move: BotMove }
  | { type: 'runner-failure'; matchId: string; sequence: number; turnId: string; code: 'timeout' | 'runner-error' | 'invalid-output' }
export type ServerMessage =
  | { type: 'matchmaking-state'; mode: MatchmakingMode | null; ratingPool?: RatingPool | null; queued: boolean; position: number | null; incomingChallenges: readonly ChallengeSummary[]; outgoingChallenges: readonly ChallengeSummary[] }
  | { type: 'match-found'; matchId: string; mode: MatchmakingMode; opponent: PublicOpponent; side: BotColor }
  | { type: 'challenge-received'; challenge: ChallengeSummary }
  | { type: 'challenge-updated'; challenge: ChallengeSummary }
  | { type: 'challenge-error'; code: 'unauthorized' | 'invalid-target' | 'not-found' | 'stale' | 'unavailable' | 'rate-limited' }
  | { type: 'search-results'; results: readonly PublicOpponent[] }
  | { type: 'match-state'; state: PublicMatchState }
  | { type: 'turn-request'; matchId: string; sequence: number; turnId: string; input: BotInput }
  | { type: 'move-accepted'; matchId: string; sequence: number; move: BotMove }
  | { type: 'move-rejected'; matchId: string; sequence: number; code: 'stale' | 'illegal' | 'unauthorized' | 'inactive' }
  | { type: 'match-completed'; state: PublicMatchState }
  | { type: 'participant-connection-state'; matchId: string; sequence: number; connections: { white: boolean; black: boolean } }
  | { type: 'spectator-state'; state: PublicMatchState }
  | { type: 'spectator-reaction-counts'; matchId: string; counts: Record<'applause' | 'fire' | 'wow' | 'gg', number> }
  | { type: 'protocol-error'; code: 'malformed' | 'unauthorized' | 'unknown-match' | 'rate-limited' }

export type PublicOpponent = { userId: string; username: string; botName: string }
export type ChallengeStatus = 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'
export type ChallengeSummary = { id: string; challenger: PublicOpponent; challenged: PublicOpponent; mode: MatchmakingMode; ratingPool?: RatingPool | null; status: ChallengeStatus; createdAt: string; expiresAt: string; matchId: string | null }

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
const id = (value: unknown) => typeof value === 'string' && value.length >= 1 && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value)
const seq = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0
const clock = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0
const clocks = (value: unknown) => record(value) && exact(value, ['white', 'black']) && clock(value.white) && clock(value.black)
const connectionState = (value: unknown) => record(value) && exact(value, ['white', 'black']) && typeof value.white === 'boolean' && typeof value.black === 'boolean'
const timestamp = (value: unknown) => typeof value === 'string' && value.length >= 1 && value.length <= 64
const matchState = (value: unknown): value is PublicMatchState => {
  const keys = ['matchId', 'whiteId', 'blackId', 'fen', 'sideToMove', 'moveNumber', 'clocks', 'status', 'result', 'reason', 'sequence', 'history', 'connections', 'createdAt', 'startedAt', 'completedAt']
  if (!record(value) || !(exact(value, keys) || exact(value, [...keys, 'mode', 'ratingPool']))) return false
  if ('mode' in value && (!['ranked', 'unranked'].includes(String(value.mode)) || ![null, 'blitz', 'rapid', 'long'].includes(value.ratingPool as null) || ((value.mode === 'ranked') !== (value.ratingPool !== null)))) return false
  if (!id(value.matchId) || !id(value.whiteId) || !id(value.blackId) || typeof value.fen !== 'string' || value.fen.length > 256 || !['white', 'black'].includes(String(value.sideToMove)) || !seq(value.moveNumber) || Number(value.moveNumber) < 1 || !clocks(value.clocks) || !['waiting', 'active', 'completed', 'cancelled'].includes(String(value.status)) || ![null, 'white', 'black', 'draw'].includes(value.result as null) || !seq(value.sequence) || !connectionState(value.connections)) return false
  if (value.reason !== null && !['checkmate', 'stalemate', 'insufficient-material', 'threefold-repetition', 'fifty-move-rule', 'draw', 'timeout', 'forfeit', 'invalid-moves', 'runner-failures', 'cancelled'].includes(String(value.reason))) return false
  if (!timestamp(value.createdAt) || (value.startedAt !== null && !timestamp(value.startedAt)) || (value.completedAt !== null && !timestamp(value.completedAt))) return false
  if (!Array.isArray(value.history) || value.history.length > 1000) return false
  return value.history.every((entry: unknown) => record(entry) && exact(entry, ['ply', 'move', 'fen', 'at', 'clocks', 'sequence']) && seq(entry.ply) && validateBotMove(entry.move).ok && typeof entry.fen === 'string' && entry.fen.length <= 256 && typeof entry.at === 'string' && entry.at.length <= 64 && clocks(entry.clocks) && seq(entry.sequence))
}
export type SpectatorClientMessage = { type: 'spectator-join'; matchId: string } | { type: 'spectator-reaction'; matchId: string; reaction: 'applause' | 'fire' | 'wow' | 'gg' }
export function parseSpectatorClientMessage(raw: unknown): SpectatorClientMessage | null {
  if (typeof raw !== 'string' || raw.length > 512) return null
  let value: unknown; try { value = JSON.parse(raw) } catch { return null }
  if (!record(value) || !id(value.matchId)) return null
  if (value.type === 'spectator-join' && exact(value, ['type', 'matchId'])) return value as SpectatorClientMessage
  if (value.type === 'spectator-reaction' && exact(value, ['type', 'matchId', 'reaction']) && ['applause', 'fire', 'wow', 'gg'].includes(String(value.reaction))) return value as SpectatorClientMessage
  return null
}
export function parseClientMessage(raw: unknown): ClientMessage | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  if (!record(value)) return null
  if (value.type === 'join-matchmaking' && (exact(value, ['type', 'mode']) || exact(value, ['type', 'mode', 'ratingPool'])) && (value.mode === 'unranked' || value.mode === 'ranked') && (!('ratingPool' in value) || (value.mode === 'ranked' && ['blitz', 'rapid', 'long'].includes(String(value.ratingPool))))) return value as ClientMessage
  if (value.type === 'cancel-matchmaking') return exact(value, ['type']) ? value as ClientMessage : null
  if (value.type === 'search-opponent' && exact(value, ['type', 'query']) && typeof value.query === 'string' && value.query.length <= 64) return value as ClientMessage
  if (value.type === 'send-challenge' && (exact(value, ['type', 'targetUserId', 'mode']) || exact(value, ['type', 'targetUserId', 'mode', 'ratingPool'])) && id(value.targetUserId) && ['unranked', 'ranked'].includes(String(value.mode)) && (!('ratingPool' in value) || (value.mode === 'ranked' && ['blitz', 'rapid', 'long'].includes(String(value.ratingPool))))) return value as ClientMessage
  if ((value.type === 'cancel-challenge' || value.type === 'accept-challenge' || value.type === 'decline-challenge') && exact(value, ['type', 'challengeId']) && id(value.challengeId)) return value as ClientMessage
  if (!id(value.matchId)) return null
  if (value.type === 'join-match' || value.type === 'client-ready' || value.type === 'resync-request') return exact(value, ['type', 'matchId']) ? value as ClientMessage : null
  if (value.type === 'submit-move' && exact(value, ['type', 'matchId', 'sequence', 'turnId', 'move']) && seq(value.sequence) && id(value.turnId)) {
    const move = validateBotMove(value.move)
    return move.ok ? { type: 'submit-move', matchId: value.matchId as string, sequence: Number(value.sequence), turnId: value.turnId as string, move: move.value } : null
  }
  if (value.type === 'runner-failure' && exact(value, ['type', 'matchId', 'sequence', 'turnId', 'code']) && seq(value.sequence) && id(value.turnId) && ['timeout', 'runner-error', 'invalid-output'].includes(String(value.code))) return value as ClientMessage
  return null
}
export function isServerMessage(value: unknown): value is ServerMessage {
  if (!record(value) || typeof value.type !== 'string') return false
  if (value.type === 'matchmaking-state') return (exact(value, ['type', 'mode', 'queued', 'position', 'incomingChallenges', 'outgoingChallenges']) || exact(value, ['type', 'mode', 'ratingPool', 'queued', 'position', 'incomingChallenges', 'outgoingChallenges'])) && (value.mode === null || value.mode === 'unranked' || value.mode === 'ranked') && (!('ratingPool' in value) || ([null, 'blitz', 'rapid', 'long'].includes(value.ratingPool as null) && ((value.mode === 'ranked') === (value.ratingPool !== null)))) && typeof value.queued === 'boolean' && (value.position === null || (seq(value.position) && Number(value.position) >= 1)) && Array.isArray(value.incomingChallenges) && value.incomingChallenges.length <= 100 && value.incomingChallenges.every(challenge) && Array.isArray(value.outgoingChallenges) && value.outgoingChallenges.length <= 100 && value.outgoingChallenges.every(challenge)
  if (value.type === 'match-found') return exact(value, ['type', 'matchId', 'mode', 'opponent', 'side']) && id(value.matchId) && ['unranked', 'ranked'].includes(String(value.mode)) && opponent(value.opponent) && ['white', 'black'].includes(String(value.side))
  if (value.type === 'challenge-received' || value.type === 'challenge-updated') return exact(value, ['type', 'challenge']) && challenge(value.challenge)
  if (value.type === 'challenge-error') return exact(value, ['type', 'code']) && ['unauthorized', 'invalid-target', 'not-found', 'stale', 'unavailable', 'rate-limited'].includes(String(value.code))
  if (value.type === 'search-results') return exact(value, ['type', 'results']) && Array.isArray(value.results) && value.results.length <= 20 && value.results.every(opponent)
  if (value.type === 'turn-request') return exact(value, ['type', 'matchId', 'sequence', 'turnId', 'input']) && id(value.matchId) && seq(value.sequence) && id(value.turnId) && validateBotInput(value.input).ok
  if (value.type === 'protocol-error') return exact(value, ['type', 'code']) && ['malformed', 'unauthorized', 'unknown-match', 'rate-limited'].includes(String(value.code))
  if (value.type === 'move-accepted') return exact(value, ['type', 'matchId', 'sequence', 'move']) && id(value.matchId) && seq(value.sequence) && validateBotMove(value.move).ok
  if (value.type === 'move-rejected') return exact(value, ['type', 'matchId', 'sequence', 'code']) && id(value.matchId) && seq(value.sequence) && ['stale', 'illegal', 'unauthorized', 'inactive'].includes(String(value.code))
  if (value.type === 'match-state' || value.type === 'match-completed') return exact(value, ['type', 'state']) && matchState(value.state)
  if (value.type === 'participant-connection-state') return exact(value, ['type', 'matchId', 'sequence', 'connections']) && id(value.matchId) && seq(value.sequence) && connectionState(value.connections)
  if (value.type === 'spectator-state') return exact(value, ['type', 'state']) && matchState(value.state)
  if (value.type === 'spectator-reaction-counts') return exact(value, ['type', 'matchId', 'counts']) && id(value.matchId) && record(value.counts) && exact(value.counts, ['applause', 'fire', 'wow', 'gg']) && Object.values(value.counts).every((count) => seq(count))
  return false
}

const opponent = (value: unknown): value is PublicOpponent => record(value) && exact(value, ['userId', 'username', 'botName']) && id(value.userId) && typeof value.username === 'string' && value.username.length <= 64 && typeof value.botName === 'string' && value.botName.length <= 64
const challenge = (value: unknown): value is ChallengeSummary => record(value) && (exact(value, ['id', 'challenger', 'challenged', 'mode', 'status', 'createdAt', 'expiresAt', 'matchId']) || exact(value, ['id', 'challenger', 'challenged', 'mode', 'ratingPool', 'status', 'createdAt', 'expiresAt', 'matchId'])) && id(value.id) && opponent(value.challenger) && opponent(value.challenged) && ['unranked', 'ranked'].includes(String(value.mode)) && (!('ratingPool' in value) || ([null, 'blitz', 'rapid', 'long'].includes(value.ratingPool as null) && ((value.mode === 'ranked') === (value.ratingPool !== null)))) && ['pending', 'accepted', 'declined', 'cancelled', 'expired'].includes(String(value.status)) && typeof value.createdAt === 'string' && typeof value.expiresAt === 'string' && (value.matchId === null || id(value.matchId))
