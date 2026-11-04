import Papa from 'papaparse'
import type { SegmentCondition } from './segmentEngine'
import type { CustomerRow } from './segmentasiQueries'
import { getDB } from './db'
import type { Brand } from './brandStore'

export type CsTodoPriority = 'rendah' | 'sedang' | 'tinggi'

export interface CsTodoCustomerSnapshot {
  customer_name: string | null
  customer_phone: string | null
  customer_address: string | null
  customer_district: string | null
  brand: string | null
  rfm_segment: string | null
  total_orders: number
  total_spend: number
  // Added in Lead 1.10.0 (CLTV release 2). Optional for older files; FairTrack CS drops fields it
  // does not know (todoImport.ts validates known fields only), so older CS builds are unaffected.
  cltv_12m?: number | null
  cltv_to_date?: number | null
  cltv_status?: string | null
}

// Reference data Lead ships alongside a To Do so FairTrack CS computes the same Finance-basis
// GMV/CLTV this app does, without the user copying price lists by hand (CLTV spec release 4).
// Additive on schema_version 1: an older CS build ignores unknown top-level fields.
export interface CsTodoSkuPrice {
  brand: string
  sku: string
  product_name: string | null
  end_user_price: number
  is_gift: number
}

export interface CsTodoTarget {
  brand: string
  month: string
  cs_name: string
  amount: number
}

// Kirimdev blasts (broadcasts and templates) Lead has synced, so FairTrack CS knows when the CP3
// (Day 30) broadcast actually reached each customer. The CS app has no Kirimdev access of its own;
// EverPro reaches it through its own CSV import. Added in Lead 1.19.0; older CS builds ignore it.
export interface CsTodoKirimdevBlast {
  id: string
  to_number: string
  campaign: string | null
  status: string
  /** WIB, 'YYYY-MM-DD HH:MM:SS', the same shape CS stores EverPro's created_at_wib in. */
  sent_at_wib: string
}

/** How far back the Kirimdev blasts in a To Do file reach. CP3 needs the last one per customer. */
export const KIRIMDEV_BLAST_DAYS = 60

/**
 * The Kirimdev CSV FairTrack CS imports on Import Data › Everpro & Kirimdev, one per brand. CS tells
 * it apart from an EverPro export by the header: EverPro starts `broadcast,from,to,...`, this one
 * `kirimdev_id,...`. CS 1.0.43+ reads it. Keep the column names; CS matches on them.
 */
export const KIRIMDEV_CS_CSV_FIELDS = ['kirimdev_id', 'brand', 'to_number', 'campaign', 'status', 'sent_at_wib'] as const

export function buildKirimdevCsCsv(brand: string, rows: CsTodoKirimdevBlast[]): string {
  return Papa.unparse({
    fields: [...KIRIMDEV_CS_CSV_FIELDS],
    data: rows.map(r => [r.id, brand, r.to_number, r.campaign ?? '', r.status, r.sent_at_wib]),
  }, { quotes: true, newline: '\n' }) + '\n'
}

export async function loadKirimdevBlastsForCs(brand: Brand): Promise<CsTodoKirimdevBlast[]> {
  return getDB().select<CsTodoKirimdevBlast[]>(KIRIMDEV_BLASTS_SQL, [brand, `-${KIRIMDEV_BLAST_DAYS} days`])
}

export interface CsTodoExportPayload {
  schema_version: 1
  export_id: string
  title: string
  description: string | null
  brand: string | null
  logic: 'AND' | 'OR'
  conditions: SegmentCondition[]
  priority: CsTodoPriority
  deadline: string
  created_at: string
  customers?: CsTodoCustomerSnapshot[]
  // FairTrack CS upserts these on import (todoImport.ts applyLeadReferenceData). Only sent when
  // non-empty, so a file from a brand with no prices yet stays exactly the old shape.
  sku_prices?: CsTodoSkuPrice[]
  cs_targets?: CsTodoTarget[]
  kirimdev_blasts?: CsTodoKirimdevBlast[]
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'segmen'
}

