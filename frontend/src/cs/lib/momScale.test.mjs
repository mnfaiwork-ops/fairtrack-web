import { test } from 'node:test'
import assert from 'node:assert/strict'
import { niceScale } from './momScale.ts'

const ticks = v => { const { max, step } = niceScale(v); return Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) }

test('bulan tanpa data: sumbu 0 dan 1, tanpa label kembar', () => {
  assert.deepEqual(ticks(0), [0, 1])
})

test('KPI 10%: tick bulat, tanpa 2,5 yang tercetak 3%', () => {
  assert.deepEqual(ticks(10), [0, 5, 10])
})

test('nilai kecil tidak memberi langkah pecahan', () => {
  assert.deepEqual(ticks(3), [0, 1, 2, 3])
  assert.deepEqual(ticks(0.4), [0, 1])
})

test('rupiah besar: paling banyak lima tick dan menutup nilai tertinggi', () => {
  for (const v of [7, 99, 1234, 367313513, 127326000]) {
    const t = ticks(v)
    assert.ok(t.length <= 5, `${v}: ${t}`)
    assert.ok(t.at(-1) >= v, `${v}: ${t}`)
    assert.equal(new Set(t.map(Math.round)).size, t.length, `${v}: ${t}`)
  }
})
