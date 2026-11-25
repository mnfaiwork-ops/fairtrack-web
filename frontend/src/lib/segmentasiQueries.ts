import { getDB } from './db'
import { api } from '../web/api'
import { compileConditionsToSQL, type SegmentCondition } from './segmentEngine'
import { getDeadCustomerExcludeCondition, deadAutoExcludeClause } from './deadCustomerQueries'
import { segmentLtvSql, type SegmentLtvRaw } from './segmentLtv'
import { SEGMENT_CRITERIA } from './rfmSegment'

// Web (T11): desktop menghitung empat kolom CS di bawah dengan subquery berkorelasi per pelanggan.
// Di Postgres itu 3-7 detik untuk segmen 134 rb baris (Amura lost). Di sini order milik segmen
// dibaca sekali dan diringkas per pelanggan (subquery `cs`), lalu customers digabung lewat id.
// Nilai dan urutan baris sama persis dengan versi subquery (dicek md5 di verify, 15 kasus).
// Jangan dipecah jadi beberapa CTE yang saling di-join: estimasi baris segmen sering meleset
// (72 vs 5.363) dan planner lalu memilih nested loop atas CTE scan, 0,3 jadi 5 detik.
//
// Kolom yang dihasilkan:
// - cs_retention_name: CS di order terakhir. Order CS New tidak punya CS retention sendiri, jadi
//   yang tampil CS retention hasil mapping CS New itu, sama dengan filter cs_retention_name.
// - cs_retention_all: semua CS retention yang pernah memegang pelanggan, yang dicocokkan filter
//   cs_retention_name; kolom di atas hanya yang terakhir, jadi filter satu CS bisa menampilkan CS
//   lain di sana. Diurutkan COLLATE BINARY (gateway menulisnya COLLATE "C") supaya sama dengan
//   SQLite; collation bawaan Postgres en_US menaruh "Maudy Fitri" sebelum "M Maudy". Memakai
//   string_agg bawaan Postgres, bukan group_concat sqlite_compat: hasilnya sama (NULL dilewati,
//   NULL kalau kosong) tapi group_concat versi SQL makan sekitar 1 detik di segmen terbesar.
// - cs_new_name, last_order_team: dari order terakhir.
function segmentWithCsSql(where: string, extraCols = '', extraJoin = ''): string {
  return `SELECT c.id, c.customer_name, c.customer_phone, c.customer_district, c.brand,
      c.rfm_r, c.rfm_f, c.rfm_m, c.rfm_segment, c.total_orders, c.total_spend,
      c.last_order_at, c.last_followup_at, c.last_closing_at,
      COALESCE(NULLIF(cs.last_ret, ''),
        (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=cs.last_new AND m.is_active=1 LIMIT 1)) as cs_retention_name,
      cs.names as cs_retention_all,
      NULLIF(cs.last_new, '') as cs_new_name,
      CASE WHEN NULLIF(cs.last_ret, '') IS NOT NULL THEN 'repeat' WHEN NULLIF(cs.last_new, '') IS NOT NULL THEN 'new' END as last_order_team${extraCols ? `,\n      ${extraCols}` : ''}
     FROM (
       SELECT so.customer_id,
         MAX(CASE WHEN so.rn = 1 THEN so.cs_retention_name END) AS last_ret,
         MAX(CASE WHEN so.rn = 1 THEN so.cs_new_name END) AS last_new,
         string_agg(DISTINCT n.name COLLATE BINARY, ', ' ORDER BY n.name COLLATE BINARY) AS names
       FROM (
         SELECT seg.id AS customer_id, o.cs_retention_name, o.cs_new_name,
           ROW_NUMBER() OVER (PARTITION BY seg.id ORDER BY o.order_at DESC, o.id DESC) AS rn
         FROM (SELECT c.id FROM customers c WHERE ${where}) seg
         LEFT JOIN orders o ON o.customer_id = seg.id
       ) so
       LEFT JOIN cs_new_mappings m ON m.cs_new_name = so.cs_new_name AND m.is_active = 1
       CROSS JOIN LATERAL (VALUES (NULLIF(so.cs_retention_name, '')), (NULLIF(m.cs_retention_name, ''))) n(name)
       GROUP BY so.customer_id
     ) cs
     JOIN customers c ON c.id = cs.customer_id
     ${extraJoin}
     ORDER BY c.total_spend DESC, c.id`
}

