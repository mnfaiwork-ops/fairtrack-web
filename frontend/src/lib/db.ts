import Database from '@tauri-apps/plugin-sql'
import { sha256 } from './crypto'
import { api, ApiError } from '../web/api'
import { resetActiveBrand } from './brandStore'
import { BTYD_SCHEMA_SQL } from './btyd/btydSql'
import { GMV_TARGETS_SCHEMA_SQL, CS_TARGETS_SCHEMA_SQL } from './gmvValue'
import { KIRIMDEV_BLASTS_VIEW } from './kirimdevBlastsView'
import { LEAD_CS_ACHIEVEMENTS_SCHEMA_SQL, LEAD_CS_ACHIEVEMENT_TARGETS_SCHEMA_SQL } from './csAchievementsSql'

let db: Database | null = null

// tauri-plugin-sql pulls an arbitrary connection from its sqlx pool per execute() call (see
// rfm.ts for the same constraint). SQLite/WAL allows only one active writer at a time, so two
// execute() calls landing on different pooled connections at the same moment contend for that
// single writer lock — e.g. a background warehouse import still writing rows while the user
// switches brand elsewhere in the UI (which writes app_config). sqlx's default busy_timeout is
// 5s; a long import can hold the writer role past that and the loser gets "database is locked".
// Serializing every write through this queue means only one execute() is ever in flight app-wide,
// so the app never contends with itself for SQLite's writer lock regardless of which connection
// the pool hands out.
let writeQueue: Promise<unknown> = Promise.resolve()

function serializeWrites(rawExecute: Database['execute']): Database['execute'] {
  return (query: string, bindValues?: unknown[]) => {
    const run = writeQueue.then(() => rawExecute(query, bindValues))
    writeQueue = run.catch(() => {})
    return run
  }
}

export async function initDB(): Promise<void> {
  if (db) return
  db = await Database.load('sqlite:fairtrack-lead.db')
  db.execute = serializeWrites(db.execute.bind(db))
  // WAL persists in the db file header, so this only needs to run once ever — but it's cheap
  // and idempotent, and the connection pool means we can't rely on a single "first run".
  // Default DELETE journal mode fsyncs on every autocommit statement, which is the dominant
  // cost behind multi-minute warehouse imports; WAL batches that away.
  await db.execute('PRAGMA journal_mode=WAL')
  await createTables()
  await migrateStageRename()
  await migrateReturnHandlingPerOrder()
  await migrateReturnAlertReasons()
  await seedDefaultAccounts()
  await seedBlastRateDefaults()
  await backfillBrand()
  if (!(await getConfig('customer_order_stats_v1_done'))) {
    await refreshCustomerOrderStats()
    await setConfig('customer_order_stats_v1_done', '1')
  }
}

// Everpro's per-category WABA conversation rates (Rp), seeded once — editable afterward in
// Pengaturan > Biaya Blast. INSERT OR IGNORE so an existing edit is never overwritten on restart.
async function seedBlastRateDefaults(): Promise<void> {
  const d = db!
  await d.execute(`INSERT OR IGNORE INTO app_config (key, value) VALUES ('blast_rate_marketing', '650')`)
  await d.execute(`INSERT OR IGNORE INTO app_config (key, value) VALUES ('blast_rate_utility', '350')`)
  await d.execute(`INSERT OR IGNORE INTO app_config (key, value) VALUES ('blast_rate_otp', '438')`)
}

// One-time-effective, idempotent: existing installs may still have rows from before the
// day-18->15, day-31->30 stage rename.
async function migrateStageRename(): Promise<void> {
  const d = db!
  await d.execute(`UPDATE onboarding SET stage = 15 WHERE stage = 18`)
  await d.execute(`UPDATE onboarding SET stage = 30 WHERE stage = 31`)
  await d.execute(`UPDATE follow_ups SET stage = 15 WHERE stage = 18`)
  await d.execute(`UPDATE follow_ups SET stage = 30 WHERE stage = 31`)
}

/**
 * One-time-effective, idempotent: spread each order's newest return handling across every alert
 * row that order holds.
 *
 * importWarehouse.ts raises a NEW return_alerts row per lifecycle stage (problem →
 * return_process → returned) instead of promoting the existing one, so one physical return can
 * carry up to three rows. Until importCsDb.ts's step 4 was keyed on order_id, a CS closing the
 * row they were shown left the siblings open, and Lead reported the order as untouched work.
 * Measured before this ran: 189 orders held a handled and an unhandled row at the same time.
 *
 * The import fix only covers files merged from here on — these rows are already in the db, so
 * they need the same rule applied once, retroactively.
 *
 * Idempotent by construction: after it runs, every row of an order carries that order's newest
 * handled_at, so the `<` guard makes a second run a no-op. Rows whose order was never handled at
 * all are untouched — this only propagates work that exists, it never invents a resolution.
 */
async function migrateReturnHandlingPerOrder(): Promise<void> {
  const d = db!
  await d.execute(`
    UPDATE return_alerts SET
      is_handled = b.is_handled, handling_note = b.handling_note,
      handled_at = b.handled_at, resolution = b.resolution
    FROM (
      SELECT order_id, is_handled, handling_note, handled_at, resolution FROM (
        SELECT order_id, is_handled, handling_note, handled_at, resolution,
          ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY handled_at DESC, id DESC) AS rn
        FROM return_alerts WHERE handled_at IS NOT NULL AND order_id IS NOT NULL
      ) WHERE rn = 1
    ) AS b
    WHERE return_alerts.order_id = b.order_id
      AND COALESCE(return_alerts.handled_at, '') < b.handled_at`)
}

