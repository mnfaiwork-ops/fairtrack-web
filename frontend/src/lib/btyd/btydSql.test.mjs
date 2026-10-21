// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/btydSql.test.mjs
// Runs the REAL SQL strings from btydSql.ts against node:sqlite. Never paste SQL into this file.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { REFERENCE_DATE_SQL, SUMMARY_SQL, HOLDOUT_SQL } from './btydSql.ts'

const fixture = JSON.parse(readFileSync(new URL('./test-fixtures/btyd-fixture.json', import.meta.url), 'utf8'))

export function ordersDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, brand TEXT, order_at TEXT,
    status_order TEXT, total REAL)`)
  return db
}

function fixtureDb() {
  const db = ordersDb()
  const add = db.prepare(`INSERT INTO orders (customer_id, brand, order_at, status_order, total) VALUES (?, 'amura', ?, 'completed', ?)`)
  for (const [c, at, total] of fixture.orders) add.run(c, at, total)
  return db
}

const close = (a, b) => Math.abs(a - b) < 1e-6

test('SUMMARY_SQL reproduces lifetimes summary_data_from_transaction_data at the observation end', () => {
  const db = fixtureDb()
  const rows = db.prepare(SUMMARY_SQL).all('amura', fixture.obs_end, fixture.obs_end)
  assert.equal(rows.length, fixture.full.summary.length)
  const byId = new Map(rows.map(r => [r.customerId, r]))
  for (const [id, f, rec, T, mv, mt] of fixture.full.summary) {
    const r = byId.get(id)
    assert.ok(r, `customer ${id} missing`)
    assert.equal(r.frequency, f, `frequency ${id}`)
    assert.ok(close(r.recency, rec) && close(r.t, T), `recency/T ${id}`)
    assert.ok(close(r.monetaryValue, mv) && close(r.monetaryTotal, mt), `monetary ${id}`)
  }
})

test('SUMMARY_SQL at the calibration end and HOLDOUT_SQL reproduce calibration_and_holdout_data', () => {
  const db = fixtureDb()
  const cal = db.prepare(SUMMARY_SQL).all('amura', fixture.cal_end, fixture.cal_end)
  assert.deepEqual(cal.map(r => r.customerId), fixture.backtest.summary.map(r => r[0]))
  const hold = db.prepare(HOLDOUT_SQL).all('amura', fixture.cal_end, fixture.obs_end)
  const calIds = new Set(cal.map(r => r.customerId))
  const holdCal = hold.filter(h => calIds.has(h.customerId))
  assert.deepEqual(holdCal.map(h => [h.customerId, h.purchases]), fixture.backtest.holdout.map(([id, n]) => [id, n]))
  for (const [i, h] of holdCal.entries()) assert.ok(close(h.gmv, fixture.backtest.holdout[i][2]))
})

test('only completed/sent orders with a customer and a positive total count; same-day orders merge', () => {
  const db = ordersDb()
  const add = db.prepare('INSERT INTO orders (customer_id, brand, order_at, status_order, total) VALUES (?, ?, ?, ?, ?)')
  add.run(1, 'amura', '2026-01-01 09:00:00', 'completed', 100)
  add.run(1, 'amura', '2026-01-01 21:00:00', 'sent', 50)        // same day: one purchase of 150
  add.run(1, 'amura', '2026-02-01 10:00:00', 'returned', 999)   // not a purchase
  add.run(1, 'amura', '2026-03-01 10:00:00', 'completed', 0)    // zero total: not a purchase
  add.run(null, 'amura', '2026-03-02 10:00:00', 'completed', 80) // no customer
  add.run(1, 'amura', '2026-04-01 10:00:00', 'completed', 200)
  add.run(1, 'reglow', '2026-04-02 10:00:00', 'completed', 300) // other brand
  const [row] = db.prepare(SUMMARY_SQL).all('amura', '2026-04-30', '2026-04-30')
  assert.deepEqual(
    { f: row.frequency, rec: row.recency, t: row.t, mv: row.monetaryValue, mt: row.monetaryTotal },
    { f: 1, rec: 90, t: 119, mv: 200, mt: 350 },
  )
})

test('reference date is capped at today and later orders are ignored (Review Focus 1)', () => {
  const db = ordersDb()
  const add = db.prepare(`INSERT INTO orders (customer_id, brand, order_at, status_order, total) VALUES (?, 'amura', ?, 'completed', 100)`)
  add.run(1, '2026-09-01 10:00:00')
  add.run(1, '2026-12-17 10:00:00')                                  // future-dated, like the live DB
  const [ref] = db.prepare(REFERENCE_DATE_SQL).all('2026-10-05', 'amura')
  assert.equal(ref.referenceDate, '2026-10-05')
  assert.equal(ref.firstDay, '2026-09-01')
  const [row] = db.prepare(SUMMARY_SQL).all('amura', ref.referenceDate, ref.referenceDate)
  assert.equal(row.frequency, 0)
  assert.equal(row.t, 34)
})

test('reference date is null for a brand without valid orders (Review Focus 2)', () => {
  const db = ordersDb()
  db.prepare(`INSERT INTO orders (customer_id, brand, order_at, status_order, total) VALUES (1, 'amura', '2026-09-01 10:00:00', 'returned', 100)`).run()
  const [ref] = db.prepare(REFERENCE_DATE_SQL).all('2026-10-05', 'amura')
  assert.equal(ref.referenceDate, null)
})
