// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/blastListForm.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BLAST_GROUPS, BLAST_TEMPLATES, POPULAR_FIELDS, emptyBlastForm, toConditions, setRow, clearCondition,
  applyTemplate, availableFields, setPeluangMode,
} from './blastListForm.ts'

const row = (field, value, operator = 'eq') => ({ id: field, field, operator, value })

test('an empty form produces no conditions', () => {
  assert.deepEqual(toConditions(emptyBlastForm()), [])
})

test('the CS Retention list comes first, then the filters in the fixed group order', () => {
  let s = { ...emptyBlastForm(), csRetention: ['Siti Asiah', 'Dwi'] }
  s = setRow(s, 'cs_new_name', row('cs_new_name', 'Agnes'))
  s = setRow(s, 'min_orders', row('min_orders', 2, 'gte'))
  assert.deepEqual(toConditions(s).map(c => [c.field, c.value]), [
    ['cs_retention_name', ['Siti Asiah', 'Dwi']], ['min_orders', 2], ['cs_new_name', 'Agnes'],
  ])
})

test('the order filters are added in never changes the query', () => {
  const period = row('period_last_order', { days: 45 }, 'dalam_x_hari')
  const produk = row('last_order_products', { mode: 'salah_satu', products: ['AM-NG-20', 'AM-SS50', 'AM-DSP-10'] })
  const broadcast = row('broadcast_internal', { status: 'belum', mode: 'days', days: 7 })
  const build = rows => rows.reduce((s, r) => setRow(s, r.field, r), { ...emptyBlastForm(), csRetention: ['Siti Asiah'] })
  const first = toConditions(build([period, produk, broadcast]))
  for (const order of [[produk, period, broadcast], [broadcast, produk, period], [produk, broadcast, period]]) {
    assert.deepEqual(toConditions(build(order)), first)
  }
})

test('every condition joins with DAN and is never negated', () => {
  const s = setRow(setRow(emptyBlastForm(), 'kota', row('kota', 'Surabaya')), 'has_onboarding', row('has_onboarding', null))
  for (const c of toConditions(s)) { assert.equal(c.joiner, 'AND'); assert.equal(c.not, false) }
})

test('removing a filter removes its condition', () => {
  const on = setRow(emptyBlastForm(), 'kota', row('kota', 'Surabaya'))
  assert.deepEqual(toConditions(setRow(on, 'kota', null)), [])
})

test('clearCondition empties the CS Retention list or removes a filter', () => {
  const s = setRow({ ...emptyBlastForm(), csRetention: ['Dwi'] }, 'kota', row('kota', 'Surabaya'))
  assert.deepEqual(clearCondition(s, 'cs_retention_name').csRetention, [])
  assert.equal(clearCondition(s, 'kota').rows.kota, undefined)
})

test('a template replaces the filters but keeps the chosen CS', () => {
  let s = { ...emptyBlastForm(), csRetention: ['Dwi'] }
  s = setRow(s, 'kota', row('kota', 'Surabaya'))
  const t = BLAST_TEMPLATES[0]
  const next = applyTemplate(s, t)
  assert.deepEqual(next.csRetention, ['Dwi'])
  assert.deepEqual(Object.keys(next.rows), t.rows.map(r => r.field))
})

test('every template condition uses a field the form offers', () => {
  const offered = new Set(BLAST_GROUPS.flatMap(g => g.fields))
  for (const t of BLAST_TEMPLATES) for (const r of t.rows) assert.ok(offered.has(r.field), `${t.id}: ${r.field}`)
})

test('the picker leaves out filters already in use, in the popular list and in the groups', () => {
  const s = setRow(emptyBlastForm(), 'btyd_label', row('btyd_label', ['tinggi']))
  const { popular, groups } = availableFields(s)
  assert.ok(!popular.includes('btyd_label'))
  assert.ok(!groups.flatMap(g => g.fields).includes('btyd_label'))
})

test('popular fields are not listed twice in the picker', () => {
  const { popular, groups } = availableFields(emptyBlastForm())
  assert.deepEqual(popular, POPULAR_FIELDS)
  for (const f of popular) assert.ok(!groups.flatMap(g => g.fields).includes(f))
})

test('no field sits in two groups, and CS Retention is not a group field', () => {
  const all = BLAST_GROUPS.flatMap(g => g.fields)
  assert.equal(new Set(all).size, all.length)
  assert.ok(!all.includes('cs_retention_name'))
  assert.ok(all.includes('cs_new_name'))
})

test('switching Peluang beli lagi between label and percent keeps its place in the list', () => {
  let s = setRow(emptyBlastForm(), 'kota', row('kota', 'Surabaya'))
  s = setRow(s, 'btyd_label', row('btyd_label', ['tinggi']))
  s = setRow(s, 'min_orders', row('min_orders', 2, 'gte'))
  const next = setPeluangMode(s, 'persen')
  assert.deepEqual(Object.keys(next.rows), ['kota', 'btyd_p_alive', 'min_orders'])
  assert.deepEqual([next.rows.btyd_p_alive.operator, next.rows.btyd_p_alive.value], ['gte', 40])
  assert.deepEqual(Object.keys(setPeluangMode(next, 'label').rows), ['kota', 'btyd_label', 'min_orders'])
})

test('the picker hides both Peluang beli lagi fields while either one is in use', () => {
  const s = setRow(emptyBlastForm(), 'btyd_p_alive', row('btyd_p_alive', 40, 'gte'))
  const { popular, groups } = availableFields(s)
  const listed = [...popular, ...groups.flatMap(g => g.fields)]
  assert.ok(!listed.includes('btyd_label') && !listed.includes('btyd_p_alive'))
})
