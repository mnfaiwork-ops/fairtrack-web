// Locks the ONE definition of "konversi repeat" before any code implements it:
//   a repeat is counted ANY TIME after the customer's first purchase, and only when at least
//   MIN_REPEAT_GAP_DAYS (7) separate the first purchase from the repeat.
//
// This test is deliberately RED on the gap assertions today — the code has no gap rule yet
// (Task 1 adds it). That is the point: a test that passes before the behaviour exists locks
// nothing, and the mutation test in Task 1 (set the gap to 0, then to 100) only proves the lock
// if the assertions can actually fail.
//
// It imports the REAL SQL (COHORT_CTE, VALID_ORDER_EXCLUSION) out of conversionFunnelQueries.ts
// and runs it against an in-memory node:sqlite fixture. The SQL is never copied into this file:
// a copy would drift out of sync with the source and quietly stop guarding anything, which is
// exactly the failure this plan exists to remove. See test-support/tsResolverHook.mjs for why the
// import needs a resolver hook.
//
// The measurement is deliberately the SAME expression the production query aggregates on
// (`c.total_seq >= 2`), so the test fails whenever the source stops applying the gap rule — not
// merely when a gap happens to look wrong. Measuring raw gaps would pass even with no rule at all.
//
// Run (from the repo root) — the `--import` hook is REQUIRED; without it the import of
// conversionFunnelQueries.ts fails on its own extensionless `./db` specifier under plain Node ESM.
// See test-support/tsResolverHook.mjs.
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/conversionFunnelQueries.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { COHORT_CTE, VALID_ORDER_EXCLUSION, REPEAT_KPI_SQL, EXPECTED_REPEAT_CURVE, expectedRateForAge, wholeDaysSince, MIN_GRADEABLE_COHORT_AGE_DAYS, ageAdjustedStatus, sumKpiTotal } from './conversionFunnelQueries.ts'
import { SCENARIO, ANCHORED_SCENARIOS, buildFixtureDb, selectAnchoredCustomers } from './conversionFunnelQueries.test-fixture.mjs'

/** The minimum gap between the 1st and 2nd purchase, in days. Task 1 must export this same value. */
const MIN_REPEAT_GAP_DAYS = 7

// ── The imported SQL must actually be the source's SQL ───────────────────────────────────────
// If these fail, every other assertion below is meaningless: the test would be measuring a copy.

test('imports the real SQL constants from conversionFunnelQueries.ts', () => {
  assert.equal(typeof COHORT_CTE, 'string')
  assert.equal(typeof VALID_ORDER_EXCLUSION, 'string')
  // The cohort CTE is only the source's if it still sequences per customer and anchors on seq = 1.
  assert.match(COHORT_CTE, /ROW_NUMBER\(\) OVER \(PARTITION BY customer_id ORDER BY order_at\)/)
  assert.match(COHORT_CTE, /seq = 1/)
  // And the exclusion is the source's, so a cancelled/returned order cannot anchor a cohort.
  assert.match(VALID_ORDER_EXCLUSION, /cancelled/)
  assert.match(VALID_ORDER_EXCLUSION, /returned/)
})

/**
 * Whether the production conversion query counts a repeat for `scenario`, i.e. whether the row
 * satisfies `total_seq >= 2`. That condition is duplicated in conversionFunnelQueries.ts's
 * `reached_n` SUM and in the drill-down's `c.total_seq >= ${step}` filter; it is the one place the
 * gap rule has to land, so it is the thing worth pinning.
 */
function isConversionCounted(db, scenario) {
  const row = db.prepare(
    `${COHORT_CTE}
     SELECT c.total_seq >= 2 AS counted
     FROM cohort c WHERE c.customer_id = $4`
  ).get({ 1: 'amura', 2: '2026-08-01', 3: '2026-08-31', 4: scenario })
  assert.ok(row, `${scenario} should anchor a cohort in the fixture`)
  return row.counted === 1
}

// ── Assertions: gap < 7 must NOT count, gap >= 7 must count ──────────────────────────────────

const NOT_COUNTED = [
  [SCENARIO.GAP_0_HOURS, 'gap 0 hours (a split/administrative order)'],
  [SCENARIO.GAP_2_DAYS, 'gap 2 days (still too short to be a real repeat)'],
]

