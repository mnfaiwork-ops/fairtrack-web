import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keteranganJatuhTempo, shortDate } from './followUpBulananExtra.tsx'

test('keterangan jatuh tempo dibanding hari ini', () => {
  assert.deepEqual(keteranganJatuhTempo('2027-01-14', null, '2027-01-10'), { text: '4 hari lagi', tone: 'muted' })
  assert.deepEqual(keteranganJatuhTempo('2027-01-10', null, '2027-01-10'), { text: 'Hari ini', tone: 'warning' })
  assert.deepEqual(keteranganJatuhTempo('2026-12-30', null, '2027-01-02'), { text: 'Lewat 3 hari', tone: 'danger' })
  assert.deepEqual(keteranganJatuhTempo('2027-01-14', '2027-01-08 10:00:00', '2027-01-20'), { text: 'Sudah beli 8 Jan', tone: 'success' })
})

test('tanggal pendek', () => {
  assert.equal(shortDate('2027-01-14'), '14 Jan')
})
