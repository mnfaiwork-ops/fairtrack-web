// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/btydWrite.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { BTYD_SCHEMA_SQL, PREVIOUS_MODES_SQL, SCORE_CHUNK, btydWritePlan } from './btydSql.ts'
import { tempDbPath, openPool, runPooled } from '../test-support/pooledRunner.mjs'

function db() {
  const d = new DatabaseSync(':memory:')
  d.exec('CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT)')
  for (const s of BTYD_SCHEMA_SQL) d.exec(s)
  return d
}
const run = (d, plan) => { for (const { sql, params } of plan) params.length === 0 ? d.exec(sql) : d.prepare(sql).run(...params) }

function scoreRow(customerId, rank) {
  return {
    customerId, frequency: 1, recency: 10, t: 20, monetary: 100, monetaryTotal: 200,
    pAlive: 0.5, predOrder90d: 0.3, predAov: 100, predGmv90d: 30, rank, percentile: 0, label: 'tinggi',
  }
}
function result(brand, scores, overrides = {}) {
  return {
    brand, referenceDate: '2026-10-01', status: 'passed', rankingMode: 'model', nCustomers: scores.length,
    nRepeaters: scores.length, params: { mbg: { r: 1, alpha: 2, a: 3, b: 4 }, gg: { p: 5, q: 6, v: 7 } },
    backtest: null, ggCorr: 0.1, message: null, scores, ...overrides,
  }
}

test('schema seeds the Everpro marketing rate at 677.1 without overwriting an edited value', () => {
  const d = db()
  assert.equal(d.prepare(`SELECT value FROM app_config WHERE key='blast_rate_marketing_everpro'`).get().value, '677.1')
  d.exec(`UPDATE app_config SET value='700' WHERE key='blast_rate_marketing_everpro'`)
  for (const s of BTYD_SCHEMA_SQL) d.exec(s)
  assert.equal(d.prepare(`SELECT value FROM app_config WHERE key='blast_rate_marketing_everpro'`).get().value, '700')
})

test('writes model rows and scores across several chunks, linked to the new model row', () => {
  const d = db()
  const scores = Array.from({ length: SCORE_CHUNK * 2 + 7 }, (_, i) => scoreRow(i + 1, i + 1))
  run(d, btydWritePlan([result('amura', scores)], '2026-10-05 10:00:00', {}))
  const model = d.prepare('SELECT * FROM btyd_models').get()
  assert.equal(model.brand, 'amura')
  assert.equal(model.status, 'passed')
  assert.equal(model.value_basis, 'total')
  assert.deepEqual(JSON.parse(model.params_json).gg, { p: 5, q: 6, v: 7 })
  const { c, m } = d.prepare('SELECT COUNT(*) AS c, MIN(model_id) AS m FROM customer_btyd').get()
  assert.equal(c, scores.length)
  assert.equal(m, model.id)
})

test('same customer, two brands: one row per brand (Review Focus 4)', () => {
  const d = db()
  run(d, btydWritePlan([result('amura', [scoreRow(42, 1)]), result('reglow', [scoreRow(42, 1)])], '2026-10-05 10:00:00', {}))
  assert.deepEqual(d.prepare('SELECT brand FROM customer_btyd WHERE customer_id=42 ORDER BY brand').all().map(r => r.brand), ['amura', 'reglow'])
})

test('fit error keeps the previous rows and records the previous mode', () => {
  const d = db()
  run(d, btydWritePlan([result('amura', [scoreRow(1, 1), scoreRow(2, 2)])], '2026-10-05 10:00:00', {}))
  const previous = Object.fromEntries(d.prepare(PREVIOUS_MODES_SQL).all().map(r => [r.brand, r.rankingMode]))
  assert.deepEqual(previous, { amura: 'model' })
  run(d, btydWritePlan([result('amura', [], { status: 'fit_error', rankingMode: null, params: null, message: 'x' })], '2026-10-06 10:00:00', previous))
  assert.equal(d.prepare('SELECT COUNT(*) AS c FROM customer_btyd').get().c, 2)
  const latest = d.prepare('SELECT status, ranking_mode FROM btyd_models ORDER BY id DESC LIMIT 1').get()
  assert.deepEqual({ ...latest }, { status: 'fit_error', ranking_mode: 'model' })
})

test('a brand missing from the results loses its rows (Review Focus 2)', () => {
  const d = db()
  run(d, btydWritePlan([result('amura', [scoreRow(1, 1)]), result('reglow', [scoreRow(2, 1)])], '2026-10-05 10:00:00', {}))
  run(d, btydWritePlan([result('amura', [scoreRow(1, 1)])], '2026-10-06 10:00:00', {}))
  assert.deepEqual(d.prepare('SELECT DISTINCT brand FROM customer_btyd').all().map(r => r.brand), ['amura'])
})

test('no results at all: the plan is empty and nothing changes', () => {
  assert.deepEqual(btydWritePlan([], '2026-10-05 10:00:00', {}), [])
})

test('customer_btyd is swapped in when statements land on different pooled connections', () => {
  const path = tempDbPath()
  const d = new DatabaseSync(path)
  d.exec('CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT)')
  for (const s of BTYD_SCHEMA_SQL) d.exec(s)
  const pool = openPool(path)
  runPooled(pool, btydWritePlan([result('amura', [scoreRow(1, 1), scoreRow(2, 2)])], '2026-10-05 10:00:00', {}))
  runPooled(pool, btydWritePlan([result('amura', [scoreRow(1, 1)])], '2026-10-06 10:00:00', {}))
  assert.equal(d.prepare('SELECT COUNT(*) AS c FROM customer_btyd').get().c, 1)
  assert.equal(d.prepare(`SELECT COUNT(*) AS c FROM sqlite_master WHERE name = 'customer_btyd_next'`).get().c, 0)
})
