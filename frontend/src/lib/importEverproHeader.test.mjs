// Run: npx tsx --test src/lib/importEverproHeader.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { everproHeader, everproCell } from './importEverpro.ts'

test('header Inggris dipakai apa adanya', () => {
  assert.deepEqual(everproHeader(['broadcast', 'from', 'to', 'status', 'reason', 'msg', 'created_at_wib']),
    ['broadcast', 'from', 'to', 'status', 'reason', 'msg', 'created_at_wib'])
})

test('header Indonesia dipetakan ke nama baku, BOM dan huruf besar diabaikan', () => {
  assert.deepEqual(everproHeader(['\uFEFFPesan dikirim pada', 'Nomor pengirim', 'Nomor penerima', 'Status broadcast', 'Keterangan', 'Nama Broadcast']),
    ['created_at_wib', 'from', 'to', 'status', 'reason', 'broadcast'])
})

test('header tak dikenal ditolak, bukan diimpor kosong', () => {
  assert.throws(() => everproHeader(['Order ID', 'Customer', 'Total']), /tidak dikenali/)
})

test('teks NULL dari export dibaca kosong', () => {
  assert.equal(everproCell('NULL'), null)
  assert.equal(everproCell('  '), null)
  assert.equal(everproCell(' read '), 'read')
})