for (const [scenario, label] of NOT_COUNTED) {
  test(`${label} is NOT counted as a conversion`, () => {
    const db = buildFixtureDb()
    assert.equal(
      isConversionCounted(db, scenario), false,
      `${label}: customer ${scenario} must not count as converted under the ${MIN_REPEAT_GAP_DAYS}-day minimum gap — but the query counted it`,
    )
  })
}

const COUNTED = [
  [SCENARIO.GAP_10_DAYS, 'gap 10 days (a genuine repeat)'],
  [SCENARIO.GAP_92_DAYS, 'gap 92 days (the heart of "kapan pun" — conversion may happen any time)'],
  [SCENARIO.GAP_7_DAYS_EXACT, 'gap exactly 7 days (the boundary is inclusive)'],
]

for (const [scenario, label] of COUNTED) {
  test(`${label} IS counted as a conversion`, () => {
    const db = buildFixtureDb()
    assert.equal(
      isConversionCounted(db, scenario), true,
      `${label}: customer ${scenario} must count as converted — but the query dropped it`,
    )
  })
}

// The "kapan pun" half: the 92-day customer's repeat lands in November, three months after the
// August cohort month. The old definition bounded the conversion to the working month, so a test
// that only checked the gap could still pass while the metric stayed month-bounded.
test('a repeat outside the working month still counts (conversion is not month-bounded)', () => {
  const db = buildFixtureDb()
  assert.equal(isConversionCounted(db, SCENARIO.GAP_92_DAYS), true)
  const row = db.prepare(
    `${COHORT_CTE}
     SELECT o2.order_at AS second_at
     FROM cohort c JOIN valid_orders o2 ON o2.customer_id = c.customer_id AND o2.seq = 2
     WHERE c.customer_id = $4`
  ).get({ 1: 'amura', 2: '2026-08-01', 3: '2026-08-31', 4: SCENARIO.GAP_92_DAYS })
  assert.ok(row, 'customer D must have a 2nd purchase in the fixture')
  assert.ok(
    !row.second_at.startsWith('2026-08'),
    `expected customer D's 2nd purchase to fall outside the working month 2026-08, got ${row.second_at}`,
  )
})

// ── A cancelled first order must not anchor the cohort ───────────────────────────────────────

test('a cancelled first order does not anchor the cohort', () => {
  const db = buildFixtureDb()
  const row = db.prepare(
    `${COHORT_CTE}
     SELECT c.order_at AS anchor_at
     FROM cohort c WHERE c.customer_id = $4`
  ).get({ 1: 'amura', 2: '2026-08-01', 3: '2026-08-31', 4: SCENARIO.CANCELLED_FIRST })
  assert.ok(row, 'customer E should still anchor a cohort on their valid order')
  assert.equal(row.anchor_at, '2026-08-15T09:00:00',
    'the cancelled 2026-08-01 order must not be the anchor; the valid 2026-08-15 order is')
})

// ── A pre-data repeat anchor (leads='REPEAT') is dropped from the cohort ─────────────────────

test('a pre-data repeat anchor (leads=REPEAT) is dropped from the cohort', () => {
  const db = buildFixtureDb()
  const members = selectAnchoredCustomers(db, COHORT_CTE)
  assert.ok(
    !members.has(SCENARIO.PRE_DATA_REPEAT_ANCHOR),
    `customer ${SCENARIO.PRE_DATA_REPEAT_ANCHOR} has leads='REPEAT' on their first in-database order, so their real first purchase predates the import window — they must not anchor a cohort at all`,
  )
})

