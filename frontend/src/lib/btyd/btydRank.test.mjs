// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/btydRank.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { fitMbg, fitGg, expectedPurchases, expectedOrderValue } from './btydModel.ts'
import {
  orderDesc, lastOrderOrder, rankFirst, quintile, rfmSimple, gabungan, captureAt,
  modelBeatsBaselines, labelForPercentile,
} from './btydRank.ts'

const fixture = JSON.parse(readFileSync(new URL('./test-fixtures/btyd-fixture.json', import.meta.url), 'utf8'))
const cal = fixture.backtest.summary.map(([customerId, frequency, recency, t, monetaryValue, monetaryTotal]) =>
  ({ customerId, frequency, recency, t, monetaryValue, monetaryTotal }))
const gmv = new Map(fixture.backtest.holdout.map(([id, , g]) => [id, g]))
const actual = cal.map(r => gmv.get(r.customerId) ?? 0)

test('orderDesc sorts high to low and keeps input order on ties', () => {
  assert.deepEqual(orderDesc([1, 3, 3, 2]), [1, 2, 3, 0])
})

test('rankFirst and quintile behave like pandas rank(method=first) and qcut(5)', () => {
  assert.deepEqual(rankFirst([30, 10, 10, 20]), [4, 1, 2, 3])
  assert.deepEqual(quintile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4])
  assert.deepEqual(quintile([1, 2, 3]), [0, 2, 4])
})

test('rfmSimple equals btyd.py rfm_score for every calibration customer', () => {
  const expected = new Map(fixture.backtest.rfm)
  const got = rfmSimple(cal)
  cal.forEach((r, i) => assert.equal(got[i], expected.get(r.customerId), `customer ${r.customerId}`))
})

test('gabungan alternates and skips customers already picked', () => {
  assert.deepEqual(gabungan([0, 1, 2, 3], [1, 3, 0, 2]), [0, 1, 2, 3])
  assert.deepEqual(gabungan([2, 0, 1], [0, 1, 2]), [2, 0, 1])
})

test('captureAt follows btyd.py capture() and returns null without any actual value', () => {
  assert.deepEqual(captureAt([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [5, 5, 0, 0, 0, 0, 0, 0, 0, 0]), [100, 100, 100])
  assert.deepEqual(captureAt([9, 8, 7, 6, 5, 4, 3, 2, 1, 0], [5, 5, 0, 0, 0, 0, 0, 0, 0, 0]), [0, 0, 0])
  assert.equal(captureAt([0, 1], [0, 0]), null)
})

test('the four orderings reproduce the fixture backtest capture', () => {
  const mbg = fitMbg(cal).params
  const gg = fitGg(cal).params
  const predGmv = cal.map(r => expectedPurchases(mbg, 92, r.frequency, r.recency, r.t)
    * (r.frequency > 0 ? expectedOrderValue(gg, r.frequency, r.monetaryValue) : r.monetaryTotal))
  const model = orderDesc(predGmv)
  const last = lastOrderOrder(cal)
  const got = {
    model: captureAt(model, actual),
    rfm_simple: captureAt(orderDesc(rfmSimple(cal)), actual),
    last_order: captureAt(last, actual),
    gabungan: captureAt(gabungan(model, last), actual),
  }
  for (const k of Object.keys(got)) {
    got[k].forEach((v, i) => assert.ok(Math.abs(v - fixture.backtest.capture[k][i]) <= 0.1, `${k}[${i}] ${v}`))
  }
})

test('modelBeatsBaselines needs a strict win over RFM and last order at all three levels', () => {
  const base = { rfm_simple: [70, 85, 95], last_order: [72, 86, 96], gabungan: [0, 0, 0] }
  assert.equal(modelBeatsBaselines({ ...base, model: [73, 87, 97] }), true)
  assert.equal(modelBeatsBaselines({ ...base, model: [73, 86, 97] }), false)
})

test('labels: Tinggi below 30, Sedang below 70, Rendah from 70', () => {
  assert.equal(labelForPercentile(0), 'tinggi')
  assert.equal(labelForPercentile(29.99), 'tinggi')
  assert.equal(labelForPercentile(30), 'sedang')
  assert.equal(labelForPercentile(69.99), 'sedang')
  assert.equal(labelForPercentile(70), 'rendah')
})
