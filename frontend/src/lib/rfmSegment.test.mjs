// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning src/lib/rfmSegment.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { assignSegment, daysSince, isFreshToday, quintileScores, segmentCriteria, thresholdsFor } from './rfmSegment.ts'

test('order count sets the segment while the last order is 90 days old or newer', () => {
  assert.equal(assignSegment(0, 1), 'new_customer')
  assert.equal(assignSegment(90, 1), 'new_customer')
  assert.equal(assignSegment(10, 2), 'developing')
  assert.equal(assignSegment(10, 3), 'developing')
  assert.equal(assignSegment(10, 4), 'active')
  assert.equal(assignSegment(10, 5), 'active')
  assert.equal(assignSegment(10, 6), 'loyal')
  assert.equal(assignSegment(90, 20), 'loyal')
})

test('Amura: day 91 is At-Risk and day 181 is Lost, whatever the order count', () => {
  for (const brand of ['amura', undefined, null, '']) {
    for (const orders of [1, 2, 4, 6, 20]) {
      assert.equal(assignSegment(91, orders, brand), 'at_risk')
      assert.equal(assignSegment(180, orders, brand), 'at_risk')
      assert.equal(assignSegment(181, orders, brand), 'lost')
      assert.equal(assignSegment(1000, orders, brand), 'lost')
    }
  }
})

test('Reglow: day 121 is At-Risk and day 241 is Lost, whatever the order count', () => {
  for (const orders of [1, 2, 4, 6, 20]) {
    assert.equal(assignSegment(121, orders, 'reglow'), 'at_risk')
    assert.equal(assignSegment(240, orders, 'reglow'), 'at_risk')
    assert.equal(assignSegment(241, orders, 'reglow'), 'lost')
  }
  assert.equal(assignSegment(120, 1, 'reglow'), 'new_customer')
  assert.equal(assignSegment(100, 3, 'reglow'), 'developing')
  assert.equal(assignSegment(110, 5, 'reglow'), 'active')
  assert.equal(assignSegment(120, 6, 'reglow'), 'loyal')
  assert.deepEqual(thresholdsFor('Reglow '), { atRiskAfterDays: 120, lostAfterDays: 240 })
})

test('an unknown brand falls back to the Amura thresholds', () => {
  assert.deepEqual(thresholdsFor('brand-baru'), { atRiskAfterDays: 90, lostAfterDays: 180 })
})

test('daysSince counts calendar days and ignores the time of day', () => {
  const today = new Date(2026, 9, 13, 8, 0, 0)
  assert.equal(daysSince('2026-10-13 23:59:00', today), 0)
  assert.equal(daysSince('2026-10-12 23:59:00', today), 1)
  assert.equal(daysSince('2026-07-15 00:00:00', today), 90)
  assert.equal(daysSince('2026-07-14', today), 91)
  assert.equal(daysSince('2025-10-13 10:00:00', today), 365)
})

test('a future-dated order counts as bought today', () => {
  assert.equal(daysSince('2026-12-17 20:59:04', new Date(2026, 9, 13)), 0)
})

test('tied values share one quintile score', () => {
  assert.deepEqual(quintileScores([1, 1, 1, 1, 5]), [1, 1, 1, 1, 5])
  assert.deepEqual(quintileScores([10, 20, 30, 40, 50]), [1, 2, 3, 4, 5])
})

test('every segment has a criteria label', () => {
  for (const seg of ['new_customer', 'developing', 'active', 'loyal', 'at_risk', 'lost', 'unsegmented']) {
    assert.ok(segmentCriteria(seg, 'amura'), seg)
    assert.ok(segmentCriteria(seg), seg)
  }
  assert.equal(segmentCriteria('at_risk', 'amura'), 'Terakhir beli 91-180 hari lalu')
  assert.equal(segmentCriteria('at_risk', 'reglow'), 'Terakhir beli 121-240 hari lalu')
  assert.equal(segmentCriteria('lost', 'reglow'), 'Terakhir beli >240 hari lalu')
  assert.equal(segmentCriteria('new_customer', 'reglow'), '1x order · beli ≤120 hari')
  assert.equal(segmentCriteria('at_risk'), 'Terakhir beli 91-180 hari lalu (Reglow 121-240)')
  assert.equal(segmentCriteria('unsegmented'), 'Belum ada order valid')
  assert.equal(segmentCriteria('bukan_segmen'), '')
})

test('a run counts as fresh only on the same local day', () => {
  const today = new Date(2026, 9, 13, 9, 0, 0)
  assert.equal(isFreshToday(new Date(2026, 9, 13, 0, 5).toISOString(), today), true)
  assert.equal(isFreshToday(new Date(2026, 9, 12, 23, 55).toISOString(), today), false)
  assert.equal(isFreshToday(null, today), false)
  assert.equal(isFreshToday('bukan tanggal', today), false)
})
