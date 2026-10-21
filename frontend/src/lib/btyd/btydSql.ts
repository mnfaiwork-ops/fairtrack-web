// BTYD ("Peluang beli lagi") definitions as SQL. This file never touches the DB connection:
// btydEngine.ts runs the strings through tauri-plugin-sql, the node:sqlite tests and
// scripts/btyd-parity run the very same strings. Definitions mirror QBR Q3/analisa/btyd.py, the
// script whose Q3 backtest gates this feature. Spec: docs/superpowers/specs/2026-10-05-btyd-peluang-beli-lagi-design.md

import type { Brand, BrandResult, RankingMode } from './btydPipeline'

// Bump whenever a definition here or in btydPipeline.ts changes: btydEngine.ts retrains on startup
// when the stored version differs.
export const BTYD_VERSION = '1'

// btyd.py's purchase filter. Deliberately not VALID_ORDER_SCOPE: the backtest that passed used this.
export const VALID_PURCHASE = `status_order IN ('completed','sent') AND customer_id IS NOT NULL AND total > 0`

// D, capped at today: the live DB holds an Amura order dated 2026-12-17 (amendment A3). min() with
// a NULL argument is NULL, so a brand without valid orders yields referenceDate NULL.
// Params: today 'YYYY-MM-DD', brand.
export const REFERENCE_DATE_SQL = `SELECT min(MAX(date(order_at)), date(?)) AS referenceDate, MIN(date(order_at)) AS firstDay
  FROM orders WHERE brand = ? AND ${VALID_PURCHASE}`

// One row per customer with a valid purchase on or before the cutoff, in the shape of lifetimes'
// summary_data_from_transaction_data (freq='D'): same-day purchases merge, values summed;
// monetaryValue is the mean of REPEAT purchases (0 without any); monetaryTotal sums all.
// Params: brand, cutoff day, cutoff day.
export const SUMMARY_SQL = `
WITH p AS (
  SELECT customer_id, date(order_at) AS d, SUM(total) AS v
  FROM orders
  WHERE brand = ? AND ${VALID_PURCHASE} AND date(order_at) <= ?
  GROUP BY customer_id, date(order_at)
), f AS (
  SELECT customer_id, MIN(d) AS first_d FROM p GROUP BY customer_id
)
SELECT p.customer_id AS customerId,
  COUNT(*) - 1 AS frequency,
  julianday(MAX(p.d)) - julianday(f.first_d) AS recency,
  julianday(?) - julianday(f.first_d) AS t,
  COALESCE(SUM(CASE WHEN p.d > f.first_d THEN p.v END) / NULLIF(COUNT(*) - 1, 0), 0) AS monetaryValue,
  SUM(p.v) AS monetaryTotal
FROM p JOIN f ON f.customer_id = p.customer_id
GROUP BY p.customer_id
ORDER BY p.customer_id`

// Purchases (merged per day) and their value in (calibrationEnd, referenceDate], per customer.
// Params: brand, calibrationEnd, referenceDate.
export const HOLDOUT_SQL = `
SELECT customer_id AS customerId, COUNT(*) AS purchases, SUM(v) AS gmv FROM (
  SELECT customer_id, date(order_at) AS d, SUM(total) AS v
  FROM orders
  WHERE brand = ? AND ${VALID_PURCHASE} AND date(order_at) > ? AND date(order_at) <= ?
  GROUP BY customer_id, date(order_at)
) GROUP BY customer_id
ORDER BY customer_id`

// customer_btyd is fully derived: rebuilt into <name> and swapped in, like customer_cltv, so a page
// reading mid-refresh sees the old rows. One row per (customer, brand) — amendment A1.
export function customerBtydTableSql(name: string): string {
  return `CREATE TABLE IF NOT EXISTS ${name} (
    customer_id INTEGER NOT NULL,
    brand TEXT NOT NULL,
    model_id INTEGER NOT NULL,
    frequency INTEGER, recency REAL, t REAL, monetary REAL, monetary_total REAL,
    p_alive REAL, pred_order_90d REAL, pred_aov REAL, pred_gmv_90d REAL,
    rank INTEGER NOT NULL,
    percentile REAL NOT NULL,
    label TEXT NOT NULL,
    PRIMARY KEY (customer_id, brand)
  )`
}

// Created AFTER the rename in the write plan; creating them on _next would collide with the names
// the old table still holds.
export const CUSTOMER_BTYD_INDEXES_SQL: string[] = [
  `CREATE INDEX IF NOT EXISTS idx_customer_btyd_brand_rank ON customer_btyd(brand, rank)`,
]

