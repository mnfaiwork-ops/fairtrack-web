import { getDB, getConfig, setConfig } from './db'
import { isRepeatLeads } from './csRules'

function addDays(dateStr: string, days: number): string {
  const date = new Date(dateStr)
  date.setDate(date.getDate() + days)
  return date.toISOString().slice(0, 10)
}

interface ScheduleOrder {
  id: number
  customer_id: number | null
  leads: string | null
  brand: string | null
  awb_date: string | null
  complete_date: string | null
}

type StageTable = 'onboarding' | 'follow_ups'
interface StageCandidate { table: StageTable, order_id: number, customer_id: number | null, stage: 0 | 15 | 30, scheduled_date: string }

const CHUNK_SIZE = 500

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

async function preloadExistingStages(orderIds: number[]): Promise<Set<string>> {
  const d = getDB()
  const existing = new Set<string>()
  for (const table of ['onboarding', 'follow_ups'] as const) {
    for (const idsChunk of chunk(orderIds, CHUNK_SIZE)) {
      const placeholders = idsChunk.map((_, i) => `$${i + 1}`).join(',')
      const rows = await d.select<{ order_id: number, stage: number }[]>(
        `SELECT order_id, stage FROM ${table} WHERE order_id IN (${placeholders})`, idsChunk
      )
      for (const r of rows) existing.add(`${table}:${r.order_id}:${r.stage}`)
    }
  }
  return existing
}

async function batchInsertStages(rows: StageCandidate[]): Promise<void> {
  const d = getDB()
  for (const table of ['onboarding', 'follow_ups'] as const) {
    const tableRows = rows.filter(r => r.table === table)
    for (const rowsChunk of chunk(tableRows, CHUNK_SIZE)) {
      const values: unknown[] = []
      const placeholders = rowsChunk.map(r => {
        const base = values.length
        values.push(r.order_id, r.customer_id, r.stage, r.scheduled_date)
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4})`
      })
      await d.execute(
        `INSERT INTO ${table} (order_id, customer_id, stage, scheduled_date) VALUES ${placeholders.join(',')}`,
        values
      )
    }
  }
}

// Once a customer has repurchased (a fresh Day 0 row just landed), the older "nudge them to
// reorder" Day 15/30 reminders for that customer are moot — clear them so they stop cluttering
// the pending list and duplicating outreach. Runs strictly before this import's own 15/30 rows
// are inserted (see generateSchedulesBatch), so there's nothing of this import's own to exclude —
// only pre-existing rows from before this run can possibly match.
async function batchAutoSkipStaleFollowups(customerIds: number[]): Promise<void> {
  const d = getDB()
  for (const table of ['onboarding', 'follow_ups'] as const) {
    for (const idsChunk of chunk(customerIds, CHUNK_SIZE)) {
      const placeholders = idsChunk.map((_, i) => `$${i + 1}`).join(',')
      await d.execute(
        `UPDATE ${table} SET status='skip', skip_reason='Customer sudah repeat order', updated_at=datetime('now','localtime')
         WHERE stage IN (15,30) AND status='belum' AND customer_id IN (${placeholders})`,
        idsChunk
      )
    }
  }
}

// Batched replacement for what used to be one generateSchedule() call (up to ~8 sequential
// round-trips: SELECT-then-INSERT per stage, per order) per row in a plain for-loop — on a large
// warehouse import (tens of thousands of new/changed orders) that added up to the "Scheduling"
// step being by far the slowest part of the import. Preloads existing stage rows once, batches
// inserts into chunked multi-row statements, and does the stale-followup cleanup as one pass per
// chunk of customers instead of two UPDATEs per order.
export async function generateSchedulesBatch(orders: ScheduleOrder[]): Promise<void> {
  if (orders.length === 0) return

  const candidates: StageCandidate[] = []
  for (const order of orders) {
    const table: StageTable = isRepeatLeads(order.leads, order.brand) ? 'follow_ups' : 'onboarding'
    if (order.awb_date) {
      candidates.push({ table, order_id: order.id, customer_id: order.customer_id, stage: 0, scheduled_date: order.awb_date })
    }
    if (order.complete_date) {
      candidates.push({ table, order_id: order.id, customer_id: order.customer_id, stage: 15, scheduled_date: addDays(order.complete_date, 15) })
      candidates.push({ table, order_id: order.id, customer_id: order.customer_id, stage: 30, scheduled_date: addDays(order.complete_date, 30) })
    }
  }
  if (candidates.length === 0) return

  const orderIds = [...new Set(orders.map(o => o.id))]
  const existing = await preloadExistingStages(orderIds)
  const toInsert = candidates.filter(c => !existing.has(`${c.table}:${c.order_id}:${c.stage}`))

  const stageZero = toInsert.filter(c => c.stage === 0)
  await batchInsertStages(stageZero)

  const repurchasedCustomers = [...new Set(stageZero.map(c => c.customer_id).filter((id): id is number => id != null))]
  await batchAutoSkipStaleFollowups(repurchasedCustomers)

  const stage15and30 = toInsert.filter(c => c.stage !== 0)
  await batchInsertStages(stage15and30)
}

// Catches up any order that never got its onboarding/follow_ups rows — e.g. one whose import
// predated this batching fix, or was interrupted mid-run under the old row-by-row scheduler.
// Scanning + preloading existing stages for every order costs real seconds even when nothing
// needs inserting (confirmed against a prod DB copy: ~100k orders, ~6-10s), so this is gated to
// run once ever via app_config rather than on every startup.
export async function backfillMissingSchedules(): Promise<void> {
  if (await getConfig('schedule_backfill_v1_done')) return
  const d = getDB()
  const orders = await d.select<ScheduleOrder[]>(
    `SELECT id, customer_id, leads, brand, awb_date, complete_date FROM orders
     WHERE awb_date IS NOT NULL OR complete_date IS NOT NULL`
  )
  await generateSchedulesBatch(orders)
  await setConfig('schedule_backfill_v1_done', '1')
}
