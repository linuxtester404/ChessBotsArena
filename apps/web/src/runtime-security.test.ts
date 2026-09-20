import { expect, it } from 'vitest'
import { LOCAL_RUNTIME_FIXTURE as fixture } from './runtime-fixture'
import bridge from './runner-bridge.ts?raw'
import myBot from './MyBot.tsx?raw'
import testRoom from './TestRoom.tsx?raw'
it('contains exactly the standard opening fixture and no match data', () => {
  expect(fixture).toMatchObject({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', color: 'white', moveNumber: 1, timeRemainingMs: 300000, opponentTimeRemainingMs: 300000, seed: 'local-runtime-smoke-v1' })
  const expected = 'a2-a3 a2-a4 b2-b3 b2-b4 c2-c3 c2-c4 d2-d3 d2-d4 e2-e3 e2-e4 f2-f3 f2-f4 g2-g3 g2-g4 h2-h3 h2-h4 b1-a3 b1-c3 g1-f3 g1-h3'.split(' ')
  expect(fixture.legalMoves.map((move) => `${move.from}-${move.to}`)).toEqual(expected)
  expect(fixture.legalMoves.every((move) => move.promotion === null)).toBe(true)
})
it('keeps source out of storage, network clients, logs, URLs and host interpreters', () => {
  const code = bridge + myBot + testRoom
  expect(code).not.toMatch(/\bfetch\s*\(|new WebSocket|\b(localStorage|sessionStorage|indexedDB)\b|console\.|URLSearchParams|createObjectURL|new Blob|dangerouslySetInnerHTML|\beval\s*\(|new\s+Function|script\.src/)
  expect(code).not.toMatch(/postMessage\([^\n]*,\s*['"]\*['"]\s*\)/)
})
