import { getDB, getConfig, setConfig } from './db'
import { api } from '../web/api'

export type DeadCustomerCategory =
  | 'produk_nggak_cocok'
  | 'purging_parah'
  | 'pindah_brand'
  | 'nggak_ada_respon'
  | 'pindah_marketplace'
  | 'lainnya'

export type DeadCustomerStatus =
  | 'belum_ditindak'
  | 'sedang_diselamatkan'
  | 'terselamatkan'
  | 'lost'

export const DEAD_CATEGORY_LABELS: Record<string, string> = {
  produk_nggak_cocok: 'Produk nggak cocok',
  purging_parah: 'Purging parah',
  pindah_brand: 'Pindah brand',
  nggak_ada_respon: 'Nggak ada respon',
  pindah_marketplace: 'Pindah marketplace',
  lainnya: 'Lainnya',
}

export const DEAD_STATUS_ORDER: DeadCustomerStatus[] = [
  'belum_ditindak',
  'sedang_diselamatkan',
  'terselamatkan',
  'lost',
]

export const DEAD_STATUS_META: Record<DeadCustomerStatus, { label: string, bg: string, color: string }> = {
  belum_ditindak: { label: 'Belum Ditindak', bg: 'rgba(234,179,8,0.14)', color: '#b45309' },
  sedang_diselamatkan: { label: 'Sedang Diselamatkan', bg: 'rgba(59,130,246,0.14)', color: '#1d4ed8' },
  terselamatkan: { label: 'Terselamatkan', bg: 'rgba(22,163,74,0.14)', color: '#15803d' },
  lost: { label: 'Lost', bg: 'rgba(220,38,38,0.13)', color: '#b91c1c' },
}

export interface LeadDeadCustomerRow {
  id: number
  customer_id: number
  customer_name: string
  customer_phone: string
  rfm_segment: string | null
  total_orders: number
  total_spend: number
  last_order_at: string | null
  category: string
  custom_reason: string | null
  note: string | null
  status: DeadCustomerStatus
  flagged_by: string | null
  flagged_at: string | null
  updated_at: string | null
  resolved_at: string | null
}

export interface LeadDeadCustomerSummary {
  total: number
  belum_ditindak: number
  sedang_diselamatkan: number
  terselamatkan: number
  lost: number
  at_risk_spend: number
  saved_spend: number
  by_category: { category: string, count: number, spend: number }[]
  by_cs: { cs: string, total: number, belum_ditindak: number, terselamatkan: number }[]
}

export interface LeadDeadCustomerFilters {
  search?: string
  status?: string
  category?: string
  cs?: string
  fromDate?: string
  toDate?: string
}

export interface DeadCustomerExcludeConfig {
  enabled: boolean
  categories: string[]
}

export async function getDeadCustomerExcludeConfig(): Promise<DeadCustomerExcludeConfig> {
  const enabled = (await getConfig('dead_customer_auto_exclude')) === '1'
  const categoriesRaw = await getConfig('dead_customer_exclude_categories')
  let categories: string[] = []
  if (categoriesRaw) {
    try { categories = JSON.parse(categoriesRaw) } catch { categories = [] }
  }
  return { enabled, categories }
}

export async function setDeadCustomerExcludeConfig(enabled: boolean, categories: string[]): Promise<void> {
  await setConfig('dead_customer_auto_exclude', enabled ? '1' : '0')
  await setConfig('dead_customer_exclude_categories', JSON.stringify(categories))
}

export async function getDistinctDeadCustomerCategories(): Promise<string[]> {
  const rows = await getDB().select<{ category: string }[]>(
    `SELECT DISTINCT category FROM dead_customers WHERE category IS NOT NULL AND category != '' ORDER BY category`
  )
  return rows.map(r => r.category).filter(Boolean)
}

// Appends params for its own placeholders (using the caller's running `params` array, same
// $N-numbering convention every query builder in this codebase uses) and returns the SQL
// fragment to AND into a WHERE clause — or null if the setting is off, so callers can skip it
// entirely. Assumes the query aliases its customers table as `c`, matching every existing caller.
export async function getDeadCustomerExcludeCondition(params: unknown[]): Promise<string | null> {
  const cfg = await getDeadCustomerExcludeConfig()
  if (!cfg.enabled) return null
  if (cfg.categories.length === 0) {
    return `NOT EXISTS (SELECT 1 FROM dead_customers dc WHERE dc.customer_id=c.id)`
  }
  const placeholders = cfg.categories.map((_, i) => `$${params.length + i + 1}`).join(',')
  params.push(...cfg.categories)
  return `NOT EXISTS (SELECT 1 FROM dead_customers dc WHERE dc.customer_id=c.id AND dc.category IN (${placeholders}))`
}

