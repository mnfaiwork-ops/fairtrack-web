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
  return payload
}

// The price list and CS targets FairTrack CS needs to reach Finance-basis GMV/CLTV on its own. Read
// for the file's brand only: CS is a brand-agnostic shared login and must not receive the other
// brand's list. Extracted here so every To Do export (Segmentasi and Berpotensi) ships the same
// reference data without each caller remembering to.
export async function loadCsTodoReferenceData(brand: Brand | null): Promise<{ skuPrices: CsTodoSkuPrice[], csTargets: CsTodoTarget[] }> {
  if (!brand) return { skuPrices: [], csTargets: [] }
  const d = getDB()
  const skuPrices = await d.select<CsTodoSkuPrice[]>(
    `SELECT brand, sku, product_name, end_user_price, is_gift FROM sku_prices
     WHERE brand = $1 AND valid_from = '2000-01-01' ORDER BY is_gift, sku`, [brand]
  )
  const csTargets = await d.select<CsTodoTarget[]>(
    `SELECT brand, month, cs_name, amount FROM cs_targets WHERE brand = $1 ORDER BY month, cs_name`, [brand]
  )
  return { skuPrices, csTargets }
}
