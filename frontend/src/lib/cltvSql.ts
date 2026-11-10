import { VALID_ORDER_SCOPE } from './orderScopeSql'
import { MIN_REPEAT_GAP_DAYS, IS_PRE_DATA_REPEAT_ANCHOR } from './conversionFunnelQueries'
import { provinceSql, citySql } from './districtSql'

// CLTV definitions, as SQL. This file never touches the DB connection: cltvEngine.ts executes these
// statements, the node:sqlite tests execute the very same strings, and FairTrack CS will copy this
// file verbatim in release 4. Spec: docs/superpowers/specs/2026-10-05-cltv-design.md (read the
// "Amendments" table, A1-A10).

// Bump whenever customer_cltv's columns or any definition below changes: cltvEngine.ts rebuilds
// the derived table from scratch when the stored version differs.
export const CLTV_VERSION = '2'

// A customer with no purchase for longer than this is "berhenti". 90% of real repeat gaps are
// under it (Amura p90 173 days, Reglow p90 181, measured 2026-10-05), and it is the same
// "customer lama" line the QBR Q3 analysis drew.
export const LAPSE_DAYS = 180

// Prices are looked up by (brand, sku) with the newest valid_from on or before the order date.
// Release 1 only ever writes the base row, valid_from '2000-01-01' (spec A8). The column exists so
// a later price change can be recorded without rewriting history.
// COLLATE NOCASE on sku: order lines mix 'Free-RG-RPC-80' and 'FREE-RG-RES-50', and a price typed
// in lower case in Pengaturan must still match.
export const SKU_PRICES_SCHEMA_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS sku_prices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand TEXT NOT NULL,
    sku TEXT NOT NULL COLLATE NOCASE,
    product_name TEXT,
    end_user_price REAL NOT NULL DEFAULT 0,
    is_gift INTEGER NOT NULL DEFAULT 0,
    valid_from TEXT NOT NULL DEFAULT '2000-01-01',
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE (brand, sku, valid_from)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sku_prices_lookup ON sku_prices(brand, sku, valid_from)`,
]

// Run each and ignore the "duplicate column name" error on an existing install — the same pattern
// db.ts uses for orders.dup_checked.
export const ORDER_FINANCE_COLUMNS_SQL: string[] = [
  `ALTER TABLE orders ADD COLUMN finance_value REAL`,
  `ALTER TABLE orders ADD COLUMN finance_source TEXT`,
]

// customer_cltv is fully derived: it is rebuilt into `<name>` and swapped in (cltvEngine.ts), so
// the builder takes the table name. One row per (customer, brand): 3,787 customer_ids carry orders
// in BOTH brands (measured 2026-10-05), and Amura and Reglow are unrelated businesses, so each
// brand's CLTV counts only that brand's orders — the same per-brand sequencing cohortCte() uses.
export function customerCltvTableSql(name: string): string {
  return `CREATE TABLE IF NOT EXISTS ${name} (
    customer_id INTEGER NOT NULL,
    brand TEXT NOT NULL,
    first_order_at TEXT,
    last_order_at TEXT,
    is_pre_data INTEGER NOT NULL DEFAULT 0,
    first_lead_source TEXT,
    order_count INTEGER,
    purchase_count INTEGER,
    purchases_3m INTEGER, purchases_6m INTEGER, purchases_12m INTEGER,
    cltv_3m REAL, cltv_6m REAL, cltv_12m REAL,
    cltv_to_date REAL,
    aov REAL,
    median_gap_days REAL,
    expected_gap_days REAL,
    lifespan_days INTEGER,
    days_since_last INTEGER,
    status TEXT,
    fallback_order_count INTEGER,
    as_of TEXT,
    first_order_id INTEGER,
    first_order_value REAL,
    first_product TEXT,
    first_order_discount TEXT,
    first_order_returned INTEGER NOT NULL DEFAULT 0,
    first_payment TEXT,
    first_province TEXT,
    first_city TEXT,
    cs_new_name TEXT,
    cs_retention_name TEXT,
    value_rank_pct REAL,
    peer_median_cltv_12m REAL,
    peer_gap REAL,
    peer_gap_pct REAL,
    PRIMARY KEY (customer_id, brand)
  )`
}

export const CUSTOMER_CLTV_INDEXES_SQL: string[] = [
  `CREATE INDEX IF NOT EXISTS idx_cltv_brand_first ON customer_cltv(brand, first_order_at)`,
  `CREATE INDEX IF NOT EXISTS idx_cltv_brand_status ON customer_cltv(brand, status)`,
]

// The schema statements ensureCltvSchema runs (ORDER_FINANCE_COLUMNS_SQL stays separate: its
// ALTERs need the duplicate-column error swallowed). customer_cltv is derived, so a table built
// under another CLTV_VERSION, or by a refresh that never finished (no version stored), is dropped
// and recreated empty with the current columns; the startup refresh fills it seconds later.
// Without the drop, CREATE TABLE IF NOT EXISTS keeps the old table and every query that reads a
// new column (Segmentasi CLTV conditions, Kualitas Customer, Berpotensi) fails until then.
export function cltvSchemaPlan(storedVersion: string | null): string[] {
  return [
    ...(storedVersion !== CLTV_VERSION ? ['DROP TABLE IF EXISTS customer_cltv'] : []),
    ...SKU_PRICES_SCHEMA_SQL,
    customerCltvTableSql('customer_cltv'),
    ...CUSTOMER_CLTV_INDEXES_SQL,
  ]
}

/**
 * cltvSchemaPlan as ONE statement for execute(). tauri-plugin-sql runs each execute() on whichever
 * pooled connection is free, and a connection that cached the schema before the DROP still sees
 * customer_cltv, so a separate `CREATE TABLE IF NOT EXISTS` there is silently skipped and the app
 * is left with no table. One execute() keeps the DROP and the CREATE on one connection.
 */
export function cltvSchemaStatements(storedVersion: string | null): string[] {
  return [cltvSchemaPlan(storedVersion).join(';\n')]
}

export const SKU_PRICE_UPSERT_SQL = `
  INSERT INTO sku_prices (brand, sku, product_name, end_user_price, is_gift, valid_from)
  VALUES ($1, TRIM($2), $3, $4, $5, '2000-01-01')
  ON CONFLICT(brand, sku, valid_from) DO UPDATE SET
    product_name = excluded.product_name,
    end_user_price = excluded.end_user_price,
    is_gift = excluded.is_gift,
    updated_at = datetime('now','localtime')`

export const SKU_PRICE_COUNT_SQL = `SELECT COUNT(*) AS c FROM sku_prices WHERE brand = $1`

// Adds a price only when the SKU has none for this brand yet (any valid_from).
export const SKU_PRICE_INSERT_IF_NEW_SQL = `
  INSERT INTO sku_prices (brand, sku, product_name, end_user_price, is_gift, valid_from)
  SELECT $1, TRIM($2), $3, $4, $5, '2000-01-01'
  WHERE NOT EXISTS (SELECT 1 FROM sku_prices WHERE brand = $1 AND sku = TRIM($2) COLLATE NOCASE)`

// Splits product_summary ("2 AM-EGC-100,1 TAS,2 AM-NG-20") into one row per line item. A line with
// no leading quantity ("AM-NG-20", or the real "1 RG-SPC-90 RG-IW-20" whose 2nd SKU lost its comma)
// gets qty 0, which the Finance rule below treats as unpriceable -> fallback. Never as Rp 0.
// The same holds when the SKU part after the quantity still contains a space ("1 RG-SPC-90 RG-IW-20"):
// that is two SKUs glued together, so qty is forced to 0 and it can never match a price row.
// Shared with cltvQueries.UNPRICED_SKUS_SQL so the banner reads lines exactly as the value does.
export function splitItemsCte(orderFilterSql: string): string {
  return `WITH RECURSIVE split(id, brand, order_at, rest, item) AS (
    SELECT id, brand, order_at, COALESCE(product_summary, '') || ',', NULL
    FROM orders WHERE ${orderFilterSql}
    UNION ALL
    SELECT id, brand, order_at, substr(rest, instr(rest, ',') + 1), trim(substr(rest, 1, instr(rest, ',') - 1))
    FROM split WHERE rest <> ''
  ),
  items AS (
    SELECT id, brand, order_at,
      CASE WHEN instr(item, ' ') > 0 AND CAST(substr(item, 1, instr(item, ' ') - 1) AS INTEGER) > 0
                AND instr(trim(substr(item, instr(item, ' ') + 1)), ' ') = 0
           THEN CAST(substr(item, 1, instr(item, ' ') - 1) AS INTEGER) ELSE 0 END AS qty,
      CASE WHEN instr(item, ' ') > 0 THEN trim(substr(item, instr(item, ' ') + 1)) ELSE item END AS sku
    FROM split WHERE item IS NOT NULL AND item <> ''
  )`
}

// Four statements, run in this order by cltvEngine.refreshCltv (and by the tests):
// 1. clear every order's value, so an order whose lines all disappeared cannot keep a stale one;
// 2. price every order whose lines are all priced (gift/free lines count 0);
// 3. mark the rest as fallback;
// 4. give fallback orders total - shipping_fee - cod_fee, floored at 0.
// One recursive-CTE UPDATE instead of per-order JS: tauri-plugin-sql sends every execute() over
// IPC, so 360k single-row updates would take minutes. Measured on the real DB: 6.6 s (spec A4).
export const FINANCE_VALUE_STATEMENTS: string[] = [
  `UPDATE orders SET finance_value = NULL, finance_source = NULL
   WHERE finance_value IS NOT NULL OR finance_source IS NOT NULL`,
  `UPDATE orders SET finance_value = f.val, finance_source = 'price' FROM (
    ${splitItemsCte('customer_id IS NOT NULL')},
    priced AS (
      SELECT i.id, i.qty,
        (i.sku LIKE 'free%') AS is_free,
        p.end_user_price AS price,
        COALESCE(p.is_gift, 0) AS is_gift
      FROM items i
      LEFT JOIN sku_prices p ON p.id = (
        SELECT p2.id FROM sku_prices p2
        WHERE p2.brand = i.brand AND p2.sku = i.sku AND p2.valid_from <= COALESCE(i.order_at, '9999')
        ORDER BY p2.valid_from DESC LIMIT 1
      )
    )
    SELECT id, SUM(CASE WHEN is_free = 1 OR is_gift = 1 THEN 0 ELSE qty * price END) AS val
    FROM priced
    GROUP BY id
    HAVING SUM(CASE WHEN is_free = 0 AND is_gift = 0 AND (price IS NULL OR qty <= 0) THEN 1 ELSE 0 END) = 0
  ) AS f
  WHERE orders.id = f.id`,
  `UPDATE orders SET finance_source = 'fallback'
   WHERE customer_id IS NOT NULL AND finance_source IS NULL`,
  `UPDATE orders SET finance_value = MAX(0, COALESCE(total, 0) - COALESCE(shipping_fee, 0) - COALESCE(cod_fee, 0))
   WHERE finance_source = 'fallback'`,
]

// Payment method as the team reads it. The column holds whatever the warehouse typed: 'COD',
// 'cod', 'JNT COD', a courier name alone ('JNE', 'NINJA', 'SICEPAT' — the courier collects the
// cash, so that is COD), or a bank account ('Bank BCA HRV', 'MANDIRI SAS', 'QRIS'). 40 spellings
// live on 2026-10-05; these three groups cover all but 'PETTY CASH' and blanks.
export function paymentGroupSql(col: string): string {
  return `CASE
    WHEN UPPER(${col}) LIKE '%COD%'
      OR UPPER(TRIM(${col})) IN ('JNE', 'JNT', 'J&T', 'NINJA', 'SICEPAT', 'SI CEPAT', 'LION', 'EVERPRO', 'SAP', 'LEX')
      THEN 'COD'
    WHEN UPPER(${col}) LIKE '%BANK%' OR UPPER(${col}) LIKE '%BCA%' OR UPPER(${col}) LIKE '%BRI%'
      OR UPPER(${col}) LIKE '%BNI%' OR UPPER(${col}) LIKE '%MANDIRI%' OR UPPER(${col}) LIKE '%QRIS%'
      OR UPPER(${col}) LIKE '%MIDTRANS%'
      THEN 'Transfer'
    ELSE 'Lainnya'
  END`
}

// One row per (customer, brand) with a valid order on or before $1 (as_of). Every window and
// group below partitions by BOTH, so a customer's Amura history never leaks into their Reglow row.
// Definitions (spec A1-A3):
// - valid order: VALID_ORDER_SCOPE and order_at <= as_of (a future-dated order is ignored);
// - purchase: the first valid order, or one >= MIN_REPEAT_GAP_DAYS after it; value still sums
//   every valid order, so a split order adds money but not a visit;
// - cltv_Nm: value of valid orders before first + N months, NULL until first + N months <= as_of;
// - aov: value per PURCHASE (cltv_to_date / purchase_count);
// - expected gap: own median gap with 3+ purchases, else the brand's p75 gap (nearest rank);
// - status: berhenti past LAPSE_DAYS, baru with one purchase, aktif within the expected gap,
//   telat beyond it.
// Release 2 adds the grouping attributes Kualitas Customer reads (spec "Data model"):
// - first_*: from the first VALID order (seq = 1), except first_order_returned, which looks at
//   the first order the customer ever placed that was not cancelled: a customer whose first parcel
//   came back and who bought again later is exactly the case it exists to count;
// - cs_new_name: the first valid order's (who brought the customer in; spec R2-A2);
// - cs_retention_name: the latest valid order that has one (who holds the customer now).
// Measured on the 2026-10-05 copy of the live DB: the full refresh (finance values, insert and the three updates) took 13–18 s; budget 30 s.
export function customerCltvInsertSql(table: string): string {
  const matured = (months: number) => `datetime(a.first_at, '+${months} months') <= $1`
  return `INSERT INTO ${table} (
    customer_id, brand, first_order_at, last_order_at, is_pre_data, first_lead_source,
    order_count, purchase_count, purchases_3m, purchases_6m, purchases_12m,
    cltv_3m, cltv_6m, cltv_12m, cltv_to_date, aov, median_gap_days, expected_gap_days,
    lifespan_days, days_since_last, status, fallback_order_count, as_of,
    first_order_id, first_order_value, first_order_discount, first_order_returned, first_payment,
    first_province, first_city, cs_new_name, cs_retention_name)
  WITH vo_raw AS (
    SELECT id, customer_id, brand, leads, order_at, finance_value, finance_source,
      discount, discount_shipping_fee, payment_method, customer_district, cs_new_name, cs_retention_name,
      ROW_NUMBER() OVER (PARTITION BY customer_id, brand ORDER BY order_at, id) AS seq,
      MIN(order_at) OVER (PARTITION BY customer_id, brand) AS first_at
    FROM orders
    WHERE customer_id IS NOT NULL AND brand IN ('amura', 'reglow')
      AND order_at IS NOT NULL AND order_at <= $1
      AND ${VALID_ORDER_SCOPE()}
  ),
  purchases AS (
    SELECT customer_id, brand, order_at, first_at,
      julianday(order_at) - julianday(LAG(order_at) OVER (PARTITION BY customer_id, brand ORDER BY order_at, id)) AS gap
    FROM vo_raw
    WHERE seq = 1 OR julianday(order_at) - julianday(first_at) >= ${MIN_REPEAT_GAP_DAYS}
  ),
  own_gaps AS (
    SELECT customer_id, brand, gap,
      ROW_NUMBER() OVER (PARTITION BY customer_id, brand ORDER BY gap) AS rn,
      COUNT(*) OVER (PARTITION BY customer_id, brand) AS n
    FROM purchases WHERE gap IS NOT NULL
  ),
  own_median AS (
    SELECT customer_id, brand, AVG(gap) AS median_gap
    FROM own_gaps WHERE rn IN ((n + 1) / 2, (n + 2) / 2)
    GROUP BY customer_id, brand
  ),
  brand_gaps AS (
    SELECT brand, gap,
      ROW_NUMBER() OVER (PARTITION BY brand ORDER BY gap) AS rn,
      COUNT(*) OVER (PARTITION BY brand) AS n
    FROM purchases WHERE gap IS NOT NULL
  ),
  brand_p75 AS (
    SELECT brand, MIN(gap) AS p75 FROM brand_gaps WHERE rn >= (3 * n + 3) / 4 GROUP BY brand
  ),
  pc AS (
    SELECT customer_id, brand, COUNT(*) AS purchase_count,
      SUM(order_at < datetime(first_at, '+3 months')) AS p3,
      SUM(order_at < datetime(first_at, '+6 months')) AS p6,
      SUM(order_at < datetime(first_at, '+12 months')) AS p12
    FROM purchases GROUP BY customer_id, brand
  ),
  agg AS (
    SELECT customer_id, brand, MIN(order_at) AS first_at, MAX(order_at) AS last_at,
      COUNT(*) AS order_count,
      SUM(CASE WHEN order_at < datetime(first_at, '+3 months') THEN COALESCE(finance_value, 0) ELSE 0 END) AS v3,
      SUM(CASE WHEN order_at < datetime(first_at, '+6 months') THEN COALESCE(finance_value, 0) ELSE 0 END) AS v6,
      SUM(CASE WHEN order_at < datetime(first_at, '+12 months') THEN COALESCE(finance_value, 0) ELSE 0 END) AS v12,
      SUM(COALESCE(finance_value, 0)) AS vall,
      SUM(CASE WHEN finance_source = 'fallback' THEN 1 ELSE 0 END) AS fb,
      MAX(CASE WHEN seq = 1 THEN leads END) AS first_leads,
      MAX(CASE WHEN seq = 1 AND ${IS_PRE_DATA_REPEAT_ANCHOR} THEN 1 ELSE 0 END) AS pre_data,
      MAX(CASE WHEN seq = 1 THEN id END) AS first_id,
      MAX(CASE WHEN seq = 1 THEN COALESCE(finance_value, 0) END) AS first_value,
      MAX(CASE WHEN seq = 1 THEN
        CASE WHEN COALESCE(discount, 0) > 0 THEN 'harga'
             WHEN COALESCE(discount_shipping_fee, 0) > 0 THEN 'ongkir'
             ELSE 'tidak' END
      END) AS first_discount,
      MAX(CASE WHEN seq = 1 THEN ${paymentGroupSql('payment_method')} END) AS first_payment,
      MAX(CASE WHEN seq = 1 THEN NULLIF(${provinceSql('customer_district')}, '') END) AS first_province,
      MAX(CASE WHEN seq = 1 THEN NULLIF(${citySql('customer_district')}, '') END) AS first_city,
      MAX(CASE WHEN seq = 1 THEN NULLIF(TRIM(cs_new_name), '') END) AS first_cs_new
    FROM vo_raw GROUP BY customer_id, brand
  ),
  latest_ret AS (
    SELECT customer_id, brand, cs_retention_name FROM (
      SELECT customer_id, brand, cs_retention_name,
        ROW_NUMBER() OVER (PARTITION BY customer_id, brand ORDER BY order_at DESC, id DESC) AS r
      FROM vo_raw WHERE NULLIF(TRIM(cs_retention_name), '') IS NOT NULL
    ) WHERE r = 1
  ),
  first_attempt AS (
    SELECT customer_id, brand,
      (COALESCE(status_order, '') IN ('returned', 'request_return')
        OR COALESCE(status_fulfillment, '') IN ('returned', 'request_return')) AS returned
    FROM (
      SELECT customer_id, brand, status_order, status_fulfillment,
        ROW_NUMBER() OVER (PARTITION BY customer_id, brand ORDER BY order_at, id) AS r
      FROM orders
      WHERE customer_id IS NOT NULL AND brand IN ('amura', 'reglow')
        AND order_at IS NOT NULL AND order_at <= $1
        AND COALESCE(status_order, '') <> 'cancelled'
        AND COALESCE(status_fulfillment, '') NOT IN ('cancelled', 'request_cancel')
    ) WHERE r = 1
  ),
  base AS (
    SELECT a.*, p.purchase_count, p.p3, p.p6, p.p12, m.median_gap,
      CASE WHEN p.purchase_count >= 3 THEN m.median_gap ELSE bp.p75 END AS expected_gap,
      CAST(julianday($1) - julianday(a.last_at) AS INTEGER) AS since_last
    FROM agg a
    JOIN pc p USING (customer_id, brand)
    LEFT JOIN own_median m USING (customer_id, brand)
    LEFT JOIN brand_p75 bp ON bp.brand = a.brand
  )
  SELECT a.customer_id, a.brand, first_at, last_at, pre_data, first_leads,
    order_count, purchase_count, p3, p6, p12,
    CASE WHEN ${matured(3)} THEN v3 END,
    CASE WHEN ${matured(6)} THEN v6 END,
    CASE WHEN ${matured(12)} THEN v12 END,
    vall, vall / purchase_count, median_gap, expected_gap,
    CAST(julianday(last_at) - julianday(first_at) AS INTEGER),
    since_last,
    CASE
      WHEN since_last > ${LAPSE_DAYS} THEN 'berhenti'
      WHEN purchase_count = 1 THEN 'baru'
      WHEN since_last <= expected_gap THEN 'aktif'
      ELSE 'telat'
    END,
    fb, $1,
    first_id, first_value, first_discount, COALESCE(fa.returned, 0), first_payment,
    first_province, first_city, first_cs_new, lr.cs_retention_name
  FROM base a
  LEFT JOIN latest_ret lr ON lr.customer_id = a.customer_id AND lr.brand = a.brand
  LEFT JOIN first_attempt fa ON fa.customer_id = a.customer_id AND fa.brand = a.brand`
}

// The first order's main product: its highest-value priced line, gifts and free items left out.
// When nothing on the order is priced (fallback), the first line in SKU order stands in, so the
// group still has a name. Upper-cased: order lines mix 'Am-Ng-20' and 'AM-NG-20'.
export function firstProductUpdateSql(table: string): string {
  return `UPDATE ${table} SET first_product = fp.sku FROM (
    ${splitItemsCte(`id IN (SELECT first_order_id FROM ${table})`)},
    lines AS (
      SELECT i.id, UPPER(i.sku) AS sku,
        ROW_NUMBER() OVER (
          PARTITION BY i.id
          ORDER BY (p.end_user_price IS NULL), i.qty * p.end_user_price DESC, UPPER(i.sku)
        ) AS r
      FROM items i
      LEFT JOIN sku_prices p ON p.id = (
        SELECT p2.id FROM sku_prices p2
        WHERE p2.brand = i.brand AND p2.sku = i.sku AND p2.valid_from <= COALESCE(i.order_at, '9999')
        ORDER BY p2.valid_from DESC LIMIT 1
      )
      WHERE i.sku NOT LIKE 'free%' AND COALESCE(p.is_gift, 0) = 0 AND instr(i.sku, ' ') = 0
    )
    SELECT id, sku FROM lines WHERE r = 1
  ) AS fp
  WHERE ${table}.first_order_id = fp.id`
}

// 0 = the brand's most valuable customer to date, just under 1 = the least. "Bernilai tinggi" in
// Berpotensi is value_rank_pct < 0.2.
export function valueRankUpdateSql(table: string): string {
  return `UPDATE ${table} SET value_rank_pct = r.pr FROM (
    SELECT customer_id, brand,
      percent_rank() OVER (PARTITION BY brand ORDER BY cltv_to_date DESC) AS pr
    FROM ${table}
  ) AS r
  WHERE ${table}.customer_id = r.customer_id AND ${table}.brand = r.brand`
}

// A peer group smaller than this falls back to the wider one; if that is also smaller, the customer
// gets no peer figure. Same n the Kualitas Customer table greys out at.
export const PEER_MIN_N = 30

// Peer group (spec "Definitions", amended R2-A1): same brand, first-order month, first lead source,
// and number of purchases in the first 12 months. Fallback: brand, first-order quarter, purchases
// in 12 months. Only mature (cltv_12m set), non-pre-data customers have peers or are peers.
// peer_gap = own CLTV-12 minus the peer median; peer_gap_pct is that gap as % of the median.
export function peerUpdateSql(table: string): string {
  const median = (keys: string) => `
    SELECT ${keys}, AVG(v) AS med, MAX(n) AS n FROM (
      SELECT ${keys}, v,
        ROW_NUMBER() OVER (PARTITION BY ${keys} ORDER BY v) AS rn,
        COUNT(*) OVER (PARTITION BY ${keys}) AS n
      FROM m
    ) WHERE rn IN ((n + 1) / 2, (n + 2) / 2)
    GROUP BY ${keys}`
  return `UPDATE ${table} SET
    peer_median_cltv_12m = j.peer,
    peer_gap = ${table}.cltv_12m - j.peer,
    peer_gap_pct = CASE WHEN j.peer > 0 THEN (${table}.cltv_12m - j.peer) * 100.0 / j.peer END
  FROM (
    WITH m AS (
      SELECT customer_id, brand, cltv_12m AS v, purchases_12m AS pc,
        substr(first_order_at, 1, 7) AS mo,
        substr(first_order_at, 1, 4) || 'Q' || ((CAST(substr(first_order_at, 6, 2) AS INTEGER) + 2) / 3) AS q,
        COALESCE(first_lead_source, '') AS ls
      FROM ${table}
      WHERE cltv_12m IS NOT NULL AND is_pre_data = 0
    ),
    narrow AS (${median('brand, mo, ls, pc')}),
    wide AS (${median('brand, q, pc')})
    SELECT m.customer_id, m.brand,
      CASE WHEN narrow.n >= ${PEER_MIN_N} THEN narrow.med
           WHEN wide.n >= ${PEER_MIN_N} THEN wide.med END AS peer
    FROM m
    LEFT JOIN narrow ON narrow.brand = m.brand AND narrow.mo = m.mo AND narrow.ls = m.ls AND narrow.pc = m.pc
    LEFT JOIN wide ON wide.brand = m.brand AND wide.q = m.q AND wide.pc = m.pc
  ) AS j
  WHERE ${table}.customer_id = j.customer_id AND ${table}.brand = j.brand AND j.peer IS NOT NULL`
}

export function asOfNow(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} 23:59:59`
}