export const BTYD_SCHEMA_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS btyd_models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand TEXT NOT NULL,
    trained_at TEXT NOT NULL,
    reference_date TEXT NOT NULL,
    value_basis TEXT NOT NULL,
    n_customers INTEGER NOT NULL,
    n_repeaters INTEGER NOT NULL,
    params_json TEXT,
    backtest_json TEXT,
    status TEXT NOT NULL,
    ranking_mode TEXT NOT NULL,
    message TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_btyd_models_brand ON btyd_models(brand, id)`,
  customerBtydTableSql('customer_btyd'),
  ...CUSTOMER_BTYD_INDEXES_SQL,
  // Budget → message count in Blast List Builder for Everpro (Rp610 + PPN). Kirimdev keeps
  // blast_rate_marketing (Meta rate + PPN). ROAS never reads this key.
  `INSERT OR IGNORE INTO app_config (key, value) VALUES ('blast_rate_marketing_everpro', '677.1')`,
]

export const PREVIOUS_MODES_SQL = `SELECT brand, ranking_mode AS rankingMode FROM btyd_models
  WHERE id IN (SELECT MAX(id) FROM btyd_models GROUP BY brand)`

export const SCORE_CHUNK = 500
const SCORE_COLUMNS = 14

// Multi-row VALUES, one execute() per chunk (rfm.ts pattern, amendment A2). model_id comes from the
// btyd_models row this same plan inserted for the brand.
function scoreInsertSql(rowCount: number): string {
  const row = `(${new Array(SCORE_COLUMNS).fill('?').join(',')})`
  return `INSERT INTO customer_btyd_next (customer_id, brand, model_id, frequency, recency, t, monetary,
      monetary_total, p_alive, pred_order_90d, pred_aov, pred_gmv_90d, rank, percentile, label)
    SELECT v.column1, v.column2, (SELECT MAX(id) FROM btyd_models WHERE brand = v.column2),
      v.column3, v.column4, v.column5, v.column6, v.column7, v.column8, v.column9, v.column10,
      v.column11, v.column12, v.column13, v.column14
    FROM (VALUES ${new Array(rowCount).fill(row).join(',')}) AS v`
}

export function btydWritePlan(
  results: BrandResult[], trainedAt: string, previousModes: Partial<Record<Brand, RankingMode>>,
): { sql: string, params: unknown[] }[] {
  if (results.length === 0) return []
  const plan: { sql: string, params: unknown[] }[] = []
  for (const r of results) {
    plan.push({
      sql: `INSERT INTO btyd_models (brand, trained_at, reference_date, value_basis, n_customers, n_repeaters,
        params_json, backtest_json, status, ranking_mode, message) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        r.brand, trainedAt, r.referenceDate, 'total', r.nCustomers, r.nRepeaters,
        r.params ? JSON.stringify(r.params) : null,
        r.backtest ? JSON.stringify({ ...r.backtest, model_order_ids: undefined, gg_corr: r.ggCorr }) : null,
        r.status, r.rankingMode ?? previousModes[r.brand] ?? 'last_order', r.message,
      ],
    })
  }
  // Each DROP shares one execute() with the DDL that depends on it, so both run on one pooled
  // connection; see the note on CLTV_REFRESH_PLAN (cltvSql.ts) for the failure this prevents.
  plan.push({ sql: `DROP TABLE IF EXISTS customer_btyd_next;\n${customerBtydTableSql('customer_btyd_next')}`, params: [] })
  for (const r of results) {
    if (r.rankingMode === null) {
      plan.push({ sql: `INSERT INTO customer_btyd_next SELECT * FROM customer_btyd WHERE brand = ?`, params: [r.brand] })
      continue
    }
    for (let start = 0; start < r.scores.length; start += SCORE_CHUNK) {
      const chunk = r.scores.slice(start, start + SCORE_CHUNK)
      const params: unknown[] = []
      for (const s of chunk) {
        params.push(s.customerId, r.brand, s.frequency, s.recency, s.t, s.monetary, s.monetaryTotal,
          s.pAlive, s.predOrder90d, s.predAov, s.predGmv90d, s.rank, s.percentile, s.label)
      }
      plan.push({ sql: scoreInsertSql(chunk.length), params })
    }
  }
  plan.push({
    sql: [`DROP TABLE IF EXISTS customer_btyd`, `ALTER TABLE customer_btyd_next RENAME TO customer_btyd`, ...CUSTOMER_BTYD_INDEXES_SQL].join(';\n'),
    params: [],
  })
  return plan
}
