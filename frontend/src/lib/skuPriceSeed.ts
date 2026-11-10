// Starting price list, inserted once per brand when that brand has no sku_prices rows yet
// (cltvEngine.ensureSkuPriceSeed). Never overwrites edits made in Pengaturan > Harga SKU.
//
// Amura: End User Price from vault "17 Campaign/Amura/Amura - Price Leveling MASTER" (per
// 8 Sep 2026, rev 3) — the same map QBR Q3/analisa/winback_iklan_eup.py used. Gift SKUs priced 0.
// It prices every SKU on 99% of 2023 orders and >99.5% of 2024-2026 orders (measured 2026-10-05).
// Not yet priced (they fall back until Fai fills them in): AM-AFW-60, AM-ACNE, VCR, AM-ZIP, AMTKD,
// AMHPS1, AMDSP.
//
// Reglow: vault "18 Product Knowledge/Pricing Level/02 Price Leveling - Reglow (Update_ Aug).csv",
// END USER column, keyed by product NAME there. Only SKUs whose code matches the name and size
// unambiguously are seeded (spec A9). RG-TR, RG-SR, RG-PSY-30/60, RG-PDRN*, RG-SPB-150, RG-KPS,
// RG-SGS, RG-FW, RG-DC and RG-NC are left for Fai to confirm. RG-PG-20 (the most common SKU, the
// warehouse's "SR NEW" column) was confirmed by Fai on 2026-11-09 at Rp 90.000.
export interface SkuPriceSeedRow {
  brand: 'amura' | 'reglow'
  sku: string
  productName: string | null
  price: number
  isGift: boolean
}

const amura = (sku: string, price: number): SkuPriceSeedRow => ({ brand: 'amura', sku, productName: null, price, isGift: false })
const reglow = (sku: string, productName: string, price: number): SkuPriceSeedRow => ({ brand: 'reglow', sku, productName, price, isGift: false })
const gift = (brand: 'amura' | 'reglow', sku: string): SkuPriceSeedRow => ({ brand, sku, productName: null, price: 0, isGift: true })

export const SKU_PRICE_SEED: SkuPriceSeedRow[] = [
  amura('AM-NG-20', 99_000), amura('AM-DSP-10', 89_000), amura('AMTS', 89_000), amura('AM-TS-20', 99_000),
  amura('AM-SS50', 89_000), amura('AM-DC-10', 70_000), amura('AM-NC-10', 80_000), amura('AM-EGC-100', 66_000),
  amura('AM-HG-30', 100_000), amura('AM-RNP-30', 109_000), amura('AM-ESP-10', 80_000), amura('AM-SYTON-100', 60_000),
  amura('AM-SY-60', 50_000), amura('AM-RT-15', 99_000), amura('AM-VC-15', 99_000), amura('AM-GL-15', 99_000),
  amura('AM-BRT-20', 110_000), amura('AM-PA-20', 110_000), amura('AMBS', 109_000), amura('AMAMP', 146_000),
  amura('AMHMP', 146_000), amura('AMPDRNC', 89_000), amura('AMPDRNS', 189_000), amura('AMPDRNBDL', 229_000),
  gift('amura', 'TAS'), gift('amura', 'AMTB'), gift('amura', 'AM-SCR'), gift('amura', 'AM-CMN'),
  gift('amura', 'AM-BMU'), gift('amura', 'AM-PCH'),

  reglow('RG-RJ-20', 'New Rejuvenating Intensive Cream 20gr', 99_000),
  reglow('RG-SPC-90', 'New Skin Purifying & Cleansing Facial Wash 90ml', 85_000),
  reglow('RG-IW-20', 'New Reglow Intensive Whitening Night Cream 20gr', 95_000),
  reglow('RG-SL-30', 'Reglow Sunscreen Luxury Glow up Protection 30ml', 99_000),
  reglow('RG-CEH-100', 'Reglow Ceramides Expert Hydrating Toner 100ml', 99_000),
  reglow('RG-CB-30', 'Reglow 7x Ceramide Barrier Repair Moisturizer Gel 30gr', 110_000),
  reglow('RG-AH-100', 'Reglow Advance Hydration Facial Foam 100ml', 99_000),
  reglow('RG-DA-15', 'Reglow Double Action Spot Gel 15ml', 89_000),
  reglow('RG-SB-50', 'Reglow Skin Boosting Body Lotion 50ml', 45_000),
  reglow('RG-SB-180', 'Reglow Skin Boosting Body Lotion 180ml', 85_000),
  reglow('RG-SP-50', 'Reglow 5 Seconds Peeling Solution 50ml', 90_000),
  reglow('RG-TE-20', 'Reglow Triple Exfoliate Peeling Solution 20ml', 89_000),
  reglow('RG-TUS-30', 'Reglow Instant Tone-Up Sunscreen 30ml', 89_000),
  reglow('RG-GG-50', 'Reglow Glow & Glazed Wrapping Mask 50gr', 99_000),
  reglow('RG-UGSM', 'Reglow Ultimate Glow Sheetmask', 19_000),
  reglow('RG-LBS-4', 'Reglow E-Lash And E-Brow Daily Serum 4ml', 91_600),
  reglow('RG-RDC-20', 'Reglow Rice PDRN Brightening Day Cream', 99_000),
  reglow('RG-RNC-20', 'Reglow Rice PDRN Radiant Night Cream', 99_000),
  reglow('RG-RPC-80', 'Reglow Rice PDRN Pore Cleanser (Facial Wash)', 94_000),
  reglow('RG-RES-50', 'Reglow Rice PDRN Hydra Smooth Essences', 94_000),
  reglow('RG-RSR-20', 'Reglow Rice PDRN Boosting Serum', 189_000),
  reglow('RG-PG-20', 'New Reglow Perfect Glowing & Whitening Serum 20ml', 90_000),
  gift('reglow', 'TAS'), gift('reglow', 'RG-PCH'), gift('reglow', 'RG-TB'), gift('reglow', 'RG-SCR'),
]

/**
 * Prices confirmed after the starting list shipped. The starting list only reaches a brand with no
 * rows, so each batch here is inserted once per database behind its own flag, and only where the
 * SKU has no price yet: a price typed in Pengaturan (or, in CS, sent by Lead) is never replaced.
 */
export const SKU_PRICE_ADDITIONS: { flag: string, rows: SkuPriceSeedRow[] }[] = [
  { flag: 'sku_prices_added_2026_11_09', rows: SKU_PRICE_SEED.filter(r => r.brand === 'reglow' && r.sku === 'RG-PG-20') },
]
