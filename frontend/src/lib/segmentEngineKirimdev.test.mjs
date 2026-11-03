// src/lib/segmentEngineKirimdev.test.mjs
// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/segmentEngineKirimdev.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { compileConditionsToSQL } from './segmentEngine.ts'
import { KIRIMDEV_BLASTS_VIEW } from './kirimdevBlastsView.ts'

function buildDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, brand TEXT, last_closing_at TEXT);
    CREATE TABLE kirimdev_accounts (phone_number_id TEXT PRIMARY KEY, brand TEXT, cs_name TEXT);
    CREATE TABLE kirimdev_messages (id TEXT PRIMARY KEY, phone_number_id TEXT, brand TEXT, direction TEXT,
      status TEXT, error_code TEXT, created_at TEXT, to_number TEXT, customer_id INTEGER, template_name TEXT);
    CREATE TABLE kirimdev_broadcasts (id TEXT PRIMARY KEY, brand TEXT, name TEXT, phone_number_id TEXT, template_name TEXT);
    CREATE TABLE kirimdev_broadcast_recipients (id TEXT PRIMARY KEY, broadcast_id TEXT, phone_number TEXT, status TEXT,
      error_code TEXT, error_message TEXT, sent_at TEXT, failed_at TEXT, created_at TEXT, customer_id INTEGER);
  `)
  db.exec(KIRIMDEV_BLASTS_VIEW)
  const c = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?)')
  c.run(1, 'broadcast-read', 'reglow', null)
  c.run(2, 'broadcast-failed', 'reglow', null)
  c.run(3, 'template-sent', 'reglow', null)
  c.run(4, 'chat-only', 'reglow', null)
  c.run(5, 'broadcast-pending', 'reglow', null)
  db.prepare('INSERT INTO kirimdev_accounts VALUES (?, ?, ?)').run('pn1', 'reglow', 'Gita')
  db.prepare('INSERT INTO kirimdev_broadcasts VALUES (?, ?, ?, ?, ?)').run('bcst_1', 'reglow', 'Gita - Loyal 20/10/2026', 'pn1', 'gita_loyal')
  const r = db.prepare('INSERT INTO kirimdev_broadcast_recipients VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  r.run('bcst_1:c1', 'bcst_1', '6281', 'read', null, null, '2026-10-20T03:00:00.000Z', null, '2026-10-20T02:59:00.000Z', 1)
  r.run('bcst_1:c2', 'bcst_1', '6282', 'failed', 'undeliverable', 'Message undeliverable', null, '2026-10-20T03:00:05.000Z', '2026-10-20T02:59:00.000Z', 2)
  r.run('bcst_1:c5', 'bcst_1', '6285', 'pending', null, null, null, null, '2026-10-20T02:59:00.000Z', 5)
  const m = db.prepare('INSERT INTO kirimdev_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  m.run('msg_1', 'pn1', 'reglow', 'outbound', 'sent', null, '2026-10-21T03:00:00.000Z', '6283', 3, 'gita_first')
  m.run('msg_2', 'pn1', 'reglow', 'outbound', 'read', null, '2026-10-21T04:00:00.000Z', '6284', 4, null)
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

test('the view holds broadcast recipients and template sends, never plain chat', () => {
  const rows = db.prepare('SELECT id, source, campaign FROM kirimdev_blasts ORDER BY id').all()
  assert.deepEqual(rows.map(r => [r.id, r.source]), [
    ['bcst_1:c1', 'broadcast'], ['bcst_1:c2', 'broadcast'], ['bcst_1:c5', 'broadcast'], ['msg_1', 'template'],
  ])
  assert.equal(rows[0].campaign, 'Gita - Loyal 20/10/2026')
  assert.equal(rows[3].campaign, 'Gita - gita_first 21/10/2026')
})

test('a failed broadcast send takes its failure time', () => {
  const [row] = db.prepare(`SELECT created_at FROM kirimdev_blasts WHERE id='bcst_1:c2'`).all()
  assert.equal(row.created_at, '2026-10-20T03:00:05.000Z')
})

test('blasted_kirimdev counts broadcast and template sends that reached the customer', () => {
  assert.deepEqual(match([cond('blasted_kirimdev', 'eq', null)]), ['broadcast-read', 'template-sent'])
})

test('kirimdev_read_status finds failed broadcast recipients and skips pending ones', () => {
  assert.deepEqual(match([cond('kirimdev_read_status', 'eq', { status: ['failed'] })]), ['broadcast-failed'])
  assert.deepEqual(match([cond('kirimdev_read_status', 'eq', { status: ['pending'] })]), [])
})
