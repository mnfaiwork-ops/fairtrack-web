// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/segmentLtv.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { segmentLtvSql, summarizeSegmentLtv } from './segmentLtv.ts'

const ORDER = ['new_customer', 'developing', 'active', 'loyal', 'at_risk', 'lost', 'unsegmented']

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, brand TEXT, rfm_segment TEXT);
    CREATE TABLE orders (customer_id INTEGER, total REAL, status_order TEXT, status_fulfillment TEXT, order_at TEXT);
  `)
  const addCustomer = db.prepare('INSERT INTO customers VALUES (?, ?, ?)')
  const insert = db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?)')
  const addOrder = (id, total, so, sf, at = '2026-01-01') => insert.run(id, total, so, sf, at)
  const ok = (id, total, at = '2026-01-01') => addOrder(id, total, 'complete', 'complete', at)
  // new_customer: two one-time buyers
  addCustomer.run(1, 'amura', 'new_customer'); ok(1, 100)
  addCustomer.run(2, 'amura', 'new_customer'); ok(2, 300)
  // developing: 2 and 3 orders, plus a cancelled and a returned order that must not count
  addCustomer.run(3, 'amura', 'developing'); ok(3, 100, '2026-01-01'); ok(3, 100, '2026-01-31')
  addOrder(3, 999, 'cancelled', 'cancelled')
  addCustomer.run(4, 'amura', 'developing'); ok(4, 200, '2026-01-01'); ok(4, 200, '2026-02-10'); ok(4, 200, '2026-03-02')
  addOrder(4, 999, 'complete', 'request_return')
  // loyal: 6 orders
  addCustomer.run(5, 'amura', 'loyal'); for (let i = 0; i < 6; i++) ok(5, 500, `2026-0${i + 1}-01`)
  // an order without a date: RFM skips it, so the table does too
  ok(5, 777, null)
  // unsegmented: no valid orders at all
  addCustomer.run(6, 'amura', null); addOrder(6, 50, 'returned', 'complete')
  // other brand, filtered out
  addCustomer.run(7, 'reglow', 'loyal'); for (let i = 0; i < 9; i++) ok(7, 1000)
  return db
}

test('counts customers, valid orders, revenue and the order-count spread per segment', () => {
  const db = buildDb()
  const raw = db.prepare(segmentLtvSql(`c.brand='amura'`)).all()
  const by = Object.fromEntries(raw.map(r => [r.segment, { ...r }]))
  assert.deepEqual(Object.keys(by).sort(), ['developing', 'loyal', 'new_customer', 'unsegmented'])
  assert.equal(by.new_customer.customers, 2)
  assert.equal(by.new_customer.orders, 2)
  assert.equal(by.new_customer.revenue, 400)
  assert.equal(by.new_customer.f1, 2)
  assert.equal(by.developing.orders, 5)
  assert.equal(by.developing.revenue, 800)
  assert.equal(by.developing.f2, 1)
  assert.equal(by.developing.f3, 1)
  assert.equal(by.loyal.f6_plus, 1)
  assert.equal(by.unsegmented.customers, 1)
  assert.equal(by.unsegmented.f0, 1)
  assert.equal(by.unsegmented.orders, 0)
  assert.equal(by.unsegmented.revenue, 0)
})

test('LTV is AOV × frequency, and the total row is pooled, not averaged', () => {
  const db = buildDb()
  const raw = db.prepare(segmentLtvSql(`c.brand='amura'`)).all().map(r => ({ ...r }))
  const { rows, total } = summarizeSegmentLtv(raw, ORDER)
  assert.deepEqual(rows.map(r => r.segment), ['new_customer', 'developing', 'loyal', 'unsegmented'])

  const dev = rows.find(r => r.segment === 'developing')
  assert.equal(dev.frequency, 2.5)
  assert.equal(dev.aov, 160)
  assert.equal(dev.ltv, 400)
  assert.equal(dev.ltv, dev.aov * dev.frequency)
  assert.equal(dev.repeatRate, 1)

  const nc = rows.find(r => r.segment === 'new_customer')
  assert.equal(nc.repeatRate, 0)

  // 6 customers, 13 orders, 400 + 800 + 3000 = 4200 revenue
  assert.equal(total.customers, 6)
  assert.equal(total.orders, 13)
  assert.equal(total.revenue, 4200)
  assert.equal(total.ltv, 700)
  assert.equal(total.aov, 4200 / 13)
  assert.equal(total.customerShare, 1)
  assert.equal(rows.reduce((s, r) => s + r.revenueShare, 0), 1)

  const un = rows.find(r => r.segment === 'unsegmented')
  assert.equal(un.aov, 0)
  assert.equal(un.ltv, 0)
})

test('lifespan and gap between orders count repeat customers only', () => {
  const db = buildDb()
  const raw = db.prepare(segmentLtvSql(`c.brand='amura'`)).all().map(r => ({ ...r }))
  const { rows, total } = summarizeSegmentLtv(raw, ORDER)
  const dev = rows.find(r => r.segment === 'developing')
  // customer 3: 30 days over 1 gap, customer 4: 60 days over 2 gaps
  assert.equal(dev.lifespanDays, 45)
  assert.equal(dev.gapDays, 30)
  // one-time buyers have no lifespan rather than 0
  assert.equal(rows.find(r => r.segment === 'new_customer').lifespanDays, null)
  // loyal: Jan 1 to Jun 1 = 151 days over 5 gaps; the undated order is ignored
  const loyal = rows.find(r => r.segment === 'loyal')
  assert.equal(loyal.orders, 6)
  assert.equal(loyal.lifespanDays, 151)
  assert.equal(total.lifespanDays, (30 + 60 + 151) / 3)
  assert.equal(total.gapDays, (30 + 60 + 151) / 8)
})

test('an empty brand gives an all-zero total instead of NaN', () => {
  const { rows, total } = summarizeSegmentLtv([], ORDER)
  assert.equal(rows.length, 0)
  assert.equal(total.ltv, 0)
  assert.equal(total.aov, 0)
  assert.equal(total.frequency, 0)
  assert.equal(total.lifespanDays, null)
})
