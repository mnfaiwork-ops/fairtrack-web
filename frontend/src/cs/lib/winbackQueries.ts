// Padanan winbackQueries.ts FT CS: nama fungsi sama, data lewat /api/winback untuk brand aktif.
import { api, qs } from '../../web/api'
import { getActiveBrand } from '../../lib/brandStore'
import type { TrackerStatus } from './trackerQueries'
import type { ScheduleStatus } from './scheduleQueries'

export interface WinbackRow {
  last_order_id: number
  customer_id: number
  last_order_at: string
  brand: string | null
  product_summary: string | null
  days_since_order: number
  customer_name: string | null
  customer_phone: string | null
  total_orders: number
  total_spend: number
  rfm_segment: string | null
  status: ScheduleStatus
  channel: string | null
  contact_status: TrackerStatus | null
  note: string | null
}

/** Identifies one winback item: the customer and the order they lapsed after. */
export type WinbackKey = Pick<WinbackRow, 'customer_id' | 'last_order_id'>

export function winbackKey(r: WinbackKey): string {
  return `${r.customer_id}:${r.last_order_id}`
}

const BULK_SIZE = 500

export async function getWinbackList(): Promise<WinbackRow[]> {
  return (await api.get<{ rows: WinbackRow[] }>(`/winback${qs({ brand: getActiveBrand() })}`)).rows
}

export async function markWinbackDone(keys: WinbackKey[], channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string): Promise<void> {
  for (let i = 0; i < keys.length; i += BULK_SIZE) {
    await api.post('/winback/done', { keys: keys.slice(i, i + BULK_SIZE).map(k => ({ customer_id: k.customer_id, last_order_id: k.last_order_id })), channel, status, note: note || null })
  }
}

export async function markWinbackSkip(keys: WinbackKey[], reason: string): Promise<void> {
  for (let i = 0; i < keys.length; i += BULK_SIZE) {
    await api.post('/winback/skip', { keys: keys.slice(i, i + BULK_SIZE).map(k => ({ customer_id: k.customer_id, last_order_id: k.last_order_id })), reason })
  }
}