// CLTV figures on every segment-builder row: the To Do file carries the first three (spec "FairTrack
// CS"), and Berpotensi sorts and shows the rest. LEFT JOIN: a customer without a customer_cltv row
// (refresh still running) keeps NULLs instead of dropping out. Alias `ccl`, not `cl`, so it can never
// be confused with the `cl` inside the CLTV conditions' EXISTS subqueries.
export const CLTV_CUSTOMER_COLS_SQL = `ccl.cltv_12m, ccl.cltv_to_date, ccl.status AS cltv_status,
      ccl.peer_gap, ccl.first_order_value, ccl.days_since_last,
      ccl.expected_gap_days, ccl.median_gap_days, ccl.peer_gap_pct,
      CAST(julianday(ccl.as_of) - julianday(ccl.first_order_at) AS INTEGER) AS days_since_first`
export const CLTV_CUSTOMER_JOIN_SQL = `LEFT JOIN customer_cltv ccl ON ccl.customer_id = c.id AND ccl.brand = c.brand`

export interface SegmentCount {
  segment: string
  count: number
  percentage: number
  avg_spend: number
  avg_orders: number
}

export interface CustomerRow {
  id: number
  customer_name: string | null
  customer_phone: string | null
  customer_district: string | null
  brand: string | null
  rfm_r: number | null
  rfm_f: number | null
  rfm_m: number | null
  rfm_segment: string | null
  total_orders: number
  total_spend: number
  last_order_at: string | null
  last_followup_at: string | null
  last_closing_at: string | null
  cs_retention_name: string | null
  cs_retention_all: string | null
  cs_new_name: string | null
  last_order_team: 'new' | 'repeat' | null
  // Set by executeSegmentBuilder only (CLTV_CUSTOMER_COLS_SQL).
  cltv_12m?: number | null
  cltv_to_date?: number | null
  cltv_status?: string | null
  peer_gap?: number | null
  first_order_value?: number | null
  days_since_last?: number | null
  // Berpotensi's "Kenapa masuk daftar" (cltvPresent.upsideReason).
  expected_gap_days?: number | null
  median_gap_days?: number | null
  peer_gap_pct?: number | null
  days_since_first?: number | null
}

export interface SavedSegment {
  id: number
  name: string
  description: string | null
  conditions_json: string
  brand: string | null
  created_at: string
  updated_at: string | null
}

export function getSegmentCriteriaLabel(segment: string): string {
  return (SEGMENT_CRITERIA as Record<string, string>)[segment] ?? ''
}

export async function getSegmentCounts(brand?: string): Promise<SegmentCount[]> {
  const d = getDB()
  const params: unknown[] = []
  const conditions: string[] = []
  if (brand) { params.push(brand); conditions.push(`c.brand=$${params.length}`) }
  const deadExclude = await getDeadCustomerExcludeCondition(params)
  if (deadExclude) conditions.push(deadExclude)
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = await d.select<{ rfm_segment: string | null, c: number, avg_spend: number, avg_orders: number }[]>(
    `SELECT c.rfm_segment as rfm_segment, COUNT(*) as c, COALESCE(AVG(c.total_spend),0) as avg_spend, COALESCE(AVG(c.total_orders),0) as avg_orders
     FROM customers c ${whereClause}
     GROUP BY c.rfm_segment`,
    params
  )
  const total = rows.reduce((sum, r) => sum + r.c, 0)
  return rows.map(r => ({
    segment: r.rfm_segment ?? 'unsegmented',
    count: r.c,
    percentage: total > 0 ? Math.round((r.c / total) * 1000) / 10 : 0,
    avg_spend: r.avg_spend,
    avg_orders: r.avg_orders,
  }))
}

