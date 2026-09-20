import { expect, it } from 'vitest'
import { isServerMessage, parseClientMessage } from '../src/index'

it('accepts only bounded strict client proposals', () => {
  const valid = { type: 'submit-move', matchId: 'm-1', sequence: 4, turnId: 't-1', move: { from: 'e2', to: 'e4' } }
  expect(parseClientMessage(JSON.stringify(valid))).toMatchObject({ move: { from: 'e2', to: 'e4', promotion: null } })
  for (const altered of [{ ...valid, fen: 'client-fen' }, { ...valid, clocks: {} }, { ...valid, sequence: -1 }, { ...valid, move: { ...valid.move, winner: 'white' } }]) expect(parseClientMessage(JSON.stringify(altered))).toBeNull()
  expect(parseClientMessage('{')).toBeNull()
  expect(parseClientMessage('x'.repeat(4097))).toBeNull()
})
it('checks server turn and error envelopes', () => {
  expect(isServerMessage({ type: 'protocol-error', code: 'malformed' })).toBe(true)
  expect(isServerMessage({ type: 'protocol-error', code: 'malformed', source: 'x' })).toBe(false)
  expect(isServerMessage({ type: 'turn-request', matchId: 'm', sequence: 1, turnId: 't', input: {} })).toBe(false)
})
