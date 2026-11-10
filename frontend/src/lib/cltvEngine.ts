import { getDB, getConfig, setConfig } from './db'
import {
  CLTV_VERSION, ORDER_FINANCE_COLUMNS_SQL, cltvSchemaStatements,
  SKU_PRICE_UPSERT_SQL, SKU_PRICE_COUNT_SQL, SKU_PRICE_INSERT_IF_NEW_SQL, CLTV_REFRESH_PLAN, asOfNow,
} from './cltvSql'
import { SKU_PRICE_SEED, SKU_PRICE_ADDITIONS } from './skuPriceSeed'
import { withDerivedWriteLock } from './derivedWriteLock'
import { scheduleBtydRefresh } from './btyd/btydEngine'

const VERSION_KEY = 'cltv_version'
const REFRESHED_AT_KEY = 'cltv_refreshed_at'
const AS_OF_KEY = 'cltv_as_of'

// Called from App.tsx once initDB() and the brand backfills are done. Cheap and idempotent.
export async function ensureCltvSchema(): Promise<void> {
  const d = getDB()
  // A customer_cltv from another CLTV_VERSION is dropped here and rebuilt by ensureCltvFresh, which
  // sees the same version mismatch (cltvSql.cltvSchemaPlan).
  for (const sql of cltvSchemaStatements(await getConfig(VERSION_KEY))) await d.execute(sql)
  for (const sql of ORDER_FINANCE_COLUMNS_SQL) {
    try { await d.execute(sql) } catch { /* column already exists */ }
  }
  await ensureSkuPriceSeed()
  await applySkuPriceAdditions()
}

// See skuPriceSeed.SKU_PRICE_ADDITIONS. finance_value picks the new prices up on the next refresh.
export async function applySkuPriceAdditions(): Promise<void> {
  const d = getDB()
  for (const batch of SKU_PRICE_ADDITIONS) {
    if (await getConfig(batch.flag)) continue
    for (const r of batch.rows) {
      await d.execute(SKU_PRICE_INSERT_IF_NEW_SQL, [r.brand, r.sku, r.productName, r.price, r.isGift ? 1 : 0])
    }
    await setConfig(batch.flag, new Date().toISOString())
  }
}

// Seeds a brand only while it has no rows at all, so editing or deleting single rows in Pengaturan >
// Harga SKU is not undone by a restart. Deleting EVERY row of a brand does bring the seed back on
// the next start, because the brand then looks empty.
export async function ensureSkuPriceSeed(): Promise<void> {
  const d = getDB()
  for (const brand of ['amura', 'reglow'] as const) {
    const [{ c }] = await d.select<{ c: number }[]>(SKU_PRICE_COUNT_SQL, [brand])
    if (c > 0) continue
    for (const r of SKU_PRICE_SEED.filter(s => s.brand === brand)) {
      await d.execute(SKU_PRICE_UPSERT_SQL, [r.brand, r.sku, r.productName, r.price, r.isGift ? 1 : 0])
    }
  }
}

// Every caller (startup, warehouse import, CS DB import, Pengaturan) goes through this one chain,
// so a refresh never starts while another is still swapping customer_cltv. A failed run does not
// poison the chain: the next caller still runs.
let chain: Promise<void> = Promise.resolve()

export function refreshCltv(): Promise<void> {
  const run = chain.then(() => withDerivedWriteLock(runRefresh))
  chain = run.catch(() => {})
  return run
}

// Subscribable status for useSyncExternalStore. The snapshot object only changes when a value does,
// so React does not loop. `version` goes up each time a refresh finishes (success or failure):
// pages put it in their effect deps to re-read the table.
export interface CltvStatus { running: boolean, version: number }
let status: CltvStatus = { running: false, version: 0 }
const listeners = new Set<() => void>()

function setStatus(next: CltvStatus): void {
  status = next
  listeners.forEach(l => l())
}

export function subscribeCltvStatus(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function getCltvStatus(): CltvStatus {
  return status
}

async function runRefresh(): Promise<void> {
  setStatus({ ...status, running: true })
  try {
    const d = getDB()
    const asOf = asOfNow()
    for (const { sql, params } of CLTV_REFRESH_PLAN(asOf)) {
      await d.execute(sql, params)
    }
    await setConfig(VERSION_KEY, CLTV_VERSION)
    await setConfig(AS_OF_KEY, asOf)
    await setConfig(REFRESHED_AT_KEY, new Date().toISOString())
  } finally {
    setStatus({ running: false, version: status.version + 1 })
  }
}

// For callers where CLTV is derived data (imports, batch delete): a failed refresh is logged and
// must not fail the operation; ensureCltvFresh() recomputes on the next launch. BTYD reads the
// same orders, so it is scheduled after every one of these refreshes, failed or not.
export async function refreshCltvSafely(): Promise<void> {
  try {
    await refreshCltv()
  } catch (e) {
    console.error('CLTV refresh failed', e)
  } finally {
    scheduleBtydRefresh()
  }
}

// Statuses and window maturity depend on today's date, so a table computed on an earlier day is
// stale even if no order changed. Runs in the background from AppShell; failures are logged only.
export async function ensureCltvFresh(): Promise<void> {
  try {
    const [version, asOf] = await Promise.all([getConfig(VERSION_KEY), getConfig(AS_OF_KEY)])
    if (version === CLTV_VERSION && asOf === asOfNow()) return
    await refreshCltv()
  } catch (e) {
    console.error('CLTV refresh failed', e)
  }
}

export async function getCltvRefreshedAt(): Promise<string | null> {
  return getConfig(REFRESHED_AT_KEY)
}
