import Database from '@tauri-apps/plugin-sql'
import { mergeCsAchievements } from './csAchievements'
import { getDB } from './db'
import { calculateRFM } from './rfm'
import { refreshCltvSafely } from './cltvEngine'
import { normalizePhone } from './parser'
import { runDuplicateDetection } from './duplicateDetection'
import {
  chunk, loadSourceDb, getTableColumns, insertRow, batchInsert, batchInsertOrIgnore,
  batchUpsert, fetchIdMapBy, CHUNK_SIZE, type Row, type SourceDb,
} from './dbMerge'

/** Row count of return_handling_events, so a merge can report what it actually added. */
async function countEvents(lead: Database): Promise<number> {
  const [row] = await lead.select<{ c: number }[]>('SELECT COUNT(*) AS c FROM return_handling_events')
  return row?.c ?? 0
}

export interface VerifyResult {
  hash: string
  csName: string | null
  isValid: boolean
  errorMessage?: string
}

export async function verifyDbFile(filePath: string): Promise<VerifyResult> {
  let src: SourceDb | null = null
  try {
    src = await loadSourceDb(filePath)
    const rows = await src.db.select<{ value: string }[]>("SELECT value FROM app_config WHERE key='cs_name'")
    return { hash: src.hash, csName: rows[0]?.value ?? null, isValid: true }
  } catch (e) {
    return { hash: '', csName: null, isValid: false, errorMessage: String(e) }
  } finally {
    await src?.dispose()
  }
}

export interface CsDbImportResult {
  isValid: boolean
  csName: string | null
  rowsMerged: number
  ordersInserted: number
  customersInserted: number
  /** Return alerts inserted or brought up to the CS's handling state by this file. */
  returnsMerged: number
  duplicatesFound: number
}