// Customers, orders, revenue and the order-count spread per segment, for the LTV table.
// Same brand and dead-customer filter as getSegmentCounts, so the counts match the cards.
export async function getSegmentLtv(brand: string): Promise<SegmentLtvRaw[]> {
  const params: unknown[] = [brand]
  const conditions = ['c.brand=$1']
  const deadExclude = await getDeadCustomerExcludeCondition(params)
  if (deadExclude) conditions.push(deadExclude)
  return getDB().select<SegmentLtvRaw[]>(segmentLtvSql(conditions.join(' AND ')), params)
}

function csOwnedClause(params: unknown[], cs?: string): string {
  if (!cs) return ''
  params.push(cs, cs)
  return `AND EXISTS (
    SELECT 1 FROM orders o LEFT JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1
    WHERE o.customer_id=c.id AND (o.cs_retention_name=$${params.length - 1} OR m.cs_retention_name=$${params.length})
  )`
}

export async function getCustomersBySegment(segment: string, brand?: string, cs?: string): Promise<CustomerRow[]> {
  const d = getDB()
  const params: unknown[] = []
  const segmentClause = segment === 'unsegmented' ? 'c.rfm_segment IS NULL' : (params.push(segment), `c.rfm_segment = $${params.length}`)
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = `AND c.brand=$${params.length}` }
  const csClause = csOwnedClause(params, cs)
  const deadExclude = await getDeadCustomerExcludeCondition(params)
  const deadClause = deadExclude ? `AND ${deadExclude}` : ''

  return d.select<CustomerRow[]>(
    segmentWithCsSql(`${segmentClause} ${brandClause} ${csClause} ${deadClause}`),
    params
  )
}

// The WHERE both executeSegmentBuilder and countSegmentBuilder run, so a count shown next to a
// list is always that list's length: brand filter plus the global dead-customer exclusion.
async function segmentBuilderWhere(conditions: SegmentCondition[], logic: 'AND' | 'OR', brand?: string): Promise<{ clause: string, params: unknown[] }> {
  const { whereClause, params } = compileConditionsToSQL(conditions, logic)
  let clause = whereClause
  const finalParams = [...params]
  if (brand) {
    finalParams.push(brand)
    clause = `(${whereClause}) AND c.brand=$${finalParams.length}`
  }
  // Skipped when the user already picked a dead-customer condition (see deadAutoExcludeClause).
  const deadExclude = await deadAutoExcludeClause(conditions, finalParams)
  if (deadExclude) clause = `(${clause}) AND ${deadExclude}`
  return { clause, params: finalParams }
}

export async function executeSegmentBuilder(conditions: SegmentCondition[], logic: 'AND' | 'OR', brand?: string): Promise<CustomerRow[]> {
  const { clause, params } = await segmentBuilderWhere(conditions, logic, brand)
  return getDB().select<CustomerRow[]>(
    segmentWithCsSql(clause, CLTV_CUSTOMER_COLS_SQL, CLTV_CUSTOMER_JOIN_SQL),
    params
  )
}

export async function countSegmentBuilder(conditions: SegmentCondition[], logic: 'AND' | 'OR', brand?: string): Promise<number> {
  const { clause, params } = await segmentBuilderWhere(conditions, logic, brand)
  const [r] = await getDB().select<{ n: number }[]>(`SELECT COUNT(*) AS n FROM customers c WHERE ${clause}`, params)
  return r?.n ?? 0
}

export async function getSavedSegments(): Promise<SavedSegment[]> {
  // Web: `updated_at IS NULL` dulu karena NULL di DESC jatuh paling akhir di SQLite, paling awal di Postgres.
  return getDB().select<SavedSegment[]>('SELECT * FROM saved_segments ORDER BY updated_at IS NULL, updated_at DESC, created_at DESC')
}

export async function saveSegment(name: string, description: string, conditionsJson: string, brand: string | null): Promise<void> {
  await api.post('/lead/segments', { name, description: description || null, conditions_json: conditionsJson, brand })
}

export async function deleteSegment(id: number): Promise<void> {
  await api.delete(`/lead/segments/${id}`)
}

