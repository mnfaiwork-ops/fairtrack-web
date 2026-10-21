// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/cltvPresent.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  UPSIDE_ORDER, UPSIDE_PLAIN, upsideReason, weakestStep, qualityExtremes, survivalAt, concentrationBands,
  berpotensiSheet, polaBeliSheets, kualitasSheet, ringkasanSheets, LIMIT_CHOICES,
} from './cltvPresent.ts'

test('every Berpotensi list has plain wording, in the order the cards show', () => {
  assert.deepEqual(UPSIDE_ORDER, ['telat_repeat', 'kandidat_order_2', 'bernilai_melambat', 'bawah_kelompok'])
  for (const k of UPSIDE_ORDER) {
    const p = UPSIDE_PLAIN[k]
    assert.ok(p.title && p.who && p.saran && p.sortText, k)
  }
})

test('reason for a late repeat buyer: days past the usual gap', () => {
  assert.equal(upsideReason('telat_repeat', { days_since_last: 48, expected_gap_days: 30 }), 'Telat 18 hari · biasanya beli tiap 30 hari')
})

test('reason for a second-order candidate: first order age and value', () => {
  assert.equal(upsideReason('kandidat_order_2', { days_since_first: 35, first_order_value: 120000 }), 'Order pertama 35 hari lalu · Rp 120.000')
})

test('reason for a big buyer slowing down: multiple of their own gap', () => {
  assert.equal(upsideReason('bernilai_melambat', { days_since_last: 90, median_gap_days: 50 }), '1,8× jarak belinya · 90 hari, biasanya 50 hari')
})

test('reason for a customer below peers: percent below', () => {
  assert.equal(upsideReason('bawah_kelompok', { peer_gap_pct: -62.4 }), '62% di bawah pelanggan sejenis')
})

test('a reason with missing figures falls back to the list rule, never "NaN"', () => {
  for (const k of UPSIDE_ORDER) {
    const text = upsideReason(k, {})
    assert.ok(text.length > 0 && !text.includes('NaN') && !text.includes('null'), `${k}: ${text}`)
  }
})

test('the weakest step is the one with the lowest share going on, skipping empty steps', () => {
  const steps = [
    { step: 1, reached: 1000, converted: 300, median_gap_days: 40 },
    { step: 2, reached: 300, converted: 150, median_gap_days: 35 },
    { step: 3, reached: 0, converted: 0, median_gap_days: null },
  ]
  assert.equal(weakestStep(steps), 0) // 30% going on beats 50%
  assert.equal(weakestStep([]), null)
})

test('quality extremes ignore small groups and groups without a 12-month value', () => {
  const rows = [
    { grp: 'A', customers: 500, n12: 400, cltv_12m: 300000, small: false },
    { grp: 'B', customers: 400, n12: 300, cltv_12m: 120000, small: false },
    { grp: 'C', customers: 10, n12: 10, cltv_12m: 900000, small: true },
    { grp: 'D', customers: 200, n12: 0, cltv_12m: null, small: false },
  ]
  const e = qualityExtremes(rows)
  assert.equal(e.top.grp, 'A')
  assert.equal(e.bottom.grp, 'B')
  assert.equal(qualityExtremes([rows[2]]), null)
})

test('survivalAt reads the share still buying in a given month', () => {
  const s = { cohort: 200, months: [{ month: 1, active: 120 }, { month: 3, active: 50 }] }
  assert.equal(survivalAt(s, 3), 0.25)
  assert.equal(survivalAt(s, 6), null)
  assert.equal(survivalAt({ cohort: 0, months: [] }, 1), null)
})

test('concentration bands never go negative and add up to the top-50 share', () => {
  const b = concentrationBands({ top10: 0.45, top20: 0.6, top50: 0.8 })
  assert.deepEqual(b.map(x => Math.round(x * 100)), [45, 15, 20])
  assert.deepEqual(concentrationBands(null), [])
})

test('the Berpotensi sheet carries raw numbers and the reason, in list order', () => {
  const rows = [{ customer_name: 'A', customer_phone: '62811', cs_retention_name: 'Dwi', cltv_to_date: 500000, cltv_12m: 300000, days_since_last: 48, expected_gap_days: 30 }]
  const sheet = berpotensiSheet('telat_repeat', rows)
  assert.deepEqual(sheet[0], {
    Urutan: 1, Nama: 'A', 'No. Telp': '62811', CS: 'Dwi', 'Kenapa masuk daftar': 'Telat 18 hari · biasanya beli tiap 30 hari',
    'Total belanja': 500000, 'Belanja 12 bulan': 300000, 'Order terakhir (hari lalu)': 48, Daftar: 'Telat beli lagi',
  })
})

test('Pola Beli sheets: steps with their share and the months still buying', () => {
  const sheets = polaBeliSheets(
    [{ step: 1, reached: 1000, converted: 300, median_gap_days: 40.4 }],
    { cohort: 200, months: [{ month: 1, active: 120 }] },
  )
  assert.deepEqual(sheets.map(s => s.name), ['Langkah order', 'Masih beli per bulan'])
  assert.deepEqual(sheets[0].rows[0], { Langkah: 'Order 1 ke 2', Pelanggan: 1000, Lanjut: 300, 'Lanjut (%)': 30, 'Median jarak (hari)': 40 })
  assert.deepEqual(sheets[1].rows[0], { Bulan: 1, 'Masih beli': 120, 'Masih beli (%)': 60 })
})

test('the Kualitas sheet keeps every group, small ones flagged', () => {
  const rows = [{ grp: 'IG', customers: 20, n3: 20, cltv_3m: 100, n6: 20, cltv_6m: 200, n12: 10, cltv_12m: 300, repeat_3m: 0.25, aov: 150, small: true }]
  assert.deepEqual(kualitasSheet('Sumber lead pertama', rows)[0], {
    'Sumber lead pertama': 'IG', Pelanggan: 20, 'CLTV 3 bulan': 100, 'n 3 bulan': 20, 'CLTV 6 bulan': 200, 'n 6 bulan': 20,
    'CLTV 12 bulan': 300, 'n 12 bulan': 10, 'Beli lagi dalam 3 bulan (%)': 25, 'Nilai per beli': 150, 'Kelompok kecil': 'ya',
  })
})

test('Ringkasan sheets: per cohort month, status and concentration', () => {
  const sheets = ringkasanSheets(
    [{ month: '2025-01', customers: 100, cltv_3m: 1, cltv_6m: 2, cltv_12m: 3, freq_12m: 1.5, aov_12m: 2, repeat_3m: 0.3 }],
    [{ status: 'telat', n: 5 }],
    { top10: 0.4, top20: 0.6, top50: 0.9 },
  )
  assert.deepEqual(sheets.map(s => s.name), ['Per bulan order pertama', 'Status pelanggan', 'Sebaran belanja'])
  assert.equal(sheets[0].rows[0]['Beli lagi dalam 3 bulan (%)'], 30)
  assert.deepEqual(sheets[1].rows[0], { Status: 'Telat dari jarak biasanya', Pelanggan: 5 })
  assert.deepEqual(sheets[2].rows[0], { 'Pelanggan teratas': '10%', 'Porsi belanja (%)': 40 })
})

test('limit choices start with the whole list', () => {
  assert.equal(LIMIT_CHOICES[0].value, null)
})
