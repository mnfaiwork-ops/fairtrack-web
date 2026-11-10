// Run: npm run test:sql
import test from 'node:test'
import assert from 'node:assert/strict'
import { FINANCE_CS_TARGETS, FINANCE_CS_TARGETS_MONTH, KPI_JUNE_CS_TARGETS } from './targetCompare.ts'

const sum = rows => rows.reduce((s, [, a]) => s + a, 0)

test('November Finance targets add up to the 5 Nov split plus 2 jt buffer per CS', () => {
  assert.equal(FINANCE_CS_TARGETS_MONTH, '2026-11')
  assert.equal(sum(FINANCE_CS_TARGETS.amura), 714000000)
  assert.equal(sum(FINANCE_CS_TARGETS.reglow), 427000000)
})

test('November Finance targets use the same CS names as the October seed', () => {
  for (const brand of ['amura', 'reglow']) {
    const names = rows => rows.map(([n]) => n).sort()
    assert.deepEqual(names(FINANCE_CS_TARGETS[brand]), names(KPI_JUNE_CS_TARGETS[brand]))
  }
})