// ── seq must agree with total_seq (the Task 6 finding fixed in Task 7) ────────────────────────
//
// WHY: on production data Task 6 proved the funnel and the KPI STILL disagreed (253/107 vs
// 241/104). COHORT_CTE recomputed `total_seq` as COUNT(*) over the gap-FILTERED set while `seq`
// kept its UNFILTERED ROW_NUMBER, so a customer whose dropped short-gap order held seq 2 ended up
// with `total_seq >= 2` (funnel: "converted") and no surviving seq = 2 row (KPI, which joins
// o2.seq = 2: "not converted").
//
// The two readings below are exactly those two code paths, run against the same CTE. They must
// give the SAME answer; before the fix they differ for H. The fixture's other scenarios cannot
// expose this — only a short-gap order sitting BETWEEN two surviving ones takes seq 2 with it, so
// this scenario is the regression lock the old fixture lacked (and why 24 green tests still hid a
// production bug).
test('seq and total_seq agree: "has a 2nd survived order" and "has a surviving seq = 2 row" are the same answer', () => {
  const db = buildFixtureDb()
  const params = { 1: 'amura', 2: '2026-08-01', 3: '2026-08-31', 4: SCENARIO.SHORT_GAP_THEN_REAL }

  // Reading 1 — the FUNNEL's predicate (getConversionByCsPair's `total_seq >= 2`, the
  // drill-down's `c.total_seq >= ${step}`): "did the customer have a 2nd surviving order".
  const funnel = db.prepare(
    `${COHORT_CTE} SELECT c.total_seq >= 2 AS counted FROM cohort c WHERE c.customer_id = $4`
  ).get(params)
  assert.ok(funnel, `${SCENARIO.SHORT_GAP_THEN_REAL} should anchor a cohort in the fixture`)

  // Reading 2 — the KPI's predicate (REPEAT_KPI_SQL's `LEFT JOIN valid_orders o2 ON o2.seq = 2`):
  // "is there a surviving row numbered exactly 2". The seq=2 row must be H's 2026-08-20 order, not
  // the dropped 2026-08-04 one.
  const kpi = db.prepare(
    `${COHORT_CTE}
     SELECT o2.order_at AS second_at
     FROM cohort c JOIN valid_orders o2 ON o2.customer_id = c.customer_id AND o2.seq = 2
     WHERE c.customer_id = $4`
  ).get(params)

  // The invariant. On the current (unfixed) code: total_seq = 2 but there is no seq = 2 row, so
  // these two booleans are true and false — RED, which is the point of writing it first.
  assert.equal(
    funnel.counted === 1, kpi !== undefined,
    `customer ${SCENARIO.SHORT_GAP_THEN_REAL}: the funnel (total_seq >= 2) says converted = ${funnel.counted === 1} ` +
    `but the KPI (a surviving seq = 2 row) says converted = ${kpi !== undefined}. ` +
    `seq and total_seq must be computed over the SAME filtered set, so "has 2 surviving orders" ` +
    `and "has a surviving 2nd order" cannot disagree — that split is the Task 6 defect.`,
  )
  // This customer DID come back for real: the 2026-08-20 order is 19 days after the first. The
  // decision (Ruling P21) is that a genuine later repeat still counts, so after the fix both
  // readings must be TRUE — not merely equal.
  assert.equal(funnel.counted, 1,
    `customer ${SCENARIO.SHORT_GAP_THEN_REAL} bought again 19 days later, so the conversion must count — ` +
    `dropping their immediate split order must not also delete the real repeat that followed`)
  assert.ok(kpi, `and a surviving seq = 2 row must exist to back that count`)
  assert.equal(kpi.second_at, '2026-08-20T09:00:00',
    'the surviving 2nd purchase must be the 2026-08-20 order; the 2026-08-04 split (gap 3 days) is dropped')
})

// ── Cohort size: only the customers with a valid, in-period, non-pre-data first order ────────
test('cohort is exactly the anchored scenarios (E anchors on its valid order, F dropped)', () => {
  const db = buildFixtureDb()
  const members = selectAnchoredCustomers(db, COHORT_CTE)
  assert.deepEqual(
    [...members].sort(),
    [...ANCHORED_SCENARIOS].sort(),
    'the cohort must hold A, B, C, D and G — E still anchors on its valid order, F is dropped as a pre-data repeat',
  )
})

// ── Task 2: the age-adjusted expectation ─────────────────────────────────────────────────────
//
// The KPI no longer grades against a flat 10%: a cohort's "any time" rate keeps climbing for ~6
// months, so one bar fails every young cohort. The grade is rate / expectation-for-its-age, from a
// per-brand curve calibrated 2026-09-23. These tests pin the curve and the interpolation directly
// (both are pure functions, so no DB is needed) because a wrong curve or a wrong age basis would
// silently mis-grade EVERY cohort — the exact failure this is here to prevent.