/**
 * The global auto-exclude from Pengaturan, unless the user already chose a dead-customer condition
 * themselves (then layering the setting on top could zero out the customers they asked for).
 * Shared by Segmentasi and Blast List Builder so both screens apply the same rule.
 */
export async function deadAutoExcludeClause(conditions: { field: string }[], params: unknown[]): Promise<string | null> {
  if (conditions.some(c => c.field === 'dead_customer_status')) return null
  return getDeadCustomerExcludeCondition(params)
}

function buildLeadDeadWhere(brand: string, filters: LeadDeadCustomerFilters, params: unknown[]): string {
  const clauses: string[] = ['c.brand = $1']
  params.push(brand)

  const q = filters.search?.trim()
  if (q) {
    const like = `%${q}%`
    const p1 = `$${params.length + 1}`
    const p2 = `$${params.length + 2}`
    const p3 = `$${params.length + 3}`
    const p4 = `$${params.length + 4}`
    params.push(like, like, like, like)
    clauses.push(`(c.customer_name LIKE ${p1} OR c.customer_phone LIKE ${p2} OR COALESCE(dc.custom_reason,'') LIKE ${p3} OR COALESCE(dc.note,'') LIKE ${p4})`)
  }
  if (filters.status) {
    params.push(filters.status)
    clauses.push(`dc.status = $${params.length}`)
  }
  if (filters.category) {
    params.push(filters.category)
    clauses.push(`dc.category = $${params.length}`)
  }
  if (filters.cs) {
    params.push(filters.cs)
    clauses.push(`COALESCE(NULLIF(trim(dc.flagged_by), ''), 'Tanpa CS') = $${params.length}`)
  }
  if (filters.fromDate) {
    params.push(filters.fromDate)
    clauses.push(`substr(dc.flagged_at, 1, 10) >= $${params.length}`)
  }
  if (filters.toDate) {
    params.push(filters.toDate)
    clauses.push(`substr(dc.flagged_at, 1, 10) <= $${params.length}`)
  }

  return clauses.join(' AND ')
}

