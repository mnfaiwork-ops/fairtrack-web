// src/lib/segmentEngineBlast.test.mjs
// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/segmentEngineBlast.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { compileConditionsToSQL } from './segmentEngine.ts'

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, brand TEXT,
      last_followup_at TEXT, last_followup_channel TEXT, last_closing_at TEXT);
    CREATE TABLE orders (customer_id INTEGER, cs_retention_name TEXT, cs_new_name TEXT, order_at TEXT);
    CREATE TABLE cs_new_mappings (cs_new_name TEXT, cs_retention_name TEXT, is_active INTEGER);
    CREATE TABLE everpro_blasts (customer_id INTEGER, blast_status TEXT, created_at_wib TEXT);
  `)
  const c = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?, ?, ?)')
  c.run(1, 'asiah', 'amura', '2026-09-20 10:00:00', 'everpro', null)
  c.run(2, 'dwi', 'amura', '2026-09-21 10:00:00', 'organic_wa', '2026-09-25 10:00:00')
  c.run(3, 'riana-mapped', 'amura', null, null, '2026-09-01 10:00:00')
  c.run(4, 'nobody', 'amura', '2026-09-10 10:00:00', 'organic_wa', '2026-09-01 10:00:00')
  const o = db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)')
  o.run(1, 'Siti Asiah', null, '2026-09-01 10:00:00')
  o.run(2, 'Dwi Lestari', null, '2026-09-02 10:00:00')
  o.run(3, null, 'Riana', '2026-09-03 10:00:00')
  o.run(4, null, null, '2026-09-04 10:00:00')
  db.prepare('INSERT INTO cs_new_mappings VALUES (?, ?, ?)').run('Riana', 'Siti Asiah', 1)
  const b = db.prepare('INSERT INTO everpro_blasts VALUES (?, ?, ?)')
  b.run(1, 'failed', '01-09-2026 10:00:00')
  b.run(1, 'read', '05-09-2026 10:00:00')   // latest for asiah: read
  b.run(2, 'read', '01-09-2026 10:00:00')
  b.run(2, 'failed', '06-09-2026 10:00:00') // latest for dwi: failed
  return db
}

const db = buildDb()
let n = 0
const cond = (field, operator, value) => ({ id: String(++n), field, operator, value })
function match(conditions) {
  const { whereClause, params } = compileConditionsToSQL(conditions, 'AND')
  const sql = `SELECT c.name FROM customers c WHERE ${whereClause.replace(/\$(\d+)/g, '?$1')} ORDER BY c.id`
  return db.prepare(sql).all(...params).map(r => r.name)
}

test('CS Retention as a single string still matches orders and CS New mappings', () => {
  assert.deepEqual(match([cond('cs_retention_name', 'eq', 'Siti Asiah')]), ['asiah', 'riana-mapped'])
})

test('CS Retention as a list matches any listed CS', () => {
  assert.deepEqual(match([cond('cs_retention_name', 'eq', ['Siti Asiah', 'Dwi Lestari'])]), ['asiah', 'dwi', 'riana-mapped'])
})

test('CS New as a list matches any listed CS New', () => {
  assert.deepEqual(match([cond('cs_new_name', 'eq', ['Riana'])]), ['riana-mapped'])
})

test('an empty CS list does not filter', () => {
  assert.deepEqual(match([cond('cs_retention_name', 'eq', [])]), ['asiah', 'dwi', 'riana-mapped', 'nobody'])
})

test('last_followup_channel matches the stored channel', () => {
  assert.deepEqual(match([cond('last_followup_channel', 'eq', 'organic_wa')]), ['dwi', 'nobody'])
})

test('everpro_last_status reads only the most recent blast', () => {
  assert.deepEqual(match([cond('everpro_last_status', 'eq', ['read'])]), ['asiah'])
  assert.deepEqual(match([cond('everpro_last_status', 'eq', ['failed'])]), ['dwi'])
})

test('an empty everpro_last_status list does not filter', () => {
  assert.deepEqual(match([cond('everpro_last_status', 'eq', [])]), ['asiah', 'dwi', 'riana-mapped', 'nobody'])
})

test('not_closed_after_contact drops customers who closed after their last contact', () => {
  // dwi closed 25-09 after contact 21-09: dropped. riana-mapped has no contact: kept. nobody closed before contact: kept.
  assert.deepEqual(match([cond('not_closed_after_contact', 'eq', null)]), ['asiah', 'riana-mapped', 'nobody'])
})
