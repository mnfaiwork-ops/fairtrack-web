// Run (from the repo root):
//   npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/cltvSql.test.mjs
//
// Every test runs the REAL SQL constants from cltvSql.ts against an in-memory node:sqlite DB, the
// same pattern as kpiWatchQueries.test.mjs. Never paste the SQL into this file.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import {
  SKU_PRICES_SCHEMA_SQL, ORDER_FINANCE_COLUMNS_SQL, customerCltvTableSql, CUSTOMER_CLTV_INDEXES_SQL,
  SKU_PRICE_UPSERT_SQL, SKU_PRICE_COUNT_SQL, FINANCE_VALUE_STATEMENTS, customerCltvInsertSql,
} from './cltvSql.ts'
import { SKU_PRICE_SEED } from './skuPriceSeed.ts'

export function buildDb(path = ':memory:') {
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE orders (
    id INTEGER PRIMARY KEY, customer_id INTEGER, brand TEXT, order_at TEXT, leads TEXT,
    status_order TEXT, status_fulfillment TEXT, product_summary TEXT,
    total REAL, shipping_fee REAL, cod_fee REAL,
    discount REAL, discount_shipping_fee REAL, payment_method TEXT, customer_district TEXT,
    cs_new_name TEXT, cs_retention_name TEXT)`)
  for (const s of ORDER_FINANCE_COLUMNS_SQL) db.exec(s)
  for (const s of SKU_PRICES_SCHEMA_SQL) db.exec(s)
  db.exec(customerCltvTableSql('customer_cltv'))
  for (const s of CUSTOMER_CLTV_INDEXES_SQL) db.exec(s)
  return db
}

test('the price upsert inserts once, then updates the same base row', () => {
  const db = buildDb()
  const up = db.prepare(SKU_PRICE_UPSERT_SQL)
  up.run({ 1: 'amura', 2: 'AM-NG-20', 3: 'Night Glow', 4: 99000, 5: 0 })
  up.run({ 1: 'amura', 2: 'AM-NG-20', 3: 'Night Glow', 4: 101000, 5: 0 })
  const rows = db.prepare('SELECT sku, end_user_price, valid_from FROM sku_prices').all().map(r => ({ ...r }))
  assert.deepEqual(rows, [{ sku: 'AM-NG-20', end_user_price: 101000, valid_from: '2000-01-01' }])
})

test('SKU matching ignores letter case', () => {
  const db = buildDb()
  db.prepare(SKU_PRICE_UPSERT_SQL).run({ 1: 'amura', 2: 'am-ng-20', 3: null, 4: 99000, 5: 0 })
  const row = db.prepare(`SELECT end_user_price FROM sku_prices WHERE brand = 'amura' AND sku = 'AM-NG-20'`).get()
  assert.equal(row.end_user_price, 99000)
})

test('the price count is per brand', () => {
  const db = buildDb()
  db.prepare(SKU_PRICE_UPSERT_SQL).run({ 1: 'amura', 2: 'AM-NG-20', 3: null, 4: 99000, 5: 0 })
  assert.equal(db.prepare(SKU_PRICE_COUNT_SQL).get({ 1: 'amura' }).c, 1)
  assert.equal(db.prepare(SKU_PRICE_COUNT_SQL).get({ 1: 'reglow' }).c, 0)
})

test('the seed has no duplicate brand+SKU and every non-gift row has a positive price', () => {
  const keys = SKU_PRICE_SEED.map(r => `${r.brand}|${r.sku.toUpperCase()}`)
  assert.equal(new Set(keys).size, keys.length)
  for (const r of SKU_PRICE_SEED) {
    if (!r.isGift) assert.ok(r.price > 0, `${r.sku} needs a price`)
    else assert.equal(r.price, 0, `${r.sku} is a gift and must be priced 0`)
  }
  assert.ok(SKU_PRICE_SEED.some(r => r.brand === 'amura' && r.sku === 'AM-NG-20' && r.price === 99000))
})

function seedPrices(db) {
  const up = db.prepare(SKU_PRICE_UPSERT_SQL)
  up.run({ 1: 'amura', 2: 'AM-NG-20', 3: null, 4: 99000, 5: 0 })
  up.run({ 1: 'amura', 2: 'AM-EGC-100', 3: null, 4: 66000, 5: 0 })
  up.run({ 1: 'amura', 2: 'TAS', 3: null, 4: 0, 5: 1 })
}

function insertOrder(db, o) {
  db.prepare(`INSERT INTO orders (id, customer_id, brand, order_at, leads, status_order, status_fulfillment,
      product_summary, total, shipping_fee, cod_fee,
      discount, discount_shipping_fee, payment_method, customer_district, cs_new_name, cs_retention_name)
    VALUES ($id, $customer_id, $brand, $order_at, $leads, $status_order, $status_fulfillment,
      $product_summary, $total, $shipping_fee, $cod_fee,
      $discount, $discount_shipping_fee, $payment_method, $customer_district, $cs_new_name, $cs_retention_name)`).run({
    $customer_id: 1, $brand: 'amura', $order_at: '2026-01-10 10:00:00', $leads: 'MO TPC',
    $status_order: 'completed', $status_fulfillment: 'delivered', $product_summary: '1 AM-NG-20',
    $total: 120000, $shipping_fee: 15000, $cod_fee: 5000,
    $discount: 0, $discount_shipping_fee: 0, $payment_method: 'COD',
    $customer_district: 'Jawa Barat,Kota Bogor,Tanah Sareal', $cs_new_name: null, $cs_retention_name: null,
    ...Object.fromEntries(Object.entries(o).map(([k, v]) => ['$' + k, v])),
  })
}

function finance(db, id) {
  return { ...db.prepare('SELECT finance_value AS v, finance_source AS s FROM orders WHERE id = ?').get(id) }
}

function runFinance(db) {
  for (const s of FINANCE_VALUE_STATEMENTS) db.exec(s)
}

test('Finance value sums qty x End User Price and skips gifts and free items', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, product_summary: '2 AM-EGC-100,1 TAS,2 AM-NG-20,1 Free-AM-X' })
  runFinance(db)
  assert.deepEqual(finance(db, 1), { v: 2 * 66000 + 2 * 99000, s: 'price' })
})

test('an order of only gifts is worth 0 at price, not a fallback', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, product_summary: '1 TAS,1 FREE-AM-Y' })
  runFinance(db)
  assert.deepEqual(finance(db, 1), { v: 0, s: 'price' })
})

test('an unpriced SKU makes the whole order fall back to total minus shipping and COD fee', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, product_summary: '1 AM-NG-20,1 AM-ACNE', total: 200000, shipping_fee: 20000, cod_fee: 4000 })
  runFinance(db)
  assert.deepEqual(finance(db, 1), { v: 176000, s: 'fallback' })
})

test('a malformed line falls back instead of counting as 0', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, product_summary: '1 AM-NG-20 AM-EGC-100', total: 150000, shipping_fee: 10000, cod_fee: 0 })
  insertOrder(db, { id: 2, product_summary: 'AM-NG-20', total: 110000, shipping_fee: 10000, cod_fee: 0 })
  insertOrder(db, { id: 3, product_summary: '', total: 90000, shipping_fee: 10000, cod_fee: null })
  runFinance(db)
  assert.deepEqual(finance(db, 1), { v: 140000, s: 'fallback' })
  assert.deepEqual(finance(db, 2), { v: 100000, s: 'fallback' })
  assert.deepEqual(finance(db, 3), { v: 80000, s: 'fallback' })
})

test('the fallback never goes negative', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, product_summary: '1 AM-ZZZ', total: 5000, shipping_fee: 10000, cod_fee: 0 })
  runFinance(db)
  assert.deepEqual(finance(db, 1), { v: 0, s: 'fallback' })
})

test('the price in force on the order date wins', () => {
  const db = buildDb(); seedPrices(db)
  db.exec(`INSERT INTO sku_prices (brand, sku, end_user_price, valid_from) VALUES ('amura', 'AM-NG-20', 109000, '2026-06-01')`)
  insertOrder(db, { id: 1, order_at: '2026-05-31 23:00:00', product_summary: '1 AM-NG-20' })
  insertOrder(db, { id: 2, order_at: '2026-06-01 08:00:00', product_summary: '1 AM-NG-20' })
  runFinance(db)
  assert.equal(finance(db, 1).v, 99000)
  assert.equal(finance(db, 2).v, 109000)
})

test('re-running after a price edit recomputes every order', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, product_summary: '1 AM-NG-20' })
  runFinance(db)
  db.prepare(SKU_PRICE_UPSERT_SQL).run({ 1: 'amura', 2: 'AM-NG-20', 3: null, 4: 105000, 5: 0 })
  runFinance(db)
  assert.deepEqual(finance(db, 1), { v: 105000, s: 'price' })
})

test('prices are per brand', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, brand: 'reglow', product_summary: '1 AM-NG-20', total: 130000, shipping_fee: 30000, cod_fee: 0 })
  runFinance(db)
  assert.deepEqual(finance(db, 1), { v: 100000, s: 'fallback' })
})

const AS_OF = '2026-10-05 23:59:59'

function rebuild(db) {
  runFinance(db)
  db.exec('DELETE FROM customer_cltv')
  db.prepare(customerCltvInsertSql('customer_cltv')).run({ 1: AS_OF })
}

function cltv(db, customerId, brand = 'amura') {
  const r = db.prepare('SELECT * FROM customer_cltv WHERE customer_id = ? AND brand = ?').get(customerId, brand)
  return r ? { ...r } : undefined
}

test('CLTV windows count value from the first order, NULL until the window has fully passed', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2025-08-01 10:00:00', product_summary: '1 AM-NG-20' })   // 99k
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2025-10-15 10:00:00', product_summary: '1 AM-EGC-100' }) // 66k, month 2.5
  insertOrder(db, { id: 3, customer_id: 1, order_at: '2026-06-01 10:00:00', product_summary: '2 AM-NG-20' })   // 198k, month 10
  // first order + 12 months = 2026-08-01 <= as_of, so all three windows are mature
  insertOrder(db, { id: 4, customer_id: 2, order_at: '2026-05-01 10:00:00', product_summary: '1 AM-NG-20' })
  // first order + 6 months = 2026-11-01 > as_of: 3m mature, 6m and 12m not
  rebuild(db)
  const a = cltv(db, 1)
  assert.equal(a.cltv_3m, 99000 + 66000)
  assert.equal(a.cltv_6m, 99000 + 66000)
  assert.equal(a.cltv_12m, 99000 + 66000 + 198000)
  assert.equal(a.cltv_to_date, 363000)
  assert.deepEqual([a.purchases_3m, a.purchases_6m, a.purchases_12m, a.purchase_count], [2, 2, 3, 3])
  const b = cltv(db, 2)
  assert.equal(b.cltv_3m, 99000)
  assert.equal(b.cltv_6m, null)
  assert.equal(b.cltv_12m, null)
})

test('an order within 7 days of the first adds value but is not a separate purchase', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2026-01-01 10:00:00', product_summary: '1 AM-NG-20' })
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2026-01-03 10:00:00', product_summary: '1 AM-EGC-100' })
  insertOrder(db, { id: 3, customer_id: 1, order_at: '2026-01-08 10:00:00', product_summary: '1 AM-EGC-100' }) // exactly 7 days
  rebuild(db)
  const c = cltv(db, 1)
  assert.equal(c.order_count, 3)
  assert.equal(c.purchase_count, 2)
  assert.equal(c.cltv_to_date, 99000 + 66000 + 66000)
  assert.equal(c.aov, (99000 + 66000 + 66000) / 2)
})

test('cancelled, returned and future-dated orders are not counted', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2026-01-01 10:00:00' })
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2026-02-01 10:00:00', status_order: 'returned' })
  insertOrder(db, { id: 3, customer_id: 1, order_at: '2026-03-01 10:00:00', status_fulfillment: 'request_return' })
  insertOrder(db, { id: 4, customer_id: 1, order_at: '2026-04-01 10:00:00', status_order: 'cancelled' })
  insertOrder(db, { id: 5, customer_id: 1, order_at: '2026-12-17 10:00:00' })
  insertOrder(db, { id: 6, customer_id: 1, order_at: '2026-05-01 10:00:00', status_order: 'process', status_fulfillment: 'packed' })
  rebuild(db)
  const c = cltv(db, 1)
  assert.equal(c.order_count, 2)
  assert.equal(c.last_order_at, '2026-05-01 10:00:00')
})

test('a customer whose first order is a REPEAT-tagged order is marked pre-data', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2026-01-01 10:00:00', leads: 'REPEAT' })
  insertOrder(db, { id: 2, customer_id: 2, order_at: '2026-01-01 10:00:00', leads: 'MO TPC' })
  insertOrder(db, { id: 3, customer_id: 2, order_at: '2026-03-01 10:00:00', leads: 'REPEAT' })
  insertOrder(db, { id: 4, customer_id: 3, brand: 'reglow', order_at: '2026-01-01 10:00:00', leads: ' ro ', product_summary: '1 RG-X' })
  rebuild(db)
  assert.equal(cltv(db, 1).is_pre_data, 1)
  assert.equal(cltv(db, 2).is_pre_data, 0)
  assert.equal(cltv(db, 2).first_lead_source, 'MO TPC')
  assert.equal(cltv(db, 3, 'reglow').is_pre_data, 1)
})

test('status: baru, aktif, telat and berhenti', () => {
  const db = buildDb(); seedPrices(db)
  // baru: one purchase, 30 days ago
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2026-09-05 10:00:00' })
  // aktif: gaps 30 and 30 days (own median 30), last 20 days ago
  insertOrder(db, { id: 2, customer_id: 2, order_at: '2026-07-16 10:00:00' })
  insertOrder(db, { id: 3, customer_id: 2, order_at: '2026-08-15 10:00:00' })
  insertOrder(db, { id: 4, customer_id: 2, order_at: '2026-09-15 10:00:00' })
  // telat: same rhythm, last 60 days ago (> own median 30, <= 180)
  insertOrder(db, { id: 5, customer_id: 3, order_at: '2026-06-06 10:00:00' })
  insertOrder(db, { id: 6, customer_id: 3, order_at: '2026-07-06 10:00:00' })
  insertOrder(db, { id: 7, customer_id: 3, order_at: '2026-08-06 10:00:00' })
  // berhenti: last order 200 days ago
  insertOrder(db, { id: 8, customer_id: 4, order_at: '2026-03-19 10:00:00' })
  rebuild(db)
  assert.equal(cltv(db, 1).status, 'baru')
  assert.equal(cltv(db, 2).status, 'aktif')
  assert.equal(cltv(db, 3).status, 'telat')
  assert.equal(cltv(db, 4).status, 'berhenti')
  assert.equal(cltv(db, 2).median_gap_days, 30.5)
  assert.equal(cltv(db, 2).expected_gap_days, 30.5)
})

test('a 2-purchase customer is judged against the brand p75 gap, not their single gap', () => {
  const db = buildDb(); seedPrices(db)
  // brand gaps: 10, 20, 30, 100 -> nearest-rank p75 = 30
  const pairs = [[1, '2026-09-01', '2026-09-11'], [2, '2026-08-01', '2026-08-21'], [3, '2026-07-01', '2026-07-31'], [4, '2026-05-01', '2026-08-09']]
  let id = 1
  for (const [c, a, b] of pairs) {
    insertOrder(db, { id: id++, customer_id: c, order_at: `${a} 10:00:00` })
    insertOrder(db, { id: id++, customer_id: c, order_at: `${b} 10:00:00` })
  }
  rebuild(db)
  assert.equal(cltv(db, 1).expected_gap_days, 30)
  assert.equal(cltv(db, 4).expected_gap_days, 30)
  assert.equal(cltv(db, 4).status, 'telat') // last order 57 days ago > 30
  assert.equal(cltv(db, 1).status, 'aktif') // 24 days ago <= 30
})

test('a customer with orders in both brands gets one row per brand, each with only its own orders', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2024-03-01 10:00:00', product_summary: '1 AM-NG-20' })
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2024-05-01 10:00:00', product_summary: '1 AM-NG-20' })
  insertOrder(db, { id: 3, customer_id: 1, brand: 'reglow', order_at: '2026-01-10 10:00:00', product_summary: '1 RG-X', total: 150000, shipping_fee: 20000, cod_fee: 0 })
  rebuild(db)
  const rows = db.prepare('SELECT brand, first_order_at, purchase_count, cltv_to_date FROM customer_cltv WHERE customer_id = 1 ORDER BY brand').all().map(r => ({ ...r }))
  assert.deepEqual(rows, [
    { brand: 'amura', first_order_at: '2024-03-01 10:00:00', purchase_count: 2, cltv_to_date: 198000 },
    { brand: 'reglow', first_order_at: '2026-01-10 10:00:00', purchase_count: 1, cltv_to_date: 130000 },
  ])
})

test('fallback orders are counted per customer', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2026-01-01 10:00:00', product_summary: '1 AM-UNKNOWN' })
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2026-03-01 10:00:00' })
  rebuild(db)
  assert.equal(cltv(db, 1).fallback_order_count, 1)
  assert.equal(cltv(db, 1).as_of, AS_OF)
})

import { CLTV_REFRESH_PLAN, asOfNow, cltvSchemaStatements } from './cltvSql.ts'
import { tempDbPath, openPool, runPooled } from './test-support/pooledRunner.mjs'

function runPlan(db, asOf) {
  for (const { sql, params } of CLTV_REFRESH_PLAN(asOf)) {
    if (params.length === 0) db.exec(sql)
    else db.prepare(sql).run(Object.fromEntries(params.map((p, i) => [i + 1, p])))
  }
}

test('the refresh plan rebuilds customer_cltv from scratch and can run twice', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2026-01-01 10:00:00' })
  runPlan(db, AS_OF)
  insertOrder(db, { id: 2, customer_id: 2, order_at: '2026-02-01 10:00:00' })
  runPlan(db, AS_OF)
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM customer_cltv').get().c, 2)
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM sqlite_master WHERE name = 'customer_cltv_next'`).get().c, 0)
  const idx = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'customer_cltv' AND name NOT LIKE 'sqlite_autoindex%' ORDER BY name`).all().map(r => r.name)
  assert.deepEqual(idx, ['idx_cltv_brand_first', 'idx_cltv_brand_status'])
})

test('the refresh plan swaps customer_cltv in when statements land on different pooled connections', () => {
  const path = tempDbPath()
  const db = buildDb(path); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2026-01-01 10:00:00' })
  const pool = openPool(path)
  runPooled(pool, CLTV_REFRESH_PLAN(AS_OF))
  runPooled(pool, CLTV_REFRESH_PLAN(AS_OF))
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM customer_cltv').get().c, 1)
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM sqlite_master WHERE name = 'customer_cltv_next'`).get().c, 0)
})

