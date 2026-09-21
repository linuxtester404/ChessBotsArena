import { expect, it } from 'vitest'
import { isServerMessage, parseClientMessage, parseSpectatorClientMessage } from '../src/index'

it('accepts only bounded strict client proposals', () => {
  const valid = { type: 'submit-move', matchId: 'm-1', sequence: 4, turnId: 't-1', move: { from: 'e2', to: 'e4' } }
  expect(parseClientMessage(JSON.stringify(valid))).toMatchObject({ move: { from: 'e2', to: 'e4', promotion: null } })
  for (const altered of [{ ...valid, fen: 'client-fen' }, { ...valid, clocks: {} }, { ...valid, sequence: -1 }, { ...valid, move: { ...valid.move, winner: 'white' } }]) expect(parseClientMessage(JSON.stringify(altered))).toBeNull()
  expect(parseClientMessage('{')).toBeNull()
  expect(parseClientMessage('x'.repeat(4097))).toBeNull()
})

it('keeps spectator messages strict, bounded, and unable to propose a move', () => {
  expect(parseSpectatorClientMessage(JSON.stringify({ type: 'spectator-reaction', matchId: 'm-1', reaction: 'gg' }))).toEqual({ type: 'spectator-reaction', matchId: 'm-1', reaction: 'gg' })
  expect(parseSpectatorClientMessage(JSON.stringify({ type: 'spectator-reaction', matchId: 'm-1', reaction: 'text', message: 'hello' }))).toBeNull()
  expect(parseSpectatorClientMessage(JSON.stringify({ type: 'submit-move', matchId: 'm-1', sequence: 1 }))).toBeNull()
})
it('checks server turn and error envelopes', () => {
  expect(isServerMessage({ type: 'protocol-error', code: 'malformed' })).toBe(true)
  expect(isServerMessage({ type: 'protocol-error', code: 'malformed', source: 'x' })).toBe(false)
  expect(isServerMessage({ type: 'turn-request', matchId: 'm', sequence: 1, turnId: 't', input: {} })).toBe(false)
})

it('accepts only strict matchmaking and challenge actions', () => {
  expect(parseClientMessage(JSON.stringify({ type: 'join-matchmaking', mode: 'ranked' }))).toEqual({ type: 'join-matchmaking', mode: 'ranked' })
  expect(parseClientMessage(JSON.stringify({ type: 'join-matchmaking', mode: 'elo' }))).toBeNull()
  expect(parseClientMessage(JSON.stringify({ type: 'send-challenge', targetUserId: 'u-2', mode: 'unranked', extra: true }))).toBeNull()
  expect(parseClientMessage(JSON.stringify({ type: 'accept-challenge', challengeId: 'c-1' }))).toEqual({ type: 'accept-challenge', challengeId: 'c-1' })
  expect(isServerMessage({ type: 'challenge-error', code: 'stale' })).toBe(true)
  expect(isServerMessage({ type: 'challenge-error', code: 'secret' })).toBe(false)
})

it('allows only bounded server-classified rating pool requests, never client rating or results', () => {
  expect(parseClientMessage(JSON.stringify({ type: 'join-matchmaking', mode: 'ranked', ratingPool: 'rapid' }))).toEqual({ type: 'join-matchmaking', mode: 'ranked', ratingPool: 'rapid' })
  expect(parseClientMessage(JSON.stringify({ type: 'send-challenge', targetUserId: 'u-2', mode: 'ranked', ratingPool: 'long' }))).toMatchObject({ ratingPool: 'long' })
  for (const proposal of [
    { type: 'join-matchmaking', mode: 'ranked', ratingPool: 'hyper' },
    { type: 'join-matchmaking', mode: 'unranked', ratingPool: 'blitz' },
    { type: 'join-matchmaking', mode: 'ranked', ratingPool: 'blitz', rating: 9999 },
    { type: 'send-challenge', targetUserId: 'u-2', mode: 'ranked', ratingPool: 'blitz', score: 1 },
  ]) expect(parseClientMessage(JSON.stringify(proposal))).toBeNull()
})
