// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/gmvPace.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { businessDaysBetween, gmvPace, monthOf } from './gmvPace.ts'

test('October 2026 has 27 business days (Monday to Saturday)', () => {
  // 31 days, 4 Sundays (4, 11, 18, 25).
  assert.equal(businessDaysBetween('2026-10-01', '2026-10-31'), 27)
})

test('a Sunday adds no business day', () => {
  assert.equal(businessDaysBetween('2026-10-04', '2026-10-04'), 0)
  assert.equal(businessDaysBetween('2026-10-03', '2026-10-05'), 2)
})

test('pace counts closed business days of the month only', () => {
  // Closed through Monday 5 Oct: 1, 2, 3, 5 = 4 of 27.
  const p = gmvPace(2700, '2026-10', '2026-10-05')
  assert.equal(p.elapsed, 4)
  assert.equal(p.total, 27)
  assert.equal(p.expected, 400)
})

test('a closed day past the month end caps at the full month', () => {
  const p = gmvPace(2700, '2026-10', '2026-11-03')
  assert.equal(p.elapsed, 27)
  assert.equal(p.expected, 2700)
})

test('a closed day before the month starts means nothing is expected yet', () => {
  const p = gmvPace(2700, '2026-10', '2026-09-30')
  assert.equal(p.elapsed, 0)
  assert.equal(p.expected, 0)
})

test('monthOf reads the YYYY-MM of a date', () => {
  assert.equal(monthOf('2026-10-06'), '2026-10')
})
