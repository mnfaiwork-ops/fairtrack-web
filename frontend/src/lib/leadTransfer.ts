import { copyFile, stat, remove, exists } from '@tauri-apps/plugin-fs'
import { appConfigDir, appLocalDataDir, join } from '@tauri-apps/api/path'
import { invoke } from '@tauri-apps/api/core'
import Database from '@tauri-apps/plugin-sql'
import { getDB, logExport } from './db'
import { calculateRFM } from './rfm'
import { refreshCltvSafely } from './cltvEngine'
import { runDuplicateDetection } from './duplicateDetection'
import {
  chunk, loadSourceDb, getTableColumns, insertRow, batchInsert, batchInsertOrIgnore,
  batchUpsert, fetchIdMapBy, CHUNK_SIZE, type Row,
} from './dbMerge'

/**
 * Lead-to-Lead report transfer.
 *
 * The day-to-day data lives on the CRM Lead's machine: they are the one importing warehouse
 * exports and merging CS reports. A manager running their own copy of this app has no route to
 * that data at all — the CS .db import on the Import Data page takes a *CS* export, not another
 * Lead's database, and mixing the two there would make an already busy page mean two different
 * things.
 *
 * So the Lead exports their whole database as one gzipped .db and the manager merges it in under
 * Pengaturan. Deliberately a merge rather than a restore: a manager can receive from more than one
 * Lead (one per brand) and the same Lead every week, and a restore would make each new file
 * destroy the last one's contribution.
 */

/** Stamped into the exported file's own app_config so the receiving side can recognise it. */
const EXPORT_KIND = 'lead_report'

/**
 * Tables the merge walks, in the order it walks them. Anything not listed is deliberately left
 * behind — see the comments at each step in mergeLeadDb().
 */
export interface LeadReportMeta {
  /** Who exported it, from the sender's `lead_name` config (falling back to their login). */
  leadName: string | null
  exportedAt: string | null
  customers: number
  orders: number
  /** False when the file is readable but is not a Lead database at all. */
  isValid: boolean
  /** Set when the file is a *CS* export, so the UI can point at Import Data instead. */
  looksLikeCsExport: boolean
  errorMessage?: string
}

async function readConfigValue(db: Database, key: string): Promise<string | null> {
  const rows = await db.select<{ value: string }[]>('SELECT value FROM app_config WHERE key=$1', [key])
  return rows[0]?.value ?? null
}

async function tableExists(db: Database, name: string): Promise<boolean> {
  const rows = await db.select<{ name: string }[]>(
    `SELECT name FROM sqlite_master WHERE type='table' AND name=$1`, [name]
  )
  return rows.length > 0
}

/** Upsert on `id`, letting an incoming row replace ours only when it was synced more recently. */
async function upsertNewerSync(table: 'kirimdev_conversations' | 'kirimdev_messages' | 'kirimdev_broadcasts' | 'kirimdev_broadcast_recipients', rows: Row[]): Promise<void> {
  if (rows.length === 0) return
  const destCols = await getTableColumns(table)
  const cols = Object.keys(rows[0]).filter(c => destCols.has(c))
  const updates = cols.filter(c => c !== 'id' && c !== 'customer_id').map(c => `${c}=excluded.${c}`)
  if (cols.includes('customer_id')) updates.push(`customer_id=COALESCE(excluded.customer_id, ${table}.customer_id)`)
  for (const part of chunk(rows, CHUNK_SIZE)) {
    const values: unknown[] = []
    const tuples = part.map(row => {
      const base = values.length
      for (const c of cols) values.push(row[c] ?? null)
      return `(${cols.map((_, i) => `$${base + i + 1}`).join(',')})`
    })
    await getDB().execute(
      `INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')}
       ON CONFLICT(id) DO UPDATE SET ${updates.join(', ')}
       WHERE excluded.synced_at > COALESCE(${table}.synced_at, '')`,
      values
    )
  }
}

/**
 * The rows of `rows` whose key is not already in `have`, adding each key as it goes so that two
 * source rows sharing a key yield only the first. Used by the Lead-only tables in step 9, none of
 * which has a UNIQUE constraint an upsert could target.
 */
function pickNew(rows: Row[], have: Set<string>, key: (r: Row) => string): Row[] {
  const out: Row[] = []
  for (const r of rows) {
    const k = key(r)
    if (have.has(k)) continue
    have.add(k)
    out.push(r)
  }
  return out
}

