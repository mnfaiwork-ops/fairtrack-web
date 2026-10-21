import { getDB } from './db'

export type ReturnCategory = 'problem' | 'return_process' | 'returned'
// 'delivery_attempt' is fairtrack-cs's interim state, not a final outcome: CS is retrying the
// delivery, so the alert stays open. Lead's copy of this type was missing it, which meant every
// such row hit `RESOLUTION_META[r.resolution]` as undefined on the Return Alert page.
export type ReturnResolution = 'delivered' | 'returned_warehouse' | 'delivery_attempt'

export interface ReturnAlertRow {
  id: number
  order_id: number
  customer_id: number | null
  category: ReturnCategory
  reason_return: string | null
  note: string | null
  detected_at: string
  is_handled: number
  handling_note: string | null
  handled_at: string | null
  resolution: ReturnResolution | null
  customer_name: string | null
  customer_phone: string | null
  customer_address: string | null
  product_summary: string | null
  total: number | null
  awb: string | null
  courier: string | null
  courier_services: string | null
  order_at: string | null
  order_note: string | null
  brand: string | null
  cs_retention_name: string | null
}

export interface ReturnAlertFilters {
  category?: ReturnCategory
  isHandled?: boolean
  brand?: 'amura' | 'reglow'
  dateFrom?: string
  dateTo?: string
  cs?: string
  search?: string
}

