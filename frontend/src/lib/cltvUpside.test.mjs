// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/cltvUpside.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { customerCltvTableSql } from './cltvSql.ts'
import { UPSIDE_LISTS, UPSIDE_KINDS, sortUpsideRows, applyLimit, parseLimit, isUpsideKind, upsideCondition } from './cltvUpside.ts'

const AS_OF = '2026-10-05 23:59:59'

// Rows written straight into customer_cltv: the predicates read only that table.
function db(rows) {
  const d = new DatabaseSync(':memory:')
  d.exec(customerCltvTableSql('customer_cltv'))
  const ins = d.prepare(`INSERT INTO customer_cltv (customer_id, brand, first_order_at, is_pre_data, status, purchases_12m,
    peer_gap_pct, value_rank_pct, median_gap_days, days_since_last, as_of)
    VALUES ($id, 'amura', $first, $pre, $status, $p12, $gap, $rank, $med, $since, $asof)`)
  for (const r of rows) {
    ins.run({ $id: r.id, $first: r.first ?? '2025-01-01 10:00:00', $pre: r.pre ?? 0, $status: r.status ?? 'aktif',
      $p12: r.p12 ?? null, $gap: r.gap ?? null, $rank: r.rank ?? 0.5, $med: r.med ?? null, $since: r.since ?? 0, $asof: AS_OF })
  }
  return d
}
const ids = (d, kind) => d.prepare(`SELECT customer_id FROM customer_cltv cl WHERE ${UPSIDE_LISTS[kind].predicate} ORDER BY customer_id`)
  .all().map(r => r.customer_id)

test('telat repeat is status telat', () => {
  const d = db([{ id: 1, status: 'telat' }, { id: 2, status: 'aktif' }, { id: 3, status: 'berhenti' }])
  assert.deepEqual(ids(d, 'telat_repeat'), [1])
})

test('di bawah kelompok: 2+ purchases in 12 months and more than 50% below the peer median', () => {
  const d = db([
    { id: 1, p12: 2, gap: -60 }, { id: 2, p12: 2, gap: -50 }, { id: 3, p12: 1, gap: -80 },
    { id: 4, p12: 3, gap: null },
  ])
  assert.deepEqual(ids(d, 'bawah_kelompok'), [1])
})

test('kandidat order ke-2: baru, first order 14 to 90 days ago, never pre-data', () => {
  const d = db([
    { id: 1, status: 'baru', first: '2026-09-21 10:00:00' },  // 14.6 days
    { id: 2, status: 'baru', first: '2026-09-25 10:00:00' },  // 10 days: too soon
    { id: 3, status: 'baru', first: '2026-07-08 10:00:00' },  // 89.6 days
    { id: 4, status: 'baru', first: '2026-07-01 10:00:00' },  // 96 days: too late
    { id: 5, status: 'baru', first: '2026-08-01 10:00:00', pre: 1 },
    { id: 6, status: 'aktif', first: '2026-08-01 10:00:00' },
  ])
  assert.deepEqual(ids(d, 'kandidat_order_2'), [1, 3])
})

test('bernilai tinggi melambat: top 20%, past 1.5x own gap, not berhenti', () => {
  const d = db([
    { id: 1, rank: 0.1, med: 40, since: 61, status: 'telat' },
    { id: 2, rank: 0.1, med: 40, since: 60, status: 'telat' },      // exactly 1.5x: not past it
    { id: 3, rank: 0.25, med: 40, since: 100, status: 'telat' },    // not top 20%
    { id: 4, rank: 0.0, med: 40, since: 200, status: 'berhenti' },
    { id: 5, rank: 0.0, med: null, since: 100, status: 'baru' },    // one purchase: no own gap
  ])
  assert.deepEqual(ids(d, 'bernilai_melambat'), [1])
})

test('sorting follows each list, missing values last', () => {
  const rows = [
    { id: 1, cltv_to_date: 100, peer_gap: -10, first_order_value: null },
    { id: 2, cltv_to_date: null, peer_gap: -90, first_order_value: 300 },
    { id: 3, cltv_to_date: 500, peer_gap: null, first_order_value: 200 },
  ]
  assert.deepEqual(sortUpsideRows('telat_repeat', rows).map(r => r.id), [3, 1, 2])
  assert.deepEqual(sortUpsideRows('bawah_kelompok', rows).map(r => r.id), [2, 1, 3])
  assert.deepEqual(sortUpsideRows('kandidat_order_2', rows).map(r => r.id), [2, 3, 1])
  assert.deepEqual(rows.map(r => r.id), [1, 2, 3])   // input untouched
})

test('limit: empty, zero or junk means everything; larger than the list is the list', () => {
  const rows = [1, 2, 3]
  assert.deepEqual(applyLimit(rows, null), [1, 2, 3])
  assert.deepEqual(applyLimit(rows, 2), [1, 2])
  assert.deepEqual(applyLimit(rows, 10), [1, 2, 3])
  assert.equal(parseLimit(''), null)
  assert.equal(parseLimit('0'), null)
  assert.equal(parseLimit('-5'), null)
  assert.equal(parseLimit('abc'), null)
  assert.equal(parseLimit(' 250 '), 250)
  assert.equal(parseLimit('1.000'), 1000)
  assert.equal(parseLimit('2,500'), 2500)
  assert.deepEqual(applyLimit(rows, 0.5), [1, 2, 3])
})

test('every kind has a condition the segment engine recognises', () => {
  for (const k of UPSIDE_KINDS) {
    assert.ok(isUpsideKind(k))
    assert.deepEqual(upsideCondition(k), { id: `cltv-upside-${k}`, field: 'cltv_upside', operator: 'eq', value: k })
  }
  assert.ok(!isUpsideKind('lainnya'))
})
