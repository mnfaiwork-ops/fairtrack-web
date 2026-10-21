import { getDB, getConfig, setConfig } from './db'

export interface DeadCustomerExcludeConfig {
  enabled: boolean
  categories: string[]
}

export async function getDeadCustomerExcludeConfig(): Promise<DeadCustomerExcludeConfig> {
  const enabled = (await getConfig('dead_customer_auto_exclude')) === '1'
  const categoriesRaw = await getConfig('dead_customer_exclude_categories')
  let categories: string[] = []
  if (categoriesRaw) {
    try { categories = JSON.parse(categoriesRaw) } catch { categories = [] }
  }
  return { enabled, categories }
}

export async function setDeadCustomerExcludeConfig(enabled: boolean, categories: string[]): Promise<void> {
  await setConfig('dead_customer_auto_exclude', enabled ? '1' : '0')
  await setConfig('dead_customer_exclude_categories', JSON.stringify(categories))
}

export async function getDistinctDeadCustomerCategories(): Promise<string[]> {
  const rows = await getDB().select<{ category: string }[]>(
    `SELECT DISTINCT category FROM dead_customers WHERE category IS NOT NULL AND category != '' ORDER BY category`
  )
  return rows.map(r => r.category).filter(Boolean)
}

// Appends params for its own placeholders (using the caller's running `params` array, same
// $N-numbering convention every query builder in this codebase uses) and returns the SQL
// fragment to AND into a WHERE clause — or null if the setting is off, so callers can skip it
// entirely. Assumes the query aliases its customers table as `c`, matching every existing caller.
export async function getDeadCustomerExcludeCondition(params: unknown[]): Promise<string | null> {
  const cfg = await getDeadCustomerExcludeConfig()
  if (!cfg.enabled) return null
  if (cfg.categories.length === 0) {
    return `NOT EXISTS (SELECT 1 FROM dead_customers dc WHERE dc.customer_id=c.id)`
  }
  const placeholders = cfg.categories.map((_, i) => `$${params.length + i + 1}`).join(',')
  params.push(...cfg.categories)
  return `NOT EXISTS (SELECT 1 FROM dead_customers dc WHERE dc.customer_id=c.id AND dc.category IN (${placeholders}))`
}

/**
 * The global auto-exclude from Pengaturan, unless the user already chose a dead-customer condition
 * themselves (then layering the setting on top could zero out the customers they asked for).
 * Shared by Segmentasi and Blast List Builder so both screens apply the same rule.
 */
export async function deadAutoExcludeClause(conditions: { field: string }[], params: unknown[]): Promise<string | null> {
  if (conditions.some(c => c.field === 'dead_customer_status')) return null
  return getDeadCustomerExcludeCondition(params)
}