function buildConditions(filters: ReturnAlertFilters): { conditions: string[], params: unknown[] } {
  const conditions: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.cs) {
    params.push(filters.cs)
    conditions.push(`COALESCE(o.cs_retention_name, (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=o.cs_new_name AND m.is_active=1))=$${params.length}`)
  }
  if (filters.category) { params.push(filters.category); conditions.push(`ra.category = $${params.length}`) }
  if (filters.isHandled !== undefined) { params.push(filters.isHandled ? 1 : 0); conditions.push(`ra.is_handled = $${params.length}`) }
  if (filters.brand) { params.push(filters.brand); conditions.push(`o.brand = $${params.length}`) }
  if (filters.dateFrom) { params.push(filters.dateFrom); conditions.push(`ra.detected_at >= $${params.length}`) }
  if (filters.dateTo) { params.push(filters.dateTo); conditions.push(`ra.detected_at <= $${params.length}`) }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`
    params.push(q, q, q)
    conditions.push(`(o.customer_name LIKE $${params.length - 2} OR o.customer_phone LIKE $${params.length - 1} OR o.customer_address LIKE $${params.length})`)
  }

  return { conditions, params }
}

/**
 * `ra.id DESC` is not decoration — it is what makes pagination correct.
 *
 * One warehouse import stamps an identical `detected_at` on every alert it raises, hundreds of
 * rows at a time, so `ORDER BY detected_at` alone leaves those rows in no defined order. With
 * LIMIT/OFFSET on top, SQLite is free to return a tied row on two pages and another on none.
 * fairtrack-cs has carried this tiebreaker since its own list was paginated; Lead's copy did not.
 *
 * For `problem` the primary key flips to the ORDER date, oldest first, for two reasons:
 *
 * - Urgency runs backwards here. `problem` is the one stage where a package can still be saved,
 *   and the window is roughly the first week — the oldest case is the one about to be lost, not
 *   the least interesting. Newest-first buried it on the last page.
 * - The age has to come from `orders.order_at`, never `detected_at`. `detected_at` records when
 *   somebody last ran an import, not when the package got into trouble: on the live db, 564 open
 *   `problem` alerts share 2026-08-04 purely because that is the day a backlog was imported.
 *   `returnReasonQueries.ts` documents the same trap for its month axis.
 *
 * Other categories keep newest-first: once a parcel is already on its way back, the fresh case is
 * the one still worth reading.
 */
function orderBySql(filters: ReturnAlertFilters): string {
  if (filters.category === 'problem') return `o.order_at IS NULL, o.order_at ASC, ra.id DESC`
  return `ra.detected_at DESC, ra.id DESC`
}

export const RETURN_ALERT_PAGE_SIZE = 50

export interface ReturnAlertSearchResult {
  rows: ReturnAlertRow[]
  total: number
}

// `pageSize` defaults to RETURN_ALERT_PAGE_SIZE but callers that genuinely need every row (e.g.
// Laporan's "Export .xlsx", which must export the full filtered set, not just the visible page)
// can pass a larger value — same escape hatch getScheduleList/getLaporanOnboarding already use.
export async function getReturnAlerts(filters: ReturnAlertFilters = {}, page = 0, pageSize = RETURN_ALERT_PAGE_SIZE): Promise<ReturnAlertSearchResult> {
  const d = getDB()
  const { conditions, params } = buildConditions(filters)

  const [{ total }] = await d.select<{ total: number }[]>(
    `SELECT COUNT(*) as total FROM return_alerts ra JOIN orders o ON o.id = ra.order_id WHERE ${conditions.join(' AND ')}`,
    params
  )

  const rows = await d.select<ReturnAlertRow[]>(
    `SELECT ra.id, ra.order_id, ra.customer_id, ra.category, ra.reason_return, ra.note,
      ra.detected_at, ra.is_handled, ra.handling_note, ra.handled_at, ra.resolution,
      o.customer_name, o.customer_phone, o.customer_address, o.product_summary, o.total,
      o.awb, o.courier, o.courier_services, o.order_at, o.note as order_note, o.brand, o.cs_retention_name
     FROM return_alerts ra
     JOIN orders o ON o.id = ra.order_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${orderBySql(filters)}
     LIMIT ${pageSize} OFFSET ${page * pageSize}`,
    params
  )

  return { rows, total }
}

export async function getReturnAlertCount(filters: ReturnAlertFilters = {}): Promise<number> {
  const d = getDB()
  const { conditions, params } = buildConditions(filters)

  const [row] = await d.select<{ c: number }[]>(
    `SELECT COUNT(*) as c FROM return_alerts ra JOIN orders o ON o.id = ra.order_id WHERE ${conditions.join(' AND ')}`,
    params
  )
  return row?.c ?? 0
}

/**
 * Delivery attempts already logged per alert id, for the list to render.
 *
 * Counted per ORDER, not per alert row, for the same reason the CS handling merge is keyed on
 * order_id: a warehouse import raises a separate alert per lifecycle stage (problem →
 * return_process → returned) for one physical package, so a per-alert count would restart at zero
 * the moment the courier moved the parcel on.
 *
 * Reads return_handling_events, which importCsDb.ts merges out of the CS report. A report from a
 * fairtrack-cs older than 1.0.22 carries no events, so its orders legitimately count 0 here —
 * absence of history, not absence of attempts.
 */
export async function getAttemptCounts(alertIds: number[]): Promise<Map<number, number>> {
  if (alertIds.length === 0) return new Map()
  const d = getDB()
  const placeholders = alertIds.map((_, i) => `$${i + 1}`).join(',')
  const rows = await d.select<{ id: number, attempts: number }[]>(
    `SELECT ra.id AS id,
       (SELECT COUNT(*) FROM return_handling_events e
         WHERE e.order_id = ra.order_id AND e.resolution = 'delivery_attempt') AS attempts
     FROM return_alerts ra WHERE ra.id IN (${placeholders})`,
    alertIds
  )
  return new Map(rows.map(r => [r.id, r.attempts]))
}

export async function markHandled(id: number, note: string, resolution: ReturnResolution): Promise<void> {
  // Mirrors fairtrack-cs's own markHandled: a delivery attempt leaves is_handled=0 so the alert
  // stays in the "Belum Ditangani" queue for the next attempt or the final outcome.
  const isHandled = resolution === 'delivery_attempt' ? 0 : 1
  await getDB().execute(
    `UPDATE return_alerts SET is_handled=$1, handling_note=$2, handled_at=datetime('now','localtime'), resolution=$3 WHERE id=$4`,
    [isHandled, note || null, resolution, id]
  )
}
