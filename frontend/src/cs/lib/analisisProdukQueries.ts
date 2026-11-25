// Padanan analisisProdukQueries.ts FT CS. Hitungannya tetap di sini; hanya getCompletedOrders yang
// diganti /api/cs/products/orders, yang membatasi order ke milik akun yang login.
import { api, qs } from '../../web/api'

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

interface CompletedOrder {
  order_at: string
  product_summary: string
  total: number | null
  customer_id: number | null
  rfm_segment: string | null
}

function getCompletedOrders(brand?: string, periodDays?: number): Promise<CompletedOrder[]> {
  return api.get<{ rows: CompletedOrder[] }>(`/cs/products/orders${qs({ brand, period_days: periodDays })}`).then(r => r.rows)
}

export interface ProductRow {
  sku: string
  total_qty: number
  total_revenue: number
  order_count: number
  pct_of_revenue: number
}

export async function getTopPerforming(brand?: string, periodDays?: number): Promise<ProductRow[]> {
  const orders = await getCompletedOrders(brand, periodDays)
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

export async function getFastMoving(brand?: string, periodDays?: number): Promise<FastMovingRow[]> {
  const orders = await getCompletedOrders(brand, periodDays)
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

export async function getSlowMoving(brand?: string, thresholdDays = 30): Promise<SlowMovingRow[]> {
  const allOrders = await getCompletedOrders(brand)
  const recentOrders = await getCompletedOrders(brand, thresholdDays)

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

export async function getProductBySegment(brand?: string, periodDays?: number): Promise<ProductSegmentMatrix> {
  const orders = await getCompletedOrders(brand, periodDays)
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