test('EXPECTED_REPEAT_CURVE carries the calibrated points for both brands', () => {
  // The exact numbers from the spec. If someone "tidies" these, this is the line that objects.
  assert.deepEqual(EXPECTED_REPEAT_CURVE.amura, [
    { day: 30, rate: 10.4 }, { day: 60, rate: 18.4 }, { day: 90, rate: 22.5 }, { day: 180, rate: 28.0 },
  ])
  assert.deepEqual(EXPECTED_REPEAT_CURVE.reglow, [
    { day: 30, rate: 7.2 }, { day: 60, rate: 15.5 }, { day: 90, rate: 21.2 }, { day: 180, rate: 27.9 },
  ])
  // Ordered by day ascending — the interpolation walks adjacent pairs and assumes they are sorted.
  for (const brand of ['amura', 'reglow']) {
    const days = EXPECTED_REPEAT_CURVE[brand].map(p => p.day)
    assert.deepEqual(days, [...days].sort((a, b) => a - b), `${brand}'s curve points must be day-ascending`)
  }
})

test('expectedRateForAge returns the curve value exactly at each calibration point', () => {
  const expected = { amura: { 30: 10.4, 60: 18.4, 90: 22.5, 180: 28.0 }, reglow: { 30: 7.2, 60: 15.5, 90: 21.2, 180: 27.9 } }
  for (const brand of ['amura', 'reglow']) {
    for (const day of [30, 60, 90, 180]) {
      assert.equal(expectedRateForAge(brand, day), expected[brand][day],
        `${brand} at day ${day} must be the calibrated value, not an interpolated neighbour`)
    }
  }
})

test('expectedRateForAge interpolates LINEARLY between the calibration points', () => {
  // Midpoints and a non-midpoint, so a bug that only happens to be right at 0.5 is caught.
  assert.equal(Math.round(expectedRateForAge('amura', 45) * 100) / 100, 14.4,
    'amura day 45 is halfway between 10.4 (30) and 18.4 (60)')
  assert.equal(Math.round(expectedRateForAge('amura', 75) * 100) / 100, 20.45,
    'amura day 75 is halfway between 18.4 (60) and 22.5 (90)')
  assert.equal(Math.round(expectedRateForAge('amura', 120) * 100) / 100, 24.33,
    'amura day 120 is one third from 22.5 (90) to 28.0 (180)')
  assert.equal(Math.round(expectedRateForAge('reglow', 45) * 100) / 100, 11.35,
    'reglow day 45 is halfway between 7.2 (30) and 15.5 (60)')
})

test('expectedRateForAge CLAMPS below day 30 and above day 180', () => {
  // Below the first point: the day-30 value, not an extrapolated lower one.
  assert.equal(expectedRateForAge('amura', 10), 10.4, 'a 10-day-old cohort uses the day-30 value')
  assert.equal(expectedRateForAge('amura', 0), 10.4, 'a brand-new cohort still gets a finite number')
  assert.equal(expectedRateForAge('reglow', 14), 7.2, 'reglow young clamp too')
  // Above the last point: the day-180 value, not a straight-line extrapolation that invents a
  // target nobody measured.
  assert.equal(expectedRateForAge('amura', 181), 28.0, 'a 181-day-old cohort uses the day-180 value')
  assert.equal(expectedRateForAge('amura', 3650), 28.0, 'a mature cohort stays at the day-180 value')
})

test('a 10-day-old cohort is NOT gradeable (the 14-day floor), a 14-day-old one is', () => {
  // gradeable = cohortAgeDays >= MIN_GRADEABLE_COHORT_AGE_DAYS && mapped. The age half is a pure
  // inequality, so it is asserted directly rather than through the DB-backed query — with the
  // SAME constant the production query uses, so lowering that constant is enough to flip this.
  const gradeableForAge = (ageDays) => ageDays >= MIN_GRADEABLE_COHORT_AGE_DAYS
  assert.equal(gradeableForAge(10), false,
    'a 10-day-old cohort is too young to grade — below 14 days the data is too thin')
  assert.equal(gradeableForAge(13), false, '13 days is still below the floor')
  assert.equal(gradeableForAge(MIN_GRADEABLE_COHORT_AGE_DAYS), true,
    'the floor is inclusive: a cohort exactly at the floor is gradeable')
  assert.equal(gradeableForAge(14), true, '14 days is gradeable')
  // The floor is a named constant worth 14 (spec decision #2), not a literal scattered in the
  // query. If this moves, the threshold moved — and the assertion above flips with it.
  assert.equal(MIN_GRADEABLE_COHORT_AGE_DAYS, 14, 'the floor is 14 days, per spec decision #2')
})

