// Locks the SECOND copy of the repeat-cohort definition: the one inside kpiWatchQueries.ts.
//
// conversionFunnelQueries.test.mjs guards the Dashboard's copy (COHORT_CTE). This file guards the
// KPI Watch copy, which until now nothing exercised. That gap was the defect: both files define
// `valid_orders` and both must apply the same `${MIN_REPEAT_GAP_DAYS}` floor, but only the
// Dashboard's copy had a test. Removing the floor from THIS copy left every test green, so the
// Dashboard and the KPI Watch curve could drift back to reporting different numbers for the same
// cohort with no test to catch it.
//
// The import is the point: the test runs the source's real SQL (REPEAT_CONVERSION_SERIES_SQL, the
// constant the production query itself passes to the driver) against the shared in-memory
// node:sqlite fixture. The SQL is never copied into this file — a copy would drift from the source
// and quietly stop guarding anything, the exact failure this plan exists to remove. See
// test-support/tsResolverHook.mjs for why the import of kpiWatchQueries.ts needs a resolver hook.
//
// KPI Watch's query is shaped differently from the Dashboard's, so the measurement differs too: it
// takes `$1` brand and `$2` cohort month ('YYYY-MM') and returns `cohort_count` /
// `converted_age_days` / `converted`. A cohort member is "counted" here when their 2nd purchase
// joins onto the cohort — i.e. when `converted_age_days` is not null. That is the column the
// caller turns into `convertedCumulative`, so it is what the gap rule has to move. Measuring raw
// gaps instead would pass even with no rule at all.
//
// Run (from the repo root) — the `--import` hook is REQUIRED, for the same reason as the other
// test file (see test-support/tsResolverHook.mjs):
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/kpiWatchQueries.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { REPEAT_CONVERSION_SERIES_SQL, repeatChartWindow } from './kpiWatchQueries.ts'
import { cohortCte } from './conversionFunnelQueries.ts'
import { SCENARIO, buildFixtureDb } from './conversionFunnelQueries.test-fixture.mjs'

/** The minimum gap between the 1st and 2nd purchase, in days. Mirrors MIN_REPEAT_GAP_DAYS. */
const MIN_REPEAT_GAP_DAYS = 7

/** The fixture's working month; every scenario's 1st purchase lands in this month. */
const WORKING_MONTH = '2026-08'
/** The cohort month the KPI Watch query counts: the month before the working month. */
const COHORT_MONTH = '2026-07'
const BRAND = 'amura'

// ── The imported SQL must actually be the source's SQL ───────────────────────────────────────
// If these fail everything below is meaningless: the test would be measuring a copy.

test('imports the real SQL constant from kpiWatchQueries.ts', () => {
  assert.equal(typeof REPEAT_CONVERSION_SERIES_SQL, 'string')
  // It is the KPI Watch query only if it keeps its two-CTE staging and returns its three columns.
  // `valid_orders_raw` is the staging CTE name (Task 7 renamed it from `valid_orders_all` when it
  // moved the gap filter and the renumbering into `valid_orders`); `valid_orders` is the filtered,
  // renumbered set every consumer joins on.
  assert.match(REPEAT_CONVERSION_SERIES_SQL, /valid_orders_raw/)
  assert.match(REPEAT_CONVERSION_SERIES_SQL, /valid_orders AS/)
  assert.match(REPEAT_CONVERSION_SERIES_SQL, /ROW_NUMBER\(\) OVER \(PARTITION BY customer_id ORDER BY order_at\)/)
  assert.match(REPEAT_CONVERSION_SERIES_SQL, /cohort_count/)
  assert.match(REPEAT_CONVERSION_SERIES_SQL, /converted_age_days/)
  // And the gap floor is still INTERPOLATED from the shared constant, not re-typed as a literal.
  assert.match(
    REPEAT_CONVERSION_SERIES_SQL,
    new RegExp(`julianday\\(order_at\\) - julianday\\(first_at\\) >= ${MIN_REPEAT_GAP_DAYS}`),
    'the gap floor must be the shared MIN_REPEAT_GAP_DAYS, not a drifted literal',
  )
})

