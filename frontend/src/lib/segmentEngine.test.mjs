// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/segmentEngine.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { compileConditionsToSQL } from './segmentEngine.ts'

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, brand TEXT, last_order_at TEXT, first_order_at TEXT);
    CREATE TABLE orders (customer_id INTEGER, status_order TEXT, status_fulfillment TEXT, product_summary TEXT, order_at TEXT, complete_date TEXT,
      cs_retention_name TEXT, cs_new_name TEXT, brand TEXT);
    CREATE TABLE cs_new_mappings (cs_new_name TEXT, cs_retention_name TEXT, is_active INTEGER);
  `)
  const addCustomer = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?, ?)')
  const addOrder = db.prepare(`INSERT INTO orders VALUES (?, NULL, 'complete', ?, ?, ?, ?, NULL, 'amura')`)
  const customer = (id, name, orders) => {
    const dates = orders.map(o => o.at).sort()
    addCustomer.run(id, name, 'amura', dates.at(-1), dates[0])
    for (const o of orders) addOrder.run(id, o.sku, o.at, o.at, o.cs)
  }
  // Mirrors the July export: Asiah's buyers, one who last ordered late on the 31st, and Nurul's buyers.
  customer(1, 'asiah-ng', [{ sku: '1 AM-NG-20', at: '2026-07-10 09:00:00', cs: 'Siti Asiah' }])
  customer(2, 'asiah-ss-31', [{ sku: '1 AM-SS50', at: '2026-07-31 20:15:00', cs: 'Siti Asiah' }])
  customer(3, 'nurul-ss', [{ sku: '1 AM-SS50', at: '2026-07-27 08:26:08', cs: 'Nurul Khadijah' }])
  customer(4, 'asiah-ss-agustus', [{ sku: '1 AM-SS50', at: '2026-08-01 00:00:01', cs: 'Siti Asiah' }])
  customer(5, 'asiah-then-dwi', [
    { sku: '1 AM-NG-20', at: '2026-07-26 10:00:00', cs: 'Siti Asiah' },
    { sku: '1 AM-NG-20', at: '2026-07-27 10:00:00', cs: 'Dwi Lestari' },
  ])
  return db
}

const db = buildDb()

function match(conditions, logic = 'AND') {
  const { whereClause, params } = compileConditionsToSQL(conditions, logic)
  const sql = `SELECT c.name FROM customers c WHERE ${whereClause.replace(/\$(\d+)/g, '?$1')} ORDER BY c.id`
  return db.prepare(sql).all(...params).map(r => r.name)
}

let n = 0
const cond = (field, operator, value, joiner) => ({ id: String(++n), field, operator, value, joiner })
const JULY = { from: '2026-07-01', to: '2026-07-31' }

test('Periode Pembelian Terakhir "antara" keeps an order placed late on the last day', () => {
  assert.deepEqual(match([cond('period_last_order', 'antara', JULY)]),
    ['asiah-ng', 'asiah-ss-31', 'nurul-ss', 'asiah-then-dwi'])
})

test('a half-filled range compiles to the bound that was set', () => {
  assert.deepEqual(match([cond('period_last_order', 'antara', { from: '2026-07-31', to: '' })]),
    ['asiah-ss-31', 'asiah-ss-agustus'])
})

test('the other date-range fields include the last day too', () => {
  assert.deepEqual(match([cond('product_bought_period', 'eq', { product: 'AM-SS50', ...JULY })]),
    ['asiah-ss-31', 'nurul-ss'])
  assert.deepEqual(match([cond('orders_in_period', 'gte', { mode: 'range', ...JULY, count: 1 })]),
    ['asiah-ng', 'asiah-ss-31', 'nurul-ss', 'asiah-then-dwi'])
  assert.deepEqual(match([cond('customer_age_days', 'antara', { from: '2026-07-31', to: '2026-07-31' })]),
    ['asiah-ss-31'])
})

test('CS Retention matches anyone Asiah ever served, not only her latest customers', () => {
  assert.deepEqual(match([cond('cs_retention_name', 'eq', 'Siti Asiah')]),
    ['asiah-ng', 'asiah-ss-31', 'asiah-ss-agustus', 'asiah-then-dwi'])
})

test('CS Retention "terakhir" keeps only customers whose latest order was hers', () => {
  assert.deepEqual(match([cond('cs_retention_name', 'terakhir', ['Siti Asiah'])]),
    ['asiah-ng', 'asiah-ss-31', 'asiah-ss-agustus'])
  assert.deepEqual(match([cond('cs_retention_name', 'terakhir', ['Dwi Lestari'])]), ['asiah-then-dwi'])
})

test('CS Retention "terakhir" reads a CS New order through its mapping, in the customer\'s own brand', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, brand TEXT);
    CREATE TABLE orders (customer_id INTEGER, order_at TEXT, cs_retention_name TEXT, cs_new_name TEXT, brand TEXT, status_fulfillment TEXT);
    CREATE TABLE cs_new_mappings (cs_new_name TEXT, cs_retention_name TEXT, is_active INTEGER);
    INSERT INTO cs_new_mappings VALUES ('Nabila', 'Siti Asiah', 1);
    INSERT INTO customers VALUES (1, 'maudy-then-nabila', 'amura'), (2, 'asiah-then-reglow', 'amura'), (3, 'asiah-then-unmapped', 'amura');
    INSERT INTO orders VALUES
      (1, '2026-09-01', 'Maudy', NULL, 'amura', 'complete'), (1, '2026-10-08', NULL, 'Nabila', 'amura', 'shipping'),
      (2, '2026-09-01', 'Siti Asiah', NULL, 'amura', 'complete'), (2, '2026-10-01', 'CS Sefti', NULL, 'reglow', 'complete'),
      (3, '2026-09-01', 'Siti Asiah', NULL, 'amura', 'complete'), (3, '2026-10-01', NULL, 'Nur Aeni', 'amura', 'complete');
  `)
  const { whereClause, params } = compileConditionsToSQL([cond('cs_retention_name', 'terakhir', ['Siti Asiah'])], 'AND')
  const rows = db.prepare(`SELECT c.name FROM customers c WHERE ${whereClause.replace(/\$(\d+)/g, '?$1')} ORDER BY c.id`).all(...params)
  assert.deepEqual(rows.map(r => r.name), ['maudy-then-nabila', 'asiah-then-reglow'])
})

