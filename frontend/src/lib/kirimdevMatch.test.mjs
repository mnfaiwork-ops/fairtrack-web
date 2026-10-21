// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/kirimdevMatch.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeForMatch, templateShingles, templateMatchKey, matchTemplate } from './kirimdevMatch.ts'

// Shapes taken from the real Amura and Reglow templates synced on 2026-10-01.
const TEBUS = '*Tebus Produk Amura Cuma Rp1.000! 😱*\n\nHalo Bunda {{}}, apa kabar nih, Bun?\nAda promo tebus murah produk Amura hanya Rp1.000 saja lho, Bun!\n\nSpesial untuk Bunda:\n💌 Tebus produk Amura cuma Rp1.000 tiap beli paket pilihan.\n💌 Gratis merchandise eksklusif pilihan.'
const RESTOCK = '*Bunda, Waktunya Restock Paket🌸*\n\nSelamat pagi, Bunda 👋🏻\nSemoga Bunda dan keluarga selalu sehat ya. 🤗\n\nTia mau tanya, stok perawatan kulit Bunda di rumah masih aman atau sudah mulai menipis?\n\nKalau Bunda mau restock hari ini, penawaran awal bulan kemarin masih bisa Bunda pakai.'
const REGLOW = '*Dapat 7 Item Cuma Rp 383.000!*\n\nHalo Kak, gimana kabarnya Kak? Semoga selalu sehat dan kulitnya tetap terawat ya ✨\n\nPas banget nih, ada paket hemat isi 7 item: toner, serum, day cream, night cream, sheet mask.'

const tpl = (name, content) => ({ name, shingles: templateShingles(content) })

test('normalizeForMatch drops emoji, punctuation and case', () => {
  assert.equal(normalizeForMatch('*Halo, Bunda!* 😊\r\nApa kabar?'), 'halo bunda apa kabar')
  assert.equal(normalizeForMatch(null), '')
})

test('templateShingles never spans a placeholder and skips templates too short to tell apart', () => {
  assert.ok(!templateShingles(TEBUS).some(s => s.startsWith('halo bunda apa')))
  assert.deepEqual(templateShingles('Halo {{1}}, cek {{2}} ya'), [])
  assert.equal(templateMatchKey(''), null)
})

test('a filled-in placeholder still matches', () => {
  const sent = TEBUS.replace('{{}}', 'Sari Dewi')
  assert.equal(matchTemplate(sent, [tpl('tia_tebus_murah_sep', TEBUS)]), 'tia_tebus_murah_sep')
})

test('a name typed into a template that has no placeholder still matches', () => {
  const sent = REGLOW.replace('Halo Kak,', 'Halo Kak Kirana,')
  assert.equal(matchTemplate(sent, [tpl('sefti_first_cust_sept', REGLOW)]), 'sefti_first_cust_sept')
})

test('a template edited after sending still matches the messages sent before the edit', () => {
  const sent = RESTOCK + '\n\nWith love,\nTia Beauty Advisor Amura'
  const edited = RESTOCK + '\n\nWith love,\nAsiah Beauty Advisor Amura'
  assert.equal(matchTemplate(sent, [tpl('tia_first_customer_sep', edited)]), 'tia_first_customer_sep')
})

test('an ordinary CS chat, a shared courtesy phrase or an empty message matches nothing', () => {
  const templates = [tpl('gita_first_cust_sept', REGLOW), tpl('tia_tebus_murah_sep', TEBUS)]
  assert.equal(matchTemplate('Boleh Bunda aku bantu totalkan ya 😊', templates), null)
  assert.equal(matchTemplate('Halo Kak, semoga selalu sehat dan kulitnya tetap terawat ya. Mau aku bantu order toner?', templates), null)
  assert.equal(matchTemplate('', templates), null)
  assert.equal(matchTemplate(null, templates), null)
})

test('when two templates qualify, the one the message carries more of wins', () => {
  const variant = REGLOW.replace('isi 7 item: toner, serum, day cream, night cream, sheet mask', 'isi 5 item: toner dan serum saja')
  const templates = [tpl('variant', variant), tpl('original', REGLOW)]
  assert.equal(matchTemplate(REGLOW, templates), 'original')
})
