// Padanan returnAlertQueries.ts FT CS: nama fungsi sama, data lewat /api/return-alerts. Server yang
// membatasi alert milik akun dan mengurutkan (bulan berjalan dulu, order terbaru dulu).
import { api, qs } from '../../web/api'

export type ReturnCategory = 'problem' | 'return_process' | 'returned'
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
  search?: string
}

export const RETURN_ALERTS_PAGE_SIZE = 50

export const ESCALATION_START = '2026-09-14'

/**
 * Thresholds in days, measured on the ORDER date — never `detected_at`, which records when an
 * import ran rather than when the parcel got into trouble.
 *
 * Derived from the cohort curve rather than picked: the first `request_return` in the data appears
 * on day 7, so the window where a package can still be talked into a delivery sits below that.
 * `warn` is the half-way mark inside it, `overdue` the point where the stage is normally gone.
 * Confirmed by Fai 2026-09-14; same values as Lead.
 */
export const ESCALATION_DAYS = { warn: 3, overdue: 7 } as const

export interface ProblemEscalationCounts {
  /** Past `warn`, order placed on/after ESCALATION_START. What the notification counts. */
  warn: number
  /** Past `overdue`, order placed on/after ESCALATION_START. A subset of `warn`. */
  overdue: number
  /** Open, order placed before ESCALATION_START. Shown, never folded into the two above. */
  backlog: number
  backlogValue: number
}

export async function getProblemEscalationCounts(): Promise<ProblemEscalationCounts> {
  return api.get<ProblemEscalationCounts>('/return-alerts/escalation')
}

/**
 * Whether an order date falls in the priority month, for the `Prioritas` badge in the list.
 *
 * Mirrors PRIORITY_MONTH_SQL in TypeScript instead of selecting a flag per row: the badge is a
 * pure function of a date the row already carries, and a second column would be one more thing
 * that could drift out of step with the sort.
 */
export function isPriorityMonth(orderAt: string | null, now: Date = new Date()): boolean {
  if (!orderAt) return false
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  return orderAt.slice(0, 7) === month
}

function filterQuery(f: ReturnAlertFilters): Record<string, string | number | undefined> {
  return {
    category: f.category, is_handled: f.isHandled === undefined ? undefined : f.isHandled ? 1 : 0,
    brand: f.brand, date_from: f.dateFrom, date_to: f.dateTo, search: f.search,
  }
}

// Daftar di server sudah membawa jumlah percobaan kirim per order.
const attempts = new Map<number, number>()

// pageSize -1 = semua baris (dipakai export), sama seperti LIMIT -1 di SQLite desktop.
export async function getReturnAlerts(filters: ReturnAlertFilters = {}, page = 0, pageSize = RETURN_ALERTS_PAGE_SIZE): Promise<ReturnAlertRow[]> {
  const { rows } = await api.get<{ rows: (ReturnAlertRow & { attempts: number })[] }>(
    `/return-alerts${qs({ ...filterQuery(filters), page, page_size: pageSize === -1 ? 50000 : pageSize })}`
  )
  for (const r of rows) attempts.set(r.id, r.attempts)
  return rows
}

export async function getReturnAlertCount(filters: ReturnAlertFilters = {}): Promise<number> {
  return (await api.get<{ count: number }>(`/return-alerts/count${qs(filterQuery(filters))}`)).count
}

export async function markHandled(id: number, note: string, resolution: ReturnResolution): Promise<void> {
  await api.post(`/return-alerts/${id}/handle`, { note: note || null, resolution })
}

export async function getAttemptCounts(alertIds: number[]): Promise<Map<number, number>> {
  return new Map(alertIds.map(id => [id, attempts.get(id) ?? 0]))
}
