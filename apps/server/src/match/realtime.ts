import websocket from '@fastify/websocket'
import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { parseClientMessage, parseSpectatorClientMessage, type ServerMessage } from '@chessbots-arena/protocol'
import type { SessionHttpService } from '../app'
import { MatchService } from './service'
import { MatchmakingError, MatchmakingService } from './matchmaking'

const COOKIE = '__Host-cba_session'
const MAX_SPECTATORS_PER_MATCH = 200
const MAX_PARTICIPANT_SOCKETS = 500
const MAX_PLAY_SOCKETS_PER_ACCOUNT = 5
type ClientSocket = { socket: WebSocket; userId: string; matchId: string; joined: boolean }
const send = (socket: WebSocket, message: ServerMessage) => { if (socket.readyState === socket.OPEN) { try { socket.send(JSON.stringify(message)) } catch { /* connection closed during send */ } } }
const heartbeat = (socket: WebSocket) => { let alive = true; socket.on('pong', () => { alive = true }); const timer = setInterval(() => { if (socket.readyState !== socket.OPEN) return; if (!alive) { socket.terminate(); return }; alive = false; socket.ping() }, 30_000); timer.unref?.(); socket.on('close', () => clearInterval(timer)) }

export function registerMatchRealtime(app: FastifyInstance, options: { appOrigin: string; session?: SessionHttpService; matches: MatchService; matchmaking?: MatchmakingService; spectatable?: (matchId: string) => boolean }) {
  app.register(websocket, { options: { maxPayload: 4096 } })
  const sockets = new Set<ClientSocket>()
  const spectatorSockets = new Map<string, Set<WebSocket>>()
  const reactions = new Map<string, Record<'applause' | 'fire' | 'wow' | 'gg', number>>()
  const playSockets = new Map<string, Set<WebSocket>>()
  options.matches.subscribe(({ matchId, side, message }) => {
    for (const client of sockets) if (client.joined && client.matchId === matchId && (!side || options.matches.sideFor(matchId, client.userId) === side)) send(client.socket, message)
    // Public spectators receive only the authoritative public state/events; turn
    // correlations and participant commands stay on the authenticated transport.
    for (const socket of spectatorSockets.get(matchId) ?? []) {
      if (message.type === 'match-state' || message.type === 'match-completed') send(socket, { type: 'spectator-state', state: message.state })
      else if (message.type === 'move-accepted') send(socket, message)
    }
  })
  options.matchmaking?.subscribe(({ userId, message }) => { for (const socket of playSockets.get(userId) ?? []) send(socket, message) })
  app.after(() => {
  app.get<{ Params: { id: string } }>('/spectate/:id/ws', { websocket: true, preValidation: async (request, reply) => {
    if (request.headers.origin !== options.appOrigin || !options.spectatable?.(request.params.id) || !options.matches.state(request.params.id)) return reply.code(403).send({ error: 'forbidden' })
  } }, (socket, request) => {
    const matchId = request.params.id; const set = spectatorSockets.get(matchId) ?? new Set<WebSocket>(); set.add(socket); spectatorSockets.set(matchId, set)
    if (set.size > MAX_SPECTATORS_PER_MATCH) { set.delete(socket); socket.close(1008); return }
    heartbeat(socket)
    const state = options.matches.state(matchId); if (state) send(socket, { type: 'spectator-state', state })
    let started = Date.now(), count = 0
    socket.on('message', (raw) => {
      const now = Date.now(); if (now - started >= 10_000) { started = now; count = 0 }
      const message = parseSpectatorClientMessage(raw.toString())
      if (!message || message.matchId !== matchId || ++count > 6) { send(socket, { type: 'protocol-error', code: 'malformed' }); return }
      if (message.type !== 'spectator-reaction') { send(socket, { type: 'protocol-error', code: 'malformed' }); return }
      const totals = reactions.get(matchId) ?? { applause: 0, fire: 0, wow: 0, gg: 0 }; totals[message.reaction]++; reactions.set(matchId, totals)
      const event: ServerMessage = { type: 'spectator-reaction-counts', matchId, counts: { ...totals } }; for (const peer of set) send(peer, event)
    })
    socket.on('close', () => { set.delete(socket); if (!set.size) spectatorSockets.delete(matchId) })
  })
  app.get<{ Params: { id: string } }>('/matches/:id/ws', {
    websocket: true,
    preValidation: async (request, reply) => {
      if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
      const token = request.cookies[COOKIE]
      const user = token && options.session ? await options.session.validateSession(token) : null
      if (!user || !options.matches.sideFor(request.params.id, user.id)) return reply.code(401).send({ error: 'unauthorized' })
      ;(request as typeof request & { matchUserId: string }).matchUserId = user.id
    },
  }, (socket, request) => {
    const matchId = request.params.id
    const userId = (request as typeof request & { matchUserId: string }).matchUserId
    const client: ClientSocket = { socket, userId, matchId, joined: false }
    if (sockets.size >= MAX_PARTICIPANT_SOCKETS) { socket.close(1008); return }
    sockets.add(client)
    heartbeat(socket)
    let windowStarted = Date.now(); let messages = 0
    let pending = Promise.resolve()
    socket.on('message', (raw) => {
      const now = Date.now()
      if (now - windowStarted >= 1000) { windowStarted = now; messages = 0 }
      if (++messages > 30) { send(socket, { type: 'protocol-error', code: 'rate-limited' }); socket.close(1008); return }
      pending = pending.then(async () => {
      if (socket.readyState !== socket.OPEN) return
      const message = parseClientMessage(raw.toString())
      if (!message || !('matchId' in message) || message.matchId !== matchId) { send(socket, { type: 'protocol-error', code: 'malformed' }); return }
      const token = request.cookies[COOKIE]
      const current = token && options.session ? await options.session.validateSession(token) : null
      if (!current || current.id !== userId) { send(socket, { type: 'protocol-error', code: 'unauthorized' }); socket.close(1008); return }
      if (message.type === 'join-match') {
        if (client.joined) { send(socket, { type: 'protocol-error', code: 'malformed' }); return }
        client.joined = true
        const state = await options.matches.connect(matchId, userId)
        if (state) send(socket, { type: 'match-state', state })
        return
      }
      if (!client.joined) { send(socket, { type: 'protocol-error', code: 'unauthorized' }); return }
      if (message.type === 'client-ready') { const state = await options.matches.ready(matchId, userId); if (state) send(socket, { type: 'match-state', state }); return }
      if (message.type === 'resync-request') { const state = await options.matches.resync(matchId, userId); if (state) send(socket, { type: 'match-state', state }); return }
      const result = message.type === 'submit-move'
        ? await options.matches.submit(matchId, userId, message.sequence, message.turnId, message.move)
        : await options.matches.runnerFailure(matchId, userId, message.sequence, message.turnId, message.code)
      send(socket, result)
      }).catch(() => { send(socket, { type: 'protocol-error', code: 'malformed' }) })
    })
    socket.on('close', () => { sockets.delete(client); if (client.joined) void options.matches.disconnect(matchId, userId).catch(() => undefined) })
  })
  app.get('/play/ws', { websocket: true, preValidation: async (request, reply) => {
    if (request.headers.origin !== options.appOrigin) return reply.code(403).send({ error: 'forbidden' })
    const token = request.cookies[COOKIE]
    const user = token && options.session ? await options.session.validateSession(token) : null
    if (!user || !options.matchmaking) return reply.code(401).send({ error: 'unauthorized' })
    ;(request as typeof request & { playUserId: string }).playUserId = user.id
  } }, (socket, request) => {
    const userId = (request as typeof request & { playUserId: string }).playUserId
    const set = playSockets.get(userId) ?? new Set<WebSocket>(); set.add(socket); playSockets.set(userId, set)
    if (set.size > MAX_PLAY_SOCKETS_PER_ACCOUNT) { set.delete(socket); socket.close(1008); return }
    heartbeat(socket)
    options.matchmaking!.connected(userId)
    send(socket, options.matchmaking!.state(userId))
    let pending = Promise.resolve()
    let windowStarted = Date.now(); let messages = 0
    socket.on('message', (raw) => {
      const now = Date.now(); if (now - windowStarted >= 1000) { windowStarted = now; messages = 0 }
      if (++messages > 30) { send(socket, { type: 'protocol-error', code: 'rate-limited' }); socket.close(1008); return }
      pending = pending.then(async () => {
        if (socket.readyState !== socket.OPEN) return
        const message = parseClientMessage(raw.toString())
        if (!message || message.type === 'join-match' || message.type === 'client-ready' || message.type === 'resync-request' || message.type === 'submit-move' || message.type === 'runner-failure') { send(socket, { type: 'protocol-error', code: 'malformed' }); return }
        try {
          if (message.type === 'join-matchmaking') await options.matchmaking!.enqueue(userId, message.mode, message.ratingPool)
          else if (message.type === 'cancel-matchmaking') await options.matchmaking!.cancel(userId)
          else if (message.type === 'search-opponent') await options.matchmaking!.search(userId, message.query)
          else if (message.type === 'send-challenge') await options.matchmaking!.sendChallenge(userId, message.targetUserId, message.mode, message.ratingPool)
          else if (message.type === 'cancel-challenge') await options.matchmaking!.cancelChallenge(userId, message.challengeId)
          else if (message.type === 'accept-challenge') await options.matchmaking!.acceptChallenge(userId, message.challengeId)
          else if (message.type === 'decline-challenge') await options.matchmaking!.declineChallenge(userId, message.challengeId)
          send(socket, options.matchmaking!.state(userId))
        } catch (error) { send(socket, error instanceof MatchmakingError ? { type: 'challenge-error', code: error.code === 'invalid-target' ? 'invalid-target' : error.code } : { type: 'protocol-error', code: 'malformed' }) }
      }).catch(() => send(socket, { type: 'protocol-error', code: 'malformed' }))
    })
    socket.on('close', () => { set.delete(socket); options.matchmaking!.disconnected(userId); if (!set.size) playSockets.delete(userId) })
  })
  })
}
