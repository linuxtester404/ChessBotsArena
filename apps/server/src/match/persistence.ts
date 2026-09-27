import { and, asc, eq, inArray } from 'drizzle-orm'
import { matchMoves, matches } from '../identity/schema'
import type { BotColor, BotMove } from '@chessbots-arena/bot-api'
import type { MatchReason, MatchStatus } from '@chessbots-arena/protocol'
import { START_FEN } from './service'

export type MatchSnapshot = {
  id: string
  whiteId: string
  blackId: string
  initialFen?: string
  mode?: 'ranked' | 'unranked'
  ratingPool?: 'blitz' | 'rapid' | 'long' | null
  origin?: 'manual' | 'auto-rivalry'
  whiteCloudVersionId?: string | null
  blackCloudVersionId?: string | null
  fen: string
  status: MatchStatus
  result: BotColor | 'draw' | null
  reason: MatchReason | null
  sequence: number
  clocks: { white: number; black: number }
  turnId: string | null
  seed: string | null
  ready: { white: boolean; black: boolean }
  invalid: { white: number; black: number }
  failures: { white: number; black: number }
  history: { ply: number; move: BotMove; fen: string; at: string; clocks: { white: number; black: number }; sequence: number }[]
  createdAt: string
  startedAt: string | null
  completedAt: string | null
}

export interface MatchRepository {
  save(snapshot: MatchSnapshot): Promise<void>
  load(id: string): Promise<MatchSnapshot | null>
  listActive(): Promise<MatchSnapshot[]>
  listAll(): Promise<MatchSnapshot[]>
}

export class InMemoryMatchRepository implements MatchRepository {
  private readonly rows = new Map<string, MatchSnapshot>()
  async save(snapshot: MatchSnapshot) { this.rows.set(snapshot.id, structuredClone(snapshot)) }
  async load(id: string) { const row = this.rows.get(id); return row ? structuredClone(row) : null }
  async listActive() { return [...this.rows.values()].filter((row) => row.status === 'waiting' || row.status === 'active').map((row) => structuredClone(row)) }
  async listAll() { return [...this.rows.values()].map((row) => structuredClone(row)) }
}

type Database = { select: Function; insert: Function; update: Function; delete: Function; transaction: Function }

/** PostgreSQL persistence. Active clocks pause across process restart; the saved remaining time is authoritative. */
export function createPostgresMatchRepository(db: Database): MatchRepository {
  return {
    async save(snapshot) {
      const row = {
        id: snapshot.id,
        whiteUserId: snapshot.whiteId,
        blackUserId: snapshot.blackId,
        initialFen: snapshot.initialFen ?? START_FEN,
        fen: snapshot.fen,
        sideToMove: snapshot.fen.split(' ')[1] === 'w' ? 'white' : 'black',
        clocks: snapshot.clocks,
        status: snapshot.status,
        result: snapshot.result,
        reason: snapshot.reason,
        sequence: snapshot.sequence,
        turnStartedAt: null,
        turnId: snapshot.turnId,
        seed: snapshot.seed,
        readyWhite: snapshot.ready.white,
        readyBlack: snapshot.ready.black,
        invalidWhite: snapshot.invalid.white,
        invalidBlack: snapshot.invalid.black,
        failuresWhite: snapshot.failures.white,
        failuresBlack: snapshot.failures.black,
        origin: snapshot.origin ?? 'manual',
        whiteCloudVersionId: snapshot.whiteCloudVersionId ?? null,
        blackCloudVersionId: snapshot.blackCloudVersionId ?? null,
        createdAt: new Date(snapshot.createdAt),
        startedAt: snapshot.startedAt ? new Date(snapshot.startedAt) : null,
        completedAt: snapshot.completedAt ? new Date(snapshot.completedAt) : null,
        updatedAt: new Date(),
      }
      await db.transaction(async (tx: Database) => {
        await tx.insert(matches).values({ ...row, mode: snapshot.mode ?? 'unranked', ratingPool: snapshot.ratingPool ?? null }).onConflictDoUpdate({ target: matches.id, set: { ...row, mode: snapshot.mode ?? 'unranked', ratingPool: snapshot.ratingPool ?? null } })
        await tx.delete(matchMoves).where(eq(matchMoves.matchId, snapshot.id))
        if (snapshot.history.length) await tx.insert(matchMoves).values(snapshot.history.map((move) => ({ matchId: snapshot.id, ply: move.ply, move: move.move, fen: move.fen, clocks: move.clocks, sequence: move.sequence, occurredAt: new Date(move.at) })))
      })
    },
    async load(id) {
      const [row] = await db.select().from(matches).where(eq(matches.id, id)).limit(1)
      if (!row) return null
      const history = await db.select().from(matchMoves).where(eq(matchMoves.matchId, id)).orderBy(asc(matchMoves.ply))
      return fromRows(row, history)
    },
    async listActive() {
      const rows = await db.select().from(matches).where(inArray(matches.status, ['waiting', 'active']))
      if (!rows.length) return []
      const moves = await db.select().from(matchMoves).where(inArray(matchMoves.matchId, rows.map((row: any) => row.id))).orderBy(asc(matchMoves.ply))
      return rows.map((row: any) => fromRows(row, moves.filter((move: any) => move.matchId === row.id)))
    },
    async listAll() {
      const rows = await db.select().from(matches)
      if (!rows.length) return []
      const moves = await db.select().from(matchMoves).where(inArray(matchMoves.matchId, rows.map((row: any) => row.id))).orderBy(asc(matchMoves.ply))
      return rows.map((row: any) => fromRows(row, moves.filter((move: any) => move.matchId === row.id)))
    },
  }
}

export function fromRows(row: any, moves: any[]): MatchSnapshot {
  return {
    id: row.id, whiteId: row.whiteUserId, blackId: row.blackUserId, initialFen: row.initialFen ?? START_FEN, mode: row.mode ?? 'unranked', ratingPool: row.ratingPool ?? null, ...(row.origin === 'auto-rivalry' ? { origin: 'auto-rivalry' as const, whiteCloudVersionId: row.whiteCloudVersionId ?? null, blackCloudVersionId: row.blackCloudVersionId ?? null } : {}), fen: row.fen, status: row.status,
    result: row.result, reason: row.reason, sequence: row.sequence, clocks: row.clocks as { white: number; black: number },
    turnId: row.turnId, seed: row.seed, ready: { white: row.readyWhite, black: row.readyBlack },
    invalid: { white: row.invalidWhite, black: row.invalidBlack }, failures: { white: row.failuresWhite, black: row.failuresBlack },
    history: moves.map((move) => ({ ply: move.ply, move: move.move as BotMove, fen: move.fen, at: new Date(move.occurredAt).toISOString(), clocks: move.clocks as { white: number; black: number }, sequence: move.sequence })),
    createdAt: new Date(row.createdAt).toISOString(), startedAt: row.startedAt ? new Date(row.startedAt).toISOString() : null, completedAt: row.completedAt ? new Date(row.completedAt).toISOString() : null,
  }
}
