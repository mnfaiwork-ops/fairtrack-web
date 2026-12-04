import { test } from 'node:test'
import assert from 'node:assert/strict'
import { periodRange, simulate, ratedPct, fmtPct, fmtRpShort } from './corongDropOff.ts'

test('periode preset dari tanggal hari ini', () => {
  assert.deepEqual(periodRange('bulan_ini', '2026-12-04'), { from: '2026-12-01', to: '2026-12-04' })
  assert.deepEqual(periodRange('bulan_lalu', '2026-12-04'), { from: '2026-11-01', to: '2026-11-30' })
  assert.deepEqual(periodRange('bulan_lalu', '2026-01-10'), { from: '2025-12-01', to: '2025-12-31' })
  assert.deepEqual(periodRange('bulan_lalu', '2028-03-01'), { from: '2028-02-01', to: '2028-02-29' })
  assert.deepEqual(periodRange('historis', '2026-12-04'), {})
  assert.deepEqual(periodRange('custom', '2026-12-04', { from: '2026-06-01', to: '' }), { from: '2026-06-01', to: undefined })
})

test('simulasi +5 poin sama dengan angka acuan gerbang 1 Amura', () => {
  assert.deepEqual(simulate({ avg_target_value: 218002, drop: 6690, resolved: 8561 }, 5), { customers: 428, value: 93304856 })
  assert.equal(fmtRpShort(6690 * 218002), 'Rp1,46 M')
  assert.equal(fmtRpShort(93304856), 'Rp93,3 jt')
})

test('baris di bawah 30 customer tidak dinilai', () => {
  assert.equal(ratedPct({ masuk: 29, naik: 10, drop: 19, jalan: 0, pct: 34.5 }), null)
  assert.equal(ratedPct({ masuk: 30, naik: 10, drop: 20, jalan: 0, pct: 33.3 }), 33.3)
  assert.equal(fmtPct(null), '–')
  assert.equal(fmtPct(21.9), '21,9%')
})
