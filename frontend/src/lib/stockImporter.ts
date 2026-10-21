// Stock .xlsx importer — migrasi dari Sinetrack (sinetrack-new/core/stock_importer.py).
//
// Membaca export stok gudang (.xlsx), me-resolve Product SKU ke SKU kanonik, dan menulis satu
// snapshot (stock_imports) + barisnya (stock_snapshots).
//
// Perbedaan dari Sinetrack (spec S1): SKU "yang dikenal" diambil dari sku_prices FT Lead (brand +
// sku), bukan tabel sku_master terpisah. Baris yang SKU-nya tidak dikenal brand itu diabaikan —
// persis perilaku Sinetrack untuk brand-lain/SKU-tak-dikenal.

import * as XLSX from 'xlsx'
import { readFile } from '@tauri-apps/plugin-fs'
import { getDB } from './db'

// Kolom wajib di file export gudang (nama persis seperti Sinetrack stock_importer.py).
export const STOCK_REQUIRED_COLUMNS = [
  'Product SKU', 'Warehouse', 'Available', 'On Order', 'Reserved', 'Total',
] as const

export interface StockImportResult {
  importedCount: number
  ignoredCount: number
  snapshotId: number
  snapshotDate: string
}

export interface ParsedStockRow {
  sku: string
  productName: string
  variationLabel: string | null
  variationValue: string | null
  warehouse: string
  available: number
  onOrder: number
  reserved: number
  total: number
}

function normName(w: string): string {
  return String(w ?? '').trim()
}

/** Baris .xlsx mentah -> ParsedStockRow, tanpa I/O. Diekspor untuk diuji tanpa file. */
export function rowsFromSheet(raw: Record<string, unknown>[], knownSkus: Set<string>, brand: string): {
  rows: ParsedStockRow[], ignored: number,
} {
  void brand
  // Both the exact code and its uppercase form resolve to the SAME canonical code, so an
  // Excel export that shouts "am-ts-20" still lands on the stored "AM-TS-20".
  const canonicalOf = new Map<string, string>()
  for (const code of knownSkus) canonicalOf.set(code, code)
  for (const code of knownSkus) canonicalOf.set(code.toUpperCase(), code)

  const rows: ParsedStockRow[] = []
  let ignored = 0
  for (const row of raw) {
    const rawSku = String(row['Product SKU'] ?? '').trim()
    if (!rawSku || rawSku === 'nan') { ignored++; continue }
    const canonical = canonicalOf.get(rawSku) ?? canonicalOf.get(rawSku.toUpperCase()) ?? null
    if (canonical === null) { ignored++; continue }
    rows.push({
      sku: canonical,
      productName: String(row['Product Name'] ?? '').trim() || canonical,
      variationLabel: String(row['Variation Label'] ?? '').trim() || null,
      variationValue: String(row['Variation Value'] ?? '').trim() || null,
      warehouse: normName(String(row['Warehouse'] ?? '')),
      available: toInt(row['Available']),
      onOrder: toInt(row['On Order']),
      reserved: toInt(row['Reserved']),
      total: toInt(row['Total']),
    })
  }
  return { rows, ignored }
}

function toInt(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.trunc(n) : 0
}

/** Validate that the required columns are present; throws a Bahasa Indonesia message otherwise. */
export function validateColumns(columns: string[]): void {
  const missing = STOCK_REQUIRED_COLUMNS.filter(c => !columns.includes(c))
  if (missing.length > 0) {
    throw new Error(`Kolom tidak ditemukan: ${missing.join(', ')}\nKolom tersedia: ${columns.join(', ')}`)
  }
}

/**
 * Import a stock .xlsx file for `brand`. `snapshotDate` is when the stock was counted
 * ('YYYY-MM-DD'), defaulting to today. Writes one stock_imports row and its stock_snapshots rows.
 */
export async function importStockFile(
  filePath: string, brand: string, snapshotDate?: string,
): Promise<StockImportResult> {
  const data = await readFile(filePath)
  const wb = XLSX.read(data, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json(ws, { raw: true, defval: null }) as Record<string, unknown>[]

  const columns = raw.length > 0 ? Object.keys(raw[0]) : []
  validateColumns(columns)

  const known = await getDB().select<{ sku: string }[]>(
    `SELECT DISTINCT sku FROM sku_prices WHERE brand = $1`, [brand]
  )
  const knownSkus = new Set<string>()
  for (const { sku } of known) { knownSkus.add(sku); knownSkus.add(sku.toUpperCase()) }

  const { rows, ignored } = rowsFromSheet(raw, knownSkus, brand)
  return persistSnapshot(brand, filePath.split(/[\\/]/).pop() ?? 'stock.xlsx', snapshotDate, rows, ignored)
}

/** Write the parsed rows as one snapshot. Separated so it can be tested with an in-memory DB. */
export async function persistSnapshot(
  brand: string, filename: string, snapshotDate: string | undefined,
  rows: ParsedStockRow[], ignored: number,
): Promise<StockImportResult> {
  const d = getDB()
  const date = snapshotDate ?? new Date().toISOString().slice(0, 10)

  await d.execute(
    `INSERT INTO stock_imports (brand, filename, snapshot_date, sku_count, ignored_count)
     VALUES ($1, $2, $3, $4, $5)`,
    [brand, filename, date, rows.length, ignored]
  )
  const [{ id }] = await d.select<{ id: number }[]>(
    `SELECT id FROM stock_imports WHERE brand = $1 ORDER BY id DESC LIMIT 1`, [brand]
  )

  for (const r of rows) {
    await d.execute(
      `INSERT INTO stock_snapshots
        (snapshot_id, brand, sku, product_name, variation_label, variation_value,
         warehouse, available, on_order, reserved, total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, brand, r.sku, r.productName, r.variationLabel, r.variationValue,
        r.warehouse, r.available, r.onOrder, r.reserved, r.total]
    )
  }

  return { importedCount: rows.length, ignoredCount: ignored, snapshotId: Number(id), snapshotDate: date }
}