export async function getLeadDeadCustomerSummary(brand: string): Promise<LeadDeadCustomerSummary> {
  const db = getDB()
  const [aggRows, catRows, csRows] = await Promise.all([
    db.select<{
      total: number
      belum_ditindak: number
      sedang_diselamatkan: number
      terselamatkan: number
      lost: number
      at_risk_spend: number
      saved_spend: number
    }[]>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN dc.status = 'belum_ditindak' THEN 1 ELSE 0 END) AS belum_ditindak,
              SUM(CASE WHEN dc.status = 'sedang_diselamatkan' THEN 1 ELSE 0 END) AS sedang_diselamatkan,
              SUM(CASE WHEN dc.status = 'terselamatkan' THEN 1 ELSE 0 END) AS terselamatkan,
              SUM(CASE WHEN dc.status = 'lost' THEN 1 ELSE 0 END) AS lost,
              COALESCE(SUM(CASE WHEN dc.status != 'terselamatkan' THEN COALESCE(c.total_spend, 0) ELSE 0 END), 0) AS at_risk_spend,
              COALESCE(SUM(CASE WHEN dc.status = 'terselamatkan' THEN COALESCE(c.total_spend, 0) ELSE 0 END), 0) AS saved_spend
         FROM dead_customers dc
         JOIN customers c ON c.id = dc.customer_id
        WHERE c.brand = $1`,
      [brand]
    ),
    db.select<{ category: string, count: number, spend: number }[]>(
      `SELECT dc.category AS category,
              COUNT(*) AS count,
              COALESCE(SUM(COALESCE(c.total_spend, 0)), 0) AS spend
         FROM dead_customers dc
         JOIN customers c ON c.id = dc.customer_id
        WHERE c.brand = $1
        GROUP BY dc.category
        ORDER BY count DESC, dc.category ASC`,
      [brand]
    ),
    db.select<{ cs: string, total: number, belum_ditindak: number, terselamatkan: number }[]>(
      `SELECT COALESCE(NULLIF(trim(dc.flagged_by), ''), 'Tanpa CS') AS cs,
              COUNT(*) AS total,
              SUM(CASE WHEN dc.status = 'belum_ditindak' THEN 1 ELSE 0 END) AS belum_ditindak,
              SUM(CASE WHEN dc.status = 'terselamatkan' THEN 1 ELSE 0 END) AS terselamatkan
         FROM dead_customers dc
         JOIN customers c ON c.id = dc.customer_id
        WHERE c.brand = $1
        GROUP BY cs
        ORDER BY total DESC, cs ASC`,
      [brand]
    ),
  ])

  const a = aggRows[0]
  return {
    total: Number(a?.total ?? 0),
    belum_ditindak: Number(a?.belum_ditindak ?? 0),
    sedang_diselamatkan: Number(a?.sedang_diselamatkan ?? 0),
    terselamatkan: Number(a?.terselamatkan ?? 0),
    lost: Number(a?.lost ?? 0),
    at_risk_spend: Number(a?.at_risk_spend ?? 0),
    saved_spend: Number(a?.saved_spend ?? 0),
    by_category: catRows.map(r => ({
      category: r.category,
      count: Number(r.count),
      spend: Number(r.spend),
    })),
    by_cs: csRows.map(r => ({
      cs: r.cs,
      total: Number(r.total),
      belum_ditindak: Number(r.belum_ditindak),
      terselamatkan: Number(r.terselamatkan),
    })),
  }
}

const LEAD_DEAD_SELECT = `
  dc.id, dc.customer_id,
  COALESCE(c.customer_name, '(Tanpa Nama)') AS customer_name,
  COALESCE(c.customer_phone, '') AS customer_phone,
  c.rfm_segment,
  COALESCE(c.total_orders, 0) AS total_orders,
  COALESCE(c.total_spend, 0) AS total_spend,
  c.last_order_at,
  dc.category, dc.custom_reason, dc.note, dc.status, dc.flagged_by,
  dc.flagged_at, dc.updated_at, dc.resolved_at
`

export async function listLeadDeadCustomers(
  brand: string,
  filters: LeadDeadCustomerFilters,
  page = 0,
  pageSize = 50,
): Promise<{ total: number, rows: LeadDeadCustomerRow[] }> {
  const db = getDB()
  const countParams: unknown[] = []
  const where = buildLeadDeadWhere(brand, filters, countParams)
  const listParams = [...countParams, pageSize, page * pageSize]
  const pLim = `$${countParams.length + 1}`
  const pOff = `$${countParams.length + 2}`

  const [countRes, rows] = await Promise.all([
    db.select<{ n: number }[]>(
      `SELECT COUNT(*) AS n FROM dead_customers dc JOIN customers c ON c.id = dc.customer_id WHERE ${where}`,
      countParams
    ),
    db.select<LeadDeadCustomerRow[]>(
      `SELECT ${LEAD_DEAD_SELECT}
         FROM dead_customers dc
         JOIN customers c ON c.id = dc.customer_id
        WHERE ${where}
        ORDER BY dc.updated_at DESC, dc.id DESC
        LIMIT ${pLim} OFFSET ${pOff}`,
      listParams
    ),
  ])

  return {
    total: Number(countRes[0]?.n ?? 0),
    rows: rows.map(r => ({
      ...r,
      id: Number(r.id),
      customer_id: Number(r.customer_id),
      total_orders: Number(r.total_orders ?? 0),
      total_spend: Number(r.total_spend ?? 0),
    })),
  }
}

export async function exportLeadDeadCustomers(
  brand: string,
  filters: LeadDeadCustomerFilters,
): Promise<LeadDeadCustomerRow[]> {
  const db = getDB()
  const params: unknown[] = []
  const where = buildLeadDeadWhere(brand, filters, params)
  const rows = await db.select<LeadDeadCustomerRow[]>(
    `SELECT ${LEAD_DEAD_SELECT}
       FROM dead_customers dc
       JOIN customers c ON c.id = dc.customer_id
      WHERE ${where}
      ORDER BY dc.updated_at DESC, dc.id DESC
      LIMIT 100000`,
    params
  )
  return rows.map(r => ({
    ...r,
    id: Number(r.id),
    customer_id: Number(r.customer_id),
    total_orders: Number(r.total_orders ?? 0),
    total_spend: Number(r.total_spend ?? 0),
  }))
}

export async function leadUpdateDeadCustomerStatus(
  id: number,
  status: DeadCustomerStatus,
  note?: string | null,
): Promise<void> {
  const body: { status: DeadCustomerStatus, note?: string | null } = { status }
  if (note !== undefined) body.note = note
  await api.put(`/lead/dead-customers/${id}/status`, body)
}

export async function leadDeleteDeadCustomer(id: number): Promise<void> {
  await api.delete(`/lead/dead-customers/${id}`)
}
