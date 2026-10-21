import { getDB } from './db'
import { refreshCltvSafely } from './cltvEngine'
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
  const d = getDB()
  const placeholders = customerIds.map((_, i) => `$${i + 2}`).join(',')
  await d.execute(`UPDATE customers SET brand=$1 WHERE id IN (${placeholders})`, [brand, ...customerIds])
  await d.execute(`UPDATE orders SET brand=$1 WHERE brand IS NULL AND customer_id IN (${placeholders})`, [brand, ...customerIds])
  await refreshCltvSafely()
}

// Repairs customers whose brand was wiped to NULL by a stale import overwrite
// (fixed going forward, but old rows are still stuck): finds any order of
// theirs that already has a detected brand and re-applies it to the customer
// and to that customer's other brand-less orders.
export async function backfillUnassignedBrands(): Promise<number> {
  const d = getDB()
  const rows = await d.select<{ customer_id: number, brand: Brand }[]>(
    `SELECT DISTINCT customer_id, brand FROM orders
     WHERE brand IS NOT NULL AND customer_id IN (SELECT id FROM customers WHERE brand IS NULL)`
  )
  const resolved = new Map<number, Brand>()
  for (const r of rows) {
    if (!resolved.has(r.customer_id)) resolved.set(r.customer_id, r.brand)
  }
  for (const [customerId, brand] of resolved) {
    await d.execute('UPDATE customers SET brand=$1 WHERE id=$2', [brand, customerId])
    await d.execute('UPDATE orders SET brand=$1 WHERE brand IS NULL AND customer_id=$2', [brand, customerId])
  }
  if (resolved.size > 0) await refreshCltvSafely()
  return resolved.size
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
  const d = getDB()
  const unassignedSql = 'SELECT id FROM customers WHERE brand IS NULL'
  const [{ c }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c FROM customers WHERE brand IS NULL`)
  if (c === 0) return 0

  await d.execute(`DELETE FROM onboarding WHERE customer_id IN (${unassignedSql})`)
  await d.execute(`DELETE FROM follow_ups WHERE customer_id IN (${unassignedSql})`)
  await d.execute(`DELETE FROM daily_tracker WHERE customer_id IN (${unassignedSql})`)
  await d.execute(`DELETE FROM return_alerts WHERE customer_id IN (${unassignedSql})`)
  await d.execute(`DELETE FROM return_handling_events WHERE customer_id IN (${unassignedSql})`)
  await d.execute(`DELETE FROM everpro_blasts WHERE customer_id IN (${unassignedSql})`)
  await d.execute(`DELETE FROM todo_customers WHERE customer_id IN (${unassignedSql})`)
  await d.execute(
    `DELETE FROM duplicate_detections WHERE matched_customer_id IN (${unassignedSql})
     OR new_order_id IN (SELECT id FROM orders WHERE customer_id IN (${unassignedSql}))`
  )
  await d.execute(`DELETE FROM orders WHERE customer_id IN (${unassignedSql})`)
  await d.execute(`DELETE FROM customers WHERE brand IS NULL`)
  await refreshCltvSafely()
  return c
}
