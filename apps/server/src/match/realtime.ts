import websocket from '@fastify/websocket'
import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { parseClientMessage, type ServerMessage } from '@chessbots-arena/protocol'
import type { SessionHttpService } from '../app'
import { MatchService } from './service'

const COOKIE = '__Host-cba_session'
type ClientSocket = { socket: WebSocket; userId: string; matchId: string; joined: boolean }
const send = (socket: WebSocket, message: ServerMessage) => { if (socket.readyState === socket.OPEN) { try { socket.send(JSON.stringify(message)) } catch { /* connection closed during send */ } } }

export function registerMatchRealtime(app: FastifyInstance, options: { appOrigin: string; session?: SessionHttpService; matches: MatchService }) {
  app.register(websocket, { options: { maxPayload: 4096 } })
  const sockets = new Set<ClientSocket>()
  options.matches.subscribe(({ matchId, side, message }) => {
    for (const client of sockets) if (client.joined && client.matchId === matchId && (!side || options.matches.sideFor(matchId, client.userId) === side)) send(client.socket, message)
  })
  app.after(() => {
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
    sockets.add(client)
    let windowStarted = Date.now(); let messages = 0
    let pending = Promise.resolve()
    socket.on('message', (raw) => {
      const now = Date.now()
      if (now - windowStarted >= 1000) { windowStarted = now; messages = 0 }
      if (++messages > 30) { send(socket, { type: 'protocol-error', code: 'rate-limited' }); socket.close(1008); return }
      pending = pending.then(async () => {
      if (socket.readyState !== socket.OPEN) return
      const message = parseClientMessage(raw.toString())
      if (!message || message.matchId !== matchId) { send(socket, { type: 'protocol-error', code: 'malformed' }); return }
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
  })
}
