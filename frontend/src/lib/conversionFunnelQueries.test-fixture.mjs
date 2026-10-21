// In-memory SQLite fixture for conversionFunnelQueries.test.mjs.
//
// Built with node:sqlite (a Node 22 builtin — no npm dependency, `package.json` untouched) and
// shaped to the REAL `orders` / `cs_new_mappings` columns, so the imported SQL runs unmodified
// against it. Only the columns the cohort query actually reads are declared; extra columns would
// be noise that could hide a rename.
//
// The customers are the six curated scenarios from the task brief (A–F) plus two regression
// controls: G, which pins the exact `>= 7` edge (a rule that is off-by-one in either direction
// would pass the 2-day / 10-day cases but fail G), and H, which pins the `seq`/`total_seq`
// consistency Task 6 found broken on real data.
import { DatabaseSync } from 'node:sqlite'

export const BRAND = 'amura'
/** The working month the cohort is anchored in — every scenario's 1st purchase lands in it. */
export const PERIOD_FROM = '2026-08-01'
export const PERIOD_TO = '2026-08-31'

const SCHEMA = `
  CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    customer_id TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    order_at TEXT,
    total REAL,
    product_summary TEXT,
    cs_new_name TEXT,
    cs_retention_name TEXT,
    brand TEXT,
    leads TEXT,
    status_order TEXT,
    status_fulfillment TEXT
  );
  CREATE TABLE cs_new_mappings (
    id INTEGER PRIMARY KEY,
    cs_new_name TEXT,
    cs_retention_name TEXT,
    is_active INTEGER
  );
`

const INSERT_ORDER = `
  INSERT INTO orders
    (customer_id, customer_name, customer_phone, order_at, total, product_summary,
     cs_new_name, cs_retention_name, brand, leads, status_order, status_fulfillment)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`

/**
 * customer_id -> the scenario it encodes. Assertions reference these, not raw strings, so a typo
 * in the fixture shows up as a failing assertion rather than a silently empty cohort.
 */
export const SCENARIO = {
  /** 1st @2026-08-01 09:00, 2nd @2026-08-01 17:00 — gap 0 hours: a split/duplicate order. */
  GAP_0_HOURS: 'A',
  /** 1st @2026-08-01, 2nd @2026-08-03 — gap 2 days. */
  GAP_2_DAYS: 'B',
  /** 1st @2026-08-01, 2nd @2026-08-11 — gap 10 days: a genuine repeat. */
  GAP_10_DAYS: 'C',
  /** 1st @2026-08-01, 2nd @2026-11-01 — gap 92 days, out of the working month: still a repeat. */
  GAP_92_DAYS: 'D',
  /** 1st @2026-08-01 is cancelled, 2nd @2026-08-15 — the cancelled order must not anchor. */
  CANCELLED_FIRST: 'E',
  /** 1st @2026-08-01 carries leads='REPEAT' — a pre-data repeat anchor, dropped from the cohort. */
  PRE_DATA_REPEAT_ANCHOR: 'F',
  /** 1st @2026-08-01, 2nd @2026-08-08 — gap exactly 7 days: the boundary, must be counted. */
  GAP_7_DAYS_EXACT: 'G',
  /**
   * 1st @2026-08-01, 2nd @2026-08-04 (gap 3 days, holds position 2), 3rd @2026-08-20 (gap 19 days).
   *
   * WHY THIS SCENARIO EXISTS — it is the case the old fixture lacked, and that absence is what let
   * the Task 6 bug pass 24 green tests. Every other scenario has at most one short-gap purchase and
   * no surviving order AFTER it, so dropping the row either left a single surviving order (B: seq 1
   * only) or left the ordinals untouched (A: the split is the last order). H is the only shape
   * where a short-gap order sits BETWEEN two surviving ones: the dropped 2026-08-04 row holds
   * seq = 2, so the survivors keep seq 1 and seq 3 while a naive COUNT(*) over them says
   * `total_seq = 2`. A raw-count predicate then reports a conversion that no `seq = 2` row backs —
   * the funnel said 253, the KPI 241. See conversionFunnelQueries.ts's COHORT_CTE for the fix.
   */
  SHORT_GAP_THEN_REAL: 'H',
}

/** Customer ids that must anchor a cohort: a valid, in-period, non-pre-data first order. */
export const ANCHORED_SCENARIOS = [
  SCENARIO.GAP_0_HOURS, SCENARIO.GAP_2_DAYS, SCENARIO.GAP_10_DAYS,
  SCENARIO.GAP_92_DAYS, SCENARIO.CANCELLED_FIRST, SCENARIO.GAP_7_DAYS_EXACT,
  // H anchors on its 2026-08-01 first order. The gap filter can never remove the anchor (it is
  // seq = 1 by construction, and `seq = 1 OR ...` keeps it unconditionally), which is exactly why
  // renumbering the survivors leaves the cohort count untouched — the property this scenario
  // pins alongside the seq/total_seq fix.
  SCENARIO.SHORT_GAP_THEN_REAL,
]

