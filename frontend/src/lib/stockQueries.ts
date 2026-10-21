// Stock — migrasi dari Sinetrack (sinetrack-new/core/engine.py:1470-1643, ui/pages/stock.py).
//
// Halaman ini memantau ketersediaan stok per SKU per gudang dari snapshot .xlsx gudang, dan
// menghitung "hari tersisa" dari laju penjualan, lalu menandai SKU kritis/rendah.
//
// Dua keputusan yang membedakan dari Sinetrack (spec 2026-10-10-stock):
//   S2 — qty penjualan per SKU diambil dari orders.product_summary (di-parse parseProductSummary),
//        BUKAN tabel order_items. FT Lead tidak menyimpan order_items; product_summary sudah cukup
//        dan sudah dipakai Analisa Produk.
//   S3 — status penjualan Stock memakai definisi KETIGA yang berbeda dari revenue app:
//        status_order IN ('process','sent','completed') (parity Sinetrack Stock). Sengaja BUKAN
//        VALID_ORDER_SCOPE() — jangan disatukan.

import { getDB } from './db'
import { BUSINESS_DAY } from './orderScopeSql'
import { parseProductSummary } from './analisisProdukQueries'

export const STOCK_WAREHOUSES = ['Gudang FG', 'Gudang Surabaya', 'Gudang Medan', 'Gudang Makassar'] as const

export type StockFlag = 'critical' | 'low' | 'ok' | 'no_sales'

export const STOCK_FLAG_LABEL: Record<StockFlag, string> = {
  critical: 'Kritis',
  low: 'Rendah',
  ok: 'OK',
  no_sales: 'No Data',
}

// Definisi status penjualan khusus Stock (S3). Bukan VALID_ORDER_SCOPE() — parity Sinetrack Stock,
// yang membuang cancelled/returned tapi MEMASUKKAN 'process','sent','completed' saja.
export const STOCK_SALES_STATUS = `status_order IN ('process','sent','completed')`

export interface StockMetrics {
  avgDailySales: number
  daysRemaining: number | null
  flag: StockFlag
}

/**
 * Rata-rata penjualan harian, hari tersisa, dan flag — MURNI, tanpa I/O, bagian paling rawan
 * divide-by-zero.
 *
 * avgDailySales = totalQty / daysWithSales, hanya bila daysWithSales > 0. daysRemaining =
 * availableTotal / avgDailySales, hanya bila avgDailySales > 0; kalau tidak ada penjualan sama
 * sekali, hari tersisa tidak terdefinisi (null, bukan Infinity) dan flag = 'no_sales'.
 *
 * Batas flag meniru Sinetrack engine.py:1590-1597: <7 critical, 7..14 low, >14 ok. '<' bukan '<=',
 * jadi tepat 7 hari = low.
 */
export function computeStockMetrics(availableTotal: number, totalQty: number, daysWithSales: number): StockMetrics {
  const avgDailySales = daysWithSales > 0 ? totalQty / daysWithSales : 0
  const daysRemaining = avgDailySales > 0 ? availableTotal / avgDailySales : null
  let flag: StockFlag
  if (daysRemaining === null) flag = 'no_sales'
  else if (daysRemaining < 7) flag = 'critical'
  else if (daysRemaining <= 14) flag = 'low'
  else flag = 'ok'
  return { avgDailySales, daysRemaining, flag }
}

export interface OrderForSales {
  day: string
  productSummary: string
}

export interface SkuSales {
  qty: number
  dayCount: number
}

/**
 * Agregasi qty & jumlah hari-berbeda dengan penjualan, per SKU — MURNI. Sumbernya
 * orders.product_summary (S2), di-parse parseProductSummary seperti Analisa Produk.
 */
export function aggregateSalesBySku(orders: OrderForSales[]): Map<string, SkuSales> {
  const out = new Map<string, { qty: number, days: Set<string> }>()
  for (const o of orders) {
    if (!o.productSummary) continue
    for (const item of parseProductSummary(o.productSummary)) {
      const entry = out.get(item.sku) ?? { qty: 0, days: new Set<string>() }
      entry.qty += item.qty
      entry.days.add(o.day)
      out.set(item.sku, entry)
    }
  }
  const result = new Map<string, SkuSales>()
  for (const [sku, v] of out) result.set(sku, { qty: v.qty, dayCount: v.days.size })
  return result
}

export interface StockImportRow {
  id: number
  filename: string
  snapshotDate: string
  importedAt: string
  skuCount: number
  ignoredCount: number
}

export interface StockRow {
  sku: string
  productName: string
  byWarehouse: Record<string, number>
  availableTotal: number
  onOrderTotal: number
  snapshotDate: string
  totalQty: number
  daysWithSales: number
  avgDailySales: number
  daysRemaining: number | null
  flag: StockFlag
}

export interface StockHistoryPoint {
  snapshotDate: string
  warehouse: string
  available: number
  onOrder: number
  reserved: number
}

export async function getStockImports(brand: string): Promise<StockImportRow[]> {
  const rows = await getDB().select<{ id: number, filename: string, snapshot_date: string, imported_at: string, sku_count: number, ignored_count: number }[]>(
    `SELECT id, filename, snapshot_date, imported_at, sku_count, ignored_count
     FROM stock_imports WHERE brand = $1 ORDER BY imported_at DESC, id DESC`,
    [brand]
  )
  return rows.map(r => ({
    id: Number(r.id), filename: r.filename, snapshotDate: r.snapshot_date, importedAt: r.imported_at,
    skuCount: Number(r.sku_count ?? 0), ignoredCount: Number(r.ignored_count ?? 0),
  }))
}

interface SnapshotRawRow {
  sku: string
  product_name: string
  warehouse: string
  available: number
  on_order: number
  reserved: number
}

