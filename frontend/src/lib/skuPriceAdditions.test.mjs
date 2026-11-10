// Run: npm run test:sql
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { SKU_PRICE_INSERT_IF_NEW_SQL } from './cltvSql.ts'
import { SKU_PRICE_ADDITIONS, SKU_PRICE_SEED } from './skuPriceSeed.ts'

const fresh = () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE sku_prices (id INTEGER PRIMARY KEY, brand TEXT NOT NULL, sku TEXT NOT NULL COLLATE NOCASE,
    product_name TEXT, end_user_price REAL NOT NULL DEFAULT 0, is_gift INTEGER NOT NULL DEFAULT 0,
    valid_from TEXT NOT NULL DEFAULT '2000-01-01', UNIQUE (brand, sku, valid_from))`)
  return db
}
const run = (db, r) => db.prepare(SKU_PRICE_INSERT_IF_NEW_SQL.replace(/\$(\d)/g, '?$1'))
  .run(r.brand, r.sku, r.productName, r.price, r.isGift ? 1 : 0)
const price = (db, sku) => db.prepare(`SELECT end_user_price AS p FROM sku_prices WHERE brand='reglow' AND sku=?`).all(sku)

test('RG-PG-20 is priced at Rp 90.000 in the seed and in the 9 Nov additions', () => {
  assert.equal(SKU_PRICE_SEED.find(r => r.sku === 'RG-PG-20')?.price, 90000)
  const rows = SKU_PRICE_ADDITIONS.flatMap(b => b.rows)
  assert.deepEqual(rows.map(r => [r.brand, r.sku, r.price]), [['reglow', 'RG-PG-20', 90000]])
})

test('an addition fills a SKU with no price yet', () => {
  const db = fresh()
  run(db, SKU_PRICE_ADDITIONS[0].rows[0])
  assert.deepEqual(price(db, 'RG-PG-20').map(r => r.p), [90000])
})

test('an addition never replaces a price already there, any case or valid_from', () => {
  const db = fresh()
  db.exec(`INSERT INTO sku_prices (brand, sku, end_user_price, valid_from) VALUES ('reglow', 'rg-pg-20', 95000, '2026-01-01')`)
  run(db, SKU_PRICE_ADDITIONS[0].rows[0])
  assert.deepEqual(price(db, 'RG-PG-20').map(r => r.p), [95000])
})
