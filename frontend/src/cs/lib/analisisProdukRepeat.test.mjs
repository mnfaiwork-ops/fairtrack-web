import test from 'node:test'
import assert from 'node:assert/strict'
import { computeRepeatProbability } from './analisisProdukQueries.ts'

test('computeRepeatProbability computes repeat %, avg days, next SKU, and ready follow-up', () => {
  const now = new Date('2026-12-03T10:00:00Z').getTime()
  const orders = [
    // Customer 1: beli AM-NGS-20 lalu 30 hari kemudian repeat AM-NGS-20 + AM-HDC-30
    { order_at: '2026-10-01 10:00:00', product_summary: '1 AM-NGS-20', total: 99000, customer_id: 1, rfm_segment: 'developing' },
    { order_at: '2026-10-31 10:00:00', product_summary: '1 AM-NGS-20, 1 AM-HDC-30', total: 199000, customer_id: 1, rfm_segment: 'developing' },
    // Customer 2: beli AM-NGS-20 sekali, 35 hari lalu -> masuk ready_followup_count (25-45 hari)
    { order_at: '2026-10-29 10:00:00', product_summary: '1 AM-NGS-20', total: 99000, customer_id: 2, rfm_segment: 'new_customer' },
  ]

  const rows = computeRepeatProbability(orders, now)
  const ngs = rows.find(r => r.sku === 'AM-NGS-20')
  assert.ok(ngs)
  assert.equal(ngs.unique_buyers, 2)
  assert.equal(ngs.repeat_buyers, 1)
  assert.equal(ngs.repeat_rate, 50)
  assert.equal(ngs.avg_repeat_days, 30)
  assert.equal(ngs.ready_followup_count, 1)
  assert.equal(ngs.top_next_skus[0].sku, 'AM-NGS-20')
})
