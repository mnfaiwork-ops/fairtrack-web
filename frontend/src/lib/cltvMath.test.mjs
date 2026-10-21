// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/cltvMath.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeTrend, poolMonths, decomposeCltvChange, simulateCltv, simulateLadder } from './cltvMath.ts'

const row = (month, cltv12, extra = {}) => ({
  month, customers: 100, cltv_3m: 100, cltv_6m: 150, cltv_12m: cltv12,
  freq_12m: cltv12 == null ? null : 1.5, aov_12m: cltv12 == null ? null : cltv12 / 1.5, repeat_3m: 0.2, ...extra,
})

test('summary takes the newest mature 12-month cohort and averages the 3 before it', () => {
  const s = summarizeTrend([row('2025-05', 300), row('2025-06', 330), row('2025-07', 360), row('2025-08', 390), row('2025-09', null), row('2025-10', null, { repeat_3m: 0.25 })])
  assert.equal(s.latest12m.month, '2025-08')
  assert.equal(s.latest12m.cltv, 390)
  assert.equal(s.prev12mAvg, 330)
  assert.deepEqual(s.latestRepeat3m, { month: '2025-10', rate: 0.25 })
})

test('summary with no mature 12-month cohort says so instead of inventing 0', () => {
  const s = summarizeTrend([row('2026-01', null), row('2026-02', null)])
  assert.equal(s.latest12m, null)
  assert.equal(s.prev12mAvg, null)
})

test('pooling weights months by customers and purchases', () => {
  const p = poolMonths([
    { ...row('2025-01', 300), customers: 100, freq_12m: 1.5, aov_12m: 200 },
    { ...row('2025-02', 600), customers: 300, freq_12m: 2, aov_12m: 300 },
  ])
  // purchases 150 + 600 = 750; value 30,000 + 180,000 = 210,000
  assert.equal(p.customers, 400)
  assert.equal(p.freq, 750 / 400)
  assert.equal(p.aov, 210000 / 750)
  assert.equal(p.cltv, 210000 / 400)
  assert.equal(poolMonths([row('2026-01', null)]), null)
})

test('the decomposition adds up exactly to the CLTV change', () => {
  const d = decomposeCltvChange({ freq: 1.4, aov: 200000 }, { freq: 1.3, aov: 210000 })
  assert.equal(d.total, 1.3 * 210000 - 1.4 * 200000)
  assert.ok(Math.abs(d.fromFrequency + d.fromAov - d.total) < 1e-6)
  assert.equal(d.fromFrequency, (1.3 - 1.4) * 200000)
})

const INP = { n: 1000, p2: 0.3, v1: 150000, v2: 450000, repeatPurchases: 3, repeatAov: 150000, gapDays: 45 }

test('the simulator with no change returns the baseline', () => {
  const r = simulateCltv(INP, { repeatPts: 0, gapDaysShorter: 0 })
  assert.ok(Math.abs(r.baseline - (0.7 * 150000 + 0.3 * 450000)) < 1e-6)
  assert.equal(r.delta, 0)
})

test('+5 points of repeat moves 5% of customers from v1 to v2', () => {
  const r = simulateCltv(INP, { repeatPts: 5, gapDaysShorter: 0 })
  assert.ok(Math.abs(r.delta - 0.05 * (450000 - 150000)) < 1e-6)
})

test('a shorter gap adds purchases to repeaters only, and the gap never drops below 7 days', () => {
  const r = simulateCltv(INP, { repeatPts: 0, gapDaysShorter: 15 })
  // gap 45 -> 30: factor 1.5; extra purchases (3 - 1) * 0.5 = 1 per repeater
  assert.ok(Math.abs(r.delta - 0.3 * 150000) < 1e-6)
  const capped = simulateCltv(INP, { repeatPts: 0, gapDaysShorter: 400 })
  assert.ok(Math.abs(capped.delta - 0.3 * (3 - 1) * (45 / 7 - 1) * 150000) < 1e-6)
})

import { rankQualityGroups, MIN_GROUP_N } from './cltvMath.ts'

test('quality groups: small groups last and flagged, natural order kept, else largest first', () => {
  const g = (grp, customers, sort_key = null) => ({ grp, customers, sort_key, n3: 0, cltv_3m: null, n6: 0, cltv_6m: null, n12: 0, cltv_12m: null, repeat_3m: null, aov: null })
  const ranked = rankQualityGroups([g('kecil', MIN_GROUP_N - 1), g('B', 50), g('A', 50), g('besar', 900)])
  assert.deepEqual(ranked.map(r => [r.grp, r.small]), [['besar', false], ['A', false], ['B', false], ['kecil', true]])
  const bands = rankQualityGroups([g('≥ Rp500rb', 40, 5), g('< Rp100rb', 35, 1), g('Rp100–199rb', 400, 2)])
  assert.deepEqual(bands.map(r => r.grp), ['< Rp100rb', 'Rp100–199rb', '≥ Rp500rb'])
})

test("ladder simulation on the director's numbers: +25% at each repeat step", () => {
  const rows = [
    { step: 1, reached: 1500, revenue: 1500 * 100 },
    { step: 2, reached: 950, revenue: 950 * 100 },
    { step: 3, reached: 750, revenue: 750 * 100 },
    { step: 4, reached: 300, revenue: 300 * 200 },
  ]
  const sim = simulateLadder(rows, 25)
  assert.deepEqual(sim.steps.map(s => s.projected), [1500, 1187.5, 937.5, 375])
  assert.equal(sim.baseOrders, 3500)
  assert.equal(sim.extraOrders, 500)
  assert.equal(sim.extraRevenue, 237.5 * 100 + 187.5 * 100 + 75 * 200)
  assert.equal(sim.steps[0].extraCustomers, 0)
  assert.equal(sim.steps[1].rate, 950 / 1500)
  assert.equal(sim.steps[3].avgValue, 200)
})

test('ladder simulation never lets a step pass the one before it', () => {
  const sim = simulateLadder([{ step: 1, reached: 100, revenue: 0 }, { step: 2, reached: 90, revenue: 0 }, { step: 3, reached: 85, revenue: 0 }], 50)
  assert.deepEqual(sim.steps.map(s => s.projected), [100, 100, 100])
  assert.equal(sim.steps[2].projectedRate, 1)
})

test('ladder simulation with no data or 0% adds nothing', () => {
  assert.equal(simulateLadder([], 25).extraOrders, 0)
  const sim = simulateLadder([{ step: 1, reached: 10, revenue: 100 }, { step: 2, reached: 4, revenue: 40 }], 0)
  assert.equal(sim.extraOrders, 0)
  assert.equal(sim.extraRevenue, 0)
})
