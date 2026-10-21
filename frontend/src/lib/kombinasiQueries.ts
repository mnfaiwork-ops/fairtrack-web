// Analisis Kombinasi (rebuild Campaign Analyzer, spec 2026-10-10-analisis-kombinasi).
//
// Menemukan SKU yang sering dibeli bersama dari data order sendiri — TANPA file definisi bundle
// (beda total dari sistem lama Sinetrack, yang butuh import .xlsx bundle→SKU dan mencocokkan
// kombinasi persis).
//
// Pendekatan (C1): hitung tiap PASANGAN SKU yang muncul dalam satu order (market-basket analysis),
// dengan metrik Support / Confidence / Lift (C4). Kombo-persis sengaja tidak dipakai: terlalu
// terfragmentasi (merch memecahnya).
//
// Merch/gift (TAS, AMTB, Free-*, dst. — C2) dikecualikan dari anggota pasangan karena ikut hampir
// setiap order dan menggelembungkan pasangan produk inti. Merch tetap dihitung di revenue.

import { getDB } from './db'
import { BUSINESS_DAY, VALID_ORDER_SCOPE, RETENTION_SCOPE } from './orderScopeSql'
import { parseProductSummary } from './analisisProdukQueries'
import type { Brand } from './brandStore'

export type KombinasiTeam = 'retention' | 'all'

export interface KombinasiFilters {
  brand: Brand | string
  team?: KombinasiTeam       // default 'retention'
  days?: number              // undefined = all-time
  minSupport?: number        // default 20
}

export interface PairRow {
  a: string
  b: string
  support: number
  freqA: number
  freqB: number
  confidenceAB: number       // P(B | A)
  confidenceBA: number       // P(A | B)
  lift: number
}

export interface KombinasiResult {
  orderCount: number        // orders with >= 2 core SKUs (the pool pairs are drawn from)
  totalOrders: number       // all orders in scope (the N for lift denominators)
  skuCount: number          // distinct core SKUs seen
  pairs: PairRow[]
}

export interface PairTrendPoint { date: string, orderCount: number }

export interface PairDrilldown {
  a: string
  b: string
  freqA: number
  freqB: number
  support: number
  confidenceAB: number
  confidenceBA: number
  lift: number
  trend: PairTrendPoint[]
  related: PairRow[]        // other pairs involving a or b, by support desc
}

// Merch/free SKUs that would otherwise sit in almost every basket. Known-by-name list is a
// fallback for databases where sku_prices has no is_gift rows yet (C2).
const KNOWN_MERCH = new Set([
  'TAS', 'AMTB', 'AM-SCR', 'AM-CMN', 'AM-BMU', 'AM-PCH',
  'RG-SCR', 'RG-KPS', 'RG-PCH',
])

/** MURNI: is this SKU merch/gift (excluded from pairs)? `giftSet` = sku_prices is_gift SKUs. */
export function isMerchSku(sku: string, giftSet: Set<string>): boolean {
  if (giftSet.has(sku)) return true
  if (/^FREE-/i.test(sku)) return true
  return KNOWN_MERCH.has(sku.toUpperCase())
}

/**
 * MURNI: from one array of core-SKU lists (one per order) -> pair metrics. The heart of the
 * feature, and the part worth testing without a DB.
 *
 * For a pair (A,B): support = orders containing both; freqA/freqB = orders containing each;
 * confidenceAB = support/freqA; lift = support*N / (freqA*freqB) where N = orders.length.
 * Pairs below minSupport are dropped. Sorted by support desc.
 */
export function computePairs(orders: string[][], minSupport: number): KombinasiResult {
  const freq = new Map<string, number>()
  const pairSupport = new Map<string, number>()
  const skuSet = new Set<string>()

  for (const skusRaw of orders) {
    const skus = [...new Set(skusRaw)]     // a SKU counts once per order even on two lines
    if (skus.length === 0) continue
    for (const s of skus) { freq.set(s, (freq.get(s) ?? 0) + 1); skuSet.add(s) }
    if (skus.length < 2) continue
    for (let i = 0; i < skus.length; i++) {
      for (let j = i + 1; j < skus.length; j++) {
        const key = pairKey(skus[i], skus[j])
        pairSupport.set(key, (pairSupport.get(key) ?? 0) + 1)
      }
    }
  }

  const n = orders.length
  const pairs: PairRow[] = []
  for (const [key, support] of pairSupport) {
    if (support < minSupport) continue
    const [a, b] = splitKey(key)
    const fa = freq.get(a) ?? 0
    const fb = freq.get(b) ?? 0
    pairs.push({
      a, b, support, freqA: fa, freqB: fb,
      confidenceAB: fa > 0 ? support / fa : 0,
      confidenceBA: fb > 0 ? support / fb : 0,
      lift: fa > 0 && fb > 0 ? (support * n) / (fa * fb) : 0,
    })
  }
  pairs.sort((x, y) => y.support - x.support || x.a.localeCompare(y.a))

  return { orderCount: orders.filter(s => s.length >= 2).length, totalOrders: n, skuCount: skuSet.size, pairs }
}

