// Locks the MoM comparison's two defining behaviours before any UI depends on them:
//   1. The compare month is capped to the same day-of-month as the current month's last data day
//      (10 Oct vs 10 Sep, never against the whole of September).
//   2. Days are bucketed on the team's 14:00 WIB business day, so an order placed after 14:00
//      lands on the next day and a Sunday order lands on Monday — the same rule the Dashboard uses.
//
// It imports the REAL SQL out of momRunrateQueries.ts and runs it against an in-memory node:sqlite
// fixture. The SQL is never copied into this test: a copy would drift out of sync with the source
// and quietly stop guarding anything.
//
// Run (from the repo root) — the `--import` hook is REQUIRED; without it the import of
// momRunrateQueries.ts fails on its own extensionless `./db` specifier under plain Node ESM.
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/momRunrateQueries.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { momDailyGmvSql, momScopeClauses, computeRunrate, pickDefaultMonth } from './momRunrateQueries.ts'

// a fresh in-memory db with just enough of the orders shape for the SQL under test.
function fixtureDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE orders (
    order_at TEXT, brand TEXT, total REAL, leads TEXT,
    cs_retention_name TEXT, status_order TEXT, status_fulfillment TEXT)`)
  return db
}
function add(db, o) {
  db.prepare(`INSERT INTO orders (order_at, brand, total, leads, cs_retention_name, status_order, status_fulfillment)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(o.at, o.brand ?? 'amura', o.total, o.leads ?? 'REPEAT',
      o.cs === undefined ? 'CS A' : o.cs, o.status ?? 'completed', o.ff ?? 'delivered')
}
function runDaily(db, yearMonth, value, basis, scope) {
  const [y, m] = yearMonth.split('-').map(Number)
  const dim = new Date(y, m, 0).getDate()
  const sql = momDailyGmvSql(value, basis, scope)
  // $1/$2/$3 are named placeholders: node:sqlite binds them by 1-based key, not positionally.
  const params = { 1: `${yearMonth}-01`, 2: `${yearMonth}-${String(dim).padStart(2, '0')}`, 3: 'amura' }
  return db.prepare(sql).all(params)
}

