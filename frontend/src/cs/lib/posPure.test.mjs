import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateAutoCodFee,
  resolveTierPrice,
  parseBundleTemplateRows,
  buildOrderRecapText,
} from './posPure.ts'

test('calculateAutoCodFee matches actual FT Lead orders (3.33% gross-up)', () => {
  // Sampel aktual dari DB fairtrack_web_verify (Ninja, JNE, JNT, Lion Parcel)
  assert.equal(calculateAutoCodFee(125400), 4319)
  assert.equal(calculateAutoCodFee(253000), 8715)
  assert.equal(calculateAutoCodFee(367346), 12654)
  assert.equal(calculateAutoCodFee(480500), 16551)
  assert.equal(calculateAutoCodFee(0), 0)
  assert.equal(calculateAutoCodFee(-100), 0)
})

test('resolveTierPrice picks active tier and falls back cleanly', () => {
  const prices = {
    end_user_price: 245000,
    level_1: 220000,
    level_2: null,
  }
  assert.equal(resolveTierPrice(prices, 'level_1'), 220000)
  assert.equal(resolveTierPrice(prices, 'level_2'), 245000)
  assert.equal(resolveTierPrice({ end_user_price: null, level_1: null }, 'level_1', 199000), 199000)
})

test('parseBundleTemplateRows supports 7 pricing tiers, SKU, and Campaign', () => {
  const res = parseBundleTemplateRows([
    {
      'Nama Bundle': 'CUANTIK Kilau Pagi',
      SKU: 'BND-RC-1',
      Campaign: 'Reglow Cuantik',
      'Display Price': 328800,
      'End User Price': 245000,
      'Level 1': 220000,
      'Level 2': 226000,
      'Level 3': 232000,
      'Level 4': 238000,
      'Level 5': 242000,
      'Nama Produk': 'Reglow Facial Wash',
      Qty: 1,
    },
    {
      'Nama Bundle': 'CUANTIK Kilau Pagi',
      SKU: 'BND-RC-1',
      Campaign: 'Reglow Cuantik',
      'Display Price': 328800,
      'End User Price': 245000,
      'Level 1': 220000,
      'Nama Produk': 'Reglow Serum',
      Qty: 1,
    },
  ])
  assert.equal(res.errors.length, 0)
  assert.equal(res.bundles.length, 1)
  assert.equal(res.bundles[0].sku, 'BND-RC-1')
  assert.equal(res.bundles[0].category, 'Reglow Cuantik')
  assert.equal(res.bundles[0].end_user_price, 245000)
  assert.equal(res.bundles[0].level_1, 220000)
  assert.equal(res.bundles[0].level_5, 242000)
  assert.equal(res.bundles[0].items.length, 2)
})

test('buildOrderRecapText uses Biaya COD label for COD payment', () => {
  const txt = buildOrderRecapText({
    brand: 'amura',
    paymentMethod: 'COD',
    items: [{ name: 'Amura New Gold Serum 20ml', qty: 2, lineTotal: 198000 }],
    diskon: 0,
    ongkir: 18000,
    diskonOngkir: 5000,
    biayaPenanganan: 7268,
    now: new Date('2026-12-03T01:30:00Z'),
  })
  assert.match(txt, /Metode Pembayaran: COD/)
  assert.match(txt, /Biaya COD: Rp\s?7\.268/)
})
