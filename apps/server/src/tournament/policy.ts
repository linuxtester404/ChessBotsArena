import type { RatingPool } from '../competitive/policy'

/** Provisional V1 tournament policy; all pairing and cutoff choices live here. */
export const TOURNAMENT_POLICY = {
  maxParticipants: 32,
  swissRounds: 3,
  knockoutSize: 4,
  byeScore: 1,
  predictionLastPly: 0,
  reactionWindowMs: 10_000,
  reactionsPerWindow: 6,
  reactions: ['applause', 'fire', 'wow', 'gg'] as const,
} as const
export const PREDICTION_POLICY = { cutoffPly: 0 } as const
export type TournamentReaction = typeof TOURNAMENT_POLICY.reactions[number]
export type TournamentStatus = 'draft' | 'registration' | 'active' | 'completed' | 'cancelled'
export type TournamentStage = 'swiss' | 'knockout'
export type TournamentPool = RatingPool
