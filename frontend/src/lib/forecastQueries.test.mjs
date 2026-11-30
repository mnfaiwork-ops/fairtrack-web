// Locks the Forecast regression & projection arithmetic — the part most exposed to divide-by-zero
// and NaN (a flat month, a month not yet started, too few days). The pure functions are tested with
// no DB; getForecast's SQL is shared with momRunrateQueries (already covered there).
//
// Run (from the repo root) — the `--import` hook is REQUIRED; without it the import of
// forecastQueries.ts fails on its own extensionless `./db` specifier under plain Node ESM.
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/forecastQueries.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { linearRegression, buildForecast } from './forecastQueries.ts'

// ── linearRegression ─────────────────────────────────────────────────────────────────────────

test('linear regression recovers a perfect line', () => {
  // y = 2x + 1 exactly
  const r = linearRegression([1, 2, 3, 4], [3, 5, 7, 9])
  assert.equal(r.slope, 2)
  assert.equal(r.intercept, 1)
  assert.equal(r.rSquared, 1)
})

test('linear regression on a flat line is flat with R²=1', () => {
  // y constant -> SST = 0; must not produce 0/0 (NaN)
  const r = linearRegression([1, 2, 3], [5, 5, 5])
  assert.equal(r.slope, 0)
  assert.equal(r.intercept, 5)
  assert.equal(r.rSquared, 1)
})

test('linear regression with a single point is safe', () => {
  const r = linearRegression([7], [100])
  assert.equal(r.slope, 0)
  assert.equal(r.rSquared, 1)
  assert.ok(Number.isFinite(r.intercept))
})

test('linear regression with all x equal does not produce NaN', () => {
  const r = linearRegression([5, 5, 5], [1, 2, 3])
  assert.ok(Number.isFinite(r.slope))
  assert.ok(Number.isFinite(r.intercept))
  assert.ok(Number.isFinite(r.rSquared))
})

test('linear regression on empty input returns zeros', () => {
  const r = linearRegression([], [])
  assert.deepEqual(r, { slope: 0, intercept: 0, rSquared: 0 })
})

// ── buildForecast ────────────────────────────────────────────────────────────────────────────

// helper: daily rows from an array of [day, gmv]
const daily = rows => rows.map(([day, gmv]) => ({ day, gmv }))

test('forecast needs at least 3 days of data', () => {
  const r = buildForecast(daily([[1, 10], [2, 20]]), 30, 2, 0)
  assert.equal(r.ok, false)
  assert.match(r.error, /minimal 3 hari/)
})

test('forecast anchors the line through the last actual point', () => {
  // 3 days: 100, 100, 100 -> cumulative 100, 200, 300 (day 1..3). slope = 100/day.
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 3, 0)
  assert.equal(r.ok, true)
  assert.equal(r.slope, 100)
  // anchored line must reproduce the last actual cumulative exactly at the last day
  const lastActual = r.actualSeries[r.actualSeries.length - 1]
  assert.equal(r.slope * lastActual.dayOfMonth + r.intercept, lastActual.value)
  // projection continues the same slope to day 30
  assert.equal(r.projectedEomGmv, 3000)
  assert.equal(r.currentGmv, 300)
})

test('forecast never projects below what is already booked', () => {
  // huge lump on the last day, then nothing: the regression slope may be small/negative,
  // but the projection must not fall under the current total.
  const r = buildForecast(daily([[1, 10], [2, 10], [3, 10000]]), 30, 3, 0)
  assert.equal(r.ok, true)
  assert.ok(r.projectedEomGmv >= r.currentGmv)
})

test('forecast computes the daily rate still needed to hit target', () => {
  // current 300 by day 3, target 3000, 27 days remaining -> (3000-300)/27
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 3, 3000)
  assert.equal(r.ok, true)
  assert.ok(Math.abs(r.requiredDailyRate - (3000 - 300) / 27) < 1e-9)
})

test('forecast percent-of-target is projected EOM over target, not current', () => {
  // project 3000 against target 3000 -> 100% even though current is only 300
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 3, 3000)
  assert.equal(r.ok, true)
  assert.ok(Math.abs(r.pctOfTarget - 100) < 1e-9)
})

