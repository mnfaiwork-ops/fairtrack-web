import { getDB } from './db'
import { deadAutoExcludeClause } from './deadCustomerQueries'
import { compileConditionsToSQL, LAST_CS_HANDLER, type SegmentCondition } from './segmentEngine'

// everpro_blasts.created_at_wib is stored as 'DD-MM-YYYY HH:MM:SS' (not ISO), so it must be
// reformatted before any date comparison or MAX() — otherwise both sort and comparisons are wrong.
const WIB_NORM = `datetime(substr(created_at_wib,7,4)||'-'||substr(created_at_wib,4,2)||'-'||substr(created_at_wib,1,2)||' '||substr(created_at_wib,12))`

export interface BlastListCustomer {
  id: number
  customer_name: string | null
  customer_phone: string | null
  brand: string | null
  last_order_at: string | null
  last_followup_at: string | null
  last_followup_channel: string | null
  rfm_segment: string | null
  total_orders: number
  total_spend: number
  last_everpro_status: string | null
  btyd_label: string | null
  btyd_pred_gmv: number | null
}

export type BlastSort = 'peluang' | 'last_order'

/** The form's conditions, all joined DAN, scoped to the active workspace's brand. */
export function blastListWhere(conditions: SegmentCondition[], brand: 'amura' | 'reglow'): { clause: string, params: unknown[] } {
  const { whereClause, params } = compileConditionsToSQL(conditions, 'AND')
  params.push(brand)
  return { clause: `(${whereClause}) AND c.brand=$${params.length}`, params }
}

/** One matching customer, as much as the live panel needs: the order, and the share calculation. */
export interface BlastListHit {
  id: number
  btyd_pred_gmv: number | null
}

// "Peluang beli lagi" order (BTYD): customers without a score (new since the last training) go
// after the scored ones, newest purchase first, which is also the whole order when nothing is scored yet.
//
// Ids only. With no filter the list is every customer of the brand (173k for Amura), and the full
// rows came to 56 MB over the Tauri bridge on every keystroke; this is 4 MB. Names, phones and the
// rest are fetched for the rows actually shown or exported (getBlastListDetails).
export function blastListIdsSql(clause: string, sortBy: BlastSort): string {
  const orderBy = sortBy === 'peluang' ? `b.rank IS NULL, b.rank ASC, c.last_order_at DESC` : `c.last_order_at DESC`
  return `SELECT c.id, b.pred_gmv_90d AS btyd_pred_gmv
     FROM customers c
     LEFT JOIN customer_btyd b ON b.customer_id = c.id AND b.brand = c.brand
     WHERE ${clause}
     ORDER BY ${orderBy}`
}

export async function buildBlastList(conditions: SegmentCondition[], brand: 'amura' | 'reglow', sortBy: BlastSort): Promise<BlastListHit[]> {
  const { clause, params } = blastListWhere(conditions, brand)
  const dead = await deadAutoExcludeClause(conditions, params)
  return getDB().select<BlastListHit[]>(blastListIdsSql(dead ? `${clause} AND ${dead}` : clause, sortBy), params)
}

// SQLite caps bound parameters per statement, so long id lists go in slices.
const ID_CHUNK = 500
function chunks<T>(list: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += ID_CHUNK) out.push(list.slice(i, i + ID_CHUNK))
  return out
}

export function blastListDetailSql(idCount: number): string {
  return `SELECT c.id, c.customer_name, c.customer_phone, c.brand,
       c.last_order_at, c.last_followup_at, c.last_followup_channel,
       c.rfm_segment, c.total_orders, c.total_spend,
       (SELECT blast_status FROM everpro_blasts WHERE customer_id=c.id ORDER BY ${WIB_NORM} DESC LIMIT 1) as last_everpro_status,
       b.label AS btyd_label, b.pred_gmv_90d AS btyd_pred_gmv
     FROM customers c
     LEFT JOIN customer_btyd b ON b.customer_id = c.id AND b.brand = c.brand
     WHERE c.id IN (${Array.from({ length: idCount }, (_, i) => `$${i + 1}`).join(',')})`
}