/**
 * Whether the KPI Watch query counts `scenario`'s repeat.
 *
 * The aggregate query groups by cohort age, and several same-month scenarios collapse onto age 0
 * (everything bought before 2026-08-31 clamps there), so the converted-age set cannot say WHO was
 * counted. Instead this re-runs the SAME cohort/gap staging the SQL uses, but joins the scenario's
 * own seq = 2 row — the production SQL's `valid_orders` CTE is inlined verbatim here so the rule
 * under test is still the source's rule, not a paraphrase.
 */
function isRepeatCounted(db, scenario) {
  const cte = REPEAT_CONVERSION_SERIES_SQL.split('SELECT (SELECT COUNT(*) FROM cohort)')[0]
  const row = db.prepare(
    `${cte}
     SELECT o2.customer_id AS converted_id
     FROM cohort c
     LEFT JOIN valid_orders o2 ON o2.customer_id = c.customer_id AND o2.seq = 2
     WHERE c.customer_id = $3`
  ).get({ 1: BRAND, 2: WORKING_MONTH, 3: scenario })
  return row?.converted_id != null
}

/**
 * Locks that BOTH screens build their cohort SQL from the ONE producer, `cohortCte()`.
 *
 * The point is NOT the exact text of the block. The point is that there is exactly one producer of
 * it: if this assertion holds, then editing the cohort rule in conversionFunnelQueries.ts necessarily
 * moves the KPI Watch curve too, and a future author cannot reintroduce the second copy without
 * turning this red. Before the refactor the two files each spelled out `valid_orders_raw` +
 * `valid_orders` by hand, so tuning one left the other reporting a different number for the same
 * cohort. That is the defect the whole plan removes.
 *
 * A string identity is the only reliable way to catch a re-copy: a re-copied block would still run
 * and still pass every behavioural assertion above, while quietly forking the definition again.
 */