test('forecast is safe when the month has not started (daysElapsed = 0)', () => {
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 0, 5000)
  assert.equal(r.ok, true)
  // No division by zero: daysRemaining is the full month, so the target is still reachable.
  assert.equal(r.daysRemaining, 30)
  assert.ok(Math.abs(r.requiredDailyRate - (5000 - 300) / 30) < 1e-9)
  assert.ok(Number.isFinite(r.requiredDailyRate))
  assert.ok(Number.isFinite(r.projectedEomGmv))
  assert.ok(Number.isFinite(r.pctOfTarget))
})

test('forecast has no rate demand when days remaining is 0', () => {
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 30, 5000)
  assert.equal(r.ok, true)
  assert.equal(r.daysRemaining, 0)
  assert.equal(r.requiredDailyRate, 0)
})

test('confidence label tracks R² thresholds', () => {
  const hi = buildForecast(daily([[1, 100], [2, 200], [3, 300]]), 30, 3, 0)
  assert.equal(hi.ok, true)
  assert.equal(hi.confidenceLabel, 'Akurasi Tinggi')
  assert.equal(hi.confidenceColor, 'green')
})

test('projection band brackets the middle line, for remaining days only', () => {
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 3, 0)
  assert.equal(r.ok, true)
  // days 4..30 -> 27 future points
  assert.equal(r.futureSeries.length, 27)
  assert.equal(r.upperSeries.length, 27)
  assert.equal(r.lowerSeries.length, 27)
  for (let i = 0; i < r.futureSeries.length; i++) {
    assert.ok(r.upperSeries[i].value >= r.futureSeries[i].value)
    assert.ok(r.lowerSeries[i].value <= r.futureSeries[i].value)
  }
  // first future point is the day right after the last actual day
  assert.equal(r.futureSeries[0].dayOfMonth, 4)
})

test('no target means an empty target line and zero percent', () => {
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 3, 0)
  assert.equal(r.ok, true)
  assert.equal(r.targetLine.length, 0)
  assert.equal(r.pctOfTarget, 0)
})

test('target line spans the whole month when a target is set', () => {
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 30, 3, 5000)
  assert.equal(r.ok, true)
  assert.equal(r.targetLine.length, 2)
  assert.equal(r.targetLine[0].value, 5000)
  assert.equal(r.targetLine[1].value, 5000)
  assert.equal(r.targetLine[1].dayOfMonth, 30)
})

// ── Business-day axis (Fai 30 Nov 2026) ─────────────────────────────────────────────────────

import { businessDayIndex } from './gmvPace.ts'

test('business-day axis: Sundays do not stretch the projection or the days left', () => {
  // Oct 2026: Sundays 4, 11, 18, 25. 100 per business day through Wed 7 Oct (6 business days).
  const idx = d => businessDayIndex('2026-10', d)
  const rows = daily([[1, 100], [2, 100], [3, 100], [5, 100], [6, 100], [7, 100]])
  const r = buildForecast(rows, 31, 6, 2700, idx)
  assert.equal(r.ok, true)
  assert.equal(r.daysInMonth, 27)
  assert.equal(r.daysRemaining, 21)
  assert.ok(Math.abs(r.projectedEomGmv - 2700) < 1e-6)
  assert.ok(Math.abs(r.requiredDailyRate - 100) < 1e-6)
  // Calendar axis on the same data still counts the 3 Sundays left as days to sell.
  const cal = buildForecast(rows, 31, 7, 2700)
  assert.equal(cal.daysRemaining, 24)
})

test('business-day axis: the projected curve is flat on a Sunday', () => {
  const idx = d => businessDayIndex('2026-10', d)
  const r = buildForecast(daily([[1, 100], [2, 100], [3, 100]]), 31, 3, 0, idx)
  const sat10 = r.futureSeries.find(p => p.dayOfMonth === 10).value
  const sun11 = r.futureSeries.find(p => p.dayOfMonth === 11).value
  assert.equal(sun11, sat10)
  assert.equal(r.futureSeries.at(-1).dayOfMonth, 31)
})