// skipCltvRefresh: a batch import refreshes CLTV once after the last file (importStore) instead of
// paying the full ~7-10 s recompute and its WAL growth per file.
export async function importCsDb(
  filePath: string, filename: string, opts: { skipCltvRefresh?: boolean } = {},
): Promise<CsDbImportResult> {
  const lead = getDB()
  const source = await loadSourceDb(filePath)
  const { db: src, hash } = source

  try {
    const csNameRows = await src.select<{ value: string }[]>("SELECT value FROM app_config WHERE key='cs_name'")
    const csName = csNameRows[0]?.value ?? null

    // 1. customers — match existing by phone; on a match, sync every CS-side column into the
    // existing row (this is the point of the import — CS-side edits like a corrected
    // address/district that the warehouse export never carries), otherwise insert. Batched:
    // one preload query for every phone in the file, one chunked UPDATE-from-VALUES for matches,
    // one chunked INSERT for new rows — instead of a SELECT+write pair per row.
    const customerIdMap = new Map<number, number>()
    let customersInserted = 0
    const customers = await src.select<Row[]>('SELECT * FROM customers')
    for (const c of customers) {
      const rawPhone = c.customer_phone as string | null
      c.customer_phone = rawPhone ? normalizePhone(rawPhone) : null
    }
    const destCustCols = await getTableColumns('customers')
    const custCols = customers.length > 0
      ? Object.keys(customers[0]).filter(c => destCustCols.has(c) && c !== 'id')
      : []

    // Two source rows sharing a phone (rare, but possible): the original per-row loop would
    // insert the first, then have the second find-and-UPDATE it — net effect is the row ends up
    // holding the LAST occurrence's data. Collapsing to the last-seen row per phone up front
    // reproduces that same end state in one pass.
    const phoneToLastRow = new Map<string, Row>()
    for (const c of customers) {
      const phone = c.customer_phone as string | null
      if (phone) phoneToLastRow.set(phone, c)
    }
    const existingPhoneIds = await fetchIdMapBy('customers', 'customer_phone', [...phoneToLastRow.keys()])

    const toUpdate: { id: number, row: Row }[] = []
    const toInsertRepr: { phone: string, row: Row }[] = []
    for (const [phone, row] of phoneToLastRow) {
      const existingId = existingPhoneIds.get(phone)
      if (existingId != null) toUpdate.push({ id: existingId, row })
      else toInsertRepr.push({ phone, row })
    }

    // Same VALUES-derived-table pattern as the RFM bulk writer (rfm.ts) — SQLite has no
    // `AS v(col1,...)` alias-list syntax, so columns are referenced positionally (v.column2, ...).
    for (const part of chunk(toUpdate, CHUNK_SIZE)) {
      const values: unknown[] = []
      const rows = part.map(u => {
        const base = values.length
        values.push(u.id, ...custCols.map(c => u.row[c] ?? null))
        return `(${[base + 1, ...custCols.map((_, i) => base + 2 + i)].map(n => `$${n}`).join(',')})`
      })
      const setClause = custCols.map((c, i) => `${c}=v.column${i + 2}`).join(', ')
      await lead.execute(
        `UPDATE customers SET ${setClause} FROM (VALUES ${rows.join(',')}) AS v WHERE customers.id = v.column1`,
        values
      )
    }

    const newIds = await batchInsert('customers', custCols, toInsertRepr.map(t => t.row))
    const phoneToNewId = new Map<string, number>()
    toInsertRepr.forEach((t, i) => phoneToNewId.set(t.phone, newIds[i]))
    customersInserted += toInsertRepr.length

    // Phone-less customers can't be matched or collapsed by key at all — kept as individual
    // inserts (same cost as before, but now the rare case instead of every row).
    const nullPhoneIdMap = new Map<number, number>()
    for (const c of customers) {
      if (c.customer_phone) continue
      const newId = await insertRow('customers', c)
      nullPhoneIdMap.set(c.id as number, newId)
      customersInserted++
    }

    for (const c of customers) {
      const phone = c.customer_phone as string | null
      const newId = phone ? (existingPhoneIds.get(phone) ?? phoneToNewId.get(phone)!) : nullPhoneIdMap.get(c.id as number)!
      customerIdMap.set(c.id as number, newId)
    }

    // 2. orders — dedupe by reference_no (the resi/tracking number, stable across import
    // sources), falling back to order_id only when reference_no is absent. order_id alone isn't
    // reliable here: Warehouse exports sometimes carry an unresolved placeholder order_id (e.g.
    // "0") for an order that a CS's .db later has with its real order_id, and matching on both
    // together let that same physical order slip in twice as a duplicate row (confirmed live:
    // 40 duplicate orders, Rp12.4jt of double-counted GMV, all sharing this exact signature).
    // No update on match here (unlike customers) — an existing order's id is just reused as-is.
    function orderMatchKey(o: Row): string | null {
      const refNo = o.reference_no as string | null
      if (refNo) return `r:${refNo}`
      const orderId = o.order_id as string | null
      return orderId ? `o:${orderId}` : null
    }

    const orders = await src.select<Row[]>('SELECT * FROM orders')
    const orderKeyToRows = new Map<string, Row[]>()
    const orderNoKeyRows: Row[] = []
    for (const o of orders) {
      const k = orderMatchKey(o)
      if (k == null) { orderNoKeyRows.push(o); continue }
      const arr = orderKeyToRows.get(k)
      if (arr) arr.push(o); else orderKeyToRows.set(k, [o])
    }

    const refNoKeys = [...orderKeyToRows.keys()].filter(k => k.startsWith('r:')).map(k => k.slice(2))
    const orderIdKeys = [...orderKeyToRows.keys()].filter(k => k.startsWith('o:')).map(k => k.slice(2))
    const refNoIdMap = await fetchIdMapBy('orders', 'reference_no', refNoKeys)
    const orderIdFallbackMap = new Map<string, number>()
    for (const part of chunk([...new Set(orderIdKeys)], CHUNK_SIZE)) {
      const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
      const rows = await lead.select<{ id: number, order_id: string }[]>(
        `SELECT id, order_id FROM orders WHERE reference_no IS NULL AND order_id IN (${placeholders})`, part
      )
      for (const r of rows) if (!orderIdFallbackMap.has(r.order_id)) orderIdFallbackMap.set(r.order_id, r.id)
    }

    const orderIdMap = new Map<number, number>()
    const newlyInsertedOrderIds: number[] = []
    const destOrderCols = await getTableColumns('orders')
    const orderBaseCols = orders.length > 0
      ? Object.keys(orders[0]).filter(c => destOrderCols.has(c) && c !== 'id' && c !== 'customer_id' && c !== 'import_batch_id')
      : []
    const orderInsertCols = [...orderBaseCols, 'customer_id', 'import_batch_id']

    function withRemappedCustomer(o: Row): Row {
      const newCustomerId = o.customer_id ? customerIdMap.get(o.customer_id as number) ?? null : null
      return { ...o, customer_id: newCustomerId, import_batch_id: null }
    }

    const keysNeedingInsert: string[] = []
    const reprRowByKey = new Map<string, Row>()
    for (const [k, rowsForKey] of orderKeyToRows) {
      const existingId = k.startsWith('r:') ? refNoIdMap.get(k.slice(2)) : orderIdFallbackMap.get(k.slice(2))
      if (existingId != null) {
        for (const o of rowsForKey) orderIdMap.set(o.id as number, existingId)
      } else {
        keysNeedingInsert.push(k)
        reprRowByKey.set(k, rowsForKey[0])
      }
    }

    const reprRows = keysNeedingInsert.map(k => withRemappedCustomer(reprRowByKey.get(k)!))
    const newOrderIds = await batchInsert('orders', orderInsertCols, reprRows)
    keysNeedingInsert.forEach((k, i) => {
      const newId = newOrderIds[i]
      newlyInsertedOrderIds.push(newId)
      for (const o of orderKeyToRows.get(k)!) orderIdMap.set(o.id as number, newId)
    })

    // Orders with neither reference_no nor order_id: always distinct inserts, never matched.
    if (orderNoKeyRows.length > 0) {
      const ids = await batchInsert('orders', orderInsertCols, orderNoKeyRows.map(withRemappedCustomer))
      orderNoKeyRows.forEach((o, i) => {
        orderIdMap.set(o.id as number, ids[i])
        newlyInsertedOrderIds.push(ids[i])
      })
    }
    const ordersInserted = newlyInsertedOrderIds.length

    // 3. onboarding / follow_ups — dedupe by (new order_id, stage). Update-on-match (not
    // insert-only): contact_status/status/note etc. change as CS works the row over time, so an
    // existing match needs its columns refreshed, not just skipped. Same shape as the customers
    // step above — one preload query, one chunked UPDATE-from-VALUES, one chunked INSERT.
    for (const table of ['onboarding', 'follow_ups'] as const) {
      const rows = await src.select<Row[]>(`SELECT * FROM ${table}`)
      const mapped: Row[] = []
      for (const r of rows) {
        const newOrderId = r.order_id ? orderIdMap.get(r.order_id as number) : undefined
        if (newOrderId == null) continue
        const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null
        mapped.push({ ...r, order_id: newOrderId, customer_id: newCustomerId })
      }

      // Two source rows sharing an (order_id, stage) pair: last-seen wins, same reasoning as the
      // customers step's phoneToLastRow collapse.
      const keyToLastRow = new Map<string, Row>()
      for (const r of mapped) keyToLastRow.set(`${r.order_id}:${r.stage}`, r)

      const orderIdsInPlay = [...new Set(mapped.map(r => r.order_id as number))]
      const existingIdByKey = new Map<string, number>()
      for (const part of chunk(orderIdsInPlay, CHUNK_SIZE)) {
        const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
        const rows2 = await lead.select<{ id: number, order_id: number, stage: number }[]>(
          `SELECT id, order_id, stage FROM ${table} WHERE order_id IN (${placeholders})`, part
        )
        for (const r of rows2) existingIdByKey.set(`${r.order_id}:${r.stage}`, r.id)
      }

      const destCols = await getTableColumns(table)
      const cols = keyToLastRow.size > 0
        ? Object.keys([...keyToLastRow.values()][0]).filter(c => destCols.has(c) && c !== 'id' && c !== 'order_id' && c !== 'stage')
        : []

      const toUpdate: { id: number, row: Row }[] = []
      const toInsert: Row[] = []
      for (const [key, row] of keyToLastRow) {
        const existingId = existingIdByKey.get(key)
        if (existingId != null) toUpdate.push({ id: existingId, row })
        else toInsert.push(row)
      }

      for (const part of chunk(toUpdate, CHUNK_SIZE)) {
        const values: unknown[] = []
        const rowsSql = part.map(u => {
          const base = values.length
          values.push(u.id, ...cols.map(c => u.row[c] ?? null))
          return `(${[base + 1, ...cols.map((_, i) => base + 2 + i)].map(n => `$${n}`).join(',')})`
        })
        const setClause = cols.map((c, i) => `${c}=v.column${i + 2}`).join(', ')
        await lead.execute(
          `UPDATE ${table} SET ${setClause} FROM (VALUES ${rowsSql.join(',')}) AS v WHERE ${table}.id = v.column1`,
          values
        )
      }

      const insertCols = toInsert.length > 0 ? Object.keys(toInsert[0]).filter(c => destCols.has(c) && c !== 'id') : []
      await batchInsert(table, insertCols, toInsert)
    }

    // 4. return_alerts — inserted per (new order_id, category), but the CS's handling state is
    // merged onto the whole ORDER. Two different keys on purpose:
    //
    // - INSERT keeps `category` in the key so a lifecycle row Lead has never seen still arrives
    //   without duplicating one it already holds.
    // - The handling merge is keyed on order_id alone. `category` is a stage in one package's
    //   life (problem → return_process → returned) and importWarehouse.ts adds a NEW row per
    //   stage instead of promoting the existing one, so a single physical return can hold up to
    //   three alert rows. CS closes the one they were shown; keyed on (order_id, category) the
    //   siblings stayed open forever and Lead kept reporting the order as untouched. Measured on
    //   the live Lead db 2026-09-08: 189 orders held a handled and an unhandled row at once, and
    //   224 open rows belonged to an order the CS had already worked.
    //
    // Recency is `handled_at` whenever the CS touched the row, NOT `is_handled = 1`. A
    // `delivery_attempt` resolution deliberately leaves is_handled = 0 (fairtrack-cs's
    // markHandled keeps the alert queued for the next attempt), so gating the merge on
    // is_handled dropped every "sudah dicoba kirim ulang" on the floor — exactly the work CS
    // reported doing and Lead reported never seeing. The 2026-09-01/03 CS reports carry 107 such
    // rows between them; Lead held 28, all of which had arrived through the INSERT path.
    const returnAlerts = await src.select<Row[]>('SELECT * FROM return_alerts')
    const mappedAlerts: Row[] = []
    for (const r of returnAlerts) {
      const newOrderId = r.order_id ? orderIdMap.get(r.order_id as number) : undefined
      if (newOrderId == null) continue
      const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null
      mappedAlerts.push({ ...r, order_id: newOrderId, customer_id: newCustomerId })
    }
    const alertOrderIds = [...new Set(mappedAlerts.map(r => r.order_id as number))]

    // What Lead already holds, in the two shapes the two keys need: the (order_id, category)
    // pairs so the insert can skip them, and the newest handling timestamp per order so an older
    // CS export can never overwrite a newer handling record.
    const existingAlertKeys = new Set<string>()
    const leadHandledAt = new Map<number, string>()
    for (const part of chunk(alertOrderIds, CHUNK_SIZE)) {
      const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
      const rows = await lead.select<{ order_id: number, category: string, handled_at: string | null }[]>(
        `SELECT order_id, category, handled_at FROM return_alerts WHERE order_id IN (${placeholders})`, part
      )
      for (const r of rows) {
        existingAlertKeys.add(`${r.order_id}:${r.category}`)
        if (!r.handled_at) continue
        const prev = leadHandledAt.get(r.order_id)
        if (prev == null || r.handled_at > prev) leadHandledAt.set(r.order_id, r.handled_at)
      }
    }

    // CS files do not arrive in date order (the import log shows a 07-28 export merged after an
    // 08-04 one), so the newest handled_at wins per order, both within this batch and against
    // what Lead already has. A row the CS never touched carries no handled_at and never competes.
    const bestAlertPerOrder = new Map<number, Row>()
    for (const r of mappedAlerts) {
      const handledAt = r.handled_at as string | null
      if (!handledAt) continue
      const orderId = r.order_id as number
      const prev = bestAlertPerOrder.get(orderId)
      if (!prev || handledAt > (prev.handled_at as string)) bestAlertPerOrder.set(orderId, r)
    }

    const alertsToInsert: Row[] = []
    const seenInsertKeys = new Set<string>()
    for (const r of mappedAlerts) {
      const key = `${r.order_id}:${r.category}`
      if (existingAlertKeys.has(key) || seenInsertKeys.has(key)) continue
      seenInsertKeys.add(key)
      alertsToInsert.push(r)
    }
    const destAlertCols = await getTableColumns('return_alerts')
    const alertCols = alertsToInsert.length > 0 ? Object.keys(alertsToInsert[0]).filter(c => destAlertCols.has(c) && c !== 'id') : []
    await batchInsert('return_alerts', alertCols, alertsToInsert)

    // Only the columns the CS actually owns. order_id/customer_id/category are the merge key,
    // and reason_return/detected_at belong to the warehouse import that raised the alert — Lead
    // must keep its own values for those.
    //
    // Matched on order_id and run AFTER the inserts above, so a sibling row that arrived a moment
    // ago under an earlier category is brought to the same handling state as the rest of its
    // order rather than being left behind as a fresh open alert.
    const ALERT_MERGE_COLS = ['is_handled', 'handling_note', 'handled_at', 'resolution', 'note'].filter(c => destAlertCols.has(c))
    const alertsToUpdate = [...bestAlertPerOrder.entries()]
      .filter(([orderId, r]) => (leadHandledAt.get(orderId) ?? '') < (r.handled_at as string))
      .map(([orderId, row]) => ({ orderId, row }))
    for (const part of chunk(alertsToUpdate, CHUNK_SIZE)) {
      const values: unknown[] = []
      const rowsSql = part.map(u => {
        const base = values.length
        values.push(u.orderId, ...ALERT_MERGE_COLS.map(c => u.row[c] ?? null))
        return `(${[base + 1, ...ALERT_MERGE_COLS.map((_, i) => base + 2 + i)].map(n => `$${n}`).join(',')})`
      })
      const setClause = ALERT_MERGE_COLS.map((c, i) => `${c}=v.column${i + 2}`).join(', ')
      await lead.execute(
        `UPDATE return_alerts SET ${setClause} FROM (VALUES ${rowsSql.join(',')}) AS v WHERE return_alerts.order_id = v.column1`,
        values
      )
    }
    // 4b. return_handling_events — the append-only history behind "berapa kali sudah dicoba kirim
    // ulang". Step 4 above can only ever carry the LATEST handling of an alert, because that is
    // all `return_alerts` stores; every earlier delivery attempt was overwritten in the CS's own
    // database before the report was even written. fairtrack-cs 1.0.22 logs each markHandled into
    // its own table instead, and this merges it across.
    //
    // Skipped when the source has no such table, exactly like the todos step: CS machines update
    // on their own schedule, and a report from an older build must still import cleanly rather
    // than failing with "no such table". Those files simply contribute no events.
    let eventsMerged = 0
    const srcEventTable = await src.select<{ name: string }[]>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='return_handling_events'`
    )
    if (srcEventTable.length === 1) {
      const srcEvents = await src.select<Row[]>('SELECT * FROM return_handling_events')
      const mappedEvents: Row[] = []
      for (const r of srcEvents) {
        const newOrderId = r.order_id ? orderIdMap.get(r.order_id as number) : undefined
        if (newOrderId == null) continue
        const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null
        // alert_id is dropped rather than remapped: it identifies a row in the CS's database, and
        // step 4 merges handling per order, so there is no single Lead alert row it corresponds
        // to. (order_id, handled_at, resolution) is the identity that survives — see db.ts.
        mappedEvents.push({ ...r, order_id: newOrderId, customer_id: newCustomerId, alert_id: null })
      }
      const destEventCols = await getTableColumns('return_handling_events')
      const eventCols = mappedEvents.length > 0
        ? Object.keys(mappedEvents[0]).filter(c => destEventCols.has(c) && c !== 'id')
        : []
      // INSERT OR IGNORE against the UNIQUE merge key, so re-importing a file — or two CS whose
      // reports both cover the same order — cannot inflate an attempt count. Counted by asking
      // the table, not by assuming every row inserted: the ignored duplicates must not be
      // reported to the user as merged work.
      const before = await countEvents(lead)
      await batchInsertOrIgnore('return_handling_events', eventCols, mappedEvents)
      eventsMerged = await countEvents(lead) - before
    }
    const returnsMerged = alertsToUpdate.length + alertsToInsert.length + eventsMerged

    // 5. daily_tracker — dedupe by (cs_name, phone, track_date, created_at), stamp cs_name.
    // cs_name is constant for the whole file, so scoping the existence preload to it is an exact
    // match of the original per-row WHERE clause, not an approximation.
    const trackerRows = await src.select<Row[]>('SELECT * FROM daily_tracker')
    const mappedTracker: Row[] = trackerRows.map(r => {
      const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null
      return { ...r, customer_id: newCustomerId, cs_name: csName }
    })
    const existingTrackerKeys = new Set<string>()
    {
      const rows = await lead.select<{ customer_phone: string | null, track_date: string, created_at: string }[]>(
        `SELECT customer_phone, track_date, created_at FROM daily_tracker WHERE cs_name=$1`, [csName]
      )
      for (const r of rows) existingTrackerKeys.add(`${r.customer_phone}:${r.track_date}:${r.created_at}`)
    }
    const seenTrackerKeys = new Set<string>()
    const trackerToInsert: Row[] = []
    for (const r of mappedTracker) {
      const key = `${r.customer_phone}:${r.track_date}:${r.created_at}`
      if (existingTrackerKeys.has(key) || seenTrackerKeys.has(key)) continue
      seenTrackerKeys.add(key)
      trackerToInsert.push(r)
    }
    const destTrackerCols = await getTableColumns('daily_tracker')
    const trackerCols = trackerToInsert.length > 0 ? Object.keys(trackerToInsert[0]).filter(c => destTrackerCols.has(c) && c !== 'id') : []
    await batchInsert('daily_tracker', trackerCols, trackerToInsert)

    // 5b. Daily badges (FT CS 1.0.43+). Absent in older files; replaced per (cs, day, badge).
    if (csName) await mergeCsAchievements(src, csName)

    // 6. everpro_blasts — dedupe by (to_number, created_at_wib, broadcast_name), insert-only.
    const blasts = await src.select<Row[]>('SELECT * FROM everpro_blasts')
    const mappedBlasts: Row[] = blasts.map(r => {
      const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null
      return { ...r, customer_id: newCustomerId, import_batch_id: null }
    })
    const toNumbers = [...new Set(mappedBlasts.map(r => r.to_number as string).filter(Boolean))]
    const existingBlastKeys = new Set<string>()
    for (const part of chunk(toNumbers, CHUNK_SIZE)) {
      const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
      const rows = await lead.select<{ to_number: string, created_at_wib: string, broadcast_name: string }[]>(
        `SELECT to_number, created_at_wib, broadcast_name FROM everpro_blasts WHERE to_number IN (${placeholders})`, part
      )
      for (const r of rows) existingBlastKeys.add(`${r.to_number}:${r.created_at_wib}:${r.broadcast_name}`)
    }
    const seenBlastKeys = new Set<string>()
    const blastsToInsert: Row[] = []
    for (const r of mappedBlasts) {
      const key = `${r.to_number}:${r.created_at_wib}:${r.broadcast_name}`
      if (existingBlastKeys.has(key) || seenBlastKeys.has(key)) continue
      seenBlastKeys.add(key)
      blastsToInsert.push(r)
    }
    const destBlastCols = await getTableColumns('everpro_blasts')
    const blastCols = blastsToInsert.length > 0 ? Object.keys(blastsToInsert[0]).filter(c => destBlastCols.has(c) && c !== 'id') : []
    await batchInsert('everpro_blasts', blastCols, blastsToInsert)

    // 7. dead_customers — one row per customer_id, update-on-match (category/status/note change
    // as CS's win-back attempt progresses, so Lead should end up with the latest state).
    // Older CS .db exports predate this table entirely (feature added later) — querying a
    // table that was never created throws "no such table", which used to abort the whole
    // import right before calculateRFM/runDuplicateDetection ran, even though every earlier
    // step (including daily_tracker) had already committed successfully. Skip the block
    // instead of crashing when the source file simply never had the feature.
    const srcHasDeadCustomers = await src.select<{ name: string }[]>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='dead_customers'`
    )
    const deadCustomers = srcHasDeadCustomers.length > 0 ? await src.select<Row[]>('SELECT * FROM dead_customers') : []
    const mappedDead: Row[] = []
    for (const r of deadCustomers) {
      const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) : undefined
      if (newCustomerId == null) continue
      mappedDead.push({ ...r, customer_id: newCustomerId })
    }
    // The source table holds at most one row per SOURCE customer_id, but that is not the same as
    // one row per DEST customer_id: `customerIdMap` resolves customers by normalized phone, and
    // fairtrack-cs only indexes `customers.customer_phone`, it does not make it UNIQUE. Two source
    // customers whose phones normalize to the same number (`0812…` and `62812…` are distinct raw
    // strings, one number) therefore collapse onto a single dest customer, and both of their
    // dead_customers rows arrive here carrying the same customer_id.
    //
    // Splitting those into "update the existing id" vs "insert the rest" cannot express that: both
    // rows are new, both get inserted, and the second one trips
    // `UNIQUE constraint failed: dead_customers.customer_id` — which aborted the import after
    // steps 1-6 had already committed, leaving the file half-merged with calculateRFM and
    // runDuplicateDetection never reached.
    //
    // An upsert keyed on customer_id states the intent directly and is immune to both that case
    // and the pre-existing-row case. SQLite applies the rows of one multi-row INSERT in order, so
    // a within-statement collision takes the DO UPDATE branch: last occurrence wins, which is the
    // same last-seen-wins rule the customers step above uses for duplicate phones.
    const destDeadCols = await getTableColumns('dead_customers')
    const deadCols = mappedDead.length > 0
      ? Object.keys(mappedDead[0]).filter(c => destDeadCols.has(c) && c !== 'id')
      : []
    await batchUpsert('dead_customers', deadCols, 'customer_id', mappedDead)

    // 8. todos / todo_customers — the CS's own work lists, plus the one-row-per-customer contact
    // log kept against them (fairtrack-cs's addCustomerContact fills status/channel/contacted_at).
    // Monitor CS counts those contacts alongside onboarding/follow-up/manual, so without this step
    // the To Do column reads 0 for work the CS really did.
    //
    // Upserted on source_key rather than insert-only: a list's status and a customer's contact
    // state both keep changing after the row first arrives, and the CS side stays the source of
    // truth for them. Skipped entirely when the file carries no cs_name — the merge key is built
    // from it, and `null#1` would collide across every unnamed export.
    const srcTodoTables = await src.select<{ name: string }[]>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('todos','todo_customers')`
    )
    if (csName && srcTodoTables.length === 2) {
      const srcTodos = await src.select<Row[]>('SELECT * FROM todos')
      const mappedTodos: Row[] = srcTodos.map(r => ({ ...r, cs_name: csName, source_key: `${csName}#${r.id}` }))
      const destTodoCols = await getTableColumns('todos')
      const todoCols = mappedTodos.length > 0
        ? Object.keys(mappedTodos[0]).filter(c => destTodoCols.has(c) && c !== 'id')
        : []
      await batchUpsert('todos', todoCols, 'source_key', mappedTodos)

      // Re-read the ids rather than trusting batchUpsert's insert order: an upsert that took the
      // DO UPDATE branch keeps the row's existing id, which no insert-order arithmetic can know.
      const todoIdMap = await fetchIdMapBy('todos', 'source_key', mappedTodos.map(r => r.source_key as string))

      const srcTodoCustomers = await src.select<Row[]>('SELECT * FROM todo_customers')
      const mappedTodoCustomers: Row[] = []
      for (const r of srcTodoCustomers) {
        const newTodoId = r.todo_id != null ? todoIdMap.get(`${csName}#${r.todo_id}`) : undefined
        if (newTodoId == null) continue
        const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null
        mappedTodoCustomers.push({
          ...r, todo_id: newTodoId, customer_id: newCustomerId,
          cs_name: csName, source_key: `${csName}#${r.id}`,
        })
      }
      const destTodoCustCols = await getTableColumns('todo_customers')
      const todoCustCols = mappedTodoCustomers.length > 0
        ? Object.keys(mappedTodoCustomers[0]).filter(c => destTodoCustCols.has(c) && c !== 'id')
        : []
      await batchUpsert('todo_customers', todoCustCols, 'source_key', mappedTodoCustomers)
    }

    await calculateRFM()
    if (!opts.skipCltvRefresh) await refreshCltvSafely()
    const duplicatesFound = await runDuplicateDetection(newlyInsertedOrderIds)

    // Counts return handling too. It used to be customers + orders only, which reported "0 rows
    // merged" for a file whose entire contribution was return handling — 12 of the 14 files in
    // the 2026-09-07 batch logged 0 that way, leaving no signal at all that the returns loop was
    // broken.
    const rowsMerged = customersInserted + ordersInserted + returnsMerged
    await lead.execute(
      'INSERT INTO cs_db_imports (cs_name, filename, file_hash, is_valid, rows_merged) VALUES ($1,$2,$3,$4,$5)',
      [csName, filename, hash, 1, rowsMerged]
    )

    return { isValid: true, csName, rowsMerged, ordersInserted, customersInserted, returnsMerged, duplicatesFound }
  } catch (e) {
    await lead.execute(
      'INSERT INTO cs_db_imports (cs_name, filename, file_hash, is_valid, rows_merged) VALUES ($1,$2,$3,$4,$5)',
      [null, filename, hash, 0, 0]
    )
    throw e
  } finally {
    await source.dispose()
  }
}

// Rows merged from a CS .db aren't tagged with an import batch id (see the customer_id/
// import_batch_id: null mapping above), so unlike deleteImportBatch there's no way to undo the
// merge itself here — this only clears the history log entry.
export async function deleteDbImportRecord(id: number): Promise<void> {
  await getDB().execute('DELETE FROM cs_db_imports WHERE id=$1', [id])
}