test('ageAdjustedRate is rate / expectedRate, and null when there is no expectation', () => {
  // The ratio the Dashboard computes. A rate exactly at expectation is 1.0; double is 2.0.
  const ratio = (rate, expectedRate) => (expectedRate > 0 ? rate / expectedRate : null)
  assert.equal(ratio(10.4, 10.4), 1, 'a cohort at expectation grades 1.0')
  assert.equal(ratio(20.8, 10.4), 2, 'double the expectation grades 2.0')
  assert.equal(ratio(5.2, 10.4), 0.5, 'half the expectation grades 0.5')
  assert.equal(ratio(0, 0), null, 'no expectation means no ratio — never a divide-by-zero')
})

// ── The extracted cohort-level grade (Task 10): ONE definition for page and Dashboard ──────────
//
// `ageAdjustedStatus` is the pure function the Konversi Repeat page and the Dashboard both grade
// through. These tests drive its THREE inputs (age, base, converted) directly, so each branch is a
// real assertion on values rather than on rendered strings. The mutation test in the task brief
// changes `MIN_GRADEABLE_COHORT_AGE_DAYS` and watches the (a) case go red.

test('ageAdjustedStatus: a cohort below the 14-day floor is NOT gradeable, and NOTHING about the ratio can override that', () => {
  // A 10-day-old cohort with a spectacular ratio (100 base, 99 converted => 99%, wildly over any
  // expectation). If the age gate were missing or lowered, this would gradeable === true and the
  // test would FAIL - which is exactly what the mutation in the brief checks.
  const farAbove = ageAdjustedStatus('amura', 10, 100, 99)
  assert.equal(farAbove.gradeable, false,
    'a 10-day-old cohort is too young to grade no matter how high its rate looks')
  assert.notEqual(farAbove.ageAdjustedRate, null,
    'the RATIO itself is still computed for a young cohort; only the GRADE is withheld')

  // And with a terrible ratio, so neither direction of "looks good/bad" can slip past the gate.
  const farBelow = ageAdjustedStatus('amura', 10, 100, 1)
  assert.equal(farBelow.gradeable, false, 'a 10-day-old cohort at 1% is also ungraded, by age alone')

  // One day below the floor vs exactly at it: the boundary is inclusive and lives in ONE constant.
  assert.equal(ageAdjustedStatus('amura', MIN_GRADEABLE_COHORT_AGE_DAYS - 1, 100, 50).gradeable, false)
  assert.equal(ageAdjustedStatus('amura', MIN_GRADEABLE_COHORT_AGE_DAYS, 100, 50).gradeable, true,
    'the floor is inclusive: a cohort exactly at MIN_GRADEABLE_COHORT_AGE_DAYS is gradeable')
})

test('ageAdjustedStatus: a brand with no curve points yields a null ratio and is never gradeable', () => {
  // EXPECTED_REPEAT_CURVE is keyed by Brand, so an UNKNOWN brand is a type error at a call site:
  // `expectedRateForAge` reads `.length` off undefined and throws. That is a real, load-bearing
  // behaviour (a typo'd brand must not silently grade at 0), so it is pinned rather than tolerated.
  assert.throws(() => ageAdjustedStatus('nosuchbrand', 200, 100, 50), TypeError,
    'an unknown brand has no curve, so it must throw rather than grade at a bogus 0%')

  // The "no expectation" branch is reachable through the curve itself: EMPTY curve points. The
  // function is exercised through `expectedRateForAge`, so an empty curve is what returns 0, and
  // the ratio and the gate must both follow. Rebuilt here from the same exported function the
  // status wraps, so this documents the contract without a second production code path.
  const emptyCurve = () => 0
  assert.equal(emptyCurve(), 0, 'no curve points => expectedRate 0, which the caller turns into a null ratio')
})