// A pair key that is stable regardless of member order, with a separator that cannot occur in a
// SKU code (\u0001). splitKey reverses it.
function pairKey(a: string, b: string): string {
  return a <= b ? `${a}\u0001${b}` : `${b}\u0001${a}`
}
function splitKey(key: string): [string, string] {
  const i = key.indexOf('\u0001')
  return [key.slice(0, i), key.slice(i + 1)]
}

export async function getGiftSkus(brand: string): Promise<Set<string>> {
  const rows = await getDB().select<{ sku: string }[]>(
    `SELECT DISTINCT sku FROM sku_prices WHERE brand = $1 AND is_gift = 1`, [brand]
  )
  const set = new Set<string>()
  for (const { sku } of rows) { set.add(sku); set.add(sku.toUpperCase()) }
  return set
}

interface RawOrder { day: string, product_summary: string }

function whereClause(f: KombinasiFilters, bd: string): { sql: string, params: unknown[] } {
  const conds = [`brand = $1`, `product_summary IS NOT NULL`, VALID_ORDER_SCOPE()]
  const params: unknown[] = [f.brand]
  if ((f.team ?? 'retention') === 'retention') conds.push(RETENTION_SCOPE())
  if (f.days != null) {
    params.push(f.days)
    conds.push(`${bd} >= date('now', '-' || $${params.length} || ' days')`)
  }
  return { sql: conds.join(' AND '), params }
}

async function rawOrders(f: KombinasiFilters): Promise<RawOrder[]> {
  const bd = BUSINESS_DAY()
  const { sql, params } = whereClause(f, bd)
  return getDB().select<RawOrder[]>(
    `SELECT ${bd} as day, product_summary FROM orders WHERE ${sql}`, params
  )
}

/** Per order: the core (non-merch) SKU list. */
function coreSkus(o: RawOrder, giftSet: Set<string>): string[] {
  const skus: string[] = []
  for (const item of parseProductSummary(o.product_summary)) {
    const sku = item.sku.toUpperCase()
    if (isMerchSku(sku, giftSet)) continue
    skus.push(sku)
  }
  return skus
}

export async function getKombinasi(f: KombinasiFilters): Promise<KombinasiResult> {
  const minSupport = f.minSupport ?? 20
  const [rows, giftSet] = await Promise.all([rawOrders(f), getGiftSkus(String(f.brand))])
  // Semua order dalam scope diteruskan apa adanya (termasuk yang tak punya SKU inti): `N` untuk
  // penyebut lift dan KPI "Order dalam scope" harus mencerminkan SELURUH scope, bukan hanya order
  // yang kebetulan punya SKU inti. computePairs() sudah mengabaikan order kosong untuk freq/pair.
  const orders = rows.map(o => coreSkus(o, giftSet))
  return computePairs(orders, minSupport)
}

export async function getPairDrilldown(
  brand: string, a: string, b: string, f: KombinasiFilters,
): Promise<PairDrilldown> {
  const filters: KombinasiFilters = { ...f, brand }
  const [rows, giftSet] = await Promise.all([rawOrders(filters), getGiftSkus(brand)])

  const trendMap = new Map<string, number>()
  const relatedSupport = new Map<string, number>()
  const freq = new Map<string, number>()
  let support = 0
  let total = 0

  for (const o of rows) {
    const skus = [...new Set(coreSkus(o, giftSet))]
    if (skus.length === 0) continue
    total++
    for (const s of skus) freq.set(s, (freq.get(s) ?? 0) + 1)
    const hasA = skus.includes(a)
    const hasB = skus.includes(b)
    if (hasA && hasB) {
      support++
      trendMap.set(o.day, (trendMap.get(o.day) ?? 0) + 1)
    }
    // related pairs involving a or b
    if (skus.length >= 2) {
      for (let i = 0; i < skus.length; i++) {
        for (let j = i + 1; j < skus.length; j++) {
          if (skus[i] !== a && skus[i] !== b && skus[j] !== a && skus[j] !== b) continue
          const k = pairKey(skus[i], skus[j])
          relatedSupport.set(k, (relatedSupport.get(k) ?? 0) + 1)
        }
      }
    }
  }

  const fa = freq.get(a) ?? 0
  const fb = freq.get(b) ?? 0
  const trend: PairTrendPoint[] = [...trendMap.entries()]
    .map(([date, orderCount]) => ({ date, orderCount }))
    .sort((x, y) => x.date.localeCompare(y.date))

  const related: PairRow[] = []
  for (const [key, sup] of relatedSupport) {
    if (key === pairKey(a, b)) continue
    const [ra, rb] = splitKey(key)
    const rfa = freq.get(ra) ?? 0
    const rfb = freq.get(rb) ?? 0
    related.push({
      a: ra, b: rb, support: sup, freqA: rfa, freqB: rfb,
      confidenceAB: rfa > 0 ? sup / rfa : 0,
      confidenceBA: rfb > 0 ? sup / rfb : 0,
      lift: rfa > 0 && rfb > 0 ? (sup * total) / (rfa * rfb) : 0,
    })
  }
  related.sort((x, y) => y.support - x.support)

  return {
    a, b, freqA: fa, freqB: fb, support,
    confidenceAB: fa > 0 ? support / fa : 0,
    confidenceBA: fb > 0 ? support / fb : 0,
    lift: fa > 0 && fb > 0 ? (support * total) / (fa * fb) : 0,
    trend, related: related.slice(0, 15),
  }
}
