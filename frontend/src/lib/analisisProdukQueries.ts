import { getDB } from './db'

export interface ParsedProductItem {
  sku: string
  qty: number
}

export function parseProductSummary(productSummary: string): ParsedProductItem[] {
  return productSummary.split(',').map(item => {
    const trimmed = item.trim()
    const parts = trimmed.split(/\s+/)
    const qty = Number(parts[0]) || 1
    const sku = parts.slice(1).join(' ').trim()
    return { sku, qty }
  }).filter(p => p.sku)
}

interface ScopedOrder {
  order_at: string
  product_summary: string
  total: number | null
  customer_id: number | null
  rfm_segment: string | null
  cs_retention_name: string | null
  cs_new_name: string | null
}

/** Which team's orders a figure counts. */
export type TeamScope = 'retention' | 'new' | 'all'

/**
 * Which orders count as a sale.
 *
 * 'valid' — every order placed except cancelled/returned. This is what the warehouse dashboard
 * (SineTrack) reports, and the default here since 2026-09-14.
 * 'complete' — only orders whose fulfillment actually finished. What this page counted
 * exclusively until then.
 *
 * The gap between them is large and permanent, not a data lag: for amura's AM-TS-20 in September
 * 2026 the retention team's figures were 52 qty / 49 orders under 'valid' against 25 qty / 24
 * orders under 'complete' — the rest were sitting in shipping, paid, packed or problem. Reading a
 * 'complete' number against a SineTrack number is the mismatch this option exists to end.
 */
export type OrderStatusScope = 'valid' | 'complete'

export interface ProductFilters {
  brand?: string
  /** Defaults to 'retention' — see teamCondition for why 'all' is not the safe default. */
  team?: TeamScope
  /** Defaults to 'valid' — see OrderStatusScope. */
  status?: OrderStatusScope
  /** A retention CS name, from the roster the page's dropdown lists. */
  cs?: string
  /** Rolling window in days. Ignored when `from` is set. */
  periodDays?: number
  /** Cut-off window bounds as 'YYYY-MM-DD HH:MM:SS'; `from` inclusive, `to` exclusive. */
  from?: string
  to?: string
}

/**
 * Whose order this is, by who actually handled it — the same question orderScopeSql.RETENTION_SCOPE
 * answers for revenue, and the reason this page needs a team filter at all.
 *
 * Until 2026-09-10 this module had no team condition, so every tab silently summed both teams:
 * reglow's last 30 days read 1.932 orders / 9.132 qty / 620,3jt, of which only 866 / 4.207 /
 * 296,8jt were the retention team's. 'new' is written as the exact complement of 'retention' so the
 * two always partition 'all' — an order with neither CS name set (none today) must not vanish from
 * both halves.
 */
function teamCondition(team: TeamScope, alias = 'o'): string | null {
  if (team === 'retention') return `${alias}.cs_retention_name IS NOT NULL`
  if (team === 'new') return `${alias}.cs_retention_name IS NULL`
  return null
}

/**
 * COALESCE on both columns rather than a bare NOT IN: `NULL NOT IN (...)` is NULL, which drops the
 * row — and status_fulfillment is genuinely blank on some orders (24 amura rows in September 2026
 * carry status_order='pending' with an empty fulfillment). Same rule as orderScopeSql.VALID_ORDER_SCOPE.
 */
function statusCondition(status: OrderStatusScope, alias = 'o'): string {
  if (status === 'complete') return `${alias}.status_fulfillment = 'complete'`
  return `(COALESCE(${alias}.status_order, '') NOT IN ('cancelled','returned')
    AND COALESCE(${alias}.status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return'))`
}

