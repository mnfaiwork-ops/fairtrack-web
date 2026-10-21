// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/btydModel.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  buildMbgData, mbgNegLogLik, fitMbg, pAlive, expectedPurchases,
  buildGgData, ggNegLogLik, fitGg, expectedOrderValue,
} from './btydModel.ts'

const fixture = JSON.parse(readFileSync(new URL('./test-fixtures/btyd-fixture.json', import.meta.url), 'utf8'))
const toRows = s => s.map(([customerId, frequency, recency, t, monetaryValue, monetaryTotal]) =>
  ({ customerId, frequency, recency, t, monetaryValue, monetaryTotal }))
const full = toRows(fixture.full.summary)
const rel = (a, b) => Math.abs(a / b - 1)

test('MBG negative log-likelihood equals lifetimes at its own optimum', () => {
  const { r, alpha, a, b } = fixture.full.params.mbg
  const scale = fixture.full.mbg_scale
  const data = buildMbgData(full, scale)
  const nll = mbgNegLogLik([r, alpha * scale, a, b].map(Math.log), data)
  assert.ok(Math.abs(nll - fixture.full.mbg_nll) < 1e-9, `${nll} vs ${fixture.full.mbg_nll}`)
})

test('fitMbg lands on lifetimes parameters (full and backtest data)', () => {
  for (const which of ['full', 'backtest']) {
    const fit = fitMbg(toRows(fixture[which].summary))
    assert.ok(fit.converged, which)
    for (const k of ['r', 'alpha', 'a', 'b']) {
      assert.ok(rel(fit.params[k], fixture[which].params.mbg[k]) < 1e-4, `${which} ${k}: ${fit.params[k]}`)
    }
  }
})

test('fitMbg rejects data where every customer has T = 0', () => {
  assert.throws(() => fitMbg([{ customerId: 1, frequency: 0, recency: 0, t: 0, monetaryValue: 0, monetaryTotal: 1 }]))
})

test('GG negative log-likelihood equals lifetimes at its own optimum', () => {
  const { p, q, v } = fixture.full.params.gg
  const nll = ggNegLogLik([p, q, v].map(Math.log), buildGgData(full))
  assert.ok(Math.abs(nll - fixture.full.gg_nll) < 1e-9, `${nll} vs ${fixture.full.gg_nll}`)
})

test('fitGg lands on lifetimes parameters, including q < 1', () => {
  for (const which of ['full', 'backtest']) {
    const fit = fitGg(toRows(fixture[which].summary))
    assert.ok(fit.converged, which)
    for (const k of ['p', 'q', 'v']) {
      assert.ok(rel(fit.params[k], fixture[which].params.gg[k]) < 1e-4, `${which} ${k}: ${fit.params[k]}`)
    }
  }
  assert.ok(fixture.full.params.gg.q < 1, 'the fixture must keep exercising q < 1 (amendment A6)')
})

test('pAlive, expectedPurchases(90) and expectedOrderValue match lifetimes per customer', () => {
  const mbg = fixture.full.params.mbg
  const gg = fixture.full.params.gg
  const byId = new Map(full.map(r => [r.customerId, r]))
  for (const [id, pa, po, aov] of fixture.full.pred) {
    const r = byId.get(id)
    assert.ok(Math.abs(pAlive(mbg, r.frequency, r.recency, r.t) - pa) < 1e-12, `pAlive ${id}`)
    assert.ok(Math.abs(expectedPurchases(mbg, 90, r.frequency, r.recency, r.t) - po) < 1e-9 * Math.max(1, po), `purchases ${id}`)
    if (r.frequency > 0) assert.ok(rel(expectedOrderValue(gg, r.frequency, r.monetaryValue), aov) < 1e-12, `aov ${id}`)
  }
})
