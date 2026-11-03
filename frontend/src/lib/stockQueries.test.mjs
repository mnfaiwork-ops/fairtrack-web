// Locks the Stock metrics arithmetic — the part most exposed to divide-by-zero (a SKU with no
// sales, a zero available) and to the off-by-one flag boundaries (<14 / 14..30 / 31..90 / >90). Pure functions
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

import {
  computeStockMetrics, aggregateSalesBySku, pivotStock, restockQty, promoSurplus, warehouseIssues, isGiftSku,
} from './stockQueries.ts'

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

test('under 14 days is critical', () => {
  const m = computeStockMetrics(130, 100, 10)  // 10/day -> 13 days
  assert.equal(m.daysRemaining, 13)
  assert.equal(m.flag, 'critical')
})

test('boundary: exactly 14 days is low, not critical', () => {
  assert.equal(computeStockMetrics(140, 100, 10).flag, 'low')
})

test('boundary: exactly 30 days is low', () => {
  assert.equal(computeStockMetrics(300, 100, 10).flag, 'low')
})

test('31 to 90 days is ok, exactly 90 included', () => {
  assert.equal(computeStockMetrics(310, 100, 10).flag, 'ok')
  assert.equal(computeStockMetrics(900, 100, 10).flag, 'ok')
})

test('over 90 days is overstock', () => {
  assert.equal(computeStockMetrics(910, 100, 10).flag, 'overstock')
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

// ── pivotStock: totals from the 4 selling warehouses only ────────────────────────────────────

test('totals and days remaining ignore warehouses outside the 4 main ones', () => {
  const raw = [
    { sku: 'AM-TS-20', product_name: 'Tinted', warehouse: 'Gudang FG', available: 30, on_order: 2, reserved: 0 },
    { sku: 'AM-TS-20', product_name: 'Tinted', warehouse: 'Gudang Medan', available: 10, on_order: 0, reserved: 0 },
    { sku: 'AM-TS-20', product_name: 'Tinted', warehouse: 'Gudang Karadenan B', available: 5000, on_order: 50, reserved: 0 },
    { sku: 'AM-TS-20', product_name: 'Tinted', warehouse: 'Gudang BS', available: 70, on_order: 0, reserved: 0 },
  ]
  const sales = new Map([['AM-TS-20', { qty: 100, dayCount: 10 }]])   // 10/day
  const [row] = pivotStock('2026-10-27', raw, sales)
  assert.equal(row.availableTotal, 40)        // FG 30 + Medan 10, not 5,110
  assert.equal(row.otherTotal, 5070)          // Karadenan B + BS, shown apart
  assert.equal(row.onOrderTotal, 2)
  assert.equal(row.daysRemaining, 4)
  assert.equal(row.flag, 'critical')
  assert.equal(row.byWarehouse['Gudang FG'], 30)
})

// ── restock, promo surplus, warehouse checks ─────────────────────────────────────────────────

test('restock covers the target days net of stock and on order, rounded up to 10', () => {
  assert.equal(restockQty(48.8, 164, 0), 2040)   // 48.8 × 45 = 2196 − 164 = 2032 → 2040
  assert.equal(restockQty(10, 400, 0), 50)       // 450 − 400
  assert.equal(restockQty(10, 400, 60), 0)       // on order already covers it
  assert.equal(restockQty(10, 400, -1), 50)      // a negative on order adds nothing
  assert.equal(restockQty(0, 0, 0), 0)           // no sales, no suggestion
})

test('promo surplus is stock above 60 days, or all of it when nothing sells', () => {
  assert.equal(promoSurplus(10, 1000), 400)
  assert.equal(promoSurplus(10, 500), 0)
  assert.equal(promoSurplus(0, 235), 235)
})

test('warehouse issues flag empty and thin main warehouses for a selling SKU', () => {
  const w = { 'Gudang FG': 72, 'Gudang Surabaya': 30, 'Gudang Medan': 0, 'Gudang Makassar': 200, 'Gudang BS': 0 }
  // 40/day → a quarter is 10/day, thin under 70.
  assert.deepEqual(warehouseIssues(w, 40), { 'Gudang Surabaya': 'thin', 'Gudang Medan': 'empty' })
  assert.deepEqual(warehouseIssues(w, 0), {})
})

test('gift detection covers bags, mirrors and pouches but not products', () => {
  assert.equal(isGiftSku('TAS', 'Free Gift Amura Tas Hijau Pita (TAS)-TAS'), true)
  assert.equal(isGiftSku('AM-CMN', 'Amura Cermin-AM-CMN'), true)
  assert.equal(isGiftSku('AM-PCH', 'Pouch Amura'), true)
  assert.equal(isGiftSku('AM-TS-20', 'Amura Tinted Sunscreen 20ml-AM-TS-20'), false)
})
