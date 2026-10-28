import { getDB } from './db'

export interface DuplicateRow {
  id: number
  detected_at: string
  order_at: string | null
  match_criteria: string
  match_score: number
  cs_new_name: string | null
  cs_retention_name: string | null
  brand: string | null
  is_dismissed: number
  dismiss_reason: string | null
  dismissed_at: string | null
  new_order_id: number
  new_order_no: string | null
  new_customer_name: string | null
  new_customer_phone: string | null
  new_customer_address: string | null
  product_summary: string | null
  total: number | null
  status_order: string | null
  matched_customer_id: number
  matched_customer_name: string | null
  matched_customer_phone: string | null
  matched_customer_address: string | null
  matched_first_order_at: string | null
  matched_first_order_no: string | null
}

export interface DuplicateFilters {
  // Filters the order's own date (o.order_at), not when the analysis ran (detected_at) — a
  // backlog scan detects everything the same day regardless of how old the underlying order is,
  // so detected_at is useless for "how recent is this case." order_at is the signal that matters.
  dateFrom?: string
  dateTo?: string
  csNew?: string
  csRetention?: string
  brand?: 'amura' | 'reglow'
  criteria?: string
  isDismissed?: boolean
  // Days between the matched customer's first-ever order and this duplicate order — buckets the
  // usual "how long did this slip through" question (quick repeat vs. long-lapsed return).
  purchaseGap?: '1-10' | '11-60' | '60+'
}

const PURCHASE_GAP_EXPR = `julianday(o.order_at) - julianday((
  SELECT o2.order_at FROM orders o2 WHERE o2.customer_id = dd.matched_customer_id ORDER BY o2.order_at ASC LIMIT 1
))`

export interface DuplicateDetectionsResult { rows: DuplicateRow[], total: number }
export const DUPLICATE_DETECTIONS_PAGE_SIZE = 50

export async function getDuplicateDetections(
  filters: DuplicateFilters = {}, page = 0, pageSize = DUPLICATE_DETECTIONS_PAGE_SIZE
): Promise<DuplicateDetectionsResult> {
  const d = getDB()
  const conditions: string[] = []
  const params: unknown[] = []

  if (filters.dateFrom) { params.push(filters.dateFrom); conditions.push(`o.order_at >= $${params.length}`) }
  if (filters.dateTo) { params.push(filters.dateTo); conditions.push(`date(o.order_at) <= $${params.length}`) }
  if (filters.csNew) { params.push(filters.csNew); conditions.push(`dd.cs_new_name = $${params.length}`) }
  if (filters.csRetention) { params.push(filters.csRetention); conditions.push(`dd.cs_retention_name = $${params.length}`) }
  if (filters.brand) { params.push(filters.brand); conditions.push(`dd.brand = $${params.length}`) }
  if (filters.criteria) { params.push(filters.criteria); conditions.push(`dd.match_criteria = $${params.length}`) }
  if (filters.isDismissed !== undefined) { params.push(filters.isDismissed ? 1 : 0); conditions.push(`dd.is_dismissed = $${params.length}`) }
  if (filters.purchaseGap === '1-10') conditions.push(`${PURCHASE_GAP_EXPR} BETWEEN 1 AND 10`)
  else if (filters.purchaseGap === '11-60') conditions.push(`${PURCHASE_GAP_EXPR} BETWEEN 11 AND 60`)
  else if (filters.purchaseGap === '60+') conditions.push(`${PURCHASE_GAP_EXPR} > 60`)

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const joinClause = `FROM duplicate_detections dd
     JOIN orders o ON o.id = dd.new_order_id
     LEFT JOIN customers c ON c.id = dd.matched_customer_id
     ${whereClause}`

  const [{ c: total }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c ${joinClause}`, params)

  const pageParams = [...params, pageSize, page * pageSize]
  const rows = await d.select<DuplicateRow[]>(
    `SELECT dd.id, dd.detected_at, o.order_at, dd.match_criteria, dd.match_score, dd.cs_new_name, dd.cs_retention_name, dd.brand,
      dd.is_dismissed, dd.dismiss_reason, dd.dismissed_at,
      dd.new_order_id, o.order_id as new_order_no, o.customer_name as new_customer_name, o.customer_phone as new_customer_phone, o.customer_address as new_customer_address,
      o.product_summary, o.total, o.status_order,
      dd.matched_customer_id, c.customer_name as matched_customer_name, c.customer_phone as matched_customer_phone, c.customer_address as matched_customer_address,
      (SELECT o2.order_at FROM orders o2 WHERE o2.customer_id = dd.matched_customer_id ORDER BY o2.order_at ASC LIMIT 1) as matched_first_order_at,
      (SELECT o2.order_id FROM orders o2 WHERE o2.customer_id = dd.matched_customer_id ORDER BY o2.order_at ASC LIMIT 1) as matched_first_order_no
     ${joinClause}
     ORDER BY o.order_at DESC, dd.id DESC
     LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
    pageParams
  )
  return { rows, total }
}

// "different_cs_new" (returning customer routed to a different CS New, e.g. a fresh ad click)
// is tracked for visibility but isn't itself a violation, so it's excluded from the active
// violation count/badge.
export async function getActiveCount(brand?: 'amura' | 'reglow'): Promise<number> {
  const d = getDB()
  const conditions = [`is_dismissed=0`, `match_criteria != 'different_cs_new'`]
  const params: unknown[] = []
  if (brand) { params.push(brand); conditions.push(`brand=$${params.length}`) }
  const [{ c }] = await d.select<{ c: number }[]>(
    `SELECT COUNT(*) as c FROM duplicate_detections WHERE ${conditions.join(' AND ')}`, params
  )
  return c
}

export async function confirmViolation(id: number, isInfoOnly = false): Promise<void> {
  const reason = isInfoOnly ? 'Dilihat (informasi, bukan pelanggaran)' : 'Dikonfirmasi sebagai pelanggaran'
  await getDB().execute(
    `UPDATE duplicate_detections SET is_dismissed=1, dismiss_reason=$2, dismissed_at=datetime('now','localtime') WHERE id=$1`,
    [id, reason]
  )
}

export async function dismissViolation(id: number, reason: string): Promise<void> {
  await getDB().execute(
    `UPDATE duplicate_detections SET is_dismissed=1, dismiss_reason=$1, dismissed_at=datetime('now','localtime') WHERE id=$2`,
    [reason, id]
  )
}
