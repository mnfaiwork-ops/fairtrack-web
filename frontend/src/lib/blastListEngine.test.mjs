// src/lib/blastListEngine.test.mjs
// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/blastListEngine.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { blastListWhere, blastListIdsSql, blastListDetailSql } from './blastListEngine.ts'
import { compileConditionsToSQL } from './segmentEngine.ts'

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, customer_name TEXT, customer_phone TEXT, brand TEXT,
      last_order_at TEXT, last_followup_at TEXT, last_followup_channel TEXT, last_closing_at TEXT,
      rfm_segment TEXT, total_orders INTEGER, total_spend REAL);
    CREATE TABLE everpro_blasts (customer_id INTEGER, blast_status TEXT, created_at_wib TEXT);
    CREATE TABLE customer_btyd (customer_id INTEGER, brand TEXT, label TEXT, rank INTEGER, pred_gmv_90d REAL);
  `)
  const c = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)')
  c.run(1, 'a-loyal-old', '6281', 'amura', '2026-06-01 10:00:00', 'loyal', 5, 900000)
  c.run(2, 'a-loyal-new', '6282', 'amura', '2026-09-01 10:00:00', 'loyal', 4, 700000)
  c.run(3, 'a-lost', '6283', 'amura', '2026-01-01 10:00:00', 'lost', 1, 100000)
  c.run(4, 'r-loyal', '6284', 'reglow', '2026-09-02 10:00:00', 'loyal', 3, 300000)
  const b = db.prepare('INSERT INTO customer_btyd VALUES (?, ?, ?, ?, ?)')
  b.run(1, 'amura', 'tinggi', 1, 500000)
  b.run(3, 'amura', 'rendah', 2, 10000)
  return db
}
const db = buildDb()
const run = (conditions, brand, sortBy) => {
  const { clause, params } = blastListWhere(conditions, brand)
  const sql = blastListIdsSql(clause, sortBy).replace(/\$(\d+)/g, '?$1')
  const names = new Map(db.prepare('SELECT id, customer_name FROM customers').all().map(r => [r.id, r.customer_name]))
  return db.prepare(sql).all(...params).map(r => names.get(r.id))
}
const loyal = [{ id: 'rfm_segment', field: 'rfm_segment', operator: 'eq', value: ['loyal'] }]

test('scopes to the brand and applies the conditions', () => {
  assert.deepEqual(run(loyal, 'amura', 'last_order'), ['a-loyal-new', 'a-loyal-old'])
})

test('peluang order puts scored customers first by rank, unscored after by newest order', () => {
  assert.deepEqual(run([], 'amura', 'peluang'), ['a-loyal-old', 'a-lost', 'a-loyal-new'])
})

test('no conditions means every customer of the brand', () => {
  assert.deepEqual(run([], 'reglow', 'last_order'), ['r-loyal'])
})

test('same customers as the Segmentasi WHERE with a brand clause (parity)', () => {
  const { whereClause, params } = compileConditionsToSQL(loyal, 'AND')
  const seg = db.prepare(`SELECT c.customer_name FROM customers c WHERE (${whereClause}) AND c.brand=?${params.length + 1} ORDER BY c.id`
    .replace(/\$(\d+)/g, '?$1')).all(...params, 'amura').map(r => r.customer_name).sort()
  assert.deepEqual(run(loyal, 'amura', 'last_order').sort(), seg)
})

test('details come back for the requested ids with the BTYD label', () => {
  const rows = db.prepare(blastListDetailSql(2).replace(/\$(\d+)/g, '?$1')).all(1, 3)
  assert.deepEqual(rows.map(r => [r.customer_name, r.btyd_label]).sort(), [['a-lost', 'rendah'], ['a-loyal-old', 'tinggi']])
})
