// "Produk di Order Terakhir" and "Broadcast Internal" against a real SQLite, the same way
// segmentEngine.test.mjs checks the date fields.
//
// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/segmentEngineLastOrder.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { compileConditionsToSQL } from './segmentEngine.ts'

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, brand TEXT, customer_phone TEXT);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, status_order TEXT, status_fulfillment TEXT, product_summary TEXT, order_at TEXT, brand TEXT);
    CREATE TABLE broadcast_lists (id INTEGER PRIMARY KEY, brand TEXT, name TEXT, broadcast_date TEXT);
    CREATE TABLE broadcast_list_members (list_id INTEGER, phone TEXT, name TEXT);
  `)
  const addCustomer = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?)')
  const addOrder = db.prepare('INSERT INTO orders (customer_id, status_fulfillment, product_summary, order_at, brand) VALUES (?, ?, ?, ?, ?)')
  let phone = 6281200000000
  const customer = (id, name, orders, brand = 'amura') => {
    addCustomer.run(id, name, brand, String(++phone))
    for (const o of orders) addOrder.run(id, o.status ?? 'complete', o.sku, o.at, o.brand ?? brand)
  }
  // The week-1 / week-2 case from the 12 Okt meeting: NG + DSP + SS50 bundle buyers vs NG-only buyers.
  customer(1, 'bundle-3', [{ sku: '1 AM-NG-20,1 AM-DSP-10,1 AM-SS50', at: '2026-09-10 10:00:00' }])
  customer(2, 'bundle-3-plus-tas', [{ sku: '1 AM-NG-20,1 AM-DSP-10,1 AM-SS50,1 TAS', at: '2026-09-11 10:00:00' }])
  customer(3, 'ng-only', [{ sku: '1 AM-NG-20', at: '2026-09-12 10:00:00' }])
  customer(4, 'ng-twice', [{ sku: '2 AM-NG-20', at: '2026-09-12 11:00:00' }])
  customer(5, 'ng-plus-free-tas', [{ sku: '1 AM-NG-20,1 TAS', at: '2026-09-13 10:00:00' }])
  customer(6, 'ng-then-dc', [
    { sku: '1 AM-NG-20', at: '2026-08-01 10:00:00' },
    { sku: '1 AM-DC-10', at: '2026-09-01 10:00:00' },
  ])
  customer(7, 'free-ss50-only', [{ sku: '1 AM-DC-10,1 Free-AM-SS50', at: '2026-09-14 10:00:00' }])
  customer(8, 'ng-last-cancelled', [
    { sku: '1 AM-NG-20', at: '2026-09-01 10:00:00' },
    { sku: '1 AM-DC-10', at: '2026-09-20 10:00:00', status: 'cancelled' },
  ])
  customer(9, 'ng-then-reglow', [
    { sku: '1 AM-NG-20', at: '2026-09-01 10:00:00' },
    { sku: '1 RG-PG-20', at: '2026-09-25 10:00:00', brand: 'reglow' },
  ])
  customer(10, 'ng-spaced', [{ sku: '1 AM-NG-20, 1 AM-DSP-10', at: '2026-09-15 10:00:00' }])
  // Lincah leaves delivered orders on shipping for days, so a shipping order is already the last one.
  customer(11, 'dc-then-ng-shipping', [
    { sku: '1 AM-DC-10', at: '2026-08-01 10:00:00' },
    { sku: '1 AM-NG-20', at: '2026-09-26 10:00:00', status: 'shipping' },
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
const cond = (field, value, not = false) => ({ id: String(++n), field, operator: 'eq', value, not })
const BUNDLE = ['AM-NG-20', 'AM-DSP-10', 'AM-SS50']

test('semua: only orders holding all three, extra items allowed', () => {
  assert.deepEqual(match([cond('last_order_products', { mode: 'semua', products: BUNDLE })]),
    ['bundle-3', 'bundle-3-plus-tas'])
})

test('salah satu: any of the three, which is what the old OR filter did', () => {
  assert.deepEqual(match([cond('last_order_products', { mode: 'salah_satu', products: BUNDLE })]),
    ['bundle-3', 'bundle-3-plus-tas', 'ng-only', 'ng-twice', 'ng-plus-free-tas', 'ng-last-cancelled', 'ng-then-reglow', 'ng-spaced', 'dc-then-ng-shipping'])
})

test('hanya: NG alone, quantity does not matter, a free TAS counts as another item', () => {
  assert.deepEqual(match([cond('last_order_products', { mode: 'hanya', products: ['AM-NG-20'] })]),
    ['ng-only', 'ng-twice', 'ng-last-cancelled', 'ng-then-reglow', 'dc-then-ng-shipping'])
})

test('persis: all of them and nothing else', () => {
  assert.deepEqual(match([cond('last_order_products', { mode: 'persis', products: BUNDLE })]), ['bundle-3'])
  assert.deepEqual(match([cond('last_order_products', { mode: 'persis', products: ['AM-NG-20', 'AM-DSP-10'] })]), ['ng-spaced'])
})

test('Periode Pembelian Terakhir reads the same order: brand-scoped, cancelled skipped, shipping counted', () => {
  const sept20 = [{ id: 'p', field: 'period_last_order', operator: 'antara', value: { from: '2026-09-20', to: '' } }]
  // ng-last-cancelled (cancelled 20 Sep) and ng-then-reglow (Reglow 25 Sep) last ordered Amura on 1 Sep.
  assert.deepEqual(match(sept20), ['dc-then-ng-shipping'])
})

test('DAN rows give the same customers in any order', () => {
  const rows = [
    { id: 'p', field: 'period_last_order', operator: 'antara', value: { from: '2026-09-01', to: '' } },
    cond('last_order_products', { mode: 'salah_satu', products: ['AM-NG-20', 'AM-DSP-10'] }),
    cond('last_order_products', { mode: 'hanya', products: ['AM-NG-20'] }, true),
  ]
  const expected = match(rows)
  assert.ok(expected.length > 0)
  for (const order of [[1, 0, 2], [2, 1, 0], [0, 2, 1], [1, 2, 0], [2, 0, 1]]) {
    assert.deepEqual(match(order.map(i => rows[i])), expected)
  }
})

test('hanya with several products: a subset, no product outside the list', () => {
  assert.deepEqual(match([cond('last_order_products', { mode: 'hanya', products: ['AM-NG-20', 'TAS'] })]),
    ['ng-only', 'ng-twice', 'ng-plus-free-tas', 'ng-last-cancelled', 'ng-then-reglow', 'dc-then-ng-shipping'])
})

test('a SKU never matches as part of a longer SKU (Free-AM-SS50 is not AM-SS50)', () => {
  assert.deepEqual(match([cond('last_order_products', { mode: 'salah_satu', products: ['AM-SS50'] })]),
    ['bundle-3', 'bundle-3-plus-tas'])
})

test('only the last order counts, an earlier NG order does not', () => {
  const names = match([cond('last_order_products', { mode: 'salah_satu', products: ['AM-NG-20'] })])
  assert.ok(!names.includes('ng-then-dc'))
})

test('BUKAN flips the row, including customers with no order', () => {
  const names = match([cond('last_order_products', { mode: 'hanya', products: ['AM-NG-20'] }, true)])
  assert.deepEqual(names, ['bundle-3', 'bundle-3-plus-tas', 'ng-plus-free-tas', 'ng-then-dc', 'free-ss50-only', 'ng-spaced'])
})

test('week 2 after week 1: NG-only buyers are not in the bundle list', () => {
  const week1 = match([cond('last_order_products', { mode: 'semua', products: BUNDLE })])
  const week2 = match([cond('last_order_products', { mode: 'hanya', products: ['AM-NG-20'] })])
  assert.deepEqual(week1.filter(x => week2.includes(x)), [])
})

// ── Broadcast Internal ──────────────────────────────────────────────────────────────────────────

function withBroadcasts(rows, fn) {
  db.exec('DELETE FROM broadcast_lists; DELETE FROM broadcast_list_members;')
  const addList = db.prepare('INSERT INTO broadcast_lists (id, brand, name, broadcast_date) VALUES (?, ?, ?, ?)')
  const addMember = db.prepare('INSERT INTO broadcast_list_members (list_id, phone, name) VALUES (?, ?, ?)')
  const phoneOf = db.prepare('SELECT customer_phone FROM customers WHERE id = ?')
  rows.forEach((r, i) => {
    addList.run(i + 1, r.brand ?? 'amura', `list ${i + 1}`, r.date)
    for (const id of r.customers) addMember.run(i + 1, phoneOf.get(id).customer_phone, null)
  })
  try { fn() } finally { db.exec('DELETE FROM broadcast_lists; DELETE FROM broadcast_list_members;') }
}

const isoDaysAgo = d => {
  const t = new Date(Date.now() - d * 86400000)
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}

test('belum dalam X hari: a list inside the window excludes, an older one does not', () => {
  withBroadcasts([
    { date: isoDaysAgo(3), customers: [1, 3] },
    { date: isoDaysAgo(30), customers: [4] },
  ], () => {
    const names = match([cond('broadcast_internal', { status: 'belum', mode: 'days', days: 14 })])
    assert.ok(!names.includes('bundle-3'))
    assert.ok(!names.includes('ng-only'))
    assert.ok(names.includes('ng-twice'))
  })
})

test('sudah dalam rentang tanggal, both ends inclusive', () => {
  withBroadcasts([
    { date: '2026-10-05', customers: [1] },
    { date: '2026-10-12', customers: [3] },
    { date: '2026-10-13', customers: [4] },
  ], () => {
    assert.deepEqual(match([cond('broadcast_internal', { status: 'sudah', mode: 'range', from: '2026-10-05', to: '2026-10-12' })]),
      ['bundle-3', 'ng-only'])
    assert.deepEqual(match([cond('broadcast_internal', { status: 'sudah', mode: 'range', from: '2026-10-06', to: '' })]),
      ['ng-only', 'ng-twice'])
  })
})

test('a Reglow list does not count against an Amura customer', () => {
  withBroadcasts([{ date: isoDaysAgo(1), customers: [3], brand: 'reglow' }], () => {
    assert.ok(match([cond('broadcast_internal', { status: 'belum', mode: 'days', days: 14 })]).includes('ng-only'))
  })
})

test('week 2 list: NG-only buyers not broadcast in the last 7 days', () => {
  withBroadcasts([{ date: isoDaysAgo(6), customers: [1, 2, 3] }], () => {
    assert.deepEqual(match([
      cond('last_order_products', { mode: 'hanya', products: ['AM-NG-20'] }),
      cond('broadcast_internal', { status: 'belum', mode: 'days', days: 7 }),
    ]), ['ng-twice', 'ng-last-cancelled', 'ng-then-reglow', 'dc-then-ng-shipping'])
  })
})
