// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/blastLimit.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { sendLimit, capturedShare } from './blastLimit.ts'
import { modeBadgeText } from './btydQueries.ts'

test('sendLimit: count is floored, budget divides by the channel rate, blank means no limit', () => {
  assert.equal(sendLimit('none', 100, 650), null)
  assert.equal(sendLimit('count', 2000.7, 650), 2000)
  assert.equal(sendLimit('budget', 1_354_200, 677.1), 2000)
  assert.equal(sendLimit('budget', 1_300_000, 650), 2000)
  assert.equal(sendLimit('budget', null, 650), null)
  assert.equal(sendLimit('budget', 0, 650), null)
  assert.equal(sendLimit('budget', 1000, 0), null)
})

test('capturedShare: share of the list\'s predicted value held by the first n', () => {
  assert.equal(capturedShare([60, 30, 10], 2), 0.9)
  assert.equal(capturedShare([60, 30, 10], 10), 1)
  assert.equal(capturedShare([60, 0, 10], 1), 60 / 70)
  assert.equal(capturedShare([0, 0], 1), null)
})

const row = o => ({ id: 1, brand: 'amura', trained_at: '2026-10-05 10:00:00', reference_date: '2026-10-04', value_basis: 'total',
  n_customers: 1, n_repeaters: 1, params_json: null, backtest_json: null, status: 'passed', ranking_mode: 'model', message: null, ...o })

test('modeBadgeText names the order in use and why', () => {
  assert.equal(modeBadgeText(null), 'Urutan: order terakhir (model belum pernah dilatih)')
  assert.equal(modeBadgeText(row()), 'Urutan: model (lolos uji 5 Okt)')
  assert.equal(modeBadgeText(row({ status: 'failed', ranking_mode: 'gabungan' })), 'Urutan: gabungan, model belum lolos uji')
  assert.equal(modeBadgeText(row({ status: 'insufficient_data', ranking_mode: 'gabungan' })), 'Urutan: gabungan, data belum cukup untuk uji')
  assert.equal(modeBadgeText(row({ status: 'insufficient_data', ranking_mode: 'last_order' })), 'Urutan: order terakhir, data belum cukup')
  assert.equal(modeBadgeText(row({ status: 'fit_error', ranking_mode: 'model' })), 'Urutan: model (skor lama, latihan terakhir gagal)')
  assert.equal(modeBadgeText(row({ status: 'fit_error', ranking_mode: 'last_order' })), 'Urutan: order terakhir (model gagal dilatih)')
})
