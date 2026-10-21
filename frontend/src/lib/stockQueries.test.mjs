// Locks the Stock metrics arithmetic — the part most exposed to divide-by-zero (a SKU with no
// sales, a zero available) and to the off-by-one flag boundaries (<7 / 7..14 / >14). Pure functions
// only; the SQL lives in stockQueries.ts and is exercised end-to-end by scripts/stock-check.mjs.
//
// Run (from the repo root) — the `--import` hook is REQUIRED; without it the import of
// stockQueries.ts fails on its own extensionless `./db` specifier under plain Node ESM.
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/stockQueries.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { computeStockMetrics, aggregateSalesBySku } from './stockQueries.ts'

// ── computeStockMetrics ──────────────────────────────────────────────────────────────────────

test('no sales -> no average, no days, no_sales flag', () => {
  const m = computeStockMetrics(100, 0, 0)
  assert.equal(m.avgDailySales, 0)
  assert.equal(m.daysRemaining, null)      // undefined, not Infinity
  assert.equal(m.flag, 'no_sales')
})

test('zero available with sales -> 0 days -> critical', () => {
  const m = computeStockMetrics(0, 30, 3)  // avg 10/day, 0 stock
  assert.equal(m.daysRemaining, 0)
  assert.equal(m.flag, 'critical')
})

test('under 7 days is critical', () => {
  // 60 stock, 30 sold over 3 days -> avg 10/day -> 6 days
  const m = computeStockMetrics(60, 30, 3)
  assert.equal(m.avgDailySales, 10)
  assert.equal(m.daysRemaining, 6)
  assert.equal(m.flag, 'critical')
})

test('boundary: exactly 7 days is low, not critical', () => {
  const m = computeStockMetrics(70, 30, 3)  // avg 10, 7 days
  assert.equal(m.daysRemaining, 7)
  assert.equal(m.flag, 'low')
})

test('boundary: exactly 14 days is low', () => {
  const m = computeStockMetrics(140, 30, 3)  // avg 10, 14 days
  assert.equal(m.daysRemaining, 14)
  assert.equal(m.flag, 'low')
})

test('over 14 days is ok', () => {
  const m = computeStockMetrics(150, 30, 3)  // avg 10, 15 days
  assert.equal(m.daysRemaining, 15)
  assert.equal(m.flag, 'ok')
})

test('never divides by zero and stays finite', () => {
  const m = computeStockMetrics(0, 0, 0)
  assert.ok(Number.isFinite(m.avgDailySales))
  assert.ok(m.daysRemaining === null || Number.isFinite(m.daysRemaining))
})

// ── aggregateSalesBySku ──────────────────────────────────────────────────────────────────────

test('aggregates qty and distinct selling days per SKU', () => {
  const orders = [
    { day: '2026-10-01', productSummary: '2 AM-TS-20, 1 AM-SS50' },
    { day: '2026-10-01', productSummary: '1 AM-TS-20' },             // same day, qty accumulates
    { day: '2026-10-03', productSummary: '3 AM-TS-20, 2 AM-SS50' },
  ]
  const m = aggregateSalesBySku(orders)
  // AM-TS-20: 2 + 1 + 3 = 6 qty over 2 distinct days (Oct 1 & 3)
  assert.deepEqual(m.get('AM-TS-20'), { qty: 6, dayCount: 2 })
  // AM-SS50: 1 + 2 = 3 qty over 2 distinct days
  assert.deepEqual(m.get('AM-SS50'), { qty: 3, dayCount: 2 })
})

test('a repeated SKU on two lines of one order counts its day once', () => {
  const orders = [
    { day: '2026-10-02', productSummary: '1 AM-TS-20, 2 AM-TS-20' },
  ]
  const m = aggregateSalesBySku(orders)
  assert.deepEqual(m.get('AM-TS-20'), { qty: 3, dayCount: 1 })
})

test('blank product summaries are skipped', () => {
  const m = aggregateSalesBySku([
    { day: '2026-10-01', productSummary: '' },
  ])
  assert.equal(m.size, 0)
})