test('the KPI Watch SQL is built from the SAME cohortCte() as the Dashboard, not a copy', () => {
  const shared = cohortCte()
  assert.ok(REPEAT_CONVERSION_SERIES_SQL.includes(shared),
    'REPEAT_CONVERSION_SERIES_SQL must contain the exact output of conversionFunnelQueries.cohortCte(). ' +
    'A second hand-written copy of valid_orders_raw/valid_orders is the two-definitions bug')
  // The shared block must be the WHOLE staging, not a fragment that happens to match: it starts at
  // `valid_orders_raw` and carries the renumbering plus the gap floor.
  assert.match(shared, /WITH valid_orders_raw AS \(/, 'the shared builder owns the staging CTE')
  assert.match(shared, /COUNT\(\*\) OVER \(PARTITION BY customer_id\) AS total_seq/,
    'the shared builder owns the renumbering and total_seq')
  // Sanity: the shared block must not smuggle in a `cohort` CTE. That is the one thing the two
  // screens legitimately do differently (date range vs month) and stays per-consumer.
  assert.doesNotMatch(shared, /cohort AS \(/,
    'the shared builder must stop before the cohort CTE, which differs per consumer')
})

// ── The lock: a short gap must NOT count, a genuine (> = 7 day) one must ──────────────────────

test('a short-gap repeat (gap 0 hours) is NOT counted by KPI Watch', () => {
  const db = buildFixtureDb()
  assert.equal(
    isRepeatCounted(db, SCENARIO.GAP_0_HOURS), false,
    `customer ${SCENARIO.GAP_0_HOURS} placed a 2nd order 8 hours after the 1st — an administrative ` +
    `split, not a repeat. The KPI Watch query counted it, so the ${MIN_REPEAT_GAP_DAYS}-day gap rule ` +
    `is missing from kpiWatchQueries.ts's copy of valid_orders.`,
  )
})

test('a 2-day-gap repeat is NOT counted by KPI Watch', () => {
  const db = buildFixtureDb()
  assert.equal(isRepeatCounted(db, SCENARIO.GAP_2_DAYS), false,
    `customer ${SCENARIO.GAP_2_DAYS} returned after 2 days, under the ${MIN_REPEAT_GAP_DAYS}-day floor`)
})

test('a genuine repeat (gap 10 days) IS counted by KPI Watch', () => {
  const db = buildFixtureDb()
  assert.equal(isRepeatCounted(db, SCENARIO.GAP_10_DAYS), true,
    `customer ${SCENARIO.GAP_10_DAYS} returned after 10 days — a real repeat must still be credited`)
})

test('the boundary repeat (gap exactly 7 days) IS counted by KPI Watch', () => {
  const db = buildFixtureDb()
  assert.equal(isRepeatCounted(db, SCENARIO.GAP_7_DAYS_EXACT), true,
    `the floor is inclusive: a gap of exactly ${MIN_REPEAT_GAP_DAYS} days must count`)
})

// ── The lock must be able to fail: the mutation rolls forward, not just back ──────────────────
//
// The assertions above are only half a lock. If the gap floor were removed, customers A and B
// would be joined in too — so the total below is RED under that mutation. This case pins the
// contrast in ONE place: the three customers who cleared the floor convert while the two who
// returned within it do not, which can only hold if the rule landed on the KPI Watch copy.
//
// Note D (the 92-day repeat, 2026-11-01) is now counted: under the any-time definition a repeat in
// a LATER month still belongs to the cohort. The old month-bounded SQL reported 0 for D, so this
// count of 3 is also the assertion that goes RED if the working-month filter returns.
test('KPI Watch counts exactly the customers whose gap clears the floor', () => {
  const db = buildFixtureDb()
  const rows = db.prepare(REPEAT_CONVERSION_SERIES_SQL).all({ 1: BRAND, 2: WORKING_MONTH })

  const cohortCount = rows[0]?.cohort_count
  assert.equal(cohortCount, 7,
    'the cohort is A, B, C, D, E, G and H — E anchors on its valid order, F is dropped as a ' +
    'pre-data repeat anchor. A change here means the cohort rule moved, not the gap rule.')

  const total = rows.reduce((sum, r) => sum + (r.converted_age_days != null ? r.converted : 0), 0)
  assert.equal(total, 4,
    'exactly four fixtures convert: the 10-day (C), the 92-day-outside-the-month (D), the ' +
    'exactly-7-day (G) repeat and H, whose real 19-day repeat must survive the removal of the ' +
    '3-day split in front of it. A fifth means the gap floor stopped filtering; a count of 3 means ' +
    'the working-month bound came back or H was lost with its split order.')

  // Per-scenario membership, measured against the source's real cohort/gap staging.
  assert.ok(isRepeatCounted(db, SCENARIO.GAP_10_DAYS), 'the 10-day repeat must be counted')
  assert.ok(isRepeatCounted(db, SCENARIO.GAP_7_DAYS_EXACT), 'the exactly-7-day repeat must be counted')
  assert.ok(isRepeatCounted(db, SCENARIO.GAP_92_DAYS),
    'the 92-day repeat must be counted — its 2nd purchase is in November, and the any-time ' +
    'definition credits it to the August cohort')
  // H is the Task 6 regression shape: a short gap in position 2 followed by a real repeat. The
  // KPI Watch copy must renumber the survivors just like COHORT_CTE, or this join finds no seq = 2.
  assert.ok(isRepeatCounted(db, SCENARIO.SHORT_GAP_THEN_REAL),
    'H’s 19-day repeat must be counted — the 3-day split at position 2 is dropped, but the real ' +
    'repeat behind it must be renumbered into seq 2, not left stranded at seq 3')
  assert.ok(!isRepeatCounted(db, SCENARIO.GAP_0_HOURS), 'the 0-hour split must NOT be counted')
  assert.ok(!isRepeatCounted(db, SCENARIO.GAP_2_DAYS), 'the 2-day repeat must NOT be counted')
})

// ── The chart clamp: the repeat curve is bounded by COHORT AGE, not by the GMV point count ─────
//
// The bug this locks (Task 8, B1): KpiWatch.tsx computed one `n` from the GMV daily series and
// passed it to the repeat curves too. `n` is bounded by days-in-a-month (28-31, or today's
// day-of-month for the current month), while a repeat series' `points` are indexed by COHORT AGE
// and grow without bound as the cohort matures. On production the May 2026 amura cohort (age 115,
// 116 points) was cut to 30 points and read 366 at age 29 instead of its true 693 at age 115.
//
// These cases build the two series by hand: the comparison cohort is OLDER (more points) and the
// GMV count is SMALLER, which is exactly the production shape. They assert the window's last value
// equals the FULL-AGE `convertedCumulative`, never the value at index `n`.
//
// A helper builds a series whose cumulative count is `convertedCumulative` on every point, so the
// value the chart reads is the same however the curve is cut — the only thing under test is HOW FAR
// it is cut (the last point's age), which is what the bug got wrong.

/** A repeat series of `points` points, each carrying the same cumulative `converted` count. */
function seriesOf(cohortCount, points, converted, expectedRate = null) {
  return {
    cohortCount,
    expectedRate,
    points: Array.from({ length: points }, (_, ageDays) => ({ ageDays, convertedCumulative: converted })),
  }
}

test('the repeat chart reads the current cohort at its OWN age, not truncated to the GMV count', () => {
  // 24 points = age 23 (the August cohort). The old code had a GMV `n` of 30 for the same screen,
  // but the current cohort is what defines the window, so 24 points must survive intact.
  const current = seriesOf(2638, 24, 253)
  const older = seriesOf(3223, 116, 693) // the May cohort: age 115, far more points than the GMV n
  const w = repeatChartWindow(current, older)

  assert.equal(w.ageBound, 24,
    'the bound is the CURRENT cohort\'s point count (age + 1), which is what both lines are read at')
  assert.equal(w.current.length, 24, 'the current curve must NOT be truncated by a GMV day count')
  assert.equal(w.current.at(-1).value, (253 / 2638) * 100,
    'the current line reads its value at its own age, not at the GMV count')
  assert.equal(w.compare.length, 24,
    'the comparison curve is cut to the SAME age, so both lines are read at one age')
  assert.equal(w.compare.at(-1).ageDays, 23,
    'the comparison curve must be read at age 23 (the current cohort\'s age), not at the GMV index')
})

test('an older current cohort keeps all its points (the May 2026 shape: 366 at 29 vs 693 at 115)', () => {
  // The current cohort itself is old (age 115). The old clamp cut the CURRENT line to the GMV `n`
  // (30), so the page showed 366 while the KPI card showed 693 for the same cohort.
  const current = seriesOf(3223, 116, 693)
  const w = repeatChartWindow(current, seriesOf(2638, 24, 253))

  assert.equal(w.current.length, 116,
    'the current curve must keep every point; slicing it by the GMV n is what showed 366 instead of 693')
  assert.equal(w.current.at(-1).ageDays, 115, 'the curve is read at the cohort\'s true age, 115')
  assert.equal(w.current.at(-1).value, (693 / 3223) * 100, 'the last point is the full-age cumulative value')
  // The comparison cohort is YOUNGER than the bound, so it contributes only the points it has —
  // the function must not fabricate ages it has no data for.
  assert.equal(w.compare.length, 24, 'a younger comparison cohort is not padded past its own age')
})

test('the expectation line spans the current cohort\'s whole window', () => {
  const current = seriesOf(3223, 116, 693, 28.0)
  const w = repeatChartWindow(current, null)
  assert.equal(w.expected.length, 116, 'the flat expectation line covers the same ages as the current curve')
  assert.ok(w.expected.every(p => p.value === 28.0), 'every expectation point carries the cohort\'s expectedRate')
  assert.equal(w.compare.length, 0, 'no comparison cohort yields no comparison line (never a fabricated one)')
})

test('no current cohort yields an empty window', () => {
  const w = repeatChartWindow(null, seriesOf(3223, 116, 693))
  assert.deepEqual(w, { current: [], compare: [], expected: [], ageBound: 0 })
  assert.deepEqual(repeatChartWindow(seriesOf(0, 0, 0), null),
    { current: [], compare: [], expected: [], ageBound: 0 },
    'a zero-size cohort is not plottable and must not read as a real 0%')
})