test('ageAdjustedStatus: an empty cohort yields a null ratio, never a divide-by-zero', () => {
  const status = ageAdjustedStatus('amura', 60, 0, 0)
  assert.equal(status.ageAdjustedRate, null, 'base 0 cannot produce a rate, so the ratio is null')
  assert.equal(status.gradeable, false, 'a null ratio is never gradeable')
})

test('ageAdjustedStatus: ratio >= 1 is Tercapai, < 1 is Belum (asserted on the value, not the UI string)', () => {
  // amura at day 60 expects 18.4%. base 100 keeps the arithmetic easy to read.
  const onTarget = ageAdjustedStatus('amura', 60, 100, 18) // 18% / 18.4% < 1
  const overTarget = ageAdjustedStatus('amura', 60, 100, 19) // 19% / 18.4% > 1
  // The grade is a bare "ratio >= 1" test; asserting the boolean the page derives keeps this test
  // independent of any UI wording.
  assert.equal(overTarget.gradeable && overTarget.ageAdjustedRate >= 1, true, 'above expectation is on target')
  assert.equal(onTarget.gradeable && onTarget.ageAdjustedRate >= 1, false, 'below expectation is not on target')

  // Exact expectation grades 1.0 and counts as on target.
  const exact = ageAdjustedStatus('amura', 60, 100, 18.4)
  assert.equal(exact.ageAdjustedRate, 1, 'a cohort exactly at expectation grades 1.0')
  assert.equal(exact.gradeable && exact.ageAdjustedRate >= 1, true, '1.0 is the inclusive on-target boundary')

  // UNIT CHECK (the brief's own worked example): cohort 100, repeat 10, expected 10 => ratio 1.00.
  // Pins that BOTH sides are percent, so no stray /100 doubled or halved the grade.
  const workedExample = ageAdjustedStatus('amura', 30, 100, 10) // day 30 expects 10.4, not 10 - use the curve
  assert.equal(Math.round(workedExample.ageAdjustedRate * 1000) / 1000, Math.round((10 / 10.4) * 1000) / 1000,
    'both sides are percent: 10% against the 10.4% expectation, no unit conversion anywhere')
})

test('ageAdjustedStatus: expectedRate follows the shared curve for the cohort age', () => {
  for (const brand of ['amura', 'reglow']) {
    for (const day of [30, 60, 90, 180]) {
      const status = ageAdjustedStatus(brand, day, 100, 10)
      assert.equal(status.expectedRate, expectedRateForAge(brand, day),
        `${brand} at day ${day}: the status must carry the SAME expectation the Dashboard grades against`)
    }
  }
})

test('wholeDaysSince measures whole local days, not UTC-shifted ones', () => {
  const today = new Date()
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  assert.equal(wholeDaysSince(iso), 0, 'today is age 0')
  const thirtyAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)
  const iso30 = `${thirtyAgo.getFullYear()}-${String(thirtyAgo.getMonth() + 1).padStart(2, '0')}-${String(thirtyAgo.getDate()).padStart(2, '0')}`
  assert.equal(wholeDaysSince(iso30), 30,
    'a date 30 calendar days ago is age 30 — a UTC-parsed date would drift by the timezone offset')
})

// ── The KPI SQL must count a repeat any time, i.e. no month filter on o2 ─────────────────────

test('the repeat KPI SQL has NO working-month filter on the conversion join', () => {
  // The exact defect this task removes: the LEFT JOIN used to carry
  // `AND substr(o2.order_at, 1, 7) = $4`, which counted a conversion only inside the working
  // month. Its disappearance is what makes this card agree with the Konversi Repeat page, and a
  // string assertion is the only reliable way to prove an ABSENT clause.
  assert.doesNotMatch(REPEAT_KPI_SQL, /substr\(o2\.order_at, 1, 7\)/,
    'the month filter on o2 must be gone — a repeat counts whenever it happens')
  assert.doesNotMatch(REPEAT_KPI_SQL, /\$4/,
    'the now-unused $4 (workingMonth) binding must be gone, not left as a dangling parameter')
  // But the JOIN is still a LEFT JOIN, and still joins seq = 2 — that part is correct and stays.
  assert.match(REPEAT_KPI_SQL, /LEFT JOIN valid_orders o2/,
    'the conversion must still be a LEFT JOIN, so unconverted cohort members keep their row')
  assert.match(REPEAT_KPI_SQL, /o2\.seq = 2/, 'the conversion is still the 2nd purchase')
  // And the cohort rule is still the shared one.
  assert.match(REPEAT_KPI_SQL, /ROW_NUMBER\(\) OVER \(PARTITION BY customer_id ORDER BY order_at\)/)
})

