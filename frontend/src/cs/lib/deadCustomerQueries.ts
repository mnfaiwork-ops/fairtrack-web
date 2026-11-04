// Padanan deadCustomerQueries.ts FT CS: nama fungsi sama, data lewat /api/dead-customers.
import { api, qs } from '../../web/api'
import { searchCustomerForTracker } from './trackerQueries'

export type DeadCustomerCategory =
  | 'produk_nggak_cocok' | 'purging_parah' | 'pindah_brand'
  | 'nggak_ada_respon' | 'pindah_marketplace' | 'lainnya'

export type DeadCustomerStatus =
  | 'belum_ditindak' | 'sedang_diselamatkan' | 'terselamatkan' | 'lost'

export interface DeadCustomerRow {
  id: number
  customer_id: number
  customer_name: string
  customer_phone: string | null
  rfm_segment: string | null
  last_order_at: string | null
  category: DeadCustomerCategory
  custom_reason: string | null
  note: string | null
  status: DeadCustomerStatus
  flagged_by: string | null
  flagged_at: string
  updated_at: string
}

export interface DeadCustomerSuggestion {
  id: number
  customer_name: string
  customer_phone: string
  rfm_segment: string | null
}

export interface DeadCustomerFilters {
  status?: DeadCustomerStatus
  category?: DeadCustomerCategory
}

export const DEAD_CUSTOMERS_PAGE_SIZE = 50

export async function searchCustomerForDeadFlag(query: string): Promise<DeadCustomerSuggestion[]> {
  if (!query.trim()) return []
  return searchCustomerForTracker(query)
}

export async function getDeadCustomerByCustomerId(customerId: number): Promise<DeadCustomerRow | null> {
  return (await api.get<{ row: DeadCustomerRow | null }>(`/dead-customers/by-customer/${customerId}`)).row
}

// flagged_by diisi server dari akun yang login.
export async function upsertDeadCustomer(input: {
  customer_id: number
  category: DeadCustomerCategory
  custom_reason: string | null
  note: string | null
  flagged_by: string | null
}): Promise<void> {
  await api.put('/dead-customers', {
    customer_id: input.customer_id, category: input.category, custom_reason: input.custom_reason, note: input.note,
  })
}

export async function updateDeadCustomerStatus(id: number, status: DeadCustomerStatus): Promise<void> {
  await api.put(`/dead-customers/${id}/status`, { status })
}

function fetchDead(query: string, f: DeadCustomerFilters, page: number, pageSize: number) {
  return api.get<{ rows: DeadCustomerRow[], total: number }>(`/dead-customers${qs({ q: query, status: f.status, category: f.category, page, page_size: pageSize })}`)
}

export async function listDeadCustomers(query: string, filters: DeadCustomerFilters = {}, page = 0, pageSize = DEAD_CUSTOMERS_PAGE_SIZE): Promise<DeadCustomerRow[]> {
  return (await fetchDead(query, filters, page, pageSize)).rows
}

export async function countDeadCustomers(query: string, filters: DeadCustomerFilters = {}): Promise<number> {
  return (await fetchDead(query, filters, 0, 1)).total
}
