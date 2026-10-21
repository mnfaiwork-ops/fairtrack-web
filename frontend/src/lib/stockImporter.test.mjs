// Locks the stock importer's pure row-parsing: which rows are kept vs ignored, and that a
// case-variant SKU still resolves to the stored canonical code. The .xlsx read and SQL write are
// exercised end-to-end by scripts/stock-check.mjs.
//
// Run (from the repo root) — the `--import` hook is REQUIRED (extensionless `./db` specifier).
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/stockImporter.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { rowsFromSheet, validateColumns, STOCK_REQUIRED_COLUMNS } from './stockImporter.ts'

const KNOWN = new Set(['AM-TS-20', 'AM-SS50'])

function row(o) {
  return {
    'Product SKU': o.sku, 'Product Name': o.name ?? '', Warehouse: o.wh ?? 'Gudang FG',
    Available: o.av ?? 0, 'On Order': o.oo ?? 0, Reserved: o.res ?? 0, Total: o.tot ?? 0,
  }
}

test('keeps rows whose SKU is known and ignores the rest', () => {
  const { rows, ignored } = rowsFromSheet([
    row({ sku: 'AM-TS-20', av: 10 }),
    row({ sku: 'UNKNOWN-SKU', av: 5 }),
    row({ sku: 'AM-SS50', av: 3 }),
  ], KNOWN, 'amura')
  assert.equal(rows.length, 2)
  assert.equal(ignored, 1)
  assert.deepEqual(rows.map(r => r.sku), ['AM-TS-20', 'AM-SS50'])
})

test('a lowercase SKU resolves to the stored canonical code', () => {
  const { rows } = rowsFromSheet([row({ sku: 'am-ts-20', av: 7 })], KNOWN, 'amura')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].sku, 'AM-TS-20')   // canonical, not the shouted input
})

test('blank / nan SKUs are ignored and counted', () => {
  const { rows, ignored } = rowsFromSheet([
    row({ sku: '' }), row({ sku: 'nan' }), row({ sku: 'AM-TS-20', av: 1 }),
  ], KNOWN, 'amura')
  assert.equal(rows.length, 1)
  assert.equal(ignored, 2)
})

test('numeric fields coerce, non-numeric become 0', () => {
  const { rows } = rowsFromSheet([
    row({ sku: 'AM-TS-20', av: '12', oo: 'x', res: null, tot: '4' }),
  ], KNOWN, 'amura')
  assert.equal(rows[0].available, 12)
  assert.equal(rows[0].onOrder, 0)
  assert.equal(rows[0].reserved, 0)
  assert.equal(rows[0].total, 4)
})

test('product name falls back to the SKU when blank', () => {
  const { rows } = rowsFromSheet([row({ sku: 'AM-TS-20', name: '' })], KNOWN, 'amura')
  assert.equal(rows[0].productName, 'AM-TS-20')
})

test('validateColumns throws listing the missing columns', () => {
  assert.throws(() => validateColumns(['Product SKU', 'Warehouse']), /Kolom tidak ditemukan/)
  // full set passes without throwing
  validateColumns([...STOCK_REQUIRED_COLUMNS])
})