test('the schema plan leaves a customer_cltv behind when run on a pooled connection', () => {
  const path = tempDbPath()
  const db = buildDb(path)
  const pool = openPool(path)
  runPooled(pool, cltvSchemaStatements(null).map(sql => ({ sql, params: [] })))
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM sqlite_master WHERE name = 'customer_cltv'`).get().c, 1)
})

test('asOfNow is the end of the local day', () => {
  assert.equal(asOfNow(new Date(2026, 9, 5, 8, 30)), '2026-10-05 23:59:59')
})

// ---- Release 2: grouping attributes (plan 2026-10-05-cltv-r2, Task 1) ----
import { paymentGroupSql, cltvSchemaPlan, CLTV_VERSION } from './cltvSql.ts'

test('first-order attributes come from the first valid order', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2025-01-05 10:00:00', product_summary: '2 AM-NG-20',
    discount: 10000, discount_shipping_fee: 5000, payment_method: 'Bank BCA HRV',
    customer_district: 'Nusa Tenggara Timur (NTT),Kota Kupang,Oebobo', cs_new_name: 'Rina', cs_retention_name: null })
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2025-03-05 10:00:00', payment_method: 'COD',
    customer_district: 'DKI Jakarta,Kota Jakarta Barat,Kalideres', cs_new_name: 'Budi', cs_retention_name: 'Siti Asiah' })
  rebuild(db)
  const r = cltv(db, 1)
  assert.equal(r.first_order_id, 1)
  assert.equal(r.first_order_value, 198000)
  assert.equal(r.first_order_discount, 'harga')
  assert.equal(r.first_payment, 'Transfer')
  assert.equal(r.first_province, 'Nusa Tenggara Timur')
  assert.equal(r.first_city, 'Kota Kupang')
  assert.equal(r.cs_new_name, 'Rina')
  assert.equal(r.cs_retention_name, 'Siti Asiah')
})

test('free shipping alone is "ongkir"; no discount is "tidak"', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, discount_shipping_fee: 15000 })
  insertOrder(db, { id: 2, customer_id: 2 })
  rebuild(db)
  assert.equal(cltv(db, 1).first_order_discount, 'ongkir')
  assert.equal(cltv(db, 2).first_order_discount, 'tidak')
})

test('cs_retention_name is the latest valid order that has one, skipping a later blank', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2025-01-05 10:00:00', cs_retention_name: 'Dwi' })
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2025-04-05 10:00:00', cs_retention_name: 'Nurul' })
  insertOrder(db, { id: 3, customer_id: 1, order_at: '2025-06-05 10:00:00', cs_retention_name: '  ' })
  insertOrder(db, { id: 4, customer_id: 1, order_at: '2025-07-05 10:00:00', cs_retention_name: 'Putri', status_order: 'cancelled' })
  rebuild(db)
  assert.equal(cltv(db, 1).cs_retention_name, 'Nurul')
})

test('first_order_returned looks at the first non-cancelled order, even when it is not valid', () => {
  const db = buildDb(); seedPrices(db)
  // customer 1: cancelled, then returned, then a completed order -> returned = 1
  insertOrder(db, { id: 1, customer_id: 1, order_at: '2025-01-01 10:00:00', status_order: 'cancelled' })
  insertOrder(db, { id: 2, customer_id: 1, order_at: '2025-01-03 10:00:00', status_order: 'returned', status_fulfillment: 'returned' })
  insertOrder(db, { id: 3, customer_id: 1, order_at: '2025-02-01 10:00:00' })
  // customer 2: first order request_return in fulfillment only -> returned = 1
  insertOrder(db, { id: 4, customer_id: 2, order_at: '2025-01-01 10:00:00', status_fulfillment: 'request_return' })
  insertOrder(db, { id: 5, customer_id: 2, order_at: '2025-03-01 10:00:00' })
  // customer 3: clean first order -> 0
  insertOrder(db, { id: 6, customer_id: 3, order_at: '2025-01-01 10:00:00' })
  rebuild(db)
  assert.equal(cltv(db, 1).first_order_returned, 1)
  assert.equal(cltv(db, 1).first_order_id, 3)
  assert.equal(cltv(db, 2).first_order_returned, 1)
  assert.equal(cltv(db, 3).first_order_returned, 0)
})

test('payment methods group into COD, Transfer and Lainnya', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE p (v TEXT)')
  const group = v => {
    db.exec('DELETE FROM p')
    db.prepare('INSERT INTO p VALUES (?)').run(v)
    return db.prepare(`SELECT ${paymentGroupSql('v')} AS g FROM p`).get().g
  }
  for (const v of ['COD', 'cod', 'JNT COD', 'LION COD', 'JNE', 'NINJA', 'si cepat', 'SICEPAT', 'EVERPRO', 'SAP', 'LEX']) {
    assert.equal(group(v), 'COD', v)
  }
  for (const v of ['Bank BCA HRV', 'BCA SAS', 'MANDIRI SAS', 'Bank BRI PT SAS', 'BNI', 'QRIS', 'Midtrans', 'Bank Mandiri BIsnis']) {
    assert.equal(group(v), 'Transfer', v)
  }
  for (const v of ['PETTY CASH', '', null]) assert.equal(group(v), 'Lainnya', String(v))
})

test('a stale customer_cltv is dropped before the new schema is created', () => {
  assert.equal(CLTV_VERSION, '2')
  const stale = cltvSchemaPlan('1')
  assert.equal(stale[0], 'DROP TABLE IF EXISTS customer_cltv')
  const fresh = cltvSchemaPlan('2')
  assert.ok(!fresh.some(s => s.startsWith('DROP')))
  // Upgrading a v1 table in place leaves the new columns readable.
  const db = buildDb()
  db.exec('DROP TABLE customer_cltv')
  db.exec('CREATE TABLE customer_cltv (customer_id INTEGER, brand TEXT, status TEXT)')
  for (const s of cltvSchemaPlan('1')) db.exec(s)
  assert.doesNotThrow(() => db.prepare('SELECT peer_gap_pct, first_payment FROM customer_cltv').all())
  // Nothing stored means no refresh ever finished, so any table there is empty: dropping is safe.
  assert.equal(cltvSchemaPlan(null)[0], 'DROP TABLE IF EXISTS customer_cltv')
})

// ---- Release 2: first product, value rank, peers (plan 2026-10-05-cltv-r2, Task 2) ----
import { PEER_MIN_N } from './cltvSql.ts'

test('first_product is the highest-value priced line of the first order, gifts and free items left out', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, product_summary: '1 TAS,1 AM-EGC-100,1 am-ng-20,3 Free-AM-X' })
  insertOrder(db, { id: 2, customer_id: 2, product_summary: '1 AM-ZZZ,1 AM-AAA', total: 90000 })
  insertOrder(db, { id: 3, customer_id: 3, product_summary: '1 TAS' })
  runPlan(db, AS_OF)
  assert.equal(cltv(db, 1).first_product, 'AM-NG-20')
  assert.equal(cltv(db, 2).first_product, 'AM-AAA')     // nothing priced: first SKU in order
  assert.equal(cltv(db, 3).first_product, null)         // gift only
})

test('value_rank_pct is 0 for the most valuable customer of each brand', () => {
  const db = buildDb(); seedPrices(db)
  insertOrder(db, { id: 1, customer_id: 1, product_summary: '3 AM-NG-20' })
  insertOrder(db, { id: 2, customer_id: 2, product_summary: '1 AM-NG-20' })
  insertOrder(db, { id: 3, customer_id: 3, product_summary: '2 AM-NG-20' })
  insertOrder(db, { id: 4, customer_id: 1, brand: 'reglow', product_summary: '1 RG-X', total: 10000, shipping_fee: 0, cod_fee: 0 })
  runPlan(db, AS_OF)
  assert.equal(cltv(db, 1).value_rank_pct, 0)
  assert.equal(cltv(db, 3).value_rank_pct, 0.5)
  assert.equal(cltv(db, 2).value_rank_pct, 1)
  assert.equal(cltv(db, 1, 'reglow').value_rank_pct, 0)
})

// n customers of one cohort month and lead, each with one purchase worth `price` x qty.
function cohort(db, { firstId, n, month, leads = 'MO TPC', qty = 1, preData = false }) {
  for (let i = 0; i < n; i++) {
    const id = firstId + i
    insertOrder(db, { id, customer_id: id, order_at: `${month}-10 10:00:00`, leads: preData ? 'REPEAT' : leads,
      product_summary: `${typeof qty === 'function' ? qty(i) : qty} AM-NG-20` })
  }
}

test('peer median uses the narrow group at n >= 30', () => {
  const db = buildDb(); seedPrices(db)
  cohort(db, { firstId: 1, n: PEER_MIN_N, month: '2024-03', qty: i => (i < 15 ? 1 : 3) })
  runPlan(db, AS_OF)
  const r = cltv(db, 1)
  assert.equal(r.peer_median_cltv_12m, (99000 + 297000) / 2)
  assert.equal(r.peer_gap, 99000 - 198000)
  assert.equal(r.peer_gap_pct, -50)
})

test('a narrow group under 30 falls back to the quarter; under 30 there too gives no peer', () => {
  const db = buildDb(); seedPrices(db)
  cohort(db, { firstId: 1, n: 20, month: '2024-04', qty: 1 })
  cohort(db, { firstId: 101, n: 10, month: '2024-05', qty: 2, leads: 'TIKTOK TPC' })
  cohort(db, { firstId: 201, n: 5, month: '2024-08', qty: 1 })
  runPlan(db, AS_OF)
  // Q2 2024 has 30 one-purchase customers: 20 x 99k and 10 x 198k -> median 99k
  assert.equal(cltv(db, 101).peer_median_cltv_12m, 99000)
  assert.equal(cltv(db, 101).peer_gap_pct, 100)
  assert.equal(cltv(db, 201).peer_median_cltv_12m, null)
  assert.equal(cltv(db, 201).peer_gap, null)
})

test('pre-data and immature customers get no peer figure and do not count as peers', () => {
  const db = buildDb(); seedPrices(db)
  cohort(db, { firstId: 1, n: PEER_MIN_N, month: '2024-06', qty: 1 })
  cohort(db, { firstId: 101, n: 40, month: '2024-06', qty: 5, preData: true })
  insertOrder(db, { id: 500, customer_id: 500, order_at: '2026-06-10 10:00:00' })
  runPlan(db, AS_OF)
  assert.equal(cltv(db, 1).peer_median_cltv_12m, 99000)
  assert.equal(cltv(db, 101).peer_gap, null)
  assert.equal(cltv(db, 500).peer_gap, null)
})

test('peers are matched on purchases in the first 12 months', () => {
  const db = buildDb(); seedPrices(db)
  cohort(db, { firstId: 1, n: PEER_MIN_N + 1, month: '2024-07', qty: 1 })
  // customer 1 buys again in month 3: 2 purchases in 12 months, alone in that group; the other 30
  // stay a full one-purchase group
  insertOrder(db, { id: 900, customer_id: 1, order_at: '2024-10-10 10:00:00' })
  runPlan(db, AS_OF)
  assert.equal(cltv(db, 1).purchases_12m, 2)
  assert.equal(cltv(db, 1).peer_median_cltv_12m, null)
  assert.equal(cltv(db, 2).peer_median_cltv_12m, 99000)
})
