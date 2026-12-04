import { getDB } from './db'
import { everproWibSql, everproDisplaySql } from './everproDate'
import { EFFECTIVE_CATEGORY } from './roasEngine'

const wibNorm = everproWibSql
const wibDisplay = everproDisplaySql

export interface EverproBlastRow {
  id: number
  broadcast_name: string | null
  customer_name: string | null
  customer_phone: string | null
  blast_status: string | null
  created_at_wib: string | null
  cs: string | null
  rfm_segment: string | null
  last_order_at: string | null
  total_orders: number | null
  total_spend: number | null
}

export interface EverproFilters {
  dateFrom?: string
  dateTo?: string
  broadcastName?: string
  status?: string
  cs?: string
  // CS from the broadcast name prefix ("Nurul - First Customer 31/08/2026"), same signal the
  // Belum Closing tab uses: everpro_blasts has no CS column.
  csPrefix?: string
  brand?: 'amura' | 'reglow'
}

export async function getEverproBlasts(filters: EverproFilters = {}): Promise<EverproBlastRow[]> {
  const d = getDB()
  const conditions: string[] = []
  const params: unknown[] = []

  if (filters.dateFrom) { params.push(filters.dateFrom); conditions.push(`${wibNorm('b.created_at_wib')} >= $${params.length}`) }
  if (filters.dateTo) { params.push(filters.dateTo); conditions.push(`date(${wibNorm('b.created_at_wib')}) <= $${params.length}`) }
  if (filters.broadcastName) { params.push(`%${filters.broadcastName}%`); conditions.push(`b.broadcast_name LIKE $${params.length}`) }
  if (filters.status) { params.push(filters.status); conditions.push(`b.blast_status = $${params.length}`) }
  if (filters.brand) { params.push(filters.brand); conditions.push(`c.brand = $${params.length}`) }
  if (filters.csPrefix) { params.push(`${filters.csPrefix} - %`); conditions.push(`b.broadcast_name LIKE $${params.length}`) }
  if (filters.cs) {
    params.push(filters.cs, filters.cs)
    conditions.push(`EXISTS (
      SELECT 1 FROM orders o LEFT JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1
      WHERE o.customer_id=b.customer_id AND (o.cs_retention_name=$${params.length - 1} OR m.cs_retention_name=$${params.length})
    )`)
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  return d.select<EverproBlastRow[]>(
    `SELECT b.id, b.broadcast_name, c.customer_name, b.to_number as customer_phone, b.blast_status, ${wibDisplay('b.created_at_wib')} AS created_at_wib,
      COALESCE(
        (SELECT o.cs_retention_name FROM orders o WHERE o.customer_id=b.customer_id AND o.brand=c.brand AND o.cs_retention_name IS NOT NULL ORDER BY o.order_at DESC LIMIT 1),
        (SELECT m.cs_retention_name FROM orders o JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1
          WHERE o.customer_id=b.customer_id AND o.brand=c.brand ORDER BY o.order_at DESC LIMIT 1)
      ) as cs,
      c.rfm_segment, c.last_order_at, c.total_orders, c.total_spend
     FROM everpro_blasts b LEFT JOIN customers c ON c.id = b.customer_id
     ${whereClause}
     ORDER BY ${wibNorm('b.created_at_wib')} DESC NULLS LAST
     LIMIT 500`,
    params
  )
}

export interface EverproSummary {
  total: number
  terkirim: number
  gagal: number
  cocok: number
}

export async function getEverproSummary(filters: EverproFilters = {}): Promise<EverproSummary> {
  const d = getDB()
  const conditions: string[] = []
  const params: unknown[] = []
  if (filters.dateFrom) { params.push(filters.dateFrom); conditions.push(`${wibNorm('b.created_at_wib')} >= $${params.length}`) }
  if (filters.dateTo) { params.push(filters.dateTo); conditions.push(`date(${wibNorm('b.created_at_wib')}) <= $${params.length}`) }
  if (filters.broadcastName) { params.push(`%${filters.broadcastName}%`); conditions.push(`b.broadcast_name LIKE $${params.length}`) }
  if (filters.brand) { params.push(filters.brand); conditions.push(`c.brand = $${params.length}`) }
  if (filters.csPrefix) { params.push(`${filters.csPrefix} - %`); conditions.push(`b.broadcast_name LIKE $${params.length}`) }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const [row] = await d.select<{ total: number, terkirim: number, gagal: number, cocok: number }[]>(
    `SELECT COUNT(*) as total,
      COALESCE(SUM(CASE WHEN b.blast_status IN ('success','delivered','read') THEN 1 ELSE 0 END),0) as terkirim,
      COALESCE(SUM(CASE WHEN b.blast_status = 'failed' THEN 1 ELSE 0 END),0) as gagal,
      COALESCE(SUM(CASE WHEN b.customer_id IS NOT NULL THEN 1 ELSE 0 END),0) as cocok
     FROM everpro_blasts b LEFT JOIN customers c ON c.id = b.customer_id
     ${whereClause}`,
    params
  )
  return row ?? { total: 0, terkirim: 0, gagal: 0, cocok: 0 }
}

// ---- Kampanye ----
//
// One row per broadcast name, like Kirimdev Blast's campaign table. Kategori is the one the ROAS
// cost uses (manual tag in Pengaturan, otherwise marketing unless the name starts with "Survey").
export interface EverproCampaignRow {
  campaign: string | null
  cs_name: string | null
  category: string | null
  send_date: string | null
  total: number
  read: number
  delivered: number
  success: number
  failed: number
  matched: number
}

export async function getEverproCampaigns(filters: EverproFilters = {}): Promise<EverproCampaignRow[]> {
  const d = getDB()
  const conditions: string[] = []
  const params: unknown[] = []
  if (filters.dateFrom) { params.push(filters.dateFrom); conditions.push(`${wibNorm('eb.created_at_wib')} >= $${params.length}`) }
  if (filters.dateTo) { params.push(filters.dateTo); conditions.push(`date(${wibNorm('eb.created_at_wib')}) <= $${params.length}`) }
  if (filters.broadcastName) { params.push(`%${filters.broadcastName}%`); conditions.push(`eb.broadcast_name LIKE $${params.length}`) }
  if (filters.status) { params.push(filters.status); conditions.push(`eb.blast_status = $${params.length}`) }
  if (filters.brand) { params.push(filters.brand); conditions.push(`c.brand = $${params.length}`) }
  if (filters.csPrefix) { params.push(`${filters.csPrefix} - %`); conditions.push(`eb.broadcast_name LIKE $${params.length}`) }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  return d.select<EverproCampaignRow[]>(
    `SELECT eb.broadcast_name AS campaign,
       CASE WHEN INSTR(eb.broadcast_name, ' - ') > 0 THEN TRIM(SUBSTR(eb.broadcast_name, 1, INSTR(eb.broadcast_name, ' - ') - 1)) ELSE NULL END AS cs_name,
       MAX(${EFFECTIVE_CATEGORY}) AS category,
       MIN(date(${wibNorm('eb.created_at_wib')})) AS send_date,
       COUNT(*) AS total,
       SUM(CASE WHEN eb.blast_status = 'read' THEN 1 ELSE 0 END) AS read,
       SUM(CASE WHEN eb.blast_status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN eb.blast_status = 'success' THEN 1 ELSE 0 END) AS success,
       SUM(CASE WHEN eb.blast_status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN eb.customer_id IS NOT NULL THEN 1 ELSE 0 END) AS matched
     FROM everpro_blasts eb
     LEFT JOIN customers c ON c.id = eb.customer_id
     LEFT JOIN everpro_broadcast_categories bc ON bc.broadcast_name = eb.broadcast_name
     ${whereClause}
     GROUP BY eb.broadcast_name
     ORDER BY MAX(${wibNorm('eb.created_at_wib')}) DESC NULLS LAST`,
    params
  )
}

export interface CrossReferenceRow {
  customer_name: string | null
  customer_phone: string | null
  rfm_segment: string | null
  last_blast: string
  broadcast_name: string | null
  last_closing_at: string | null
  status: 'belum_pernah_beli' | 'belum_closing_lagi'
}

export interface BelumClosingFilters {
  brand?: 'amura' | 'reglow'
  // Broadcast names always start "<CS name> - <segment> <date>" (e.g. "Gita - Churn Customer
  // 21/07/2026") — there's no dedicated CS column on everpro_blasts, so this is the only signal
  // available to attribute a blast to a CS.
  csPrefix?: string
  dateFrom?: string
  dateTo?: string
  status?: 'belum_pernah_beli' | 'belum_closing_lagi'
}

export async function getBlastedNotClosing(filters: BelumClosingFilters = {}): Promise<CrossReferenceRow[]> {
  const d = getDB()
  const params: unknown[] = []

  // Blast-level conditions (status + the optional CS/date filters) are needed twice — once in
  // the SELECT-list subquery that resolves the last blast's broadcast_name, once to scope which
  // blasts count toward "last blast" in the main JOIN — each occurrence gets its own placeholder
  // with the value pushed again (not reused), and — since the subquery is written before the
  // JOIN in the SQL text — built in that same left-to-right order so the params array lines up
  // with $N by physical position, not just by number, regardless of how the driver resolves it.
  function blastConditions(alias: string): string {
    const conds = [`${alias}.blast_status IN ('success','delivered','read')`]
    if (filters.csPrefix) { params.push(`${filters.csPrefix} - %`); conds.push(`${alias}.broadcast_name LIKE $${params.length}`) }
    if (filters.dateFrom) { params.push(filters.dateFrom); conds.push(`${wibNorm(`${alias}.created_at_wib`)} >= $${params.length}`) }
    if (filters.dateTo) { params.push(filters.dateTo); conds.push(`date(${wibNorm(`${alias}.created_at_wib`)}) <= $${params.length}`) }
    return conds.join(' AND ')
  }

  const subqueryClause = blastConditions('b2')
  const joinClause = blastConditions('b')
  const brandClause = filters.brand ? (params.push(filters.brand), `WHERE c.brand=$${params.length}`) : ''
  const havingConds = [`(c.last_closing_at IS NULL OR c.last_closing_at < MAX(${wibNorm('b.created_at_wib')}))`]
  if (filters.status) { params.push(filters.status); havingConds.push(`status = $${params.length}`) }

  return d.select<CrossReferenceRow[]>(
    `SELECT c.customer_name, c.customer_phone, c.rfm_segment,
      MAX(${wibNorm('b.created_at_wib')}) as last_blast, c.last_closing_at,
      (SELECT b2.broadcast_name FROM everpro_blasts b2
        WHERE b2.customer_id=c.id AND ${subqueryClause}
        ORDER BY ${wibNorm('b2.created_at_wib')} DESC NULLS LAST LIMIT 1) as broadcast_name,
      CASE WHEN c.last_closing_at IS NULL THEN 'belum_pernah_beli' ELSE 'belum_closing_lagi' END as status
     FROM customers c
     JOIN everpro_blasts b ON b.customer_id = c.id AND ${joinClause}
     ${brandClause}
     GROUP BY c.id
     HAVING ${havingConds.join(' AND ')}
     ORDER BY last_blast IS NULL, last_blast DESC`,
    params
  )
}

// Distinct CS prefixes seen in broadcast names, for the Belum Closing CS filter dropdown.
export async function getBlastCsPrefixes(brand?: 'amura' | 'reglow'): Promise<string[]> {
  const d = getDB()
  const params: unknown[] = []
  const brandClause = brand ? (params.push(brand), `WHERE c.brand=$${params.length}`) : ''
  const rows = await d.select<{ prefix: string }[]>(
    `SELECT DISTINCT TRIM(SUBSTR(b.broadcast_name, 1, INSTR(b.broadcast_name, ' - ') - 1)) as prefix
     FROM everpro_blasts b LEFT JOIN customers c ON c.id = b.customer_id
     ${brandClause}${brandClause ? ' AND' : 'WHERE'} b.broadcast_name LIKE '% - %'
     ORDER BY prefix`,
    params
  )
  return rows.map(r => r.prefix).filter(Boolean)
}

// ---- Status Baca ----
//
// Everpro's export carries one final state per message: 'success' (sent, no receipt yet),
// 'delivered' (on the phone, not opened) and 'read'. This view breaks those down per CS and
// period, so a CS can see how many of their blasts were actually opened.
//
// CS comes from the broadcast name prefix ("<CS> - <segmen> <tanggal>"), same as Belum Closing:
// it answers who SENT the blast. Blasts whose name has no " - " are grouped as "(tanpa CS)".

export type ReadStatus = 'read' | 'delivered' | 'success' | 'failed'

export interface ReadStatusFilters {
  brand?: 'amura' | 'reglow'
  csPrefix?: string
  dateFrom?: string
  dateTo?: string
  status?: ReadStatus
}

const CS_PREFIX_EXPR = `CASE WHEN INSTR(b.broadcast_name, ' - ') > 0
  THEN TRIM(SUBSTR(b.broadcast_name, 1, INSTR(b.broadcast_name, ' - ') - 1)) ELSE '(tanpa CS)' END`

function readStatusWhere(filters: ReadStatusFilters, params: unknown[], withStatus: boolean): string {
  const conds: string[] = []
  if (filters.brand) { params.push(filters.brand); conds.push(`c.brand = $${params.length}`) }
  if (filters.csPrefix) { params.push(`${filters.csPrefix} - %`); conds.push(`b.broadcast_name LIKE $${params.length}`) }
  if (filters.dateFrom) { params.push(filters.dateFrom); conds.push(`${wibNorm('b.created_at_wib')} >= $${params.length}`) }
  if (filters.dateTo) { params.push(filters.dateTo); conds.push(`date(${wibNorm('b.created_at_wib')}) <= $${params.length}`) }
  if (withStatus && filters.status) { params.push(filters.status); conds.push(`b.blast_status = $${params.length}`) }
  return conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
}

export interface ReadStatusByCsRow {
  cs: string
  total: number
  read: number
  delivered: number
  sent: number
  failed: number
}

export async function getReadStatusByCs(filters: ReadStatusFilters = {}): Promise<ReadStatusByCsRow[]> {
  const d = getDB()
  const params: unknown[] = []
  const where = readStatusWhere(filters, params, false)
  return d.select<ReadStatusByCsRow[]>(
    `SELECT ${CS_PREFIX_EXPR} as cs,
      COUNT(*) as total,
      COALESCE(SUM(CASE WHEN b.blast_status = 'read' THEN 1 ELSE 0 END),0) as read,
      COALESCE(SUM(CASE WHEN b.blast_status = 'delivered' THEN 1 ELSE 0 END),0) as delivered,
      COALESCE(SUM(CASE WHEN b.blast_status = 'success' THEN 1 ELSE 0 END),0) as sent,
      COALESCE(SUM(CASE WHEN b.blast_status = 'failed' THEN 1 ELSE 0 END),0) as failed
     FROM everpro_blasts b LEFT JOIN customers c ON c.id = b.customer_id
     ${where}
     GROUP BY cs
     ORDER BY total DESC`,
    params
  )
}

export interface ReadStatusRow {
  id: number
  cs: string
  broadcast_name: string | null
  customer_name: string | null
  customer_phone: string | null
  blast_status: string | null
  created_at_wib: string | null
  rfm_segment: string | null
  last_order_at: string | null
}

export async function getReadStatusRows(filters: ReadStatusFilters = {}): Promise<ReadStatusRow[]> {
  const d = getDB()
  const params: unknown[] = []
  const where = readStatusWhere(filters, params, true)
  return d.select<ReadStatusRow[]>(
    `SELECT b.id, ${CS_PREFIX_EXPR} as cs, b.broadcast_name, c.customer_name, b.to_number as customer_phone,
      b.blast_status, ${wibDisplay('b.created_at_wib')} AS created_at_wib, c.rfm_segment, c.last_order_at
     FROM everpro_blasts b LEFT JOIN customers c ON c.id = b.customer_id
     ${where}
     ORDER BY ${wibNorm('b.created_at_wib')} DESC NULLS LAST`,
    params
  )
}
