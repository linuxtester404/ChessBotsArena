import { asc } from 'drizzle-orm'
import { tournamentPairings, tournamentParticipants, tournamentPredictions, tournamentRounds, tournaments } from '../identity/schema'
import type { Tournament, TournamentRepository } from './service'

type Database = { select: Function; insert: Function; transaction: Function }
/** Normalized Drizzle repository. No source or runner payload is accepted. */
export function createPostgresTournamentRepository(db: Database): TournamentRepository {
  return {
    async save(state) {
      await db.transaction(async (tx: Database) => {
        await tx.insert(tournaments).values({ id: state.id, name: state.name, description: state.description, status: state.status, ratingPool: state.ratingPool, maxParticipants: state.maxParticipants, swissRounds: state.swissRounds, knockoutSize: state.knockoutSize, createdAt: new Date(state.createdAt), startedAt: state.startedAt ? new Date(state.startedAt) : null, completedAt: state.completedAt ? new Date(state.completedAt) : null }).onConflictDoUpdate({ target: tournaments.id, set: { name: state.name, description: state.description, status: state.status, ratingPool: state.ratingPool, maxParticipants: state.maxParticipants, swissRounds: state.swissRounds, knockoutSize: state.knockoutSize, startedAt: state.startedAt ? new Date(state.startedAt) : null, completedAt: state.completedAt ? new Date(state.completedAt) : null } })
        const participants = [...state.participants.values()]; if (participants.length) await tx.insert(tournamentParticipants).values(participants.map((p) => ({ tournamentId: state.id, userId: p.userId, declaredVersion: p.declaredVersion, sourceFingerprint: p.sourceFingerprint, registeredAt: new Date(p.registeredAt) }))).onConflictDoNothing()
        for (const round of state.rounds) {
          await tx.insert(tournamentRounds).values({ id: round.id, tournamentId: state.id, stage: round.stage, number: round.number, status: round.status, createdAt: new Date(state.createdAt), completedAt: round.status === 'completed' ? new Date() : null }).onConflictDoUpdate({ target: tournamentRounds.id, set: { status: round.status, completedAt: round.status === 'completed' ? new Date() : null } })
          if (round.pairings.length) for (const pair of round.pairings) await tx.insert(tournamentPairings).values({ id: pair.id, tournamentId: state.id, roundId: round.id, whiteUserId: pair.whiteUserId, blackUserId: pair.blackUserId, matchId: pair.matchId, result: pair.result, winnerUserId: pair.winnerUserId, status: pair.status, rematchOfId: pair.rematchOfId, createdAt: new Date(state.createdAt), completedAt: pair.status === 'completed' ? new Date() : null }).onConflictDoUpdate({ target: tournamentPairings.id, set: { result: pair.result, winnerUserId: pair.winnerUserId, status: pair.status, completedAt: pair.status === 'completed' ? new Date() : null } })
        }
      })
    },
    async list() {
      const rows = await db.select().from(tournaments); const participants = await db.select().from(tournamentParticipants); const rounds = await db.select().from(tournamentRounds).orderBy(asc(tournamentRounds.number)); const pairings = await db.select().from(tournamentPairings)
      return rows.map((row: any) => ({ id: row.id, name: row.name, description: row.description, status: row.status, ratingPool: row.ratingPool, maxParticipants: row.maxParticipants, swissRounds: row.swissRounds, knockoutSize: row.knockoutSize, participants: new Map(participants.filter((p: any) => p.tournamentId === row.id).map((p: any) => [p.userId, { userId: p.userId, declaredVersion: p.declaredVersion, sourceFingerprint: p.sourceFingerprint, registeredAt: new Date(p.registeredAt).toISOString() }])), rounds: rounds.filter((r: any) => r.tournamentId === row.id).map((r: any) => ({ id: r.id, stage: r.stage, number: r.number, status: r.status, pairings: pairings.filter((p: any) => p.roundId === r.id).map((p: any) => ({ id: p.id, roundId: r.id, stage: r.stage, number: r.number, whiteUserId: p.whiteUserId, blackUserId: p.blackUserId, matchId: p.matchId, status: p.status, result: p.result, winnerUserId: p.winnerUserId, rematchOfId: p.rematchOfId })) })), createdAt: new Date(row.createdAt).toISOString(), startedAt: row.startedAt ? new Date(row.startedAt).toISOString() : null, completedAt: row.completedAt ? new Date(row.completedAt).toISOString() : null })) as Tournament[]
    },
    async savePrediction(matchId, userId, side) { await db.insert(tournamentPredictions).values({ matchId, userId, side }).onConflictDoUpdate({ target: [tournamentPredictions.matchId, tournamentPredictions.userId], set: { side } }) },
    async listPredictions() { return (await db.select().from(tournamentPredictions)).map((row: any) => ({ matchId: row.matchId, userId: row.userId, side: row.side })) },
  }
}
