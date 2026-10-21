// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/targetCompare.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { periodTarget, monthsInRange, remainingBusinessDays, csTargetRows, KPI_JUNE_CS_TARGETS } from './targetCompare.ts'

test('a month-to-date range gets the business-day share of the month target', () => {
  // 1-6 Okt 2026: business days 1, 2, 3, 5, 6 = 5 of 27.
  const t = periodTarget('2026-10-01', '2026-10-06', m => (m === '2026-10' ? 2700 : null))
  assert.equal(t, 500)
})

test('a whole month gets the whole target', () => {
  assert.equal(periodTarget('2026-10-01', '2026-10-31', () => 2700), 2700)
})

test('a range across two months adds each month share', () => {
  // 29-30 Sep (Tue, Wed: 2 of 26 business days in Sep) + 1-2 Okt (Thu, Fri: 2 of 27).
  const t = periodTarget('2026-09-29', '2026-10-02', m => (m === '2026-09' ? 2600 : 2700))
  assert.equal(t, 200 + 200)
})

test('no target in any touched month means no period target', () => {
  assert.equal(periodTarget('2026-10-01', '2026-10-06', () => null), null)
})

test('monthsInRange lists each calendar month once', () => {
  assert.deepEqual(monthsInRange('2026-09-29', '2026-11-02'), ['2026-09', '2026-10', '2026-11'])
})

test('remaining business days after the last closed day', () => {
  assert.equal(remainingBusinessDays('2026-10', '2026-10-06'), 22)
  assert.equal(remainingBusinessDays('2026-10', '2026-10-31'), 0)
})

test('CS rows: vs target, need per day, vs last month, most behind first, no-target last', () => {
  const rows = csTargetRows(
    [{ cs: 'A', now: 400, prev: 300 }, { cs: 'B', now: 100, prev: 200 }, { cs: 'C', now: 50, prev: 60 }],
    new Map([['A', 2700], ['B', 2700]]),
    { share: 5 / 27, daysLeft: 22 },
  )
  assert.deepEqual(rows.map(r => r.cs), ['B', 'A', 'C'])
  const b = rows[0]
  assert.equal(b.periodTarget, 500)
  assert.equal(b.vsTarget, -400)
  assert.equal(b.needPerDay, (2700 - 100) / 22)
  assert.equal(b.vsPrev, -100)
  assert.equal(rows[2].monthTarget, null)
  assert.equal(rows[2].vsTarget, null)
})

test('a finished month needs nothing more per day', () => {
  const [r] = csTargetRows([{ cs: 'A', now: 3000, prev: 0 }], new Map([['A', 2700]]), { share: 1, daysLeft: 0 })
  assert.equal(r.vsTarget, 300)
  assert.equal(r.needPerDay, null)
})

test('KPI seed: Amura sums to the June KPI total and Reglow uses app CS names', () => {
  const sum = KPI_JUNE_CS_TARGETS.amura.reduce((s, [, v]) => s + v, 0)
  assert.equal(sum, 703984603)
  assert.deepEqual(KPI_JUNE_CS_TARGETS.reglow.map(([n]) => n), ['Agita', 'CS Rizka', 'CS Sefti', 'CS Dilla', 'CS Indah', 'CS Regina'])
})