test('each ATAU group needs its own CS condition, or the group pulls in every CS', () => {
  const ngAsiah = [
    cond('product_bought', 'eq', 'AM-NG-20'),
    cond('cs_retention_name', 'eq', 'Siti Asiah', 'AND'),
    cond('period_last_order', 'antara', JULY, 'AND'),
  ]
  const ssJuly = [cond('product_bought', 'eq', 'AM-SS50', 'OR'), cond('period_last_order', 'antara', JULY, 'AND')]
  assert.deepEqual(match([...ngAsiah, ...ssJuly]), ['asiah-ng', 'asiah-ss-31', 'nurul-ss', 'asiah-then-dwi'])
  assert.deepEqual(match([...ngAsiah, ...ssJuly, cond('cs_retention_name', 'eq', 'Siti Asiah', 'AND')]),
    ['asiah-ng', 'asiah-ss-31', 'asiah-then-dwi'])
})

test('one Produk Dibeli row with several products matches a buyer of any of them', () => {
  const all = ['asiah-ng', 'asiah-ss-31', 'nurul-ss', 'asiah-ss-agustus', 'asiah-then-dwi']
  assert.deepEqual(match([cond('product_bought', 'eq', ['AM-NG-20', 'AM-SS50'])]), all)
  assert.deepEqual(match([cond('sku_bought', 'eq', ['AM-DSP-10', 'AM-NG-20'])]), ['asiah-ng', 'asiah-then-dwi'])
  // Segments saved before 1.7.22 hold a single string.
  assert.deepEqual(match([cond('product_bought', 'eq', 'AM-NG-20')]), ['asiah-ng', 'asiah-then-dwi'])
  assert.deepEqual(match([cond('product_bought', 'eq', [])]), all)
})

test('SKU Belum Dibeli with several products excludes a buyer of any of them', () => {
  assert.deepEqual(match([cond('sku_not_bought', 'eq', ['AM-NG-20', 'AM-DSP-10'])]),
    ['asiah-ss-31', 'nurul-ss', 'asiah-ss-agustus'])
})

test('Produk Dibeli (Periode Tanggal) takes several products, old single-product values still work', () => {
  assert.deepEqual(match([cond('product_bought_period', 'eq', { product: ['AM-NG-20', 'AM-SS50'], ...JULY })]),
    ['asiah-ng', 'asiah-ss-31', 'nurul-ss', 'asiah-then-dwi'])
  assert.deepEqual(match([cond('product_bought_period', 'eq', { product: ['AM-NG-20'], from: '2026-07-27', to: '' })]),
    ['asiah-then-dwi'])
})