export function buildCsTodoExportFilename(title: string, createdAt: string, deadline: string): string {
  return `${slugify(title)}_${createdAt}_${deadline}.json`
}

export function buildCsTodoExportPayload(params: {
  exportId: string
  title: string
  brand: string | null
  logic: 'AND' | 'OR'
  conditions: SegmentCondition[]
  priority: CsTodoPriority
  deadline: string
  createdAt: string
  customers?: CustomerRow[]
  skuPrices?: CsTodoSkuPrice[]
  csTargets?: CsTodoTarget[]
  kirimdevBlasts?: CsTodoKirimdevBlast[]
}): CsTodoExportPayload {
  const payload: CsTodoExportPayload = {
    schema_version: 1,
    export_id: params.exportId,
    title: params.title,
    description: null,
    brand: params.brand,
    logic: params.logic,
    conditions: params.conditions,
    priority: params.priority,
    deadline: params.deadline,
    created_at: params.createdAt,
  }
  if (params.customers) {
    payload.customers = params.customers.map(c => ({
      customer_name: c.customer_name,
      customer_phone: c.customer_phone,
      customer_address: null,
      customer_district: c.customer_district,
      brand: c.brand,
      rfm_segment: c.rfm_segment,
      total_orders: c.total_orders,
      total_spend: c.total_spend,
      cltv_12m: c.cltv_12m ?? null,
      cltv_to_date: c.cltv_to_date ?? null,
      cltv_status: c.cltv_status ?? null,
    }))
  }
  if (params.skuPrices && params.skuPrices.length > 0) payload.sku_prices = params.skuPrices
  if (params.csTargets && params.csTargets.length > 0) payload.cs_targets = params.csTargets
  if (params.kirimdevBlasts && params.kirimdevBlasts.length > 0) payload.kirimdev_blasts = params.kirimdevBlasts
  return payload
}

// The price list and CS targets FairTrack CS needs to reach Finance-basis GMV/CLTV on its own. Read
// for the file's brand only: CS is a brand-agnostic shared login and must not receive the other
// brand's list. Extracted here so every To Do export (Segmentasi and Berpotensi) ships the same
// reference data without each caller remembering to.
export async function loadCsTodoReferenceData(brand: Brand | null): Promise<{ skuPrices: CsTodoSkuPrice[], csTargets: CsTodoTarget[], kirimdevBlasts: CsTodoKirimdevBlast[] }> {
  if (!brand) return { skuPrices: [], csTargets: [], kirimdevBlasts: [] }
  const d = getDB()
  const skuPrices = await d.select<CsTodoSkuPrice[]>(
    `SELECT brand, sku, product_name, end_user_price, is_gift FROM sku_prices
     WHERE brand = $1 AND valid_from = '2000-01-01' ORDER BY is_gift, sku COLLATE BINARY`, [brand]
  )
  const csTargets = await d.select<CsTodoTarget[]>(
    `SELECT brand, month, cs_name, amount FROM cs_targets WHERE brand = $1 ORDER BY month, cs_name`, [brand]
  )
  const kirimdevBlasts = await loadKirimdevBlastsForCs(brand)
  return { skuPrices, csTargets, kirimdevBlasts }
}

// Failed sends never reached the customer, so they do not count as the CP3 broadcast.
// created_at is UTC ISO from the Kirimdev API; +7 hours gives WIB.
export const KIRIMDEV_BLASTS_SQL = `SELECT id, to_number, campaign, status,
    datetime(created_at, '+7 hours') AS sent_at_wib
  FROM kirimdev_blasts
  WHERE brand = $1 AND status IN ('sent', 'delivered', 'read') AND to_number IS NOT NULL AND to_number != ''
    AND datetime(created_at) >= datetime('now', $2)
  ORDER BY created_at`