/** Rows of one snapshot, raw (SKU × warehouse). snapshotId = null -> the newest snapshot. */
async function loadSnapshot(brand: string, snapshotId: number | null): Promise<{ snapshotDate: string, rows: SnapshotRawRow[] }> {
  const d = getDB()
  let id = snapshotId
  let snapshotDate = ''
  if (id === null) {
    const head = await d.select<{ id: number, snapshot_date: string }[]>(
      `SELECT id, snapshot_date FROM stock_imports WHERE brand = $1 ORDER BY imported_at DESC, id DESC LIMIT 1`,
      [brand]
    )
    if (head.length === 0) return { snapshotDate: '', rows: [] }
    id = Number(head[0].id)
    snapshotDate = head[0].snapshot_date
  } else {
    const head = await d.select<{ snapshot_date: string }[]>(
      `SELECT snapshot_date FROM stock_imports WHERE id = $1`, [id]
    )
    snapshotDate = head[0]?.snapshot_date ?? ''
  }
  const rows = await d.select<SnapshotRawRow[]>(
    `SELECT sku, product_name, warehouse, available, on_order, reserved
     FROM stock_snapshots WHERE snapshot_id = $1 AND brand = $2`,
    [id, brand]
  )
  return { snapshotDate, rows }
}

/**
 * Penjualan per SKU dalam rentang [from, to] pada hari operasional 14:00 WIB, memakai definisi
 * status Stock (S3). Dipisah dari pivot stok supaya test bisa membangun fixture orders.
 */
async function salesBySku(brand: string, from: string, to: string): Promise<Map<string, SkuSales>> {
  const bd = BUSINESS_DAY()
  const rows = await getDB().select<{ day: string, product_summary: string }[]>(
    `SELECT ${bd} as day, product_summary FROM orders
     WHERE brand = $1 AND ${bd} >= $2 AND ${bd} <= $3 AND ${STOCK_SALES_STATUS}
       AND product_summary IS NOT NULL`,
    [brand, from, to]
  )
  return aggregateSalesBySku(rows.map(r => ({ day: r.day, productSummary: r.product_summary })))
}

export function pivotStock(snapshotDate: string, raw: SnapshotRawRow[], sales: Map<string, SkuSales>): StockRow[] {
  const bySku = new Map<string, { productName: string, byWarehouse: Record<string, number>, availableTotal: number, onOrderTotal: number }>()
  for (const r of raw) {
    const entry = bySku.get(r.sku) ?? { productName: r.product_name, byWarehouse: {}, availableTotal: 0, onOrderTotal: 0 }
    entry.byWarehouse[r.warehouse] = (entry.byWarehouse[r.warehouse] ?? 0) + Number(r.available)
    entry.availableTotal += Number(r.available)
    entry.onOrderTotal += Number(r.on_order)
    bySku.set(r.sku, entry)
  }

  const rows: StockRow[] = []
  for (const [sku, v] of bySku) {
    const s = sales.get(sku)
    const totalQty = s?.qty ?? 0
    const daysWithSales = s?.dayCount ?? 0
    const m = computeStockMetrics(v.availableTotal, totalQty, daysWithSales)
    rows.push({
      sku, productName: v.productName, byWarehouse: v.byWarehouse,
      availableTotal: v.availableTotal, onOrderTotal: v.onOrderTotal,
      snapshotDate, totalQty, daysWithSales, avgDailySales: m.avgDailySales,
      daysRemaining: m.daysRemaining, flag: m.flag,
    })
  }
  // Most critical first; no-sales rows sink to the bottom (like Sinetrack na_position='last').
  rows.sort((a, b) => {
    const da = a.daysRemaining ?? Number.POSITIVE_INFINITY
    const db = b.daysRemaining ?? Number.POSITIVE_INFINITY
    return da - db
  })
  return rows
}

/** Latest stock snapshot, raw per-SKU (no sales). */
export async function getLatestStock(brand: string): Promise<{ snapshotDate: string, rows: StockRow[] }> {
  const { snapshotDate, rows } = await loadSnapshot(brand, null)
  return { snapshotDate, rows: pivotStock(snapshotDate, rows, new Map()) }
}

/**
 * Stock for a snapshot joined with sales in [from, to] -> days remaining & flag. snapshotId null =
 * newest snapshot.
 */
export async function getStockWithDaysRemaining(
  brand: string, from: string, to: string, snapshotId: number | null = null,
): Promise<StockRow[]> {
  const { snapshotDate, rows } = await loadSnapshot(brand, snapshotId)
  if (rows.length === 0) return []
  const sales = await salesBySku(brand, from, to)
  return pivotStock(snapshotDate, rows, sales)
}

export async function getStockHistory(brand: string, sku: string): Promise<StockHistoryPoint[]> {
  const rows = await getDB().select<{ snapshot_date: string, warehouse: string, available: number, on_order: number, reserved: number }[]>(
    `SELECT si.snapshot_date, ss.warehouse, ss.available, ss.on_order, ss.reserved
     FROM stock_snapshots ss JOIN stock_imports si ON ss.snapshot_id = si.id
     WHERE ss.brand = $1 AND ss.sku = $2
     ORDER BY si.snapshot_date ASC`,
    [brand, sku]
  )
  return rows.map(r => ({
    snapshotDate: r.snapshot_date, warehouse: r.warehouse,
    available: Number(r.available), onOrder: Number(r.on_order), reserved: Number(r.reserved),
  }))
}

export async function deleteStockImport(id: number): Promise<void> {
  const d = getDB()
  await d.execute(`DELETE FROM stock_snapshots WHERE snapshot_id = $1`, [id])
  await d.execute(`DELETE FROM stock_imports WHERE id = $1`, [id])
}