/**
 * One-time-effective, idempotent: copy an order's return reason onto its own alert rows that are
 * still blank.
 *
 * The `problem` stage is raised before the courier has stated a reason — SosCom only fills
 * `Reason Return` once the parcel is heading back — and upsertReturnAlert used to be insert-only,
 * so a reason that arrived in a later import updated `orders` and never reached `return_alerts`.
 * The page reads the alert row, so CS saw a permanently blank reason.
 *
 * Measured 2026-09-14 before this ran: 1.024 alerts, every one of them `problem`. No other
 * category was affected, because no other stage is raised before its reason exists.
 *
 * importWarehouse.ts now backfills on every import, but these rows are already here and their
 * orders may never change again — nothing would re-trigger the import path for them.
 *
 * Idempotent and non-destructive by construction: only writes where the alert's reason is blank
 * and the order's is not, so a second run matches nothing, and a reason CS has already read is
 * never overwritten.
 */
async function migrateReturnAlertReasons(): Promise<void> {
  const d = db!
  await d.execute(`
    UPDATE return_alerts SET reason_return = (
      SELECT o.reason_return FROM orders o WHERE o.id = return_alerts.order_id
    )
    WHERE COALESCE(return_alerts.reason_return, '') = ''
      AND return_alerts.order_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM orders o
        WHERE o.id = return_alerts.order_id AND COALESCE(o.reason_return, '') <> ''
      )`)
}

// One-time-effective, idempotent backfill: if a customer/order is missing `brand` but its
// counterpart (order<->customer) already has one resolved, infer it — this is unambiguous,
// unlike the general "brand unknown" case which needs a human (see Unassigned page).
export async function backfillBrand(): Promise<void> {
  const d = db!
  await d.execute(`UPDATE customers SET brand = (
    SELECT o.brand FROM orders o WHERE o.customer_id = customers.id AND o.brand IS NOT NULL LIMIT 1
  ) WHERE brand IS NULL AND EXISTS (
    SELECT 1 FROM orders o WHERE o.customer_id = customers.id AND o.brand IS NOT NULL
  )`)
  await d.execute(`UPDATE orders SET brand = (
    SELECT c.brand FROM customers c WHERE c.id = orders.customer_id AND c.brand IS NOT NULL
  ) WHERE brand IS NULL AND customer_id IN (SELECT id FROM customers WHERE brand IS NOT NULL)`)
}

// One-time-effective, idempotent backfill for cs_new_mappings.brand.
//
// Until 2026-09-03 the hand-add path in Pengaturan wrote `brand = null` (only the preset button
// passed a real one). A null-brand row is invisible to everything that matters: loadRetentionRoster()
// skips it, so its retention CS never joins the roster that decides the revenue scope, and the
// brand-scoped mapping screen no longer lists it — so the user cannot see or delete it either. It is
// not inert while hidden: the unscoped ownership lookups in laporanQueries / MonitorCS /
// scheduleQueries still read it, and applyCsPairingPresets() sees the name as already owned and
// silently declines to write the properly-branded row.
//
// The brand is inferred from the orders the mapping's cs_new_name actually appears in, which is the
// same evidence getCsNewNameOptions() offers the user. Rows whose name appears in both brands, or in
// neither, are left alone: there is no unambiguous answer and guessing would move revenue.
export async function backfillCsMappingBrand(): Promise<void> {
  const d = db!
  await d.execute(`UPDATE cs_new_mappings SET brand = (
    SELECT MIN(o.brand) FROM orders o
    WHERE o.brand IS NOT NULL AND TRIM(o.cs_new_name) = TRIM(cs_new_mappings.cs_new_name)
  ) WHERE brand IS NULL AND is_active = 1 AND (
    SELECT COUNT(DISTINCT o.brand) FROM orders o
    WHERE o.brand IS NOT NULL AND TRIM(o.cs_new_name) = TRIM(cs_new_mappings.cs_new_name)
  ) = 1`)
}

// The November 2026 Team New reshuffle (Fai, 2026-11-02): from 31 Oct 2026 the warehouse writes the
// New CS as "CS <first name>". FT CS adds these names to each retention CS's own list
// (fairtrack-cs csNewScope.ts NOV_2026_RULES); this is the same pairing for Lead's mappings. Without
// it the new names are unmapped here, and loadRetentionRoster() cannot tell that "CS Euis" is a
// CS New. Runs once per install; a name already mapped (any case) is left as it is, and a mapping
// removed later in Pengaturan is not brought back.
const CS_NEW_NOV_2026: [string, string][] = [
  ['CS Nabila', 'Siti Asiah'],
  ['CS Dilla', 'Siti Asiah'],
  ['CS Euis', 'Dwi Lestari'],
  ['CS Agnes', 'Maudy Fitri Fazriani'],
  ['CS Salwa', 'Melisa'],
  ['CS Eli', 'Nurul Khadijah'],
  ['CS Eni', 'Nurul Khadijah'],
  ['CS Femi', 'Putri Fauziah'],
  ['CS Rossita', 'Fetiya Rahmawati'],
]

export async function seedCsNewNov2026Mappings(): Promise<void> {
  if (await getConfig('cs_new_nov_2026_done')) return
  const d = db!
  for (const [csNew, retention] of CS_NEW_NOV_2026) {
    await d.execute(
      `INSERT INTO cs_new_mappings (cs_new_name, cs_retention_name, brand, is_active)
       SELECT $1, $2, 'amura', 1
       WHERE NOT EXISTS (SELECT 1 FROM cs_new_mappings
         WHERE brand = 'amura' AND LOWER(TRIM(cs_new_name)) = LOWER($1))`,
      [csNew, retention]
    )
  }
  await setConfig('cs_new_nov_2026_done', '1')
}