/** Full rows for `ids`, returned in the same order as `ids`. */
export async function getBlastListDetails(ids: number[]): Promise<BlastListCustomer[]> {
  const byId = new Map<number, BlastListCustomer>()
  for (const part of chunks(ids)) {
    const rows = await getDB().select<BlastListCustomer[]>(blastListDetailSql(part.length), part)
    for (const r of rows) byId.set(r.id, r)
  }
  return ids.map(id => byId.get(id)).filter((r): r is BlastListCustomer => r != null)
}

/**
 * CS Retention names for the dropdown: only CS who booked an order for this brand in the last
 * `days` days, busiest first. Every name ever seen is 82 across both brands, most of them people
 * who have left (measured 2026-10-06: 8 active for Amura in 90 days).
 */
export async function getActiveCsRetentionOptions(brand: 'amura' | 'reglow', days = 90): Promise<string[]> {
  const rows = await getDB().select<{ name: string }[]>(
    `SELECT cs_retention_name AS name FROM orders
     WHERE brand = $1 AND cs_retention_name IS NOT NULL AND TRIM(cs_retention_name) <> ''
       AND order_at >= date('now', '-' || $2 || ' days')
     GROUP BY cs_retention_name ORDER BY COUNT(*) DESC`,
    [brand, days]
  )
  return rows.map(r => r.name)
}

export async function getCsRetentionOptions(): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ name: string }[]>(
    `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL
     UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1`
  )
  return rows.map(r => r.name).filter(Boolean).sort()
}

export async function getCsNewOptions(): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ name: string }[]>(
    `SELECT DISTINCT cs_new_name as name FROM orders WHERE cs_new_name IS NOT NULL`
  )
  return rows.map(r => r.name).filter(Boolean).sort()
}

export interface BlastListBreakdown {
  cs_name: string
  count: number
}

// Each customer under whoever handled them last (LAST_CS_HANDLER), the same CS the CS Retention
// filter now matches on. Attributing to the selected CS instead hid the problem: a list for Asiah
// showed only Asiah while 180 of its customers were last handled by other CS (2026-10-12).
export async function getBlastListBreakdownByCs(customerIds: number[]): Promise<BlastListBreakdown[]> {
  if (customerIds.length === 0) return []
  // One query per slice of ids, merged here: a 50k-customer list in one IN (...) is past SQLite's
  // bound-parameter limit, and the query failed instead of returning a breakdown.
  const totals = new Map<string, number>()
  for (const part of chunks(customerIds)) {
    for (const r of await breakdownForIds(part)) {
      totals.set(r.cs_name, (totals.get(r.cs_name) ?? 0) + r.count)
    }
  }
  return [...totals].map(([cs_name, count]) => ({ cs_name, count })).sort((a, b) => b.count - a.count)
}

async function breakdownForIds(customerIds: number[]): Promise<BlastListBreakdown[]> {
  const params: unknown[] = []
  const idPlaceholders = customerIds.map(id => { params.push(id); return `$${params.length}` })
  return getDB().select<BlastListBreakdown[]>(
    `SELECT COALESCE(${LAST_CS_HANDLER}, 'Tanpa CS') as cs_name, COUNT(*) as count
     FROM customers c
     WHERE c.id IN (${idPlaceholders.join(',')})
     GROUP BY cs_name
     ORDER BY count DESC`,
    params
  )
}

export interface BlastListExportHistoryRow {
  id: number
  filename: string
  segment_name: string | null
  brand: string | null
  customer_count: number
  exported_at: string
}

export async function logBlastListExport(filename: string, customerCount: number, segmentName: string, brand: string | null): Promise<void> {
  await getDB().execute(
    'INSERT INTO blast_list_exports (filename, segment_name, brand, customer_count) VALUES ($1,$2,$3,$4)',
    [filename, segmentName, brand, customerCount]
  )
}

export async function getBlastListExportHistory(): Promise<BlastListExportHistoryRow[]> {
  return getDB().select<BlastListExportHistoryRow[]>(
    'SELECT id, filename, segment_name, brand, customer_count, exported_at FROM blast_list_exports ORDER BY exported_at DESC LIMIT 20'
  )
}