async function getScopedOrders(f: ProductFilters): Promise<ScopedOrder[]> {
  const d = getDB()
  const team = f.team ?? 'retention'
  const conditions = [statusCondition(f.status ?? 'valid'), `o.product_summary IS NOT NULL`]
  const params: unknown[] = []

  const teamSql = teamCondition(team)
  if (teamSql) conditions.push(teamSql)

  if (f.brand) { params.push(f.brand); conditions.push(`o.brand = $${params.length}`) }

  if (f.from) {
    params.push(f.from); conditions.push(`o.order_at >= $${params.length}`)
    if (f.to) { params.push(f.to); conditions.push(`o.order_at < $${params.length}`) }
  } else if (f.periodDays) {
    params.push(f.periodDays)
    conditions.push(`o.order_at >= date('now', '-' || $${params.length} || ' days')`)
  }

  if (f.cs) {
    // The dropdown lists retention names, so a New-team order is matched through the pairing that
    // says which retention CS the New CS feeds. That is the "whose book" lookup, which is the right
    // question for *scoping to a person* and the wrong one for crediting revenue — which is why it
    // narrows an already team-scoped set here instead of relabelling orders across teams.
    params.push(f.cs)
    const ph = `$${params.length}`
    const byRetention = `o.cs_retention_name = ${ph}`
    const byPairing = `EXISTS (SELECT 1 FROM cs_new_mappings m
      WHERE m.cs_new_name = o.cs_new_name AND m.is_active = 1 AND m.cs_retention_name = ${ph})`
    conditions.push(team === 'retention' ? byRetention : team === 'new' ? byPairing : `(${byRetention} OR ${byPairing})`)
  }

  return d.select<ScopedOrder[]>(
    `SELECT o.order_at, o.product_summary, o.total, o.customer_id, c.rfm_segment,
      o.cs_retention_name, o.cs_new_name
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE ${conditions.join(' AND ')}`,
    params
  )
}

export interface ProductRow {
  sku: string
  total_qty: number
  total_revenue: number
  order_count: number
  pct_of_revenue: number
}