export async function loadSegment(id: number): Promise<SavedSegment | null> {
  const rows = await getDB().select<SavedSegment[]>('SELECT * FROM saved_segments WHERE id=$1', [id])
  return rows[0] ?? null
}

export async function touchSegment(id: number): Promise<void> {
  await api.post(`/lead/segments/${id}/touch`)
}

export async function getDistinctProvinces(): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ customer_district: string }[]>(
    "SELECT DISTINCT customer_district FROM customers WHERE customer_district IS NOT NULL AND customer_district != ''"
  )
  const set = new Set<string>()
  for (const r of rows) {
    const p = r.customer_district.split(',')[0]?.trim()
    if (p) set.add(p)
  }
  return Array.from(set).sort()
}

export async function getDistinctCities(): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ customer_district: string }[]>(
    "SELECT DISTINCT customer_district FROM customers WHERE customer_district IS NOT NULL AND customer_district != ''"
  )
  const set = new Set<string>()
  for (const r of rows) {
    const k = r.customer_district.split(',')[1]?.trim()
    if (k) set.add(k)
  }
  return Array.from(set).sort()
}

export async function getDistinctProducts(brand?: 'amura' | 'reglow'): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ product_summary: string }[]>(
    brand
      ? "SELECT DISTINCT product_summary FROM orders WHERE product_summary IS NOT NULL AND status_fulfillment='complete' AND brand=$1"
      : "SELECT DISTINCT product_summary FROM orders WHERE product_summary IS NOT NULL AND status_fulfillment='complete'",
    brand ? [brand] : []
  )
  const set = new Set<string>()
  for (const r of rows) {
    for (const item of r.product_summary.split(',')) {
      const sku = item.trim().split(/\s+/).slice(1).join(' ').trim()
      if (sku) set.add(sku)
    }
  }
  return Array.from(set).sort()
}

export async function getDistinctCsRetentionNames(brand?: 'amura' | 'reglow'): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ name: string }[]>(
    brand
      ? `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1
         UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1 AND (brand=$1 OR brand IS NULL)`
      : `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL
         UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE is_active=1`,
    brand ? [brand] : []
  )
  return rows.map(r => r.name).filter(Boolean).sort()
}

export { getDistinctDeadCustomerCategories } from './deadCustomerQueries'

export async function getDistinctCsNewNames(brand?: 'amura' | 'reglow'): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ name: string }[]>(
    brand
      ? `SELECT DISTINCT cs_new_name as name FROM orders WHERE cs_new_name IS NOT NULL AND brand=$1`
      : `SELECT DISTINCT cs_new_name as name FROM orders WHERE cs_new_name IS NOT NULL`,
    brand ? [brand] : []
  )
  return rows.map(r => r.name).filter(Boolean).sort()
}

export async function getDistinctPaymentMethods(brand?: 'amura' | 'reglow'): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ payment_method: string }[]>(
    brand
      ? "SELECT DISTINCT payment_method FROM orders WHERE payment_method IS NOT NULL AND payment_method != '' AND brand=$1"
      : "SELECT DISTINCT payment_method FROM orders WHERE payment_method IS NOT NULL AND payment_method != ''",
    brand ? [brand] : []
  )
  return rows.map(r => r.payment_method).sort()
}

// Third segment of the 'Provinsi,Kota,Kecamatan' triplet. Split in JS rather than SQL because the
// SQL form needs two nested guarded substr() peels (see segmentEngine.ts) — worth it inside a
// WHERE clause, needless noise for a one-off picker list. Rows with only two parts contribute
// nothing, which is why the length check is on the split result, not on the raw string.
export async function getDistinctKecamatan(): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ customer_district: string }[]>(
    "SELECT DISTINCT customer_district FROM customers WHERE customer_district IS NOT NULL AND customer_district != ''"
  )
  const set = new Set<string>()
  for (const r of rows) {
    const parts = r.customer_district.split(',')
    if (parts.length < 3) continue
    const kec = parts[2]?.trim()
    if (kec) set.add(kec)
  }
  return Array.from(set).sort()
}
