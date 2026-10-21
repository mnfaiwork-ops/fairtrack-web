// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/customerRefresh.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { REFRESH_CUSTOMER_ORDER_STATS_SQL, REFRESH_CUSTOMER_CONTACT_SQL } from './db.ts'

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, customer_name TEXT, customer_address TEXT, customer_district TEXT,
      first_order_at TEXT, last_order_at TEXT, total_orders INTEGER DEFAULT 0, total_spend REAL DEFAULT 0);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, customer_name TEXT, customer_address TEXT,
      customer_district TEXT, order_at TEXT, total REAL);
  `)
  const order = db.prepare('INSERT INTO orders (customer_id, customer_name, customer_address, customer_district, order_at, total) VALUES (?, ?, ?, ?, ?, ?)')
  const customer = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?, ?, ?, ?, ?)')

  // Imported newest-first: the stored row holds the older order.
  order.run(1, 'Sri', 'Jl. Lama 1', 'Jatim,Malang', '2026-06-01 10:00:00', 100)
  order.run(1, 'Sri W', 'Jl. Baru 2', 'Jatim,Batu', '2026-09-03 10:00:00', 200)
  customer.run(1, 'Sri', 'Jl. Lama 1', 'Jatim,Malang', '2026-06-01 10:00:00', '2026-06-01 10:00:00', 1, 100)

  // Address typed in FairTrack CS: matches none of the orders.
  order.run(2, 'Ani', 'Jl. Order 3', 'Jabar,Bogor', '2026-07-10 09:00:00', 150)
  customer.run(2, 'Ani', 'Jl. Order 3 (pagar hijau)', 'Jabar,Bogor', null, null, 0, 0)

  // Merged in from a CS database with nothing filled in.
  order.run(3, 'Rina', 'Jl. Tiga', 'Jateng,Solo', '2026-07-20 12:00:00', 90)
  customer.run(3, null, '', null, null, null, 0, 0)
  return db
}

test('the refresh rebuilds order stats and moves contact details to the latest order', () => {
  const db = buildDb()
  db.exec(REFRESH_CUSTOMER_ORDER_STATS_SQL)
  db.exec(REFRESH_CUSTOMER_CONTACT_SQL)
  const rows = db.prepare('SELECT * FROM customers ORDER BY id').all().map(r => ({ ...r }))

  assert.deepEqual(rows[0], {
    id: 1, customer_name: 'Sri W', customer_address: 'Jl. Baru 2', customer_district: 'Jatim,Batu',
    first_order_at: '2026-06-01 10:00:00', last_order_at: '2026-09-03 10:00:00', total_orders: 2, total_spend: 300,
  })
  assert.equal(rows[1].customer_address, 'Jl. Order 3 (pagar hijau)')
  assert.equal(rows[1].last_order_at, '2026-07-10 09:00:00')
  assert.deepEqual([rows[2].customer_name, rows[2].customer_address, rows[2].total_orders], ['Rina', 'Jl. Tiga', 1])
})

test('running the refresh again leaves the data as it was', () => {
  const db = buildDb()
  const snapshot = () => db.prepare('SELECT * FROM customers ORDER BY id').all().map(r => ({ ...r }))
  db.exec(REFRESH_CUSTOMER_ORDER_STATS_SQL)
  db.exec(REFRESH_CUSTOMER_CONTACT_SQL)
  const once = snapshot()
  db.exec(REFRESH_CUSTOMER_ORDER_STATS_SQL)
  db.exec(REFRESH_CUSTOMER_CONTACT_SQL)
  assert.deepEqual(snapshot(), once)
})