function order(customerId, name, at, total, extra = {}) {
  return [
    customerId, name, `0812${customerId.charCodeAt(0)}`, at, total, 'Produk Uji',
    extra.csNewName ?? 'CS New One', extra.csRetentionName ?? 'CS Ret One',
    extra.brand ?? BRAND, extra.leads ?? '', extra.statusOrder ?? 'completed',
    extra.statusFulfillment ?? 'completed',
  ]
}

/**
 * Creates a fresh in-memory database with the curated scenarios and returns it. A new DB per test
 * (rather than one shared) keeps the tests independent and order-insensitive.
 */
export function buildFixtureDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(SCHEMA)
  const insert = db.prepare(INSERT_ORDER)

  // A — gap 0 hours.
  insert.run(...order('A', 'Cust A', '2026-08-01T09:00:00', 100000))
  insert.run(...order('A', 'Cust A', '2026-08-01T17:00:00', 150000))

  // B — gap 2 days.
  insert.run(...order('B', 'Cust B', '2026-08-01T09:00:00', 100000))
  insert.run(...order('B', 'Cust B', '2026-08-03T09:00:00', 150000))

  // C — gap 10 days.
  insert.run(...order('C', 'Cust C', '2026-08-01T09:00:00', 100000))
  insert.run(...order('C', 'Cust C', '2026-08-11T09:00:00', 150000))

  // D — gap 92 days; the 2nd purchase is in November, well outside the August working month.
  insert.run(...order('D', 'Cust D', '2026-08-01T09:00:00', 100000))
  insert.run(...order('D', 'Cust D', '2026-11-01T09:00:00', 150000))

  // E — the 1st order is cancelled, so their only valid order is the 2026-08-15 one, which then
  // becomes seq = 1. It is still an August anchor (that part is correct and unchanged); what must
  // NOT happen is the cancelled order sitting at seq = 1.
  insert.run(...order('E', 'Cust E', '2026-08-01T09:00:00', 100000,
    { statusOrder: 'cancelled', statusFulfillment: 'cancelled' }))
  insert.run(...order('E', 'Cust E', '2026-08-15T09:00:00', 150000))

  // F — a pre-data repeat anchor: their real 1st purchase predates the import window, so the row
  // that would anchor the cohort is flagged leads='REPEAT' and the customer is dropped entirely.
  insert.run(...order('F', 'Cust F', '2026-08-01T09:00:00', 100000, { leads: 'REPEAT' }))
  insert.run(...order('F', 'Cust F', '2026-08-20T09:00:00', 150000))

  // G — gap exactly 7 days, the boundary of the rule.
  insert.run(...order('G', 'Cust G', '2026-08-01T09:00:00', 100000))
  insert.run(...order('G', 'Cust G', '2026-08-08T09:00:00', 150000))

  // H — the short-gap order sits BETWEEN two surviving ones. The 2026-08-04 row (gap 3 days) holds
  // seq 2 and is dropped; the 2026-08-01 anchor keeps seq 1 and the 2026-08-20 order (gap 19 days,
  // a real repeat) must be RENUMBERED to seq 2. Before Task 7's fix it kept seq 3 while COUNT(*)
  // over the survivors reported total_seq = 2, so the "converted" answer depended on which of the
  // two readings you asked — the exact production divergence (funnel 253 vs KPI 241).
  insert.run(...order('H', 'Cust H', '2026-08-01T09:00:00', 100000))
  insert.run(...order('H', 'Cust H', '2026-08-04T09:00:00', 120000))
  insert.run(...order('H', 'Cust H', '2026-08-20T09:00:00', 150000))

  // One active mapping so CS_RETENTION_EXPR resolves through cs_new_mappings — that subquery is
  // part of the SQL under test, and leaving the table empty would silently exercise only its
  // COALESCE fallback.
  db.prepare(
    `INSERT INTO cs_new_mappings (cs_new_name, cs_retention_name, is_active) VALUES (?, ?, 1)`
  ).run('CS New One', 'CS Ret Mapped')

  return db
}

/**
 * Runs the real COHORT_CTE and returns the set of customer ids that anchored a cohort.
 *
 * `cohortCte` is passed in (imported from the .ts file) rather than redefined here — that is the
 * entire point of the fixture, and it is why this file never contains a copy of the SQL.
 */
export function selectAnchoredCustomers(db, cohortCte, { brand = BRAND, from = PERIOD_FROM, to = PERIOD_TO } = {}) {
  // node:sqlite binds `$1`-style parameters by NAME via an object; positional array binding throws
  // "column index out of range" here (verified on v22.23.2). The app's Tauri driver accepts the
  // array form, so the shape differs — only the binding call, never the SQL.
  const rows = db.prepare(
    `${cohortCte}
     SELECT c.customer_id AS customer_id
     FROM cohort c
     ORDER BY c.customer_id`
  ).all({ 1: brand, 2: from, 3: to })
  return new Set(rows.map(r => r.customer_id))
}