async function countRows(db: Database, table: string): Promise<number> {
  const [row] = await db.select<{ c: number }[]>(`SELECT COUNT(*) AS c FROM ${table}`)
  return row?.c ?? 0
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** The sender's own name, for stamping into the file. Falls back to whoever is logged in. */
export async function getLeadName(): Promise<string> {
  const d = getDB()
  const rows = await d.select<{ value: string }[]>(
    "SELECT value FROM app_config WHERE key IN ('lead_name','session_user') ORDER BY key='lead_name' DESC"
  )
  return rows[0]?.value ?? ''
}

export async function setLeadName(name: string): Promise<void> {
  await getDB().execute(
    "INSERT INTO app_config (key, value) VALUES ('lead_name', $1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    [name]
  )
}

export interface LeadExportResult {
  path: string
  /** Size of the .db.gz actually handed to the user. */
  compressedBytes: number
  rawBytes: number
}

/**
 * Writes the whole live database to `destPath` as a compacted, gzipped .db.
 *
 * The compaction is not cosmetic: a working Lead database carries free pages from every deleted
 * import batch plus a set of indexes the receiving side rebuilds for itself, and this file has to
 * travel by WhatsApp or Drive. Dropping the indexes and VACUUMing before gzip is what takes it from
 * tens of megabytes to something sendable.
 *
 * Never touches the live file. Everything below happens on a private copy, so a failure anywhere —
 * a full disk mid-VACUUM, a cancelled save dialog — cannot leave the Lead's own database altered.
 */
export async function exportLeadReport(destPath: string, leadName: string): Promise<LeadExportResult> {
  const d = getDB()
  // WAL mode means recent writes can still be sitting in the -wal sidecar rather than the .db
  // itself. Without this checkpoint the copy below would be missing exactly the newest work — the
  // part the manager is waiting for.
  await d.execute('PRAGMA wal_checkpoint(TRUNCATE)')

  const srcPath = await join(await appConfigDir(), 'fairtrack-lead.db')
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const workPath = await join(await appLocalDataDir(), `lead-export-${nonce}.db`)

  // copyFile, not readFile+writeFile: a working Lead database runs to ~190 MB, and pulling that
  // through the webview as a Uint8Array — twice, once to read and once to write — is a large
  // allocation for a copy the OS can do itself.
  await copyFile(srcPath, workPath)

  let work: Database | null = null
  try {
    work = await Database.load(`sqlite:${workPath}`)

    await work.execute(
      `INSERT INTO app_config (key, value) VALUES ('export_kind', $1) ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [EXPORT_KIND]
    )
    await work.execute(
      `INSERT INTO app_config (key, value) VALUES ('export_lead_name', $1) ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [leadName]
    )
    await work.execute(
      `INSERT INTO app_config (key, value) VALUES ('exported_at', datetime('now','localtime')) ON CONFLICT(key) DO UPDATE SET value=excluded.value`
    )
    // session_user is whoever happens to be logged in on the sender's machine. Leaving it in would
    // let a merge overwrite the receiver's own logged-in user with a name that means nothing there.
    await work.execute("DELETE FROM app_config WHERE key IN ('session_user','active_brand')")

    // Indexes are dead weight in a file that is only ever read table-by-table (the merge does
    // `SELECT * FROM <table>`, never a keyed lookup) and rebuilt from scratch on the receiving
    // side by db.ts. sqlite_autoindex_* back UNIQUE/PRIMARY KEY constraints and cannot be dropped.
    const indexes = await work.select<{ name: string }[]>(
      `SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_autoindex_%' AND sql IS NOT NULL`
    )
    for (const idx of indexes) await work.execute(`DROP INDEX IF EXISTS "${idx.name}"`)

    // VACUUM must run outside any transaction and rewrites the file in place — which is why all of
    // this is happening on the copy.
    await work.execute('VACUUM')
    // The copy inherited WAL mode, so VACUUM's rewrite lands in a -wal sidecar. Closing the last
    // connection normally checkpoints it back, but the file is gzipped straight after and the
    // sidecar is deleted — an un-checkpointed WAL would mean shipping a database missing the very
    // rewrite that was supposed to shrink it. Asking explicitly costs nothing and removes the
    // dependency on close-time behaviour.
    await work.execute('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    // Scoped to this file's own pool. A bare close() would tear down the live fairtrack-lead.db
    // pool as well and freeze every page in the app (see dbMerge.ts's dispose).
    if (work) await work.close(work.path).catch(() => { /* best-effort */ })
  }

  const rawBytes = (await stat(workPath)).size
  const compressedBytes = await invoke<number>('gzip_file', { src: workPath, dest: destPath })

  for (const p of [workPath, `${workPath}-wal`, `${workPath}-shm`]) {
    if (await exists(p)) await remove(p).catch(() => { /* best-effort */ })
  }

  await logExport('lead_report', destPath.split(/[/\\]/).pop() ?? 'lead_report.db.gz', compressedBytes, null)
  return { path: destPath, compressedBytes, rawBytes }
}

// ---------------------------------------------------------------------------
// Verify
// ---------------------------------------------------------------------------

/**
 * Inspects a picked file without writing anything, so the UI can show what is about to be merged.
 *
 * Accepts two shapes on purpose: a stamped export from the button above, and a plain Pengaturan
 * backup of a Lead database (which carries no stamp, because it predates this feature and is what
 * a Lead will reach for if they miss the new button). `lead_users` is the tell — it is created only
 * by this app, never by fairtrack-cs.
 */
export async function verifyLeadReport(filePath: string): Promise<LeadReportMeta> {
  let src: Awaited<ReturnType<typeof loadSourceDb>> | null = null
  try {
    src = await loadSourceDb(filePath)
    const { db } = src

    const isLead = await tableExists(db, 'lead_users')
    if (!isLead) {
      const csName = (await tableExists(db, 'app_config')) ? await readConfigValue(db, 'cs_name') : null
      return {
        leadName: csName, exportedAt: null, customers: 0, orders: 0,
        isValid: false, looksLikeCsExport: csName != null,
        errorMessage: csName != null
          ? `File ini laporan CS (${csName}), bukan laporan Lead. Import lewat halaman Import Data.`
          : 'File ini bukan database FairTrack Lead.',
      }
    }

    return {
      leadName: (await readConfigValue(db, 'export_lead_name')) ?? (await readConfigValue(db, 'lead_name')),
      exportedAt: await readConfigValue(db, 'exported_at'),
      customers: await countRows(db, 'customers'),
      orders: await countRows(db, 'orders'),
      isValid: true,
      looksLikeCsExport: false,
    }
  } catch (e) {
    return {
      leadName: null, exportedAt: null, customers: 0, orders: 0,
      isValid: false, looksLikeCsExport: false, errorMessage: String(e),
    }
  } finally {
    await src?.dispose()
  }
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface LeadImportResult {
  leadName: string | null
  customersInserted: number
  ordersInserted: number
  returnsMerged: number
  /** Rows added to the Lead-only tables: mappings, segments, users, config. */
  settingsMerged: number
  duplicatesFound: number
}

/**
 * Merges another Lead's exported database into this one.
 *
 * Step-for-step the same shape as importCsDb()'s merge — the two files carry the same core tables
 * and the same dedup keys apply — with two differences that matter:
 *
 *  - Nothing is stamped with a CS name. A CS export's rows all belong to one CS, so that importer
 *    writes the name onto daily_tracker and into every todo's merge key. A Lead export already
 *    holds rows from every CS the sender ever merged, each carrying its own cs_name, so stamping
 *    would relabel all of them as one person.
 *  - It carries the Lead-only tables too (step 9): the CS pairings, saved segments, thresholds and
 *    tariffs. Without those the receiver's revenue and "whose book" figures would be computed with
 *    different mappings than the report they are checking against, and quietly disagree with it.
 */
export async function importLeadDb(filePath: string, filename: string): Promise<LeadImportResult> {
  const lead = getDB()
  const source = await loadSourceDb(filePath)
  const { db: src, hash } = source

  try {
    if (!await tableExists(src, 'lead_users')) {
      throw new Error('File ini bukan database FairTrack Lead.')
    }
    const leadName = (await readConfigValue(src, 'export_lead_name')) ?? (await readConfigValue(src, 'lead_name'))

    // 1. customers — matched by phone, every column refreshed from the sender on a match. Phone is
    // already normalised on both sides (both databases ran it through parser.ts on import), so
    // unlike the CS path there is nothing to re-normalise here.
    const customers = await src.select<Row[]>('SELECT * FROM customers')
    const destCustCols = await getTableColumns('customers')
    const custCols = customers.length > 0
      ? Object.keys(customers[0]).filter(c => destCustCols.has(c) && c !== 'id')
      : []

    const phoneToLastRow = new Map<string, Row>()
    for (const c of customers) {
      const phone = c.customer_phone as string | null
      if (phone) phoneToLastRow.set(phone, c)
    }
    const existingPhoneIds = await fetchIdMapBy('customers', 'customer_phone', [...phoneToLastRow.keys()])

    const custToUpdate: { id: number, row: Row }[] = []
    const custToInsert: { phone: string, row: Row }[] = []
    for (const [phone, row] of phoneToLastRow) {
      const existingId = existingPhoneIds.get(phone)
      if (existingId != null) custToUpdate.push({ id: existingId, row })
      else custToInsert.push({ phone, row })
    }

    for (const part of chunk(custToUpdate, CHUNK_SIZE)) {
      const values: unknown[] = []
      const rowsSql = part.map(u => {
        const base = values.length
        values.push(u.id, ...custCols.map(c => u.row[c] ?? null))
        return `(${[base + 1, ...custCols.map((_, i) => base + 2 + i)].map(n => `$${n}`).join(',')})`
      })
      const setClause = custCols.map((c, i) => `${c}=v.column${i + 2}`).join(', ')
      await lead.execute(
        `UPDATE customers SET ${setClause} FROM (VALUES ${rowsSql.join(',')}) AS v WHERE customers.id = v.column1`,
        values
      )
    }

    const newCustIds = await batchInsert('customers', custCols, custToInsert.map(t => t.row))
    const phoneToNewId = new Map<string, number>()
    custToInsert.forEach((t, i) => phoneToNewId.set(t.phone, newCustIds[i]))
    let customersInserted = custToInsert.length

    const nullPhoneIdMap = new Map<number, number>()
    for (const c of customers) {
      if (c.customer_phone) continue
      nullPhoneIdMap.set(c.id as number, await insertRow('customers', c))
      customersInserted++
    }

    const customerIdMap = new Map<number, number>()
    for (const c of customers) {
      const phone = c.customer_phone as string | null
      const newId = phone ? (existingPhoneIds.get(phone) ?? phoneToNewId.get(phone)!) : nullPhoneIdMap.get(c.id as number)!
      customerIdMap.set(c.id as number, newId)
    }

    // 2. orders — deduped on reference_no, falling back to order_id only when there is no
    // reference_no. Same rule and the same reason as importCsDb: a warehouse export can carry a
    // placeholder order_id ("0") for an order another file has under its real id, and matching on
    // the pair let the same physical order in twice.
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

    const refNoIdMap = await fetchIdMapBy('orders', 'reference_no', [...orderKeyToRows.keys()].filter(k => k.startsWith('r:')).map(k => k.slice(2)))
    const orderIdFallbackMap = new Map<string, number>()
    const orderIdKeys = [...orderKeyToRows.keys()].filter(k => k.startsWith('o:')).map(k => k.slice(2))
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

    // import_batch_id points at a row in the SENDER's import_batches table, which this merge does
    // not carry across — an id copied verbatim would point at whatever unrelated batch holds that
    // number here. Nulled, exactly as the CS path does, which is also why a merged row cannot be
    // rolled back with deleteImportBatch.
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

    const newOrderIds = await batchInsert('orders', orderInsertCols, keysNeedingInsert.map(k => withRemappedCustomer(reprRowByKey.get(k)!)))
    keysNeedingInsert.forEach((k, i) => {
      newlyInsertedOrderIds.push(newOrderIds[i])
      for (const o of orderKeyToRows.get(k)!) orderIdMap.set(o.id as number, newOrderIds[i])
    })

    if (orderNoKeyRows.length > 0) {
      const ids = await batchInsert('orders', orderInsertCols, orderNoKeyRows.map(withRemappedCustomer))
      orderNoKeyRows.forEach((o, i) => {
        orderIdMap.set(o.id as number, ids[i])
        newlyInsertedOrderIds.push(ids[i])
      })
    }
    const ordersInserted = newlyInsertedOrderIds.length

    // 3. onboarding / follow_ups — keyed on (order_id, stage), refreshed on a match: the sender
    // keeps working these rows after they first appear, so an existing one needs its columns
    // brought up to date rather than skipped.
    for (const table of ['onboarding', 'follow_ups'] as const) {
      const rows = await src.select<Row[]>(`SELECT * FROM ${table}`)
      const mapped: Row[] = []
      for (const r of rows) {
        const newOrderId = r.order_id ? orderIdMap.get(r.order_id as number) : undefined
        if (newOrderId == null) continue
        mapped.push({ ...r, order_id: newOrderId, customer_id: r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null })
      }

      const keyToLastRow = new Map<string, Row>()
      for (const r of mapped) keyToLastRow.set(`${r.order_id}:${r.stage}`, r)

      const existingIdByKey = new Map<string, number>()
      for (const part of chunk([...new Set(mapped.map(r => r.order_id as number))], CHUNK_SIZE)) {
        const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
        const existing = await lead.select<{ id: number, order_id: number, stage: number }[]>(
          `SELECT id, order_id, stage FROM ${table} WHERE order_id IN (${placeholders})`, part
        )
        for (const r of existing) existingIdByKey.set(`${r.order_id}:${r.stage}`, r.id)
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

    // 4. return_alerts — inserted per (order_id, category) so an unseen lifecycle stage still
    // arrives, but the handling state is merged onto the whole ORDER. One physical return can hold
    // up to three alert rows (importWarehouse adds a row per stage rather than promoting the
    // existing one); keyed on the pair, the siblings of the row a CS actually closed stayed open
    // forever. Recency is handled_at, not is_handled — a delivery_attempt resolution deliberately
    // leaves is_handled at 0.
    const returnAlerts = await src.select<Row[]>('SELECT * FROM return_alerts')
    const mappedAlerts: Row[] = []
    for (const r of returnAlerts) {
      const newOrderId = r.order_id ? orderIdMap.get(r.order_id as number) : undefined
      if (newOrderId == null) continue
      mappedAlerts.push({ ...r, order_id: newOrderId, customer_id: r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null })
    }

    const existingAlertKeys = new Set<string>()
    const leadHandledAt = new Map<number, string>()
    for (const part of chunk([...new Set(mappedAlerts.map(r => r.order_id as number))], CHUNK_SIZE)) {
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

    // reason_return and detected_at stay the receiver's: they belong to the warehouse import that
    // raised the alert, not to the CS handling it. (detected_at is import time, not case age —
    // case age comes from orders.order_at.)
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

    // 4b. return_handling_events — the append-only attempt history that return_alerts structurally
    // cannot hold. INSERT OR IGNORE against its UNIQUE key, so re-importing next week's report —
    // which contains all of this week's events again — cannot inflate an attempt count.
    let eventsMerged = 0
    if (await tableExists(src, 'return_handling_events')) {
      const srcEvents = await src.select<Row[]>('SELECT * FROM return_handling_events')
      const mappedEvents: Row[] = []
      for (const r of srcEvents) {
        const newOrderId = r.order_id ? orderIdMap.get(r.order_id as number) : undefined
        if (newOrderId == null) continue
        // alert_id identifies a row in the sender's database and handling is merged per order, so
        // there is no single row here it corresponds to. (order_id, handled_at, resolution) is the
        // identity that survives the trip.
        mappedEvents.push({ ...r, order_id: newOrderId, customer_id: r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null, alert_id: null })
      }
      const destEventCols = await getTableColumns('return_handling_events')
      const eventCols = mappedEvents.length > 0 ? Object.keys(mappedEvents[0]).filter(c => destEventCols.has(c) && c !== 'id') : []
      const before = await countRows(lead, 'return_handling_events')
      await batchInsertOrIgnore('return_handling_events', eventCols, mappedEvents)
      eventsMerged = await countRows(lead, 'return_handling_events') - before
    }
    const returnsMerged = alertsToUpdate.length + alertsToInsert.length + eventsMerged

    // 5. daily_tracker — keyed on (cs_name, phone, track_date, created_at). cs_name is read from
    // each source row, never stamped: a Lead export holds tracker rows from every CS the sender
    // merged, and overwriting that column would credit all of them to one person.
    const trackerRows = await src.select<Row[]>('SELECT * FROM daily_tracker')
    const mappedTracker: Row[] = trackerRows.map(r => ({
      ...r, customer_id: r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null,
    }))
    const trackerKey = (r: Row) => `${r.cs_name}:${r.customer_phone}:${r.track_date}:${r.created_at}`
    const existingTrackerKeys = new Set<string>()
    for (const part of chunk([...new Set(mappedTracker.map(r => r.cs_name as string))], CHUNK_SIZE)) {
      const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
      const rows = await lead.select<Row[]>(
        `SELECT cs_name, customer_phone, track_date, created_at FROM daily_tracker WHERE cs_name IN (${placeholders})`, part
      )
      for (const r of rows) existingTrackerKeys.add(trackerKey(r))
    }
    const seenTrackerKeys = new Set<string>()
    const trackerToInsert: Row[] = []
    for (const r of mappedTracker) {
      const key = trackerKey(r)
      if (existingTrackerKeys.has(key) || seenTrackerKeys.has(key)) continue
      seenTrackerKeys.add(key)
      trackerToInsert.push(r)
    }
    const destTrackerCols = await getTableColumns('daily_tracker')
    const trackerCols = trackerToInsert.length > 0 ? Object.keys(trackerToInsert[0]).filter(c => destTrackerCols.has(c) && c !== 'id') : []
    await batchInsert('daily_tracker', trackerCols, trackerToInsert)

    // 6. everpro_blasts — keyed on (to_number, created_at_wib, broadcast_name), insert-only: a send
    // either happened or it did not, there is no later state to refresh.
    //
    // Deduped by COUNT per key, not by set membership, because that key is not unique in real data:
    // Everpro's export really does carry several rows for one number in one broadcast at the same
    // second (measured on the live Lead db 2026-09-15: 19.000 of 255.354 rows — 7,4% — share a key
    // with at least one other row, up to 3 deep). Treating the key as unique would drop every one of
    // those on the floor and understate the blast bill in Pengaturan > Biaya Blast by the same 7,4%.
    //
    // So each key contributes `sourceCount - existingCount` rows, floored at zero. That is still
    // idempotent — the second import of the same file finds the counts already equal and inserts
    // nothing — while a genuinely new send under an existing key still gets through.
    const blasts = await src.select<Row[]>('SELECT * FROM everpro_blasts')
    const mappedBlasts: Row[] = blasts.map(r => ({
      ...r, customer_id: r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null, import_batch_id: null,
    }))
    const blastKey = (r: Row) => `${r.to_number}:${r.created_at_wib}:${r.broadcast_name}`
    const existingBlastCounts = new Map<string, number>()
    for (const part of chunk([...new Set(mappedBlasts.map(r => r.to_number as string).filter(Boolean))], CHUNK_SIZE)) {
      const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
      const rows = await lead.select<Row[]>(
        `SELECT to_number, created_at_wib, broadcast_name FROM everpro_blasts WHERE to_number IN (${placeholders})`, part
      )
      for (const r of rows) {
        const k = blastKey(r)
        existingBlastCounts.set(k, (existingBlastCounts.get(k) ?? 0) + 1)
      }
    }
    const blastsToInsert: Row[] = []
    const budgetByKey = new Map<string, number>()
    for (const r of mappedBlasts) {
      const key = blastKey(r)
      // Counts down from what the receiver already holds: the first N source rows for a key are
      // taken as the ones already present, and only the surplus is inserted.
      const alreadyHave = budgetByKey.get(key) ?? existingBlastCounts.get(key) ?? 0
      if (alreadyHave > 0) { budgetByKey.set(key, alreadyHave - 1); continue }
      budgetByKey.set(key, 0)
      blastsToInsert.push(r)
    }
    const destBlastCols = await getTableColumns('everpro_blasts')
    const blastCols = blastsToInsert.length > 0 ? Object.keys(blastsToInsert[0]).filter(c => destBlastCols.has(c) && c !== 'id') : []
    await batchInsert('everpro_blasts', blastCols, blastsToInsert)

    // 7. dead_customers — one row per customer, upserted. An upsert rather than a split into
    // update/insert because two source customers whose phones normalise to the same number collapse
    // onto one id here, and both of their rows would otherwise trip the UNIQUE constraint and abort
    // a merge that had already committed everything above it.
    const deadCustomers = (await tableExists(src, 'dead_customers')) ? await src.select<Row[]>('SELECT * FROM dead_customers') : []
    const mappedDead: Row[] = []
    for (const r of deadCustomers) {
      const newCustomerId = r.customer_id ? customerIdMap.get(r.customer_id as number) : undefined
      if (newCustomerId == null) continue
      mappedDead.push({ ...r, customer_id: newCustomerId })
    }
    const destDeadCols = await getTableColumns('dead_customers')
    const deadCols = mappedDead.length > 0 ? Object.keys(mappedDead[0]).filter(c => destDeadCols.has(c) && c !== 'id') : []
    await batchUpsert('dead_customers', deadCols, 'customer_id', mappedDead)

    // 8. todos / todo_customers — the sender's work lists plus the one-row-per-customer contact log
    // kept against them. Monitor CS counts those contacts, so skipping this step makes the To Do
    // column read 0 for work that was really done.
    //
    // Merged on source_key, whose shape depends on where the row came from. A row the sender merged
    // from a CS already carries `<cs_name>#<id>` and keeps it, so the same CS's work arriving by two
    // routes — straight from the CS, or relayed through the Lead — lands on one row instead of two.
    // A row the sender created themselves has no source_key at all (NULL, and SQLite treats every
    // NULL in a UNIQUE index as distinct), so it gets one synthesised from the sender's identity:
    // without it, every weekly report would insert the sender's own to-dos all over again.
    const senderUsers = await src.select<{ username: string }[]>('SELECT username FROM lead_users ORDER BY id LIMIT 1')
    const senderKey = leadName ?? senderUsers[0]?.username ?? 'lead'
    let settingsMerged = 0

    if (await tableExists(src, 'todos') && await tableExists(src, 'todo_customers')) {
      const srcTodos = await src.select<Row[]>('SELECT * FROM todos')
      const mappedTodos: Row[] = srcTodos.map(r => ({
        ...r, source_key: (r.source_key as string | null) ?? `lead:${senderKey}#${r.id}`,
      }))
      const destTodoCols = await getTableColumns('todos')
      const todoCols = mappedTodos.length > 0 ? Object.keys(mappedTodos[0]).filter(c => destTodoCols.has(c) && c !== 'id') : []
      await batchUpsert('todos', todoCols, 'source_key', mappedTodos)

      // Re-read the ids rather than trusting insert order: an upsert that took the DO UPDATE branch
      // kept the row's existing id, which no arithmetic over lastInsertId can know.
      const todoIdMap = await fetchIdMapBy('todos', 'source_key', mappedTodos.map(r => r.source_key as string))
      const srcKeyByTodoId = new Map<number, string>()
      for (const r of mappedTodos) srcKeyByTodoId.set(r.id as number, r.source_key as string)

      const srcTodoCustomers = await src.select<Row[]>('SELECT * FROM todo_customers')
      const mappedTodoCustomers: Row[] = []
      for (const r of srcTodoCustomers) {
        const parentKey = r.todo_id != null ? srcKeyByTodoId.get(r.todo_id as number) : undefined
        const newTodoId = parentKey != null ? todoIdMap.get(parentKey) : undefined
        if (newTodoId == null) continue
        mappedTodoCustomers.push({
          ...r,
          todo_id: newTodoId,
          customer_id: r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null,
          source_key: (r.source_key as string | null) ?? `lead:${senderKey}#${r.id}`,
        })
      }
      const destTodoCustCols = await getTableColumns('todo_customers')
      const todoCustCols = mappedTodoCustomers.length > 0 ? Object.keys(mappedTodoCustomers[0]).filter(c => destTodoCustCols.has(c) && c !== 'id') : []
      await batchUpsert('todo_customers', todoCustCols, 'source_key', mappedTodoCustomers)
    }

    // 9. The Lead-only tables — the part a CS report has nothing to say about.
    //
    // These are why the transfer carries the whole database rather than just the data tables. CS
    // pairings in particular are not labels: revenue is attributed through cs_new_mappings, so a
    // receiver running different mappings would compute different numbers from identical orders and
    // quietly disagree with the report they are checking.

    // app_config — the sender's thresholds, SKU prefixes and tariffs win, because the point is to
    // reproduce their figures. Three keys are held back: the two the export already strips
    // (session_user / active_brand, which are per-machine UI state, not settings), and the export
    // stamps themselves, which describe the file rather than the install.
    const CONFIG_SKIP = new Set(['session_user', 'active_brand', 'export_kind', 'export_lead_name', 'exported_at', 'lead_name'])
    const srcConfig = await src.select<{ key: string, value: string }[]>('SELECT key, value FROM app_config')
    const configRows = srcConfig.filter(r => !CONFIG_SKIP.has(r.key)).map(r => ({ key: r.key, value: r.value }))
    await batchUpsert('app_config', ['key', 'value'], 'key', configRows)
    settingsMerged += configRows.length

    // cs_new_mappings has no UNIQUE constraint to upsert against, so existing triples are read back
    // and only genuinely new ones inserted. Without the dedup, re-importing each week would stack
    // another copy of every pairing, and one order would then join to a CS several times over.
    if (await tableExists(src, 'cs_new_mappings')) {
      const srcMappings = await src.select<Row[]>('SELECT * FROM cs_new_mappings')
      const existing = await lead.select<Row[]>('SELECT cs_new_name, cs_retention_name, brand FROM cs_new_mappings')
      const key = (r: Row) => `${r.cs_new_name}|${r.cs_retention_name}|${r.brand ?? ''}`
      const have = new Set(existing.map(key))
      const toInsert = pickNew(srcMappings, have, key)
      const destCols = await getTableColumns('cs_new_mappings')
      const cols = toInsert.length > 0 ? Object.keys(toInsert[0]).filter(c => destCols.has(c) && c !== 'id') : []
      await batchInsert('cs_new_mappings', cols, toInsert)
      settingsMerged += toInsert.length
    }

    // saved_segments — deduped by (name, brand) so a segment the receiver already has is left
    // alone, including any edits they made to it.
    if (await tableExists(src, 'saved_segments')) {
      const srcSegments = await src.select<Row[]>('SELECT * FROM saved_segments')
      const existing = await lead.select<Row[]>('SELECT name, brand FROM saved_segments')
      const key = (r: Row) => `${r.name}|${r.brand ?? ''}`
      const have = new Set(existing.map(key))
      const toInsert = pickNew(srcSegments, have, key)
      const destCols = await getTableColumns('saved_segments')
      const cols = toInsert.length > 0 ? Object.keys(toInsert[0]).filter(c => destCols.has(c) && c !== 'id') : []
      await batchInsert('saved_segments', cols, toInsert)
      settingsMerged += toInsert.length
    }

    // everpro_broadcast_categories — broadcast_name is the primary key, and the category is a fact
    // about the WABA template used, so the sender's tagging is simply adopted.
    if (await tableExists(src, 'everpro_broadcast_categories')) {
      const rows = await src.select<Row[]>('SELECT * FROM everpro_broadcast_categories')
      const destCols = await getTableColumns('everpro_broadcast_categories')
      const cols = rows.length > 0 ? Object.keys(rows[0]).filter(c => destCols.has(c)) : []
      await batchUpsert('everpro_broadcast_categories', cols, 'broadcast_name', rows)
      settingsMerged += rows.length
    }

    // lead_users / cs_users — INSERT OR IGNORE against the UNIQUE username, never an upsert. An
    // upsert would overwrite the receiver's own password_hash with the sender's the moment the two
    // installs happen to share a username, locking the receiver out of their own app.
    for (const table of ['lead_users', 'cs_users'] as const) {
      if (!await tableExists(src, table)) continue
      const rows = await src.select<Row[]>(`SELECT * FROM ${table}`)
      const destCols = await getTableColumns(table)
      const cols = rows.length > 0 ? Object.keys(rows[0]).filter(c => destCols.has(c) && c !== 'id') : []
      await batchInsertOrIgnore(table, cols, rows)
    }

    // History tables the receiver reads but never writes: which CS reports the sender merged, and
    // which blast lists they exported. Informational, deduped on what makes each row unique.
    if (await tableExists(src, 'cs_db_imports')) {
      const rows = await src.select<Row[]>('SELECT * FROM cs_db_imports')
      const existing = await lead.select<Row[]>('SELECT file_hash, imported_at FROM cs_db_imports')
      const key = (r: Row) => `${r.file_hash}|${r.imported_at}`
      const have = new Set(existing.map(key))
      const toInsert = pickNew(rows, have, key)
      const destCols = await getTableColumns('cs_db_imports')
      const cols = toInsert.length > 0 ? Object.keys(toInsert[0]).filter(c => destCols.has(c) && c !== 'id') : []
      await batchInsert('cs_db_imports', cols, toInsert)
    }

    // 10. Kirimdev: keyed on Kirimdev's own ids. kirimdev_sync_state stays behind: it is this
    // install's sync bookmark, and adopting the sender's would make it skip messages it never pulled.
    if (await tableExists(src, 'kirimdev_accounts')) {
      // A receiver's own cs_name correction wins; new numbers arrive with the sender's.
      const accounts = await src.select<Row[]>('SELECT * FROM kirimdev_accounts')
      const accDest = await getTableColumns('kirimdev_accounts')
      const accCols = Object.keys(accounts[0] ?? {}).filter(c => accDest.has(c))
      await batchInsertOrIgnore('kirimdev_accounts', accCols, accounts)
      await batchUpsert('kirimdev_accounts', accCols.filter(c => c !== 'cs_name'), 'phone_number_id', accounts)

      const templates = await src.select<Row[]>('SELECT * FROM kirimdev_templates')
      const tplDest = await getTableColumns('kirimdev_templates')
      await batchInsertOrIgnore('kirimdev_templates', Object.keys(templates[0] ?? {}).filter(c => tplDest.has(c)), templates)

      const remap = (r: Row) => ({ ...r, customer_id: r.customer_id ? customerIdMap.get(r.customer_id as number) ?? null : null })
      for (const table of ['kirimdev_conversations', 'kirimdev_messages'] as const) {
        await upsertNewerSync(table, (await src.select<Row[]>(`SELECT * FROM ${table}`)).map(remap))
      }
      // A sender on an older version has no broadcast tables yet.
      for (const table of ['kirimdev_broadcasts', 'kirimdev_broadcast_recipients'] as const) {
        if (await tableExists(src, table)) await upsertNewerSync(table, (await src.select<Row[]>(`SELECT * FROM ${table}`)).map(remap))
      }
    }

    // Deliberately NOT carried across:
    //  - import_batches / export_log: they describe file operations on the sender's machine, and
    //    orders arrive here with import_batch_id nulled, so a batch row here would own nothing.
    //  - duplicate_detections: regenerated below against this database's own ids. Copying the
    //    sender's rows would point new_order_id/matched_customer_id at unrelated records.

    await calculateRFM()
    await refreshCltvSafely()
    const duplicatesFound = await runDuplicateDetection(newlyInsertedOrderIds)

    await lead.execute(
      'INSERT INTO lead_db_imports (lead_name, filename, file_hash, is_valid, customers_merged, orders_merged) VALUES ($1,$2,$3,$4,$5,$6)',
      [leadName, filename, hash, 1, customersInserted, ordersInserted]
    )

    return { leadName, customersInserted, ordersInserted, returnsMerged, settingsMerged, duplicatesFound }
  } catch (e) {
    await lead.execute(
      'INSERT INTO lead_db_imports (lead_name, filename, file_hash, is_valid, customers_merged, orders_merged) VALUES ($1,$2,$3,$4,$5,$6)',
      [null, filename, hash, 0, 0, 0]
    )
    throw e
  } finally {
    await source.dispose()
  }
}

export interface LeadDbImportRow {
  id: number
  lead_name: string | null
  filename: string
  is_valid: number
  customers_merged: number
  orders_merged: number
  imported_at: string
}

export async function getLeadDbImportHistory(): Promise<LeadDbImportRow[]> {
  return getDB().select<LeadDbImportRow[]>('SELECT * FROM lead_db_imports ORDER BY imported_at DESC, id DESC LIMIT 20')
}

export async function deleteLeadDbImportRecord(id: number): Promise<void> {
  await getDB().execute('DELETE FROM lead_db_imports WHERE id=$1', [id])
}
