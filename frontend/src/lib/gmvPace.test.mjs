// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/gmvPace.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { businessDaysBetween, businessDayIndex, businessDaysElapsed, businessDaysInMonth, gmvPace, monthOf } from './gmvPace.ts'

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

test('November 2026 has 25 business days', () => {
  // 30 days, 5 Sundays (1, 8, 15, 22, 29).
  assert.equal(businessDaysInMonth('2026-11'), 25)
})

test('business day index stays flat on a Sunday', () => {
  // Oct 2026: Sat 3 = 3, Sun 4 = 3, Mon 5 = 4. Nov 2026 starts on a Sunday.
  assert.equal(businessDayIndex('2026-10', 3), 3)
  assert.equal(businessDayIndex('2026-10', 4), 3)
  assert.equal(businessDayIndex('2026-10', 5), 4)
  assert.equal(businessDayIndex('2026-11', 1), 0)
  assert.equal(businessDayIndex('2026-11', 30), 25)
})

test('business days elapsed: current month through today, past month full, future month 0', () => {
  const now = new Date(2026, 10, 30, 10, 0) // Monday 30 Nov 2026
  assert.equal(businessDaysElapsed('2026-11', now), 25)
  assert.equal(businessDaysElapsed('2026-10', now), 27)
  assert.equal(businessDaysElapsed('2026-12', now), 0)
  assert.equal(businessDaysElapsed('2026-11', new Date(2026, 10, 8, 9, 0)), 6) // Sunday 8 Nov
})
