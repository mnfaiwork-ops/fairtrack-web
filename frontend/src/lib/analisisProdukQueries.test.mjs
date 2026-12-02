import test from 'node:test'
import assert from 'node:assert/strict'
import { computeProductRepeatHealth, HEALTHY_REPEAT_THRESHOLD } from './analisisProdukQueries.ts'

test('computeProductRepeatHealth menghitung repeat rate, threshold healthy 25%, same SKU, jeda, dan next SKU', () => {
  const scoped = [
    // SKU-A dibeli 4 customer: 1, 2, 3, 4 -> 2 repeat (50% >= 25% -> healthy)
    { customer_id: 1, order_at: '2026-10-01 10:00:00', product_summary: '1 SKU-A' },
    { customer_id: 2, order_at: '2026-10-02 10:00:00', product_summary: '1 SKU-A' },
    { customer_id: 3, order_at: '2026-10-03 10:00:00', product_summary: '1 SKU-A' },
    { customer_id: 4, order_at: '2026-10-04 10:00:00', product_summary: '1 SKU-A' },
    // SKU-B dibeli 5 customer: 10..14 -> hanya 1 repeat (20% < 25% -> tidak healthy)
    { customer_id: 10, order_at: '2026-10-01 09:00:00', product_summary: '1 SKU-B' },
    { customer_id: 11, order_at: '2026-10-01 09:00:00', product_summary: '1 SKU-B' },
    { customer_id: 12, order_at: '2026-10-01 09:00:00', product_summary: '1 SKU-B' },
    { customer_id: 13, order_at: '2026-10-01 09:00:00', product_summary: '1 SKU-B' },
    { customer_id: 14, order_at: '2026-10-01 09:00:00', product_summary: '1 SKU-B' },
  ]

  const allBrand = [
    ...scoped,
    // Customer 1 repeat 10 hari kemudian beli SKU-A lagi, lalu 20 hari lagi beli SKU-C
    { customer_id: 1, order_at: '2026-10-11 10:00:00', product_summary: '1 SKU-A' },
    { customer_id: 1, order_at: '2026-10-31 10:00:00', product_summary: '1 SKU-C' },
    // Customer 2 repeat 20 hari kemudian beli SKU-C (beda SKU)
    { customer_id: 2, order_at: '2026-10-22 10:00:00', product_summary: '2 SKU-C' },
    // Customer 3 beli lagi di hari yang SAMA (split order) -> bukan repeat
    { customer_id: 3, order_at: '2026-10-03 18:00:00', product_summary: '1 SKU-C' },
    // Customer 10 repeat 15 hari kemudian beli SKU-B
    { customer_id: 10, order_at: '2026-10-16 09:00:00', product_summary: '1 SKU-B' },
  ]

  const rows = computeProductRepeatHealth(scoped, allBrand, 4)
  assert.equal(HEALTHY_REPEAT_THRESHOLD, 25)
  assert.equal(rows.length, 2)

  const skuA = rows.find(r => r.sku === 'SKU-A')
  assert.ok(skuA)
  assert.equal(skuA.unique_buyers, 4)
  assert.equal(skuA.repeat_buyers, 2)
  assert.equal(skuA.same_sku_repeat_buyers, 1)
  assert.equal(skuA.repeat_rate, 50)
  assert.equal(skuA.same_sku_rate, 25)
  assert.equal(skuA.is_healthy, true)
  assert.equal(skuA.avg_days_to_repeat, 15) // (10 + 20) / 2
  assert.equal(skuA.avg_subsequent_orders, 1.5) // (2 + 1) / 2

  const skuB = rows.find(r => r.sku === 'SKU-B')
  assert.ok(skuB)
  assert.equal(skuB.unique_buyers, 5)
  assert.equal(skuB.repeat_buyers, 1)
  assert.equal(skuB.repeat_rate, 20)
  assert.equal(skuB.is_healthy, false)
  assert.equal(skuB.top_next_sku, 'SKU-B')
})