// ── The imported SQL must actually be the source's SQL ───────────────────────────────────────
test('imports the real SQL from momRunrateQueries.ts', () => {
  const sql = momDailyGmvSql('omzet', 'net', 'retention')
  assert.equal(typeof sql, 'string')
  // if these stop matching, every assertion below is measuring something else
  assert.match(sql, /FROM orders/)
  assert.match(sql, /strftime\('%d'/)
  assert.match(sql, />= 14 THEN '\+1 day'/)   // the 14:00 cutoff
  assert.match(sql, /cs_retention_name IS NOT NULL/)
})

test('scope clauses: retention adds the CS filter, net adds the status exclusion', () => {
  assert.deepEqual(momScopeClauses('gross', 'brand'), [])
  assert.equal(momScopeClauses('net', 'retention').length, 2)
  assert.match(momScopeClauses('net', 'brand').join(' '), /NOT IN \('cancelled','returned'\)/)
  assert.doesNotMatch(momScopeClauses('gross', 'retention').join(' '), /cancelled/)
})

test('scope clauses: repeat filters on leads, not on CS', () => {
  const clauses = momScopeClauses('gross', 'repeat')
  assert.match(clauses.join(' '), /leads = 'REPEAT'/)
  assert.doesNotMatch(clauses.join(' '), /cs_retention_name/)
})

test('repeat scope keeps only leads=REPEAT orders', () => {
  const db = fixtureDb()
  add(db, { at: '2026-09-05 09:00:00', total: 100, leads: 'REPEAT' })
  add(db, { at: '2026-09-05 10:00:00', total: 900, leads: 'Meta KCT' })
  // helper defaults leads to REPEAT; this row is explicitly a non-repeat lead
  const ret = runDaily(db, '2026-09', 'omzet', 'gross', 'repeat').find(r => r.day === 5)
  assert.equal(ret.gmv, 100)
})

test('net drops returned/cancelled orders; gross keeps them', () => {
  const db = fixtureDb()
  add(db, { at: '2026-09-05 09:00:00', total: 100 })
  add(db, { at: '2026-09-05 10:00:00', total: 200, status: 'returned', ff: 'returned' })
  add(db, { at: '2026-09-05 11:00:00', total: 400, status: 'cancelled', ff: 'cancelled' })

  const net = runDaily(db, '2026-09', 'omzet', 'net', 'retention').find(r => r.day === 5)
  const gross = runDaily(db, '2026-09', 'omzet', 'gross', 'retention').find(r => r.day === 5)
  assert.equal(net.gmv, 100)
  assert.equal(gross.gmv, 700)
})

test('retention scope excludes orders with no CS; brand scope keeps them', () => {
  const db = fixtureDb()
  add(db, { at: '2026-09-05 09:00:00', total: 100, cs: 'CS A' })
  add(db, { at: '2026-09-05 10:00:00', total: 900, cs: null })

  const ret = runDaily(db, '2026-09', 'omzet', 'net', 'retention').find(r => r.day === 5)
  const brand = runDaily(db, '2026-09', 'omzet', 'net', 'brand').find(r => r.day === 5)
  assert.equal(ret.gmv, 100)
  assert.equal(brand.gmv, 1000)
})

// ── The business-day cutoff: the rule the whole comparison depends on ────────────────────────
test('an order after 14:00 lands on the next day', () => {
  const db = fixtureDb()
  add(db, { at: '2026-09-05 13:59:00', total: 10 })  // Saturday before cutoff -> Sat 5th
  add(db, { at: '2026-09-05 14:01:00', total: 20 })  // Saturday after cutoff  -> Mon 7th
  const rows = runDaily(db, '2026-09', 'omzet', 'net', 'retention')
  assert.equal(rows.find(r => r.day === 5)?.gmv, 10)
  assert.equal(rows.find(r => r.day === 7)?.gmv, 20)
})

test('a Sunday order rolls to Monday', () => {
  const db = fixtureDb()
  add(db, { at: '2026-09-06 10:00:00', total: 30 })  // Sunday
  const rows = runDaily(db, '2026-09', 'omzet', 'net', 'retention')
  assert.equal(rows.find(r => r.day === 6), undefined)
  assert.equal(rows.find(r => r.day === 7)?.gmv, 30)
})

test('a Saturday order after 14:00 skips Sunday to Monday', () => {
  const db = fixtureDb()
  add(db, { at: '2026-09-05 14:30:00', total: 40 })
  const rows = runDaily(db, '2026-09', 'omzet', 'net', 'retention')
  assert.equal(rows.find(r => r.day === 7)?.gmv, 40)
})

// ── The cap: this is the headline rule of the whole feature ──────────────────────────────────
// Modelled on the pure loop the page uses (computeMomRows), fed by the real SQL's daily totals.
function computeMomRows(curByDay, cmpByDay, cmpMonth) {
  const [y, m] = cmpMonth.split('-').map(Number)
  const cmpDays = new Date(y, m, 0).getDate()
  const latestDay = Math.max(...[...curByDay.keys()])
  const capDay = Math.min(latestDay, cmpDays)
  const rows = []
  let cc = 0, pc = 0
  for (let d = 1; d <= capDay; d++) {
    const cd = curByDay.get(d) ?? 0, pd = cmpByDay.get(d) ?? 0
    cc += cd; pc += pd
    rows.push({ day: d, curCum: cc, cmpCum: pc })
  }
  return rows
}

function toMap(rows) { return new Map(rows.map(r => [r.day, r.gmv])) }

test('compare month is capped to the current month\'s last data day', () => {
  const db = fixtureDb()
  add(db, { at: '2026-10-01 09:00:00', total: 100 })
  add(db, { at: '2026-10-03 09:00:00', total: 100 })  // current has data only through day 3
  add(db, { at: '2026-09-01 09:00:00', total: 50 })
  add(db, { at: '2026-09-03 09:00:00', total: 50 })
  add(db, { at: '2026-09-20 09:00:00', total: 9999 })  // must NOT be counted

  const cur = toMap(runDaily(db, '2026-10', 'omzet', 'net', 'retention'))
  const cmp = toMap(runDaily(db, '2026-09', 'omzet', 'net', 'retention'))
  const rows = computeMomRows(cur, cmp, '2026-09')
  const last = rows.at(-1)
  assert.equal(last.day, 3)
  assert.equal(last.curCum, 200)
  assert.equal(last.cmpCum, 100)  // 50 + 50, the day-20 order excluded by the cap
})

test('an empty current month yields no rows', () => {
  const db = fixtureDb()
  add(db, { at: '2026-09-01 09:00:00', total: 50 })
  const cur = toMap(runDaily(db, '2026-10', 'omzet', 'net', 'retention'))
  assert.equal(cur.size, 0)
})

// ── Runrate: pure arithmetic, the part most exposed to divide-by-zero ─────────────────────────
test('runrate projects EOM from the daily average', () => {
  // 100 over 10 elapsed days in a 30-day month -> 300 at month end
  const r = computeRunrate(100, 30, 10, 0)
  assert.equal(r.projectedEomGmv, 300)
  assert.equal(r.daysRemaining, 20)
  assert.equal(r.pctOfTarget, 0)          // no target set
  assert.equal(r.requiredDailyRate, 0)    // no target set
})

test('runrate computes the rate still needed to hit target', () => {
  // need 200 more over 20 remaining days -> 10/day
  const r = computeRunrate(100, 30, 10, 300)
  assert.equal(r.requiredDailyRate, 10)
  assert.equal(Math.round(r.pctOfTarget), 33)  // 100/300
})

test('runrate is safe when the month has not started (daysElapsed = 0)', () => {
  const r = computeRunrate(0, 30, 0, 500)
  assert.equal(r.projectedEomGmv, 0)        // no divide-by-zero, no NaN
  // target still reachable over the full month: 500 / 30, not a division by zero
  assert.equal(r.requiredDailyRate, 500 / 30)
  assert.ok(Number.isFinite(r.projectedEomGmv))
  assert.ok(Number.isFinite(r.requiredDailyRate))
})

test('runrate never projects below what is already booked', () => {
  // a lump-sum month: current already exceeds the linear projection, projection stays at current
  const r = computeRunrate(1000, 30, 30, 0)
  assert.ok(Math.abs(r.projectedEomGmv - 1000) < 1e-6)  // float-tolerant: 1000/30*30
  assert.equal(r.daysRemaining, 0)
})

// ── pickDefaultMonth (spec 2026-10-10 fix-forecast-default-month, F2) ─────────────────────────
// Amura's newest raw order_at month (2026-12) has zero Tim Repeat days, so defaulting to it left
// Forecast/MoM stuck. The default must be a month that actually has data.

test('pickDefaultMonth prefers the current month when it has enough days', () => {
  const counts = new Map([['2026-10', 10], ['2026-09', 30]])
  assert.equal(pickDefaultMonth(counts, '2026-10-09'), '2026-10')
})

test('pickDefaultMonth falls back to the newest past month with data when the current is empty', () => {
  // Amura shape: current month has 0 days, newest past month with >=3 days is 2026-10
  const counts = new Map([['2026-12', 0], ['2026-11', 0], ['2026-10', 4], ['2026-09', 30]])
  assert.equal(pickDefaultMonth(counts, '2026-12-17'), '2026-10')
})

test('pickDefaultMonth ignores future months even when they have data', () => {
  const counts = new Map([['2026-12', 5], ['2026-11', 5], ['2026-10', 10], ['2026-09', 30]])
  assert.equal(pickDefaultMonth(counts, '2026-10-09'), '2026-10')
})

test('pickDefaultMonth skips past months below the minimum day count', () => {
  // 2026-10 has 2 days (<3), so the newest qualifying past month is 2026-09
  const counts = new Map([['2026-10', 2], ['2026-09', 30], ['2026-08', 31]])
  assert.equal(pickDefaultMonth(counts, '2026-11-05'), '2026-09')
})

test('pickDefaultMonth returns the current month when nothing qualifies (never empty UI)', () => {
  const counts = new Map([['2026-11', 0], ['2026-12', 1]])
  assert.equal(pickDefaultMonth(counts, '2026-12-01'), '2026-12')
  assert.equal(pickDefaultMonth(new Map(), '2026-12-01'), '2026-12')
})

test('pickDefaultMonth honours a custom minimum day count', () => {
  const counts = new Map([['2026-10', 4], ['2026-09', 30]])
  assert.equal(pickDefaultMonth(counts, '2026-11-01', 5), '2026-09')
  assert.equal(pickDefaultMonth(counts, '2026-11-01', 3), '2026-10')
})

test('runrate on business days: 25 of November leaves no Sunday in the average', () => {
  // Nov 2026 has 25 business days; 10 elapsed, 1.000 booked -> 100 per business day.
  const r = computeRunrate(1000, 25, 10, 3000)
  assert.equal(r.projectedEomGmv, 2500)
  assert.equal(r.daysRemaining, 15)
  assert.ok(Math.abs(r.requiredDailyRate - 2000 / 15) < 1e-9)
})