// One-time backfill for import_batches.brand on warehouse batches imported before that column's
// tagging code existed (or before this session's orders.brand corrections landed) — tags each
// with the dominant brand among its own orders, same rule importWarehouse.ts uses for new
// imports. Gated behind an app_config flag since batch count only grows, not shrinks.
export async function backfillImportBatchBrand(): Promise<void> {
  if (await getConfig('import_batch_brand_backfill_v1_done')) return
  const d = db!
  const batches = await d.select<{ id: number }[]>(
    `SELECT id FROM import_batches WHERE import_type='warehouse' AND brand IS NULL`
  )
  for (const b of batches) {
    const [top] = await d.select<{ brand: string }[]>(
      `SELECT brand FROM orders WHERE import_batch_id=$1 AND brand IS NOT NULL GROUP BY brand ORDER BY COUNT(*) DESC LIMIT 1`,
      [b.id]
    )
    if (top?.brand) await d.execute(`UPDATE import_batches SET brand=$1 WHERE id=$2`, [top.brand, b.id])
  }
  await setConfig('import_batch_brand_backfill_v1_done', '1')
}

// Rebuilds each customer's order count, spend and first/last order date from the orders table.
// The import used to overwrite last_order_at with whichever row came last in the file, and the
// big oldest-last exports left thousands of customers dated months too early.
export const REFRESH_CUSTOMER_ORDER_STATS_SQL = `
  UPDATE customers SET total_orders=a.cnt, total_spend=a.spend, first_order_at=a.first, last_order_at=a.last
  FROM (SELECT customer_id, COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS spend, MIN(order_at) AS first, MAX(order_at) AS last
        FROM orders WHERE customer_id IS NOT NULL GROUP BY customer_id) AS a
  WHERE customers.id = a.customer_id
    AND (customers.total_orders IS NOT a.cnt OR customers.total_spend IS NOT a.spend
      OR customers.first_order_at IS NOT a.first OR customers.last_order_at IS NOT a.last)`

// Name, address and district follow the latest order, but only where the stored value is empty
// or was copied from one of the customer's orders. A value that matches no order was typed in
// FairTrack CS (Data Pelanggan) and is kept.
const KEEP_UNLESS_FROM_ORDER = (col: string, latest: string) => `CASE
    WHEN COALESCE(TRIM(${latest}), '') <> ''
      AND (COALESCE(TRIM(customers.${col}), '') = ''
        OR EXISTS (SELECT 1 FROM orders x WHERE x.customer_id = customers.id AND x.${col} IS customers.${col}))
    THEN ${latest} ELSE customers.${col} END`
export const REFRESH_CUSTOMER_CONTACT_SQL = `
  UPDATE customers SET
    customer_name = ${KEEP_UNLESS_FROM_ORDER('customer_name', 'l.n')},
    customer_address = ${KEEP_UNLESS_FROM_ORDER('customer_address', 'l.a')},
    customer_district = ${KEEP_UNLESS_FROM_ORDER('customer_district', 'l.d')}
  FROM (SELECT customer_id, customer_name AS n, customer_address AS a, customer_district AS d FROM (
          SELECT o.*, ROW_NUMBER() OVER (PARTITION BY o.customer_id ORDER BY o.order_at DESC, o.id DESC) AS rn
          FROM orders o WHERE o.customer_id IS NOT NULL)
        WHERE rn = 1) AS l
  WHERE customers.id = l.customer_id
    AND (customers.customer_name IS NOT l.n OR customers.customer_address IS NOT l.a OR customers.customer_district IS NOT l.d)`

export async function refreshCustomerOrderStats(): Promise<void> {
  await getDB().execute(REFRESH_CUSTOMER_ORDER_STATS_SQL)
  await getDB().execute(REFRESH_CUSTOMER_CONTACT_SQL)
}

export function getDB(): Database {
  // Web: tidak ada initDB(); semua select lewat gateway server (lihat web/tauri/plugin-sql.ts).
  if (!db) db = new Database('web')
  return db
}

// Closes the live pooled connection so the on-disk file can be safely overwritten (e.g. restore
// from backup). Restoring used to just copy over the file while this connection stayed open —
// SQLite's WAL machinery still had live state pointing at the old file, and any query landing on
// the pool during that window (a background badge count, a nav-triggered fetch) could write into
// the file mid-swap and corrupt it (SQLITE_CORRUPT, "malformed database schema") — corruption
// that then ships inside the user's restored file itself, so it survives even a reinstall.
export async function closeDB(): Promise<void> {
  if (db) {
    await db.close()
    db = null
  }
}

