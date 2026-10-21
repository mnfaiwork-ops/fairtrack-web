// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/btydPipeline.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  runBrand, addDays, addMonths, MSG_FAILED, MSG_INSUFFICIENT_GABUNGAN, MSG_INSUFFICIENT_LAST, MSG_FIT_ERROR,
} from './btydPipeline.ts'

const fixture = JSON.parse(readFileSync(new URL('./test-fixtures/btyd-fixture.json', import.meta.url), 'utf8'))
const toRows = s => s.map(([customerId, frequency, recency, t, monetaryValue, monetaryTotal]) =>
  ({ customerId, frequency, recency, t, monetaryValue, monetaryTotal }))
const holdout = fixture.backtest.holdout.map(([customerId, purchases, gmv]) => ({ customerId, purchases, gmv }))

function input(overrides = {}) {
  return {
    brand: 'amura', referenceDate: fixture.obs_end, calibrationEnd: fixture.cal_end, firstDay: '2024-01-01',
    full: toRows(fixture.full.summary), calibration: toRows(fixture.backtest.summary), holdout,
    ...overrides,
  }
}

test('addDays and addMonths work on YYYY-MM-DD strings', () => {
  assert.equal(addDays('2026-09-30', -92), '2026-06-30')
  assert.equal(addMonths('2026-06-30', -6), '2025-12-30')
})

test('fixture brand: backtest matches lifetimes and the mode follows the pass rule', () => {
  const res = runBrand(input())
  assert.ok(res.status === 'passed' || res.status === 'failed')
  for (const k of Object.keys(fixture.backtest.capture)) {
    res.backtest.capture[k].forEach((v, i) => assert.ok(Math.abs(v - fixture.backtest.capture[k][i]) <= 0.1, `${k}[${i}]`))
  }
  assert.ok(Math.abs(res.backtest.order_error_pct - fixture.backtest.order_error_pct) <= 0.1)
  const top = new Set(res.backtest.model_order_ids.slice(0, Math.floor(res.backtest.model_order_ids.length * 0.5)))
  const overlap = fixture.backtest.top50.filter(id => top.has(id)).length / fixture.backtest.top50.length
  assert.ok(overlap >= 0.99, `top-50% overlap ${overlap}`)
  assert.equal(res.rankingMode, res.status === 'passed' ? 'model' : 'gabungan')
  assert.equal(res.message === null || res.message.startsWith(MSG_FAILED) || res.message.startsWith(' '), true)
})

test('scores: one row per customer, ranks 1..n, labels split 30/40/30', () => {
  const res = runBrand(input())
  const n = res.scores.length
  assert.equal(n, fixture.full.summary.length)
  assert.deepEqual([...res.scores.map(s => s.rank)].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1))
  const count = l => res.scores.filter(s => s.label === l).length
  assert.equal(count('tinggi'), Math.ceil(n * 0.3))
  assert.equal(count('rendah'), n - Math.ceil(n * 0.7))
  for (const s of res.scores) {
    assert.ok(s.pAlive >= 0 && s.pAlive <= 1 && s.predOrder90d >= 0 && s.predGmv90d >= 0)
    assert.equal(s.percentile, (100 * (s.rank - 1)) / n)
  }
})

test('too little history: insufficient_data with the combined order', () => {
  const res = runBrand(input({ firstDay: addMonths(fixture.cal_end, -5) }))
  assert.equal(res.status, 'insufficient_data')
  assert.equal(res.rankingMode, 'gabungan')
  assert.equal(res.message.startsWith(MSG_INSUFFICIENT_GABUNGAN), true)
  assert.equal(res.backtest, null)
  assert.equal(res.scores.length, fixture.full.summary.length)
})

test('fewer than 500 calibration repeaters: insufficient_data', () => {
  const calibration = toRows(fixture.backtest.summary).map((r, i) => (i < 400 ? r : { ...r, frequency: 0, recency: 0, monetaryValue: 0 }))
  assert.equal(runBrand(input({ calibration })).status, 'insufficient_data')
})

test('empty holdout: insufficient_data with the combined order, not passed (Review Focus 3)', () => {
  const res = runBrand(input({ holdout: [] }))
  assert.equal(res.status, 'insufficient_data')
  assert.equal(res.rankingMode, 'gabungan')
})

test('insufficient data and the model cannot be fitted: last-order ranking without predictions', () => {
  const res = runBrand(input({ firstDay: null }), () => null)
  assert.equal(res.status, 'insufficient_data')
  assert.equal(res.rankingMode, 'last_order')
  assert.equal(res.message, MSG_INSUFFICIENT_LAST)
  assert.ok(res.scores.every(s => s.pAlive === null && s.predGmv90d === null))
})

test('insufficient data, the fit converges but its predictions are invalid: last-order ranking', () => {
  const res = runBrand(input({ firstDay: null }), () => ({ mbg: { r: 1, alpha: 10, a: 1, b: 2 }, gg: { p: 1, q: 2, v: 1 } }))
  assert.equal(res.status, 'insufficient_data')
  assert.equal(res.rankingMode, 'last_order')
  assert.equal(res.params, null)
  assert.equal(res.message, MSG_INSUFFICIENT_LAST)
  assert.ok(res.scores.every(s => s.predGmv90d === null))
})

test('fit error on the main path keeps the previous scores', () => {
  const res = runBrand(input(), () => null)
  assert.equal(res.status, 'fit_error')
  assert.equal(res.rankingMode, null)
  assert.deepEqual(res.scores, [])
  assert.equal(res.message, MSG_FIT_ERROR)
})

test('runBrandsSafely: one brand throwing yields fit_error for it, the other still runs', async () => {
  const { runBrandsSafely, MSG_FIT_ERROR } = await import('./btydPipeline.ts')
  const mk = brand => ({ brand, referenceDate: '2026-10-01', calibrationEnd: '2026-07-03', firstDay: null, calibration: [], holdout: [],
    full: [{ customerId: 1, frequency: 2, recency: 5, t: 9, monetaryValue: 1, monetaryTotal: 3 }, { customerId: 2, frequency: 0, recency: 0, t: 4, monetaryValue: 0, monetaryTotal: 1 }] })
  const run = i => { if (i.brand === 'amura') throw new Error('boom'); return { brand: i.brand, status: 'passed' } }
  const [a, r] = runBrandsSafely([mk('amura'), mk('reglow')], run)
  assert.equal(a.status, 'fit_error')
  assert.equal(a.rankingMode, null)
  assert.equal(a.nCustomers, 2)
  assert.equal(a.nRepeaters, 1)
  assert.equal(a.message, MSG_FIT_ERROR)
  assert.deepEqual(a.scores, [])
  assert.equal(r.status, 'passed')
})