test('the Asiah July filter fits in one box once the products share a row', () => {
  const box = [
    cond('cs_retention_name', 'eq', 'Siti Asiah'),
    cond('period_last_order', 'antara', JULY, 'AND'),
    cond('product_bought', 'eq', ['AM-DSP-10', 'AM-NG-20', 'AM-SS50'], 'AND'),
  ]
  assert.deepEqual(match(box), ['asiah-ng', 'asiah-ss-31', 'asiah-then-dwi'])
})

function btydDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, brand TEXT);
    CREATE TABLE customer_btyd (customer_id INTEGER, brand TEXT, p_alive REAL, percentile REAL, label TEXT);
    INSERT INTO customers VALUES (1, 'amura'), (2, 'amura'), (3, 'amura'), (4, 'amura');
    INSERT INTO customer_btyd VALUES (1, 'amura', 0.9, 5, 'tinggi'), (2, 'amura', 0.4, 50, 'sedang'),
      (3, 'amura', 0.1, 90, 'rendah'), (4, 'reglow', 0.95, 1, 'tinggi');
  `)
  return db
}
const matchIds = (db, conditions) => {
  const { whereClause, params } = compileConditionsToSQL(conditions, 'AND')
  return db.prepare(`SELECT c.id FROM customers c WHERE ${whereClause.replace(/\$(\d+)/g, '?$1')} ORDER BY c.id`).all(...params).map(r => r.id)
}

test('btyd_label matches the label of the customer\'s own brand only', () => {
  const db = btydDb()
  assert.deepEqual(matchIds(db, [{ id: 'a', field: 'btyd_label', operator: 'in', value: ['tinggi', 'sedang'] }]), [1, 2])
})

test('btyd_label with nothing ticked matches nobody', () => {
  assert.deepEqual(matchIds(btydDb(), [{ id: 'a', field: 'btyd_label', operator: 'in', value: [] }]), [])
})

test('btyd_p_alive compares in percent; btyd_percentile on the stored percentile', () => {
  const db = btydDb()
  assert.deepEqual(matchIds(db, [{ id: 'a', field: 'btyd_p_alive', operator: 'lte', value: 50 }]), [2, 3])
  assert.deepEqual(matchIds(db, [{ id: 'a', field: 'btyd_percentile', operator: 'between', value: { from: 0, to: 50 } }]), [1, 2])
})

import { customerCltvTableSql } from './cltvSql.ts'

function cltvDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE customers (id INTEGER PRIMARY KEY, brand TEXT)`)
  db.exec(customerCltvTableSql('customer_cltv'))
  db.exec(`
    INSERT INTO customers VALUES (1, 'amura'), (2, 'amura'), (3, 'amura'), (4, 'amura');
    INSERT INTO customer_cltv (customer_id, brand, status, cltv_12m, cltv_to_date, peer_gap_pct, purchases_12m, as_of) VALUES
      (1, 'amura', 'telat', 300000, 900000, -60, 2, '2026-10-05 23:59:59'),
      (2, 'amura', 'aktif', NULL, 200000, NULL, 1, '2026-10-05 23:59:59'),
      (3, 'amura', 'berhenti', 100000, 100000, 20, 1, '2026-10-05 23:59:59'),
      (4, 'reglow', 'telat', 999999, 999999, -90, 3, '2026-10-05 23:59:59');
  `)
  return db
}

test('cltv_status matches the status of the customer\'s own brand only', () => {
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_status', operator: 'in', value: ['telat', 'aktif'] }]), [1, 2])
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_status', operator: 'in', value: [] }]), [])
})

test('cltv_12m never matches a customer who is not 12 months in yet', () => {
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_12m', operator: 'lte', value: 500000 }]), [1, 3])
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_to_date', operator: 'gte', value: 200000 }]), [1, 2])
})

test('cltv_below_peer_pct reads "how far below peers"', () => {
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_below_peer_pct', operator: 'gte', value: 50 }]), [1])
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_below_peer_pct', operator: 'lte', value: 0 }]), [3])
})

test('cltv_upside compiles the Berpotensi list; an unknown list matches nobody', () => {
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_upside', operator: 'eq', value: 'telat_repeat' }]), [1])
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_upside', operator: 'eq', value: 'bawah_kelompok' }]), [1])
  assert.deepEqual(matchIds(cltvDb(), [{ id: 'a', field: 'cltv_upside', operator: 'eq', value: 'apa_saja' }]), [])
})
