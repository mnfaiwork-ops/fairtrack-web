// Padanan customersQueries.ts FT CS: nama fungsi sama, data lewat /api/customers. Server yang membatasi
// pelanggan milik akun yang login.
import { api, qs } from '../../web/api'
import { ApiError } from '../../web/api'

export interface CustomerListRow {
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
  has_return_alert: number
  has_open_onboarding: number
}

export interface CustomerSearchFilters {
  brand?: 'amura' | 'reglow'
  rfmSegment?: string
  hasReturnAlert?: boolean
  hasOpenOnboarding?: boolean
  hasOpenTodo?: boolean
}

export const CUSTOMERS_PAGE_SIZE = 50

function fetchCustomers(query: string, f: CustomerSearchFilters, page: number, pageSize: number) {
  return api.get<{ rows: CustomerListRow[], total: number }>(`/customers${qs({
    q: query, brand: f.brand, rfm_segment: f.rfmSegment,
    has_return_alert: f.hasReturnAlert ? 1 : undefined,
    has_open_onboarding: f.hasOpenOnboarding ? 1 : undefined,
    has_open_todo: f.hasOpenTodo ? 1 : undefined,
    page, page_size: pageSize,
  })}`)
}

export async function searchCustomers(query: string, filters: CustomerSearchFilters = {}, page = 0, pageSize = CUSTOMERS_PAGE_SIZE): Promise<CustomerListRow[]> {
  return (await fetchCustomers(query, filters, page, pageSize)).rows
}

export async function countCustomers(query: string, filters: CustomerSearchFilters = {}): Promise<number> {
  return (await fetchCustomers(query, filters, 0, 1)).total
}

export interface CustomerInput {
  customer_name: string
  customer_phone: string
  customer_address?: string
  customer_district?: string
  brand: 'amura' | 'reglow'
}

export async function findCustomerByPhone(phone: string): Promise<{ id: number, customer_name: string | null } | null> {
  return (await api.get<{ customer: { id: number, customer_name: string | null } | null }>(`/customers/by-phone${qs({ phone: phone.trim() })}`)).customer
}

export async function addCustomer(input: CustomerInput): Promise<number> {
  return (await api.post<{ id: number }>('/customers', input)).id
}

export async function updateCustomer(id: number, input: CustomerInput): Promise<void> {
  await api.put(`/customers/${id}`, input)
}

export interface ContactHistoryItem {
  date: string
  channel: string | null
  broadcast_name: string | null
  stage: string
  note: string | null
}

export interface OrderHistoryItem {
  order_id: string | null
  order_at: string | null
  product_summary: string | null
  total: number | null
  status_order: string | null
  status_fulfillment: string | null
}

export interface CustomerDetail {
  customer: CustomerListRow & { customer_address: string | null, first_order_at: string | null, last_followup_at: string | null, last_closing_at: string | null }
  contactHistory: ContactHistoryItem[]
  onboarding: { stage: number, status: string, scheduled_date: string, channel: string | null }[]
  followUps: { stage: number, status: string, scheduled_date: string, channel: string | null, last_organic_contact: string | null }[]
  orders: OrderHistoryItem[]
  returnAlerts: { id: number, category: string, reason_return: string | null, is_handled: number }[]
  todos: { id: number, title: string, deadline: string | null, priority: string, status: string }[]
}

export async function getCustomerDetail(id: number): Promise<CustomerDetail | null> {
  try {
    return await api.get<CustomerDetail>(`/customers/${id}`)
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  }
}