export async function getTopPerforming(f: ProductFilters): Promise<ProductRow[]> {
  const orders = await getScopedOrders(f)
  const bySku = new Map<string, { qty: number, revenue: number, orders: number }>()

  for (const o of orders) {
    const items = parseProductSummary(o.product_summary)
    const totalQty = items.reduce((s, i) => s + i.qty, 0)
    if (totalQty === 0) continue
    for (const item of items) {
      const revenueShare = (o.total ?? 0) * (item.qty / totalQty)
      const entry = bySku.get(item.sku) ?? { qty: 0, revenue: 0, orders: 0 }
      entry.qty += item.qty
      entry.revenue += revenueShare
      entry.orders += 1
      bySku.set(item.sku, entry)
    }
  }

  const totalRevenue = Array.from(bySku.values()).reduce((s, v) => s + v.revenue, 0)
  return Array.from(bySku.entries())
    .map(([sku, v]) => ({
      sku, total_qty: v.qty, total_revenue: v.revenue, order_count: v.orders,
      pct_of_revenue: totalRevenue > 0 ? Math.round((v.revenue / totalRevenue) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total_revenue - a.total_revenue)
}

export interface FastMovingRow {
  sku: string
  total_qty: number
  order_count: number
  avg_qty_per_order: number
}

export async function getFastMoving(f: ProductFilters): Promise<FastMovingRow[]> {
  const orders = await getScopedOrders(f)
  const bySku = new Map<string, { qty: number, orders: number }>()
  for (const o of orders) {
    for (const item of parseProductSummary(o.product_summary)) {
      const entry = bySku.get(item.sku) ?? { qty: 0, orders: 0 }
      entry.qty += item.qty
      entry.orders += 1
      bySku.set(item.sku, entry)
    }
  }
  return Array.from(bySku.entries())
    .map(([sku, v]) => ({ sku, total_qty: v.qty, order_count: v.orders, avg_qty_per_order: Math.round((v.qty / v.orders) * 10) / 10 }))
    .sort((a, b) => b.total_qty - a.total_qty)
}

export interface SlowMovingRow {
  sku: string
  qty_recent: number
  last_sold_at: string | null
  days_since_sold: number | null
}

export async function getSlowMoving(f: ProductFilters, thresholdDays = 30): Promise<SlowMovingRow[]> {
  // "Not sold in N days" is a fact about the whole history, so the period filter is deliberately
  // dropped here — only the team and CS scope carry over.
  const scope: ProductFilters = { brand: f.brand, team: f.team, cs: f.cs, status: f.status }
  const allOrders = await getScopedOrders(scope)
  const recentOrders = await getScopedOrders({ ...scope, periodDays: thresholdDays })

  const recentQty = new Map<string, number>()
  for (const o of recentOrders) {
    for (const item of parseProductSummary(o.product_summary)) {
      recentQty.set(item.sku, (recentQty.get(item.sku) ?? 0) + item.qty)
    }
  }

  const lastSold = new Map<string, string>()
  for (const o of allOrders) {
    for (const item of parseProductSummary(o.product_summary)) {
      const cur = lastSold.get(item.sku)
      if (!cur || o.order_at > cur) lastSold.set(item.sku, o.order_at)
    }
  }

  const allSkus = new Set(lastSold.keys())
  const now = Date.now()
  return Array.from(allSkus).map(sku => {
    const last = lastSold.get(sku) ?? null
    const days = last ? Math.floor((now - new Date(last).getTime()) / 86400000) : null
    return { sku, qty_recent: recentQty.get(sku) ?? 0, last_sold_at: last, days_since_sold: days }
  })
    .filter(r => (r.days_since_sold ?? 0) >= thresholdDays)
    .sort((a, b) => (b.days_since_sold ?? 0) - (a.days_since_sold ?? 0))
}

export type ProductSegmentMatrix = Record<string, Record<string, number>>

export async function getProductBySegment(f: ProductFilters): Promise<ProductSegmentMatrix> {
  const orders = await getScopedOrders(f)
  const matrix: ProductSegmentMatrix = {}
  for (const o of orders) {
    const segment = o.rfm_segment ?? 'unsegmented'
    for (const item of parseProductSummary(o.product_summary)) {
      matrix[item.sku] ??= {}
      matrix[item.sku][segment] = (matrix[item.sku][segment] ?? 0) + item.qty
    }
  }
  return matrix
}

export async function getProductByCs(f: ProductFilters): Promise<{ matrix: ProductSegmentMatrix, csNames: string[] }> {
  const orders = await getScopedOrders(f)
  const matrix: ProductSegmentMatrix = {}
  const csSet = new Set<string>()
  for (const o of orders) {
    // The CS who handled the order, not the one whose book the customer sits in: a New-team order
    // is columned under its own New CS. Resolving it through cs_new_mappings instead would file the
    // New team's acquisition sales under a retention CS, the mistake orderScopeSql.ts documents.
    const cs = o.cs_retention_name ?? o.cs_new_name ?? 'Tanpa CS'
    csSet.add(cs)
    for (const item of parseProductSummary(o.product_summary)) {
      matrix[item.sku] ??= {}
      matrix[item.sku][cs] = (matrix[item.sku][cs] ?? 0) + item.qty
    }
  }
  return { matrix, csNames: Array.from(csSet).sort() }
}

/** Batas minimal % repeat buyer agar produk dianggap sehat (healthy). */
export const HEALTHY_REPEAT_THRESHOLD = 25

export interface MinimalOrderForHealth {
  order_at: string
  product_summary: string
  customer_id: number | null
}

export interface ProductRepeatHealthRow {
  sku: string
  unique_buyers: number
  repeat_buyers: number
  same_sku_repeat_buyers: number
  repeat_rate: number
  same_sku_rate: number
  is_healthy: boolean
  avg_days_to_repeat: number | null
  avg_subsequent_orders: number
  top_next_sku: string | null
  top_next_sku_count: number
}

function daysBetweenDates(a: string, b: string): number {
  const t1 = Date.parse(`${a}T00:00:00Z`)
  const t2 = Date.parse(`${b}T00:00:00Z`)
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0
  return Math.max(0, Math.round((t2 - t1) / 86_400_000))
}

/**
 * Hitung kesehatan repeat purchase per SKU:
 * - Dari semua customer unik yang membeli SKU X pada `scopedOrders`, berapa % yang kembali
 *   melakukan order valid pada tanggal setelahnya (di `allBrandOrders`).
 * - Produk dianggap healthy bila `repeat_rate >= HEALTHY_REPEAT_THRESHOLD` (25%).
 */
export function computeProductRepeatHealth(
  scopedOrders: MinimalOrderForHealth[],
  allBrandOrders: MinimalOrderForHealth[],
  minBuyers = 5,
): ProductRepeatHealthRow[] {
  // 1. Untuk tiap SKU, catat tanggal pembelian paling awal per customer di periode filter.
  const skuBuyers = new Map<string, Map<number, string>>()
  for (const o of scopedOrders) {
    if (o.customer_id == null || !o.order_at) continue
    const day = o.order_at.slice(0, 10)
    const skus = new Set(parseProductSummary(o.product_summary).map(i => i.sku))
    for (const sku of skus) {
      let buyers = skuBuyers.get(sku)
      if (!buyers) {
        buyers = new Map()
        skuBuyers.set(sku, buyers)
      }
      const prev = buyers.get(o.customer_id)
      if (!prev || day < prev) buyers.set(o.customer_id, day)
    }
  }

  // 2. Indeks seluruh order valid per customer (diurutkan tanggal naik) untuk deteksi repeat order.
  const ordersByCustomer = new Map<number, { day: string, skus: Set<string> }[]>()
  for (const o of allBrandOrders) {
    if (o.customer_id == null || !o.order_at) continue
    const day = o.order_at.slice(0, 10)
    const skus = new Set(parseProductSummary(o.product_summary).map(i => i.sku))
    if (skus.size === 0) continue
    let list = ordersByCustomer.get(o.customer_id)
    if (!list) {
      list = []
      ordersByCustomer.set(o.customer_id, list)
    }
    list.push({ day, skus })
  }
  for (const list of ordersByCustomer.values()) {
    list.sort((a, b) => a.day.localeCompare(b.day))
  }

  // 3. Agregasi metrik kesehatan repeat untuk tiap SKU.
  const rows: ProductRepeatHealthRow[] = []
  for (const [sku, buyers] of skuBuyers.entries()) {
    const uniqueBuyers = buyers.size
    if (uniqueBuyers < minBuyers) continue

    let repeatBuyers = 0
    let sameSkuRepeatBuyers = 0
    let daysSum = 0
    let subsequentOrdersSum = 0
    const nextSkuCounts = new Map<string, number>()

    for (const [customerId, firstDay] of buyers.entries()) {
      const history = ordersByCustomer.get(customerId)
      if (!history) continue
      const subsequent = history.filter(h => h.day > firstDay)
      if (subsequent.length === 0) continue

      repeatBuyers += 1
      subsequentOrdersSum += subsequent.length
      daysSum += daysBetweenDates(firstDay, subsequent[0].day)

      if (subsequent.some(h => h.skus.has(sku))) {
        sameSkuRepeatBuyers += 1
      }
      for (const nextSku of subsequent[0].skus) {
        nextSkuCounts.set(nextSku, (nextSkuCounts.get(nextSku) ?? 0) + 1)
      }
    }

    let topNextSku: string | null = null
    let topNextSkuCount = 0
    for (const [ns, cnt] of nextSkuCounts.entries()) {
      if (cnt > topNextSkuCount) {
        topNextSku = ns
        topNextSkuCount = cnt
      }
    }

    const repeatRate = Math.round((repeatBuyers / uniqueBuyers) * 1000) / 10
    const sameSkuRate = Math.round((sameSkuRepeatBuyers / uniqueBuyers) * 1000) / 10
    rows.push({
      sku,
      unique_buyers: uniqueBuyers,
      repeat_buyers: repeatBuyers,
      same_sku_repeat_buyers: sameSkuRepeatBuyers,
      repeat_rate: repeatRate,
      same_sku_rate: sameSkuRate,
      is_healthy: repeatRate >= HEALTHY_REPEAT_THRESHOLD,
      avg_days_to_repeat: repeatBuyers > 0 ? Math.round((daysSum / repeatBuyers) * 10) / 10 : null,
      avg_subsequent_orders: repeatBuyers > 0 ? Math.round((subsequentOrdersSum / repeatBuyers) * 10) / 10 : 0,
      top_next_sku: topNextSku,
      top_next_sku_count: topNextSkuCount,
    })
  }

  return rows.sort((a, b) => b.repeat_rate - a.repeat_rate || b.unique_buyers - a.unique_buyers)
}

export async function getProductRepeatHealth(f: ProductFilters, minBuyers = 5): Promise<ProductRepeatHealthRow[]> {
  const d = getDB()
  const scopedOrders = await getScopedOrders(f)
  if (scopedOrders.length === 0) return []

  const conditions = [statusCondition(f.status ?? 'valid'), 'o.product_summary IS NOT NULL', 'o.customer_id IS NOT NULL']
  const params: unknown[] = []
  if (f.brand) {
    params.push(f.brand)
    conditions.push(`o.brand = $${params.length}`)
  }

  const allBrandOrders = await d.select<MinimalOrderForHealth[]>(
    `SELECT o.order_at, o.product_summary, o.customer_id
     FROM orders o
     WHERE ${conditions.join(' AND ')}`,
    params,
  )

  return computeProductRepeatHealth(scopedOrders, allBrandOrders, minBuyers)
}

export interface RepeatProbabilityRow {
  sku: string
  unique_buyers: number
  repeat_buyers: number
  repeat_rate: number
  avg_repeat_days: number | null
  top_next_skus: { sku: string, pct: number }[]
  ready_followup_count: number
}

export function computeRepeatProbability(orders: MinimalOrderForHealth[], nowMs = Date.now()): RepeatProbabilityRow[] {
  const byCustomer = new Map<number, { ts: number, skus: string[] }[]>()
  for (const o of orders) {
    if (o.customer_id == null) continue
    const ts = new Date(o.order_at).getTime()
    if (!Number.isFinite(ts)) continue
    const skus = [...new Set(parseProductSummary(o.product_summary).map(i => i.sku))]
    if (skus.length === 0) continue
    const list = byCustomer.get(o.customer_id) ?? []
    list.push({ ts, skus })
    byCustomer.set(o.customer_id, list)
  }

  const stats = new Map<string, {
    unique: number
    repeat: number
    daysSum: number
    daysCount: number
    readyFollowup: number
    nextSkus: Map<string, number>
  }>()

  for (const custOrders of byCustomer.values()) {
    custOrders.sort((a, b) => a.ts - b.ts)
    const seenSku = new Set<string>()
    for (let i = 0; i < custOrders.length; i++) {
      const cur = custOrders[i]
      const next = custOrders[i + 1] ?? null
      for (const sku of cur.skus) {
        if (seenSku.has(sku)) continue
        seenSku.add(sku)
        const s = stats.get(sku) ?? { unique: 0, repeat: 0, daysSum: 0, daysCount: 0, readyFollowup: 0, nextSkus: new Map() }
        s.unique += 1
        if (next) {
          s.repeat += 1
          const diffDays = Math.max(0, Math.round((next.ts - cur.ts) / 86_400_000))
          s.daysSum += diffDays
          s.daysCount += 1
          for (const nSku of next.skus) {
            s.nextSkus.set(nSku, (s.nextSkus.get(nSku) ?? 0) + 1)
          }
        } else {
          const daysAgo = (nowMs - cur.ts) / 86_400_000
          if (daysAgo >= 25 && daysAgo <= 45) {
            s.readyFollowup += 1
          }
        }
        stats.set(sku, s)
      }
    }
  }

  return Array.from(stats.entries())
    .map(([sku, s]) => {
      const topNext = Array.from(s.nextSkus.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([nextSku, cnt]) => ({
          sku: nextSku,
          pct: s.repeat > 0 ? Math.round((cnt / s.repeat) * 100) : 0,
        }))
      return {
        sku,
        unique_buyers: s.unique,
        repeat_buyers: s.repeat,
        repeat_rate: s.unique > 0 ? Math.round((s.repeat / s.unique) * 1000) / 10 : 0,
        avg_repeat_days: s.daysCount > 0 ? Math.round(s.daysSum / s.daysCount) : null,
        top_next_skus: topNext,
        ready_followup_count: s.readyFollowup,
      }
    })
    .sort((a, b) => b.repeat_rate - a.repeat_rate || b.unique_buyers - a.unique_buyers)
}

export async function getRepeatProbability(f: ProductFilters): Promise<RepeatProbabilityRow[]> {
  const orders = await getScopedOrders(f)
  return computeRepeatProbability(orders)
}
