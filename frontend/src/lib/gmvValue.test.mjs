// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/gmvValue.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { GMV_VALUE } from './gmvValue.ts'

const db = new DatabaseSync(':memory:')
db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY, total REAL, shipping_fee REAL, cod_fee REAL, finance_value REAL, status_order TEXT, status_fulfillment TEXT)`)
const add = db.prepare('INSERT INTO orders (id, total, shipping_fee, cod_fee, finance_value) VALUES (?, ?, ?, ?, ?)')
add.run(1, 150000, 20000, 5000, 110000)  // priced by SKU
add.run(2, 150000, 20000, 5000, null)    // not refreshed yet: falls back to total - fees
add.run(3, 10000, 20000, null, null)     // fees above total: never negative
add.run(4, null, null, null, null)       // nothing known: 0
const addS = db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?)')
addS.run(5, 150000, 20000, 5000, 110000, 'cancelled', '')
addS.run(6, 150000, 20000, 5000, 110000, 'process', 'cancelled')
addS.run(7, 150000, 20000, 5000, 110000, 'process', 'request_cancel')
addS.run(8, 150000, 20000, 5000, 110000, 'returned', 'request_return')
addS.run(9, 150000, 20000, 5000, null, 'cancelled', null)

const value = (basis, id) => db.prepare(`SELECT ${GMV_VALUE(basis, 'o')} AS v FROM orders o WHERE o.id = ?`).get(id).v

test('omzet is the order total as imported', () => {
  assert.equal(value('omzet', 1), 150000)
  assert.equal(value('omzet', 4), 0)
})

test('finance uses the SKU-priced value when the CLTV refresh has set one', () => {
  assert.equal(value('finance', 1), 110000)
})

test('finance falls back to total minus shipping and COD fee, like the CLTV fallback', () => {
  assert.equal(value('finance', 2), 125000)
})

test('the finance fallback is never negative and never NULL', () => {
  assert.equal(value('finance', 3), 0)
  assert.equal(value('finance', 4), 0)
})

test('works without a table alias', () => {
  assert.equal(db.prepare(`SELECT ${GMV_VALUE('finance')} AS v FROM orders WHERE id = 2`).get().v, 125000)
})

test('finance counts a cancelled order as 0, by order or warehouse status', () => {
  assert.equal(value('finance', 5), 0)
  assert.equal(value('finance', 6), 0)
  assert.equal(value('finance', 7), 0)
  assert.equal(value('finance', 9), 0)
})

test('finance keeps a returned order, Finance takes returns out later', () => {
  assert.equal(value('finance', 8), 110000)
})

test('omzet is unchanged for a cancelled order', () => {
  assert.equal(value('omzet', 5), 150000)
})
