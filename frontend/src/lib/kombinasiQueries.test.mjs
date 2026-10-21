// Locks the pair arithmetic of Analisis Kombinasi — support / confidence / lift — the part most
// exposed to hand-check error and to divide-by-zero (a SKU with zero frequency). Pure functions
// only; the SQL lives in kombinasiQueries.ts and is exercised end-to-end by scripts/kombinasi-check.mjs.
//
// Run (from the repo root) — the `--import` hook is REQUIRED; without it the import of
// kombinasiQueries.ts fails on its own extensionless `./db` specifier under plain Node ESM.
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/kombinasiQueries.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { computePairs, isMerchSku } from './kombinasiQueries.ts'

// ── computePairs: support ────────────────────────────────────────────────────────────────────

test('support counts orders containing both SKUs', () => {
  // [A,B] twice, [A,C] once -> pair (A,B) support 2, pair (A,C) support 1
  const r = computePairs([['A', 'B'], ['A', 'B'], ['A', 'C']], 1)
  const ab = r.pairs.find(p => (p.a === 'A' && p.b === 'B'))
  const ac = r.pairs.find(p => (p.a === 'A' && p.b === 'C'))
  assert.equal(ab.support, 2)
  assert.equal(ac.support, 1)
})

test('a SKU repeated on two lines of one order counts once', () => {
  // ['A','A','B'] is still one order with A and B -> support 1, freqA 1
  const r = computePairs([['A', 'A', 'B']], 1)
  const ab = r.pairs.find(p => (p.a === 'A' && p.b === 'B'))
  assert.equal(ab.support, 1)
  assert.equal(ab.freqA, 1)
})

test('single-SKU orders produce no pairs', () => {
  const r = computePairs([['A'], ['B'], ['A', 'B']], 1)
  assert.equal(r.pairs.length, 1)          // only (A,B)
  assert.equal(r.orderCount, 1)            // orders with >= 2 core SKUs
  assert.equal(r.totalOrders, 3)           // all orders are the N denominator
})

test('empty orders are ignored entirely', () => {
  const r = computePairs([[], ['A', 'B'], []], 1)
  assert.equal(r.totalOrders, 3)           // N includes the empty ones
  assert.equal(r.orderCount, 1)
  assert.equal(r.skuCount, 2)
})

// ── computePairs: confidence ─────────────────────────────────────────────────────────────────

test('confidence is support / frequency, both directions', () => {
  // A appears in 3 orders, B in 2, together in 2
  const orders = [['A', 'B'], ['A', 'B'], ['A', 'C']]
  const r = computePairs(orders, 1)
  const ab = r.pairs.find(p => (p.a === 'A' && p.b === 'B'))
  assert.equal(ab.freqA, 3)
  assert.equal(ab.freqB, 2)
  assert.equal(ab.support, 2)
  assert.equal(ab.confidenceAB, 2 / 3)     // P(B | A)
  assert.equal(ab.confidenceBA, 2 / 2)     // P(A | B) = 1
})

// ── computePairs: lift ───────────────────────────────────────────────────────────────────────

test('lift equals 1 when A and B are independent', () => {
  // A in 4 orders, B in 2 orders, together in 1, N = 4
  // lift = support*N / (freqA*freqB) = 1*4 / (4*2) = 0.5? no -> make it exactly 1:
  // A in 2, B in 2, together in 1, N = 4 -> 1*4/(2*2) = 1
  const orders = [
    ['A', 'B'],     // together
    ['A', 'C'],     // A only
    ['B', 'D'],     // B only
    ['C', 'D'],     // neither
  ]
  const r = computePairs(orders, 1)
  const ab = r.pairs.find(p => (p.a === 'A' && p.b === 'B'))
  assert.equal(ab.support, 1)
  assert.equal(ab.freqA, 2)
  assert.equal(ab.freqB, 2)
  assert.equal(r.totalOrders, 4)
  assert.equal(ab.lift, 1)
})

test('lift > 1 when SKUs co-occur more than chance', () => {
  // A and B always together in 3 orders; C once with A. N = 4, freqA = 4? build explicitly:
  const orders = [['A', 'B'], ['A', 'B'], ['A', 'B'], ['C', 'D']]
  const r = computePairs(orders, 1)
  const ab = r.pairs.find(p => (p.a === 'A' && p.b === 'B'))
  assert.equal(ab.support, 3)
  assert.equal(ab.freqA, 3)
  assert.equal(ab.freqB, 3)
  assert.equal(r.totalOrders, 4)
  assert.equal(ab.lift, (3 * 4) / (3 * 3))  // 4/3 ≈ 1.333
})

// ── computePairs: filtering & safety ────────────────────────────────────────────────────────

test('minSupport drops rare pairs', () => {
  const orders = [['A', 'B'], ['A', 'B'], ['A', 'C']]
  const r = computePairs(orders, 2)
  assert.equal(r.pairs.length, 1)
  assert.equal(r.pairs[0].support, 2)
})

test('pairs are sorted by support desc', () => {
  const orders = [['A', 'C'], ['A', 'B'], ['A', 'B'], ['A', 'B']]
  const r = computePairs(orders, 1)
  assert.equal(r.pairs[0].support >= r.pairs[1].support, true)
})

test('never divides by zero and stays finite', () => {
  const r = computePairs([['A', 'B']], 0)
  for (const p of r.pairs) {
    assert.ok(Number.isFinite(p.confidenceAB))
    assert.ok(Number.isFinite(p.confidenceBA))
    assert.ok(Number.isFinite(p.lift))
  }
})

// ── isMerchSku ───────────────────────────────────────────────────────────────────────────────

test('isMerchSku recognises the is_gift set', () => {
  const giftSet = new Set(['TAS', 'AMTB'])
  assert.equal(isMerchSku('TAS', giftSet), true)
  assert.equal(isMerchSku('AM-NG-20', giftSet), false)
})

test('isMerchSku recognises Free-* and known merch names', () => {
  const empty = new Set()
  assert.equal(isMerchSku('Free-AM-SY-60', empty), true)
  assert.equal(isMerchSku('FREE-AM-RT-15', empty), true)
  assert.equal(isMerchSku('AM-SCR', empty), true)
  assert.equal(isMerchSku('AM-DSP-10', empty), false)
})
