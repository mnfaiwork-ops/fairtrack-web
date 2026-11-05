import { getDB } from './db'
import { api } from '../web/api'
import type { Brand } from './brandStore'

export interface UnassignedCustomer {
  id: number
  customer_name: string | null
  customer_phone: string | null
  customer_district: string | null
  total_orders: number
  sample_product: string | null
}

export async function getUnassignedCustomers(): Promise<UnassignedCustomer[]> {
  const d = getDB()
  return d.select<UnassignedCustomer[]>(
    `SELECT c.id, c.customer_name, c.customer_phone, c.customer_district, c.total_orders,
      (SELECT o.product_summary FROM orders o WHERE o.customer_id = c.id ORDER BY o.order_at DESC LIMIT 1) as sample_product
     FROM customers c
     WHERE c.brand IS NULL
     ORDER BY c.total_spend DESC
     LIMIT 500`
  )
}

export async function assignBrand(customerIds: number[], brand: Brand): Promise<void> {
  if (customerIds.length === 0) return
  await api.post('/lead/unassigned/assign', { customer_ids: customerIds, brand })
}

// Repairs customers whose brand was wiped to NULL by a stale import overwrite
// (fixed going forward, but old rows are still stuck): finds any order of
// theirs that already has a detected brand and re-applies it to the customer
// and to that customer's other brand-less orders.
export async function backfillUnassignedBrands(): Promise<number> {
  return (await api.post<{ resolved: number }>('/lead/unassigned/backfill')).resolved
}

export async function getUnassignedCount(): Promise<number> {
  const d = getDB()
  const [{ c }] = await d.select<{ c: number }[]>('SELECT COUNT(*) as c FROM customers WHERE brand IS NULL')
  return c
}

// Deletes every customer.brand IS NULL customer and everything that references it
// (orders, onboarding/follow-up schedules, tracker entries, return alerts, etc).
// Returns the number of customers deleted.
export async function deleteUnassignedCustomers(): Promise<number> {
  return (await api.delete<{ deleted: number }>('/lead/unassigned')).deleted
}
