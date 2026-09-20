import { expect, it } from 'vitest'
import { LOCAL_RUNTIME_FIXTURE, LOCAL_RUNTIME_FIXTURES } from './runtime-fixture'

it('keeps the canonical local fixture suite small and structurally bounded', () => {
  expect(LOCAL_RUNTIME_FIXTURES).toHaveLength(3)
  expect(LOCAL_RUNTIME_FIXTURES.map(({ id }) => id)).toEqual(['opening', 'black-contract', 'promotion'])
  for (const fixture of LOCAL_RUNTIME_FIXTURES) {
    expect(fixture.name).toBeTruthy()
    expect(fixture.description).toBeTruthy()
    expect(fixture.input.seed).toBeTruthy()
    expect(fixture.input.legalMoves.length).toBeGreaterThan(0)
    expect(fixture.input.legalMoves.every((move) => move.from.length === 2 && move.to.length === 2)).toBe(true)
  }
})

it('preserves the proven opening contract and labels non-authoritative positions', () => {
  expect(LOCAL_RUNTIME_FIXTURE).toBe(LOCAL_RUNTIME_FIXTURES[0]?.input)
  expect(LOCAL_RUNTIME_FIXTURES[1]?.description).toContain('Contract validation fixture')
  expect(LOCAL_RUNTIME_FIXTURES[2]?.description).toContain('Contract validation fixture')
  expect(LOCAL_RUNTIME_FIXTURES[2]?.input.legalMoves.every((move) => move.promotion === 'q' || move.promotion === 'n')).toBe(true)
})