async function createTables(): Promise<void> {
  const d = db!
  await d.execute(`CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY, value TEXT
  )`)

  // Same shape as FairTrack CS's core tables, so a CS .db export merges in directly.
  await d.execute(`CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT, customer_phone TEXT,
    customer_address TEXT, customer_district TEXT,
    brand TEXT, first_order_at TEXT, last_order_at TEXT,
    total_orders INTEGER DEFAULT 0, total_spend REAL DEFAULT 0,
    rfm_r INTEGER, rfm_f INTEGER, rfm_m INTEGER,
    rfm_segment TEXT, rfm_updated_at TEXT,
    last_followup_at TEXT, last_followup_channel TEXT,
    last_closing_at TEXT
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT, reference_no TEXT,
    order_at TEXT, created_at_wh TEXT, leads TEXT,
    cs_raw TEXT, cs_new_name TEXT, cs_retention_name TEXT,
    customer_id INTEGER, customer_name TEXT, customer_phone TEXT,
    customer_address TEXT, customer_district TEXT,
    product_summary TEXT, qty INTEGER,
    product_price REAL, shipping_fee REAL, cod_fee REAL,
    discount REAL, discount_shipping_fee REAL,
    discount_promotion REAL, promotion TEXT, other_fee REAL,
    total REAL, payment_method TEXT, courier_type TEXT,
    courier TEXT, courier_services TEXT, warehouse TEXT,
    awb TEXT, status_order TEXT, status_fulfillment TEXT,
    note TEXT, reason_return TEXT, brand TEXT,
    awb_date TEXT, complete_date TEXT,
    import_batch_id INTEGER
  )`)
  // Duplicate detection runs on demand (Deteksi Duplikasi > Analisis) rather than inline during
  // warehouse import — the fuzzy name/address fallback is a full customer-table scan per
  // first-time customer, and running it on every import would make imports slower as the
  // customer base grows. This flag lets that manual run skip orders it's already scanned.
  try { await d.execute(`ALTER TABLE orders ADD COLUMN dup_checked INTEGER DEFAULT 0`) } catch { /* column already exists */ }
  await d.execute(`CREATE TABLE IF NOT EXISTS onboarding (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER, customer_id INTEGER,
    stage INTEGER, scheduled_date TEXT,
    status TEXT DEFAULT 'belum',
    channel TEXT, everpro_info TEXT, note TEXT,
    skip_reason TEXT, completed_at TEXT,
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )`)
  // contact_status carries CS's tracker-style classification (closing/konsultasi/follow_up_promo/
  // etc, same enum daily_tracker.status uses) — distinct from the belum/sudah workflow `status`
  // above. Mirrors fairtrack-cs's own schema so imported rows have somewhere to land.
  try { await d.execute(`ALTER TABLE onboarding ADD COLUMN contact_status TEXT`) } catch { /* column already exists */ }
  await d.execute(`CREATE TABLE IF NOT EXISTS follow_ups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER, customer_id INTEGER,
    stage INTEGER, scheduled_date TEXT,
    status TEXT DEFAULT 'belum',
    channel TEXT, everpro_info TEXT,
    last_organic_contact TEXT, note TEXT,
    skip_reason TEXT, completed_at TEXT,
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )`)
  try { await d.execute(`ALTER TABLE follow_ups ADD COLUMN contact_status TEXT`) } catch { /* column already exists */ }
  await d.execute(`CREATE TABLE IF NOT EXISTS daily_tracker (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_date TEXT NOT NULL, customer_id INTEGER,
    customer_name TEXT NOT NULL, customer_phone TEXT,
    channel TEXT, status TEXT NOT NULL, note TEXT,
    cs_name TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS return_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER, customer_id INTEGER,
    category TEXT, reason_return TEXT, note TEXT,
    detected_at TEXT DEFAULT (datetime('now','localtime')),
    is_handled INTEGER DEFAULT 0,
    handling_note TEXT, handled_at TEXT
  )`)
  try { await d.execute(`ALTER TABLE return_alerts ADD COLUMN resolution TEXT`) } catch { /* column already exists */ }
  // Mirrors fairtrack-cs's return_handling_events (see its db.ts) — one row per time a CS marked a
  // return handled, appended and never updated, which is the history `return_alerts` structurally
  // cannot hold: its single row per alert is overwritten by every new markHandled. Counting the
  // rows here is the only way to answer "berapa kali sudah dicoba kirim ulang"; before this the
  // number lived solely in CS prose ("pertama" / "kedua" / "percobaan pengiriman 2", 12 spellings
  // across 77 rows), and only ever the most recent note.
  //
  // Populated purely by importCsDb.ts's merge — Lead never writes return handling of its own.
  await d.execute(`CREATE TABLE IF NOT EXISTS return_handling_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER,
    order_id INTEGER,
    customer_id INTEGER,
    resolution TEXT NOT NULL,
    note TEXT,
    handled_at TEXT NOT NULL
  )`)
  // The merge key, and the reason it can be UNIQUE: alert ids are local to each CS's database, so
  // (order_id, handled_at, resolution) is the only identity that survives the merge. Verified
  // collision-free on the real 2026-09-01/03 reports. UNIQUE makes re-importing the same file — or
  // two CS files covering the same order — idempotent instead of doubling the attempt count.
  await d.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_return_events_dedup ON return_handling_events(order_id, handled_at, resolution)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_return_events_order ON return_handling_events(order_id)`)
  // Mirrors fairtrack-cs's dead_customers table exactly (see importCsDb.ts's merge step) — one
  // row per customer, CS flags/updates churn status there and Lead just needs somewhere for the
  // synced data to land. No UI reads this yet.
  await d.execute(`CREATE TABLE IF NOT EXISTS dead_customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL UNIQUE,
    category TEXT NOT NULL,
    custom_reason TEXT,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'belum_ditindak',
    flagged_by TEXT,
    flagged_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    resolved_at TEXT
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS everpro_blasts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    import_batch_id INTEGER, broadcast_name TEXT,
    from_number TEXT, to_number TEXT,
    blast_status TEXT, reason TEXT,
    created_at_wib TEXT, customer_id INTEGER
  )`)
  // Everpro's raw export has no per-message category (marketing/utility/otp), so it's tagged
  // manually per broadcast_name here — one broadcast send uses one WABA template, so it's a
  // single category for every row sharing that name.
  await d.execute(`CREATE TABLE IF NOT EXISTS everpro_broadcast_categories (
    broadcast_name TEXT PRIMARY KEY,
    category TEXT CHECK(category IN ('marketing','utility','otp')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )`)
  // Kirimdev rows keep the API's own ids so two Lead installs syncing the same account never
  // duplicate a row when their databases meet through Lead-to-Lead transfer.
  await d.execute(`CREATE TABLE IF NOT EXISTS kirimdev_accounts (
    phone_number_id TEXT PRIMARY KEY, brand TEXT NOT NULL,
    phone_number TEXT, account_name TEXT, cs_name TEXT,
    status TEXT, synced_at TEXT
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS kirimdev_templates (
    phone_number_id TEXT NOT NULL, name TEXT NOT NULL, language TEXT NOT NULL,
    brand TEXT, status TEXT, category TEXT, content TEXT, match_key TEXT, created_at TEXT,
    PRIMARY KEY (phone_number_id, name, language)
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS kirimdev_conversations (
    id TEXT PRIMARY KEY, phone_number_id TEXT, brand TEXT,
    contact_id TEXT, contact_phone TEXT, contact_name TEXT, customer_id INTEGER,
    status TEXT, last_message_at TEXT, last_inbound_at TEXT, updated_at TEXT, synced_at TEXT
  )`)
  // created_at is UTC ISO as the API returns it; template_name is filled by the template matcher.
  await d.execute(`CREATE TABLE IF NOT EXISTS kirimdev_messages (
    id TEXT PRIMARY KEY, phone_number_id TEXT, brand TEXT, conversation_id TEXT,
    direction TEXT, type TEXT, content TEXT, status TEXT, error_code TEXT,
    created_at TEXT, to_number TEXT, customer_id INTEGER, template_name TEXT, synced_at TEXT
  )`)
  // 1 once the matcher has looked at the row; reset when a number's templates change.
  try { await d.execute(`ALTER TABLE kirimdev_messages ADD COLUMN template_checked INTEGER DEFAULT 0`) } catch { /* column already exists */ }
  // Broadcast campaigns from GET /v1/broadcasts. Sends made through a broadcast have no row in
  // kirimdev_messages, so before this API existed FT could only see blasts the template matcher
  // happened to find among chat messages.
  await d.execute(`CREATE TABLE IF NOT EXISTS kirimdev_broadcasts (
    id TEXT PRIMARY KEY, brand TEXT NOT NULL, name TEXT, status TEXT,
    phone_number_id TEXT, phone_number TEXT, template_name TEXT, template_language TEXT,
    failure_reason TEXT, total_count INTEGER, sent_count INTEGER, failed_count INTEGER,
    scheduled_at TEXT, created_at TEXT, updated_at TEXT, synced_at TEXT, recipients_synced_at TEXT
  )`)
  // id is broadcast_id:contact_id. Times are UTC ISO as the API returns them; phone_number is normalised (62...).
  await d.execute(`CREATE TABLE IF NOT EXISTS kirimdev_broadcast_recipients (
    id TEXT PRIMARY KEY, broadcast_id TEXT NOT NULL, contact_id TEXT, contact_name TEXT,
    phone_number TEXT, bsuid TEXT, status TEXT, wamid TEXT,
    error_code TEXT, error_message TEXT, provider_code INTEGER,
    sent_at TEXT, delivered_at TEXT, read_at TEXT, failed_at TEXT, created_at TEXT,
    customer_id INTEGER, synced_at TEXT
  )`)
  // Every Kirimdev blast in one shape: broadcast recipients, plus template sends the matcher found
  // among chat messages (CS sending a template one by one, outside the Broadcast feature). The two
  // never overlap: a broadcast send has no kirimdev_messages row. Recreated on every start so a
  // changed definition reaches existing installs.
  await d.execute(`DROP VIEW IF EXISTS kirimdev_blasts`)
  await d.execute(KIRIMDEV_BLASTS_VIEW)
  await d.execute(`CREATE TABLE IF NOT EXISTS kirimdev_sync_state (
    phone_number_id TEXT NOT NULL, resource TEXT NOT NULL,
    high_water TEXT, last_run_at TEXT, last_error TEXT,
    PRIMARY KEY (phone_number_id, resource)
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS saved_segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, description TEXT,
    conditions_json TEXT NOT NULL, brand TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, description TEXT,
    source_segment TEXT, deadline TEXT,
    priority TEXT DEFAULT 'sedang',
    status TEXT DEFAULT 'belum',
    brand TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS todo_customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    todo_id INTEGER, customer_id INTEGER,
    note TEXT, contacted_at TEXT
  )`)
  // fairtrack-cs owns to-do work end to end: CS builds the list, then logs one contact per
  // customer on it (status/channel/contacted_at). Lead's copies of both tables predate that —
  // they were Lead-side only — so the CS-owned columns arrive by migration rather than in the
  // CREATE above, which existing installs never re-run.
  //
  // source_key is `<cs_name>#<row id in that CS's own db>`: those ids are only unique inside one
  // CS's file, so the CS name has to be part of the merge key or two CS exports would collide on
  // todo #1. Rows Lead created itself keep it NULL, and SQLite treats every NULL in a UNIQUE
  // index as distinct, so they never conflict with each other.
  try { await d.execute(`ALTER TABLE todos ADD COLUMN cs_name TEXT`) } catch { /* column already exists */ }
  try { await d.execute(`ALTER TABLE todos ADD COLUMN source_key TEXT`) } catch { /* column already exists */ }
  try { await d.execute(`ALTER TABLE todo_customers ADD COLUMN status TEXT`) } catch { /* column already exists */ }
  try { await d.execute(`ALTER TABLE todo_customers ADD COLUMN channel TEXT`) } catch { /* column already exists */ }
  try { await d.execute(`ALTER TABLE todo_customers ADD COLUMN cs_name TEXT`) } catch { /* column already exists */ }
  try { await d.execute(`ALTER TABLE todo_customers ADD COLUMN source_key TEXT`) } catch { /* column already exists */ }

  await d.execute(`CREATE TABLE IF NOT EXISTS import_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    import_type TEXT, filename TEXT,
    imported_at TEXT DEFAULT (datetime('now','localtime')),
    total_rows INTEGER DEFAULT 0, success_rows INTEGER DEFAULT 0,
    skipped_rows INTEGER DEFAULT 0, error_rows INTEGER DEFAULT 0
  )`)
  try { await d.execute(`ALTER TABLE import_batches ADD COLUMN status TEXT DEFAULT 'running'`) } catch { /* column already exists */ }
  // Dominant brand of a warehouse import's parsed rows — lets Import Data's history scope by
  // the active brand workspace. NULL for pre-migration batches and non-warehouse import types,
  // both shown regardless of active brand rather than hidden.
  try { await d.execute(`ALTER TABLE import_batches ADD COLUMN brand TEXT`) } catch { /* column already exists */ }
  // Any batch still 'running' at startup means the app was closed/crashed mid-import last session — resolve it.
  await d.execute(`UPDATE import_batches SET status = CASE
    WHEN error_rows > 0 AND success_rows = 0 THEN 'failed'
    WHEN error_rows > 0 THEN 'partial'
    ELSE 'success' END WHERE status = 'running'`)
  await d.execute(`CREATE TABLE IF NOT EXISTS export_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    export_type TEXT, filename TEXT,
    file_hash TEXT, file_size INTEGER,
    exported_at TEXT DEFAULT (datetime('now','localtime'))
  )`)

  // Lead-only tables
  await d.execute(`CREATE TABLE IF NOT EXISTS lead_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name TEXT,
    last_login TEXT
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS cs_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'retention' CHECK(role IN ('lead','retention')),
    brand TEXT,
    is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS cs_new_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cs_new_name TEXT NOT NULL,
    cs_retention_name TEXT NOT NULL,
    brand TEXT,
    is_active INTEGER DEFAULT 1
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS duplicate_detections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    detected_at TEXT DEFAULT (datetime('now','localtime')),
    new_order_id INTEGER,
    matched_customer_id INTEGER,
    match_criteria TEXT,
    match_score REAL,
    cs_new_name TEXT,
    cs_retention_name TEXT,
    brand TEXT,
    is_dismissed INTEGER DEFAULT 0,
    dismiss_reason TEXT,
    dismissed_at TEXT
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS blast_list_exports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT, segment_name TEXT, brand TEXT,
    customer_count INTEGER DEFAULT 0,
    exported_at TEXT DEFAULT (datetime('now','localtime'))
  )`)
  // Daily badges from FT CS DB files (Monitor CS › Achievement).
  await d.execute(LEAD_CS_ACHIEVEMENTS_SCHEMA_SQL)
  await d.execute(LEAD_CS_ACHIEVEMENT_TARGETS_SCHEMA_SQL)
  await d.execute(`CREATE TABLE IF NOT EXISTS cs_db_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cs_name TEXT,
    filename TEXT,
    file_hash TEXT,
    is_valid INTEGER,
    imported_at TEXT DEFAULT (datetime('now','localtime')),
    rows_merged INTEGER DEFAULT 0
  )`)

  // Kept separate from cs_db_imports rather than sharing it with a type column: the two describe
  // different transfers (a CS's own work vs a whole Lead database) and are read on different pages,
  // and a shared table would make every existing cs_db_imports query need a filter it never had.
  await d.execute(`CREATE TABLE IF NOT EXISTS lead_db_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_name TEXT,
    filename TEXT,
    file_hash TEXT,
    is_valid INTEGER,
    customers_merged INTEGER DEFAULT 0,
    orders_merged INTEGER DEFAULT 0,
    imported_at TEXT DEFAULT (datetime('now','localtime'))
  )`)

  // Core pages read customer_btyd, so its schema must exist whenever initDB has run.
  for (const sql of BTYD_SCHEMA_SQL) await d.execute(sql)
  await d.execute(GMV_TARGETS_SCHEMA_SQL)
  await d.execute(CS_TARGETS_SCHEMA_SQL)

  // Stock (migrasi Sinetrack, spec 2026-10-10-stock). stock_imports = one row per .xlsx snapshot;
  // stock_snapshots = one row per SKU×warehouse in that snapshot. SKU resolution reuses sku_prices,
  // so there is no separate sku_master (spec S1).
  await d.execute(`CREATE TABLE IF NOT EXISTS stock_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand TEXT NOT NULL,
    filename TEXT NOT NULL,
    imported_at TEXT DEFAULT (datetime('now','localtime')),
    snapshot_date TEXT NOT NULL,
    sku_count INTEGER,
    ignored_count INTEGER
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS stock_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id INTEGER NOT NULL REFERENCES stock_imports(id) ON DELETE CASCADE,
    brand TEXT NOT NULL,
    sku TEXT NOT NULL,
    product_name TEXT NOT NULL,
    variation_label TEXT,
    variation_value TEXT,
    warehouse TEXT NOT NULL,
    available INTEGER NOT NULL DEFAULT 0,
    on_order INTEGER NOT NULL DEFAULT 0,
    reserved INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0
  )`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_stock_snap_import ON stock_snapshots(snapshot_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_stock_snap_sku ON stock_snapshots(brand, sku)`)

  // Cek Broadcast (2026-10-12). One row per list the team handed to Everpro or Kirimdev, one member
  // row per number on it. A list is identified by brand + name + date, so uploading the same file
  // again (or exporting it from Blast List Builder and uploading it later) replaces it instead of
  // counting every number twice. phone is normalized (normalizePhone) to match customers.customer_phone.
  await d.execute(`CREATE TABLE IF NOT EXISTS broadcast_lists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand TEXT NOT NULL,
    name TEXT NOT NULL,
    cs_name TEXT,
    broadcast_date TEXT NOT NULL,
    channel TEXT,
    source TEXT,
    filename TEXT,
    phone_count INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )`)
  await d.execute(`CREATE TABLE IF NOT EXISTS broadcast_list_members (
    list_id INTEGER NOT NULL,
    phone TEXT NOT NULL,
    name TEXT,
    PRIMARY KEY (list_id, phone)
  )`)
  await d.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_broadcast_lists_key ON broadcast_lists(brand, name, broadcast_date)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_broadcast_members_phone ON broadcast_list_members(phone)`)

  await d.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_dedup ON orders(order_id, reference_no)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone)`)
  // idx_orders_dedup is (order_id, reference_no) — reference_no isn't the leftmost column, so it
  // can't serve a lookup by reference_no alone. importCsDb.ts's order-merge dedup matches on
  // reference_no by itself, which was doing a full table scan of orders per source row before
  // this index existed.
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_orders_reference_no ON orders(reference_no)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(customer_phone)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_onboarding ON onboarding(stage,status,scheduled_date)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_followup ON follow_ups(stage,status,scheduled_date)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_onboarding_order ON onboarding(order_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_followup_order ON follow_ups(order_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_tracker ON daily_tracker(track_date)`)
  // CURRENT_CS_SUBQUERY (customersQueries.ts) does customer_id=? ORDER BY order_at DESC LIMIT 1
  // per customer row — idx_orders_customer alone still needs a sort step per lookup, this makes
  // it a pure index seek. onboarding/return_alerts had no customer_id index at all, so the
  // Pelanggan list/export's has_open_onboarding and has_return_alert EXISTS checks were doing a
  // full table scan per customer row — the main cause of slow exports on large DBs.
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_orders_customer_order_at ON orders(customer_id, order_at)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_onboarding_customer ON onboarding(customer_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_return_alerts_customer ON return_alerts(customer_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_tracker_cs_name ON daily_tracker(cs_name)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_everpro ON everpro_blasts(to_number)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_everpro_customer ON everpro_blasts(customer_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_msg_customer ON kirimdev_messages(customer_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_msg_account_time ON kirimdev_messages(phone_number_id, created_at)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_msg_conversation ON kirimdev_messages(conversation_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_msg_template ON kirimdev_messages(template_name)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_bc_recipient_customer ON kirimdev_broadcast_recipients(customer_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_bc_recipient_broadcast ON kirimdev_broadcast_recipients(broadcast_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_bc_brand ON kirimdev_broadcasts(brand)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_conv_customer ON kirimdev_conversations(customer_id)`)
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_kd_conv_phone ON kirimdev_conversations(contact_phone)`)
  await d.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_todos_source_key ON todos(source_key)`)
  await d.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_todo_customers_source_key ON todo_customers(source_key)`)
  // Monitor CS's activity section counts to-do contacts by date across every CS at once.
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_todo_customers_contacted ON todo_customers(contacted_at)`)
}

async function seedDefaultAccounts(): Promise<void> {
  const d = db!
  const existing = await d.select<{ count: number }[]>('SELECT COUNT(*) as count FROM lead_users')
  if (existing[0].count > 0) return

  const hash1 = await sha256('Sinergi1')
  const hash2 = await sha256('EliteSinergi')

  await d.execute(
    'INSERT OR IGNORE INTO lead_users (username, password_hash, display_name) VALUES ($1,$2,$3)',
    ['sinergi', hash1, 'Sinergi Group']
  )
  await d.execute(
    'INSERT OR IGNORE INTO lead_users (username, password_hash, display_name) VALUES ($1,$2,$3)',
    ['mnfai', hash2, 'Fai']
  )
  console.log('Default admin accounts seeded')
}

// FairTrack Web: sesi dan setConfig lewat API Laravel; getConfig membaca app_config lewat gateway.
// session_user dipetakan ke akun yang sedang login (nama tampilan dari /api/auth/me).
export interface WebUser {
  id: number
  username: string
  display_name: string | null
  avatar_path?: string | null
  role: string
  brand_scope: 'amura' | 'reglow' | null
  must_change_password: boolean
}
let currentUser: WebUser | null = null
const userListeners = new Set<() => void>()
function setCurrentUserState(next: WebUser | null) {
  currentUser = next
  userListeners.forEach(fn => fn())
}

export function subscribeCurrentUser(cb: () => void): () => void {
  userListeners.add(cb)
  return () => userListeners.delete(cb)
}

export function getCurrentUser(): WebUser | null {
  return currentUser
}

export async function getConfig(key: string): Promise<string | null> {
  if (key === 'session_user') return currentUser ? (currentUser.display_name || currentUser.username) : null
  const rows = await getDB().select<{ value: string }[]>('SELECT value FROM app_config WHERE key = $1', [key])
  return rows[0]?.value ?? null
}

export async function setConfig(key: string, value: string): Promise<void> {
  if (key === 'session_user') return
  await api.put(`/config/${encodeURIComponent(key)}`, { value })
}

/** Login ke server (password dikirim apa adanya lewat HTTPS; hash bcrypt di server). */
export async function leadLogin(username: string, password: string, remember = false): Promise<{ id: number, display_name: string | null } | null> {
  try {
    setCurrentUserState((await api.post<{ user: WebUser }>('/auth/login', { username, password, remember })).user)
    return currentUser
  } catch (e) {
    if (e instanceof ApiError && e.status === 422) return null
    if (e instanceof ApiError && e.status === 429) throw new Error('Terlalu banyak percobaan, coba lagi sebentar lagi')
    throw e
  }
}

export async function createLeadUser(_username: string, _passwordHash: string, _displayName: string): Promise<void> {
  throw new Error('Akun owner dibuat dari server: php artisan fairtrack:create-owner')
}

/** Selalu ada akun di web (owner dibuat dari server), jadi layar "Buat akun Lead" tidak muncul. */
export async function countLeadUsers(): Promise<number> {
  return 1
}

export async function isLoggedIn(): Promise<boolean> {
  try {
    setCurrentUserState((await api.get<{ user: WebUser }>('/auth/me')).user)
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return false
    throw e
  }
}

// Web: akun dengan password sementara wajib ganti dulu (server menolak endpoint lain dengan 403).
export async function changePassword(currentPassword: string, password: string): Promise<void> {
  setCurrentUserState((await api.post<{ user: WebUser }>('/auth/password', {
    current_password: currentPassword, password, password_confirmation: password,
  })).user)
}

export async function uploadUserAvatar(file: File): Promise<WebUser> {
  const form = new FormData()
  form.append('avatar', file)
  const user = (await api.postForm<{ user: WebUser }>('/auth/avatar', form)).user
  setCurrentUserState(user)
  return user
}

export async function deleteUserAvatar(): Promise<WebUser> {
  const user = (await api.delete<{ user: WebUser }>('/auth/avatar')).user
  setCurrentUserState(user)
  return user
}

export async function setSession(_username: string): Promise<void> {
  // Sesi sudah dibuat server saat leadLogin().
}

export async function clearSession(): Promise<void> {
  await api.post('/auth/logout')
  setCurrentUserState(null)
  resetActiveBrand()
}

export async function logExport(exportType: 'backup' | 'lead_report', filename: string, fileSize: number, fileHash: string | null): Promise<void> {
  await getDB().execute(
    'INSERT INTO export_log (export_type, filename, file_hash, file_size) VALUES ($1,$2,$3,$4)',
    [exportType, filename, fileHash, fileSize]
  )
}

export async function getBackupHistory() {
  return getDB().select<{ id: number, filename: string, file_size: number, exported_at: string }[]>(
    "SELECT id, filename, file_size, exported_at FROM export_log WHERE export_type='backup' ORDER BY exported_at DESC"
  )
}

// app_config intentionally excluded — it holds settings (SKU prefixes, active brand,
// session, thresholds), not customer/order data, and shouldn't be wiped alongside it.
const DATA_TABLES = [
  'customers', 'orders', 'onboarding', 'follow_ups', 'daily_tracker',
  'return_alerts', 'return_handling_events', 'everpro_blasts', 'everpro_broadcast_categories', 'saved_segments', 'todos', 'todo_customers',
  'import_batches', 'export_log', 'cs_new_mappings', 'duplicate_detections', 'cs_db_imports',
  'blast_list_exports', 'broadcast_lists', 'broadcast_list_members',
]

export async function resetAllData(): Promise<void> {
  const d = getDB()
  for (const table of DATA_TABLES) {
    await d.execute(`DELETE FROM ${table}`)
  }
  // customer_cltv is derived data. Cleared here, not via cltvEngine (it imports db). Dropping
  // cltv_as_of makes the next launch recompute.
  await d.execute(`DELETE FROM customer_cltv`)
  await d.execute(`DELETE FROM customer_btyd`)
  await d.execute(`DELETE FROM btyd_models`)
  await d.execute(`DELETE FROM app_config WHERE key = 'cltv_as_of'`)
}

export async function getBrandDataCount(brand: 'amura' | 'reglow'): Promise<number> {
  const [{ c }] = await getDB().select<{ c: number }[]>(
    `SELECT COUNT(*) as c FROM customers WHERE brand=$1`, [brand]
  )
  return c
}

// Scoped version of resetAllData: only rows attributable to one brand. Tables without a brand
// column (onboarding, follow_ups, daily_tracker, return_alerts, everpro_blasts, todo_customers)
// are cascaded through customer_id/order_id instead. Tables that can't be reliably attributed to
// a single brand (import_batches often mix both, export_log/cs_db_imports/
// everpro_broadcast_categories/app_config aren't per-brand at all) are left untouched, same as
// what resetAllData already exempts (app_config) or has no brand-scoped equivalent for.
export async function resetBrandData(brand: 'amura' | 'reglow'): Promise<void> {
  const d = getDB()
  const orderIdsSql = `SELECT id FROM orders WHERE brand=$1 OR customer_id IN (SELECT id FROM customers WHERE brand=$1)`
  const customerIdsSql = `SELECT id FROM customers WHERE brand=$1`

  await d.execute(`DELETE FROM onboarding WHERE order_id IN (${orderIdsSql}) OR customer_id IN (${customerIdsSql})`, [brand, brand])
  await d.execute(`DELETE FROM follow_ups WHERE order_id IN (${orderIdsSql}) OR customer_id IN (${customerIdsSql})`, [brand, brand])
  await d.execute(`DELETE FROM return_alerts WHERE order_id IN (${orderIdsSql}) OR customer_id IN (${customerIdsSql})`, [brand, brand])
  await d.execute(`DELETE FROM return_handling_events WHERE order_id IN (${orderIdsSql}) OR customer_id IN (${customerIdsSql})`, [brand, brand])
  await d.execute(`DELETE FROM daily_tracker WHERE customer_id IN (${customerIdsSql})`, [brand])
  await d.execute(`DELETE FROM everpro_blasts WHERE customer_id IN (${customerIdsSql})`, [brand])
  await d.execute(`DELETE FROM todo_customers WHERE customer_id IN (${customerIdsSql})`, [brand])
  await d.execute(`DELETE FROM duplicate_detections WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM saved_segments WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM todos WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM blast_list_exports WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM broadcast_list_members WHERE list_id IN (SELECT id FROM broadcast_lists WHERE brand=$1)`, [brand])
  await d.execute(`DELETE FROM broadcast_lists WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM cs_new_mappings WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM orders WHERE id IN (${orderIdsSql})`, [brand])
  await d.execute(`DELETE FROM customers WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM customer_cltv WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM customer_btyd WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM btyd_models WHERE brand=$1`, [brand])
  await d.execute(`DELETE FROM app_config WHERE key = 'cltv_as_of'`)
}
