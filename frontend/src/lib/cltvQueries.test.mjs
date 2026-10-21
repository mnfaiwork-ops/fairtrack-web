// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/cltvQueries.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import {
  SKU_PRICES_SCHEMA_SQL, ORDER_FINANCE_COLUMNS_SQL, customerCltvTableSql, CUSTOMER_CLTV_INDEXES_SQL,
  SKU_PRICE_UPSERT_SQL, CLTV_REFRESH_PLAN,
} from './cltvSql.ts'
import {
  COHORT_TREND_SQL, STATUS_COUNTS_SQL, CONCENTRATION_SQL, SIMULATOR_INPUTS_SQL, SURVIVAL_SQL,
  ORDER_STEP_SQL, ORDER_LADDER_SQL, DATA_QUALITY_SQL, UNPRICED_SKUS_SQL, EARLIEST_COHORT_SQL,
} from './cltvQueries.ts'

const AS_OF = '2026-10-05 23:59:59'

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, brand TEXT, order_at TEXT, leads TEXT,
    status_order TEXT, status_fulfillment TEXT, product_summary TEXT, total REAL, shipping_fee REAL, cod_fee REAL,
    discount REAL, discount_shipping_fee REAL, payment_method TEXT, customer_district TEXT,
    cs_new_name TEXT, cs_retention_name TEXT)`)
  for (const s of ORDER_FINANCE_COLUMNS_SQL) db.exec(s)
  for (const s of SKU_PRICES_SCHEMA_SQL) db.exec(s)
  db.exec(customerCltvTableSql('customer_cltv'))
  for (const s of CUSTOMER_CLTV_INDEXES_SQL) db.exec(s)
  db.prepare(SKU_PRICE_UPSERT_SQL).run({ 1: 'amura', 2: 'AM-NG-20', 3: null, 4: 100000, 5: 0 })
  return db
}

let nextId = 1
function order(db, customerId, orderAt, extra = {}) {
  const o = { brand: 'amura', leads: 'MO TPC', status_order: 'completed', status_fulfillment: 'delivered',
    product_summary: '1 AM-NG-20', total: 120000, shipping_fee: 20000, cod_fee: 0, ...extra }
  db.prepare(`INSERT INTO orders (id, customer_id, brand, order_at, leads, status_order, status_fulfillment, product_summary, total, shipping_fee, cod_fee)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(nextId++, customerId, o.brand, orderAt, o.leads, o.status_order,
    o.status_fulfillment, o.product_summary, o.total, o.shipping_fee, o.cod_fee)
}

function refresh(db) {
  for (const { sql, params } of CLTV_REFRESH_PLAN(AS_OF)) {
    if (params.length === 0) db.exec(sql)
    else db.prepare(sql).run(Object.fromEntries(params.map((p, i) => [i + 1, p])))
  }
}

const all = (db, sql, params) => db.prepare(sql).all(params).map(r => ({ ...r }))

// Cohort 2025-01: customer 1 buys 3 times in 12 months, customer 2 once, customer 3 is pre-data.
// Cohort 2026-08: customer 4, not mature for 3 months yet.
function scenario() {
  const db = buildDb()
  order(db, 1, '2025-01-05 10:00:00'); order(db, 1, '2025-02-10 10:00:00'); order(db, 1, '2025-06-01 10:00:00')
  order(db, 2, '2025-01-20 10:00:00')
  order(db, 3, '2025-01-07 10:00:00', { leads: 'REPEAT' }); order(db, 3, '2025-03-07 10:00:00')
  order(db, 4, '2026-08-01 10:00:00')
  order(db, 5, '2026-12-17 10:00:00')                                  // future: excluded everywhere
  order(db, 6, '2025-05-01 10:00:00', { product_summary: '1 AM-NEW,1 Free-X,2 AM-NEW' })
  order(db, 2, '2025-03-01 10:00:00', { brand: 'reglow', product_summary: '1 RG-X' }) // other brand: must not count for amura
  refresh(db)
  return db
}

test('cohort trend excludes pre-data customers and blanks immature windows', () => {
  const rows = all(scenario(), COHORT_TREND_SQL, { 1: 'amura' })
  const jan = rows.find(r => r.month === '2025-01')
  assert.equal(jan.customers, 2)
  assert.equal(jan.cltv_12m, (300000 + 100000) / 2)
  assert.equal(jan.freq_12m, 2)
  assert.equal(jan.aov_12m, 400000 / 4)
  assert.equal(jan.repeat_3m, 0.5)
  const aug = rows.find(r => r.month === '2026-08')
  assert.equal(aug.cltv_3m, null)
  assert.equal(aug.repeat_3m, null)
})

test('status counts include pre-data customers', () => {
  const rows = all(scenario(), STATUS_COUNTS_SQL, { 1: 'amura' })
  const total = rows.reduce((s, r) => s + r.n, 0)
  assert.equal(total, 5)
})

test('concentration: the top share of CLTV to date', () => {
  const r = scenario().prepare(CONCENTRATION_SQL).get({ 1: 'amura' })
  // values: c1 300k, c3 200k, c2 100k, c4 100k, c6 fallback 100k -> total 800k
  assert.equal(r.top20, 300000 / 800000)
  assert.equal(r.top50, (300000 + 200000 + 100000) / 800000)
})

