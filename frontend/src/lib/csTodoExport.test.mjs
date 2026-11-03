// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/csTodoExport.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { buildCsTodoExportPayload, KIRIMDEV_BLASTS_SQL, buildKirimdevCsCsv } from './csTodoExport.ts'
import { CLTV_CUSTOMER_COLS_SQL, CLTV_CUSTOMER_JOIN_SQL } from './segmentasiQueries.ts'
import { customerCltvTableSql } from './cltvSql.ts'

const base = {
  id: 1, customer_name: 'Ani', customer_phone: '0812', customer_district: 'Jawa Barat,Kota Bogor,Tanah Sareal',
  brand: 'amura', rfm_r: 3, rfm_f: 2, rfm_m: 4, rfm_segment: 'loyal', total_orders: 3, total_spend: 450000,
  last_order_at: null, last_followup_at: null, last_closing_at: null, cs_retention_name: null,
  cs_retention_all: null, cs_new_name: null, last_order_team: null,
}
const params = customers => ({
  exportId: 'x', title: 'T', brand: 'amura', logic: 'AND', conditions: [], priority: 'sedang',
  deadline: '2026-10-10', createdAt: '2026-10-05', customers,
})

test('To Do customers carry CLTV 12 bulan, CLTV sampai hari ini and status', () => {
  const p = buildCsTodoExportPayload(params([{ ...base, cltv_12m: 300000, cltv_to_date: 450000, cltv_status: 'telat' }]))
  assert.equal(p.schema_version, 1)
  assert.deepEqual(
    { a: p.customers[0].cltv_12m, b: p.customers[0].cltv_to_date, c: p.customers[0].cltv_status },
    { a: 300000, b: 450000, c: 'telat' })
})

test('a row without CLTV figures exports nulls, not undefined', () => {
  const p = buildCsTodoExportPayload(params([base]))
  const c = JSON.parse(JSON.stringify(p)).customers[0]
  assert.equal(c.cltv_12m, null)
  assert.equal(c.cltv_to_date, null)
  assert.equal(c.cltv_status, null)
})

test('the CLTV join keeps customers without a CLTV row and reads only their own brand', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE customers (id INTEGER PRIMARY KEY, brand TEXT)`)
  db.exec(customerCltvTableSql('customer_cltv'))
  db.exec(`INSERT INTO customers VALUES (1, 'amura'), (2, 'amura');
    INSERT INTO customer_cltv (customer_id, brand, status, cltv_to_date) VALUES (1, 'reglow', 'telat', 999), (1, 'amura', 'aktif', 100)`)
  const rows = db.prepare(`SELECT c.id, ${CLTV_CUSTOMER_COLS_SQL} FROM customers c ${CLTV_CUSTOMER_JOIN_SQL} ORDER BY c.id`).all().map(r => ({ ...r }))
  assert.equal(rows.length, 2)
  assert.equal(rows[0].cltv_status, 'aktif')
  assert.equal(rows[0].cltv_to_date, 100)
  assert.equal(rows[1].cltv_status, null)
})

test('a To Do ships the price list and CS targets FairTrack CS upserts on import (spec release 4)', () => {
  const skuPrices = [{ brand: 'amura', sku: 'AM-NG-20', product_name: 'Night Glow', end_user_price: 99000, is_gift: 0 }]
  const csTargets = [{ brand: 'amura', month: '2026-10', cs_name: 'Fetiya', amount: 150000000 }]
  const p = buildCsTodoExportPayload({ ...params(undefined), skuPrices, csTargets })
  assert.equal(p.schema_version, 1)
  assert.deepEqual(p.sku_prices, skuPrices)
  assert.deepEqual(p.cs_targets, csTargets)
  // Round-trips through JSON exactly as the file does.
  assert.deepEqual(JSON.parse(JSON.stringify(p)).sku_prices, skuPrices)
})

test('a To Do with no reference data stays the old shape (no empty arrays)', () => {
  const none = buildCsTodoExportPayload({ ...params(undefined), skuPrices: [], csTargets: [] })
  assert.equal('sku_prices' in JSON.parse(JSON.stringify(none)), false)
  assert.equal('cs_targets' in JSON.parse(JSON.stringify(none)), false)
  // And with the fields absent entirely (older callers).
  const legacy = buildCsTodoExportPayload(params(undefined))
  assert.equal('sku_prices' in legacy, false)
  assert.equal('cs_targets' in legacy, false)
})

test('Kirimdev blasts for CP3: brand only, no failed sends, WIB time, recent only', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE kirimdev_blasts (id TEXT PRIMARY KEY, source TEXT, brand TEXT, campaign TEXT, status TEXT, created_at TEXT, to_number TEXT)`)
  const ins = db.prepare('INSERT INTO kirimdev_blasts VALUES (?,?,?,?,?,?,?)')
  const recent = new Date(Date.now() - 2 * 86400000).toISOString()
  ins.run('a', 'broadcast', 'amura', 'Nurul - First Customer', 'delivered', recent, '62811')
  ins.run('b', 'template', 'amura', 'Dwi - dwi_first', 'sent', recent, '62812')
  ins.run('c', 'broadcast', 'amura', 'Nurul - First Customer', 'failed', recent, '62813')
  ins.run('d', 'broadcast', 'reglow', 'Gita - Churn', 'read', recent, '62814')
  ins.run('e', 'broadcast', 'amura', 'Old', 'read', '2020-01-01T00:00:00.000Z', '62815')
  const rows = db.prepare(KIRIMDEV_BLASTS_SQL.replace('$1', '?').replace('$2', '?')).all('amura', '-60 days')
  assert.deepEqual(rows.map(r => r.id), ['a', 'b'])
  const utc = new Date(recent)
  utc.setUTCHours(utc.getUTCHours() + 7)
  assert.equal(rows[0].sent_at_wib, utc.toISOString().slice(0, 19).replace('T', ' '))

  const p = buildCsTodoExportPayload({ ...params(undefined), kirimdevBlasts: rows.map(r => ({ ...r })) })
  assert.equal(p.kirimdev_blasts.length, 2)
  assert.equal('kirimdev_blasts' in buildCsTodoExportPayload({ ...params(undefined), kirimdevBlasts: [] }), false)
})

test('the Kirimdev CSV for FT CS: fixed header, brand on every row, quoted', () => {
  const rows = [{ id: 'bcst_1:ctc_2', to_number: '62811', campaign: 'Nurul - First, Customer', status: 'read', sent_at_wib: '2026-10-29 10:36:43' }]
  const csv = buildKirimdevCsCsv('amura', rows)
  assert.equal(csv.split('\n')[0], '"kirimdev_id","brand","to_number","campaign","status","sent_at_wib"')
  assert.equal(csv.split('\n')[1], '"bcst_1:ctc_2","amura","62811","Nurul - First, Customer","read","2026-10-29 10:36:43"')
  assert.equal(buildKirimdevCsCsv('reglow', []).trim(), '"kirimdev_id","brand","to_number","campaign","status","sent_at_wib"')
})