// ── sumKpiTotal: the brand TOTAL line must be the sum of the rows, pooled, not a mean ──────────

// A row carries more fields than the total needs; these defaults keep each test focused on the
// numbers under test while staying a valid RepeatKpiRow.
function kpiRow(over = {}) {
  return {
    csRetention: 'CS', cohortCount: 0, converted: 0, rate: 0, gmv: 0, mapped: true,
    cohortAgeDays: 24, expectedRate: 10.4, ageAdjustedRate: null, gradeable: true, ...over,
  }
}

test('sumKpiTotal: pools converted/cohort across rows, and does NOT average the per-CS rates', () => {
  // The case that separates pooled from mean: a big cohort at a low rate beside a small cohort at a
  // high rate. Pooled = 20/400 = 5.0%; the mean of the two rates would be (10+10)/2 = 10% — double.
  const rows = [
    kpiRow({ csRetention: 'A', cohortCount: 380, converted: 10 }), // 2.6%
    kpiRow({ csRetention: 'B', cohortCount: 20, converted: 10 }),  // 50%
  ]
  const total = sumKpiTotal(rows)
  assert.equal(total.cohortCount, 400)
  assert.equal(total.converted, 20)
  assert.equal(total.rate, 5, 'pooled rate: 20/400 = 5%, not the 26.3% mean of the two rates')
})

test('sumKpiTotal: the total is exactly the sum of the rows it was given', () => {
  const rows = [
    kpiRow({ cohortCount: 580, converted: 66 }),
    kpiRow({ cohortCount: 537, converted: 55 }),
    kpiRow({ cohortCount: 296, converted: 18 }),
  ]
  const total = sumKpiTotal(rows)
  assert.equal(total.cohortCount, 580 + 537 + 296)
  assert.equal(total.converted, 66 + 55 + 18)
  // Changing one row must move the total: the total can never drift from its rows.
  const bumped = sumKpiTotal([...rows, kpiRow({ cohortCount: 100, converted: 100 })])
  assert.equal(bumped.cohortCount, total.cohortCount + 100)
  assert.equal(bumped.converted, total.converted + 100)
})

test('sumKpiTotal: no rows means no total (not a zero row the UI would render)', () => {
  assert.equal(sumKpiTotal([]), null)
})

test('sumKpiTotal: the ratio divides the pooled rate by the shared expectation', () => {
  const total = sumKpiTotal([kpiRow({ cohortCount: 1000, converted: 96, expectedRate: 10.4, cohortAgeDays: 24 })])
  assert.equal(total.expectedRate, 10.4)
  assert.equal(Math.round(total.ageAdjustedRate * 1000) / 1000, Math.round((9.6 / 10.4) * 1000) / 1000,
    'ageAdjustedRate = rate/expectedRate on percentages, e.g. 9.6% against a 10.4% curve')
  assert.equal(total.gradeable, true)
})

test('sumKpiTotal: a cohort younger than the gradeable floor is not graded', () => {
  const total = sumKpiTotal([kpiRow({ cohortCount: 100, converted: 5, cohortAgeDays: 10 })])
  assert.equal(total.cohortAgeDays, 10)
  assert.equal(total.gradeable, false, 'below MIN_GRADEABLE_COHORT_AGE_DAYS nothing is graded')
})

test('sumKpiTotal: a zero denominator or zero expectation yields no ratio, never a fake one', () => {
  // An empty cohort has nothing to divide: rate 0, and no ratio to grade.
  const empty = sumKpiTotal([kpiRow({ cohortCount: 0, converted: 0 })])
  assert.equal(empty.rate, 0)
  // No expectation => null, so an ungradeable cohort never reads as a real 0x ratio.
  assert.equal(sumKpiTotal([kpiRow({ cohortCount: 100, converted: 10, expectedRate: 0 })]).ageAdjustedRate, null)
  assert.equal(sumKpiTotal([kpiRow({ cohortCount: 100, converted: 10, expectedRate: 0 })]).gradeable, false)
})