test('simulator inputs come from mature, non-pre-data customers of the chosen months', () => {
  const r = { ...scenario().prepare(SIMULATOR_INPUTS_SQL).get({ 1: 'amura', 2: '2025-01', 3: '2025-01' }) }
  assert.equal(r.n, 2)
  assert.equal(r.p2, 0.5)
  assert.equal(r.v1, 100000)
  assert.equal(r.v2, 300000)
  assert.equal(r.repeatPurchases, 3)
  assert.equal(r.repeatAov, 100000)
})

test('survival counts customers with a purchase in each month after the first', () => {
  const rows = all(scenario(), SURVIVAL_SQL, { 1: 'amura', 2: '2025-01', 3: '2025-01' })
  assert.deepEqual(rows, [
    { month_index: 0, active: 2 },
    { month_index: 2, active: 1 },  // 2025-02-10 is day 36 -> month 2
    { month_index: 5, active: 1 },  // 2025-06-01 is day 147 -> month 5
  ])
})

test('order steps only judge customers whose nth purchase is at least 180 days old', () => {
  const rows = all(scenario(), ORDER_STEP_SQL, { 1: 'amura', 2: AS_OF })
  const s1 = rows.find(r => r.step === 1)
  // eligible first purchases: c1, c2, c6 (c3 pre-data, c4 too recent)
  assert.equal(s1.reached, 3)
  assert.equal(s1.converted, 1)
  assert.equal(s1.median_gap_days, 36)
})

test('repeat ladder counts every customer at each purchase, recent buyers included', () => {
  const db = scenario()
  const rows = all(db, ORDER_LADDER_SQL, { 1: 'amura', 2: AS_OF })
  // purchase 1: c1, c2, c4 (recent, still counted), c6. c3 pre-data, c5 future, reglow order elsewhere.
  assert.deepEqual(rows.map(r => [r.step, r.reached]), [[1, 4], [2, 1], [3, 1]])
  const second = db.prepare(`SELECT finance_value FROM orders WHERE customer_id = 1 AND order_at = '2025-02-10 10:00:00'`).get().finance_value
  assert.equal(rows[1].revenue, second)
})

test('data quality counts fallback and future orders', () => {
  const r = { ...scenario().prepare(DATA_QUALITY_SQL).get({ 1: 'amura', 2: AS_OF }) }
  assert.equal(r.valid_orders, 8)
  assert.equal(r.fallback_orders, 1)
  assert.equal(r.future_orders, 1)
})

test('unpriced SKUs are listed by line count and free items are ignored', () => {
  assert.deepEqual(all(scenario(), UNPRICED_SKUS_SQL, { 1: 'amura' }), [{ sku: 'AM-NEW', lines: 2 }])
})

test('a space-joined line is not listed as an unpriced SKU', () => {
  const db = scenario()
  order(db, 7, '2025-05-02 10:00:00', { product_summary: '1 AMPDRNS AMPDRNC' })
  refresh(db)
  const skus = all(db, UNPRICED_SKUS_SQL, { 1: 'amura' }).map(r => r.sku)
  assert.deepEqual(skus, ['AM-NEW'])
})

test('earliest cohort month ignores pre-data customers', () => {
  assert.equal(scenario().prepare(EARLIEST_COHORT_SQL).get({ 1: 'amura' }).month, '2025-01')
})

import { qualityByGroupSql, QUALITY_DIMENSIONS } from './cltvQueries.ts'

test('quality groups: every dimension covers every non-pre-data customer exactly once', () => {
  const db = scenario()
  const expected = db.prepare(`SELECT COUNT(*) AS c FROM customer_cltv WHERE brand = 'amura' AND is_pre_data = 0`).get().c
  for (const dim of Object.keys(QUALITY_DIMENSIONS)) {
    const rows = all(db, qualityByGroupSql(dim), { 1: 'amura' })
    assert.equal(rows.reduce((s, r) => s + r.customers, 0), expected, dim)
    assert.ok(rows.every(r => r.grp != null), dim)
  }
})

test('quality by lead: windows average mature customers only, with their n', () => {
  const rows = all(scenario(), qualityByGroupSql('lead'), { 1: 'amura' })
  const mo = rows.find(r => r.grp === 'MO TPC')
  // MO TPC, non-pre-data: c1 (300k, 3 purchases), c2 (100k), c4 (immature), c6 (fallback 100k)
  assert.equal(mo.customers, 4)
  assert.equal(mo.n12, 3)
  assert.equal(mo.cltv_12m, (300000 + 100000 + 100000) / 3)
  assert.equal(mo.n3, 3)
  assert.equal(mo.repeat_3m, 1 / 3)
  assert.equal(mo.aov, 600000 / 6)
})

test('value bands keep their natural order key', () => {
  const rows = all(scenario(), qualityByGroupSql('value_band'), { 1: 'amura' })
  assert.deepEqual(rows.map(r => [r.grp, r.sort_key]).sort((a, b) => a[1] - b[1]), [['Rp100–199rb', 2]])
})
