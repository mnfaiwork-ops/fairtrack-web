// src/lib/roasCombinedMath.test.mjs — khusus web
// Run: cd frontend && npx tsx --test src/lib/roasCombinedMath.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { sumCost, pickLatestBlast, isAttributed, kirimdevDataWarning } from './roasCombinedMath.ts'

const RATES = { marketing: 650, utility: 350, otp: 438 }

test('sumCost menjumlah per kategori dan memisahkan yang tanpa kategori', () => {
  const r = sumCost([{ category: 'marketing', cnt: 10 }, { category: 'utility', cnt: 2 }, { category: null, cnt: 5 }], RATES)
  assert.deepEqual(r, { cost: 7200, billed: 12, uncategorized: 5 })
})

test('pickLatestBlast memilih blast terakhir dari dua channel', () => {
  assert.equal(pickLatestBlast('2026-12-01 10:00:00', '2026-12-03 09:00:00'), '2026-12-03 09:00:00')
  assert.equal(pickLatestBlast('2026-12-04 10:00:00', '2026-12-03 09:00:00'), '2026-12-04 10:00:00')
  assert.equal(pickLatestBlast(null, '2026-12-03 09:00:00'), '2026-12-03 09:00:00')
  assert.equal(pickLatestBlast('2026-12-03 09:00:00', null), '2026-12-03 09:00:00')
  assert.equal(pickLatestBlast(null, null), null)
})

test('isAttributed: 14 hari, di dalam periode', () => {
  assert.equal(isAttributed('2026-12-01 10:00:00', '2026-12-15 09:00:00', '2026-12-01', '2026-12-31', 14), true)
  assert.equal(isAttributed('2026-12-01 10:00:00', '2026-12-16 10:00:00', '2026-12-01', '2026-12-31', 14), false)
  assert.equal(isAttributed('2026-11-30 10:00:00', '2026-12-05 10:00:00', '2026-12-01', '2026-12-31', 14), false)
  assert.equal(isAttributed('2026-12-31 22:00:00', '2027-01-02 10:00:00', '2026-12-01', '2026-12-31', 14), false)
  assert.equal(isAttributed('2026-12-31 22:00:00', '2026-12-31 23:30:00', '2026-12-01', '2026-12-31', 14), true)
  assert.equal(isAttributed(null, '2026-12-05 10:00:00', '2026-12-01', '2026-12-31', 14), false)
})

test('order dengan blast Everpro dan Kirimdev dihitung sekali, ke blast terakhir', () => {
  const blasts = [
    { order: 'A', total: 100000, ev: '2026-12-02 08:00:00', kd: '2026-12-05 08:00:00', at: '2026-12-10 09:00:00' },
    { order: 'B', total: 50000, ev: '2026-12-03 08:00:00', kd: null, at: '2026-12-04 09:00:00' },
  ]
  const counted = blasts.filter(b => isAttributed(pickLatestBlast(b.ev, b.kd), b.at, '2026-12-01', '2026-12-31', 14))
  assert.equal(counted.length, 2)
  assert.equal(counted.reduce((s, b) => s + b.total, 0), 150000)
  assert.equal(pickLatestBlast(blasts[0].ev, blasts[0].kd), '2026-12-05 08:00:00')
})

test('kirimdevDataWarning: kosong, basi, dan toleransi satu hari', () => {
  assert.equal(kirimdevDataWarning(null, '2026-12-12'), 'none')
  assert.equal(kirimdevDataWarning('2026-12-12', '2026-12-12'), null)
  assert.equal(kirimdevDataWarning('2026-12-11', '2026-12-12'), null)
  assert.equal(kirimdevDataWarning('2026-12-10', '2026-12-12'), 'stale')
  assert.equal(kirimdevDataWarning('2026-12-31', '2027-01-01'), null)
})