// The full refresh, as an ordered statement list. cltvEngine.ts executes it one execute() at a
// time; the tests execute the same list. customer_cltv is rebuilt into customer_cltv_next and
// swapped in, so a page reading mid-refresh sees the old rows, not an empty table. Indexes are
// created AFTER the rename: creating them on _next first would collide with the names the old
// table still holds.
//
// Each DROP shares one statement with the DDL that depends on it. tauri-plugin-sql runs every
// execute() on whichever pooled connection is free; a connection that cached the schema before
// the DROP rejects the RENAME at prepare time ("there is already another table or index with this
// name: customer_cltv"). In 1.10.0 that left the app with no customer_cltv at all (2026-10-06).
export function CLTV_REFRESH_PLAN(asOf: string): { sql: string, params: unknown[] }[] {
  return [
    ...FINANCE_VALUE_STATEMENTS.map(sql => ({ sql, params: [] })),
    { sql: `DROP TABLE IF EXISTS customer_cltv_next;\n${customerCltvTableSql('customer_cltv_next')}`, params: [] },
    { sql: customerCltvInsertSql('customer_cltv_next'), params: [asOf] },
    { sql: firstProductUpdateSql('customer_cltv_next'), params: [] },
    { sql: valueRankUpdateSql('customer_cltv_next'), params: [] },
    { sql: peerUpdateSql('customer_cltv_next'), params: [] },
    {
      sql: [
        `DROP TABLE IF EXISTS customer_cltv`,
        `ALTER TABLE customer_cltv_next RENAME TO customer_cltv`,
        ...CUSTOMER_CLTV_INDEXES_SQL,
      ].join(';\n'),
      params: [],
    },
  ]
}
