// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/kirimdevTemplateForm.test.mjs
//
// Nothing here talks to Kirimdev: every submit is a fake passed into runTemplateBatch.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { tempDbPath, openPool, runPooled } from './test-support/pooledRunner.mjs'
import {
  slugifyTemplateName, finalTemplateName, csPrefixes, stripCsPrefix, buildTemplateMatrix, filterMatrix, templateKpis,
  formatShortDate, substituteCsName, extractVariables, nextVariableNumber, insertAt, numberBareVariables, reverseCsName,
  validateTemplateForm, buildTemplatePayload, computeCsTargets, selectableCs, formFromTemplate, snapshotForStorage, copySource,
  parseDraft, isDraftEmpty, templateWriteAccess, mapKirimdevError, planBatch, runTemplateBatch, retryFailed, batchSummary,
  batchIdempotencyKey, templateColumnMigrations, emptyTemplateForm, normalizeTemplateStatus, isE164, isHttpsUrl,
} from './kirimdevTemplateForm.ts'

const CS = [
  { phoneNumberId: '111', csName: 'Tia' },
  { phoneNumberId: '222', csName: 'Dwi' },
  { phoneNumberId: '333', csName: 'Siti Asiah' },
]
const tpl = (pnid, name, status = 'approved', extra = {}) => ({
  phone_number_id: pnid, name, language: 'id', status, category: 'MARKETING', content: 'Halo Bunda', created_at: '2026-11-01T02:00:00Z', ...extra,
})
const form = (patch = {}) => ({ ...emptyTemplateForm(), baseName: 'Promo Serum', body: 'Halo Bunda, ini {nama_cs} dari Amura.', selectedCs: ['111'], ...patch })

// ── slug ──
test('slugify lowercases, folds accents and collapses every symbol run to one underscore', () => {
  assert.equal(slugifyTemplateName('Lost Megasale Serum Nov'), 'lost_megasale_serum_nov')
  assert.equal(slugifyTemplateName('  Promo 11.11 — Diskon 50%!!  '), 'promo_11_11_diskon_50')
  assert.equal(slugifyTemplateName('Crème Brûlée & Café'), 'creme_brulee_cafe')
  assert.equal(slugifyTemplateName('___A__B___'), 'a_b')
  assert.equal(slugifyTemplateName('😱🔥'), '')
  assert.match(slugifyTemplateName('x'.repeat(600)), /^x{512}$/)
})

test('final names carry the CS slug as prefix', () => {
  assert.equal(finalTemplateName('Tia', 'lost_megasale'), 'tia_lost_megasale')
  assert.equal(finalTemplateName('Siti Asiah', 'promo'), 'siti_asiah_promo')
  assert.equal(finalTemplateName('🙂', 'promo'), 'promo')
})

// ── prefix stripping + matrix ──
test('prefix stripping prefers the longest known CS prefix and keeps names with no match whole', () => {
  const p = csPrefixes(CS.map(c => c.csName))
  assert.deepEqual(p.slice(0, 1), ['siti_asiah'])
  assert.deepEqual(stripCsPrefix('siti_asiah_promo', p), { base: 'promo', prefix: 'siti_asiah' })
  assert.deepEqual(stripCsPrefix('siti_promo', p), { base: 'promo', prefix: 'siti' })
  assert.deepEqual(stripCsPrefix('tia_promo', p), { base: 'promo', prefix: 'tia' })
  assert.deepEqual(stripCsPrefix('restock_paket', p), { base: 'restock_paket', prefix: null })
  assert.deepEqual(stripCsPrefix('tia_', p), { base: 'tia_', prefix: null })
  assert.deepEqual(stripCsPrefix('tiara_promo', p), { base: 'tiara_promo', prefix: null })
})

test('the matrix groups per base name with one cell per CS and lists the CS still missing it', () => {
  const rows = buildTemplateMatrix([
    tpl('111', 'tia_promo', 'APPROVED'), tpl('222', 'dwi_promo', 'PENDING'), tpl('111', 'restock', 'REJECTED', { created_at: '2026-11-05T00:00:00Z' }),
    tpl('999', 'tia_promo'), // a number of the other brand: no column, no count
  ], CS)
  assert.deepEqual(rows.map(r => r.base), ['restock', 'promo'])
  const promo = rows[1]
  assert.equal(promo.cells['111'].status, 'approved')
  assert.equal(promo.cells['222'].status, 'pending')
  assert.equal(promo.cells['333'], undefined)
  assert.deepEqual(promo.missing, ['333'])
  assert.deepEqual(promo.counts, { approved: 1, pending: 1, rejected: 0 })
  assert.deepEqual(rows[0].missing, ['222', '333'])
})

test('when one CS has two names under one base, the approved one shows', () => {
  const [row] = buildTemplateMatrix([tpl('111', 'tia_promo', 'rejected'), tpl('111', 'promo', 'approved')], CS)
  assert.equal(row.cells['111'].name, 'promo')
  assert.equal(row.counts.approved, 1)
})

test('status normalisation and matrix filters', () => {
  assert.equal(normalizeTemplateStatus('paused'), 'rejected')
  assert.equal(normalizeTemplateStatus('IN_APPEAL'), 'pending')
  assert.equal(normalizeTemplateStatus(null), 'pending')
  const rows = buildTemplateMatrix([
    tpl('111', 'tia_a'), tpl('222', 'dwi_a'), tpl('333', 'siti_asiah_a'),
    tpl('111', 'tia_b', 'pending', { category: 'UTILITY' }),
    tpl('222', 'dwi_c', 'rejected'),
  ], CS)
  const f = (patch) => filterMatrix(rows, { status: 'all', category: '', query: '', ...patch }).map(r => r.base).sort()
  assert.deepEqual(f({}), ['a', 'b', 'c'])
  assert.deepEqual(f({ status: 'pending' }), ['b'])
  assert.deepEqual(f({ status: 'rejected' }), ['c'])
  assert.deepEqual(f({ status: 'incomplete' }), ['b', 'c'])
  assert.deepEqual(f({ category: 'UTILITY' }), ['b'])
  assert.deepEqual(f({ query: 'DWI_C' }), ['c'])
})

test('KPIs count single templates of this brand’s numbers', () => {
  const k = templateKpis([tpl('111', 'a'), tpl('222', 'b', 'pending'), tpl('333', 'c', 'rejected'), tpl('999', 'd', 'pending')], CS)
  assert.deepEqual(k, { total: 3, approved: 1, pending: 1, rejected: 1 })
})

test('short dates are DD/MM/YY', () => {
  assert.equal(formatShortDate('2026-11-05T23:00:00Z'), '05/11/26')
  assert.equal(formatShortDate(null), '—')
})

// ── body helpers ──
test('{nama_cs} becomes each CS’s name, every occurrence', () => {
  assert.equal(substituteCsName('Hai, {nama_cs} di sini. Salam, {nama_cs}', 'Tia'), 'Hai, Tia di sini. Salam, Tia')
})

test('variables are extracted, numbered and inserted at the cursor', () => {
  assert.deepEqual(extractVariables('A {{2}} B {{1}} C {{2}}'), [1, 2])
  assert.equal(nextVariableNumber('A {{1}} B {{3}}'), 4)
  assert.equal(nextVariableNumber('no vars'), 1)
  assert.deepEqual(insertAt('Halo Bunda', '{{1}}', 5), { text: 'Halo {{1}}Bunda', cursor: 10 })
  assert.deepEqual(insertAt('abcdef', 'X', 2, 4), { text: 'abXef', cursor: 3 })
  assert.equal(numberBareVariables('Hai {{}}, kode {{1}} dan {{ }}'), 'Hai {{2}}, kode {{1}} dan {{3}}')
})

test('copying a CS’s template turns its name back into {nama_cs}, whole words only', () => {
  assert.deepEqual(reverseCsName('Halo, Tia di sini. Tiara bukan Tia.', 'Tia'), { text: 'Halo, {nama_cs} di sini. Tiara bukan {nama_cs}.', replaced: 2 })
  assert.deepEqual(reverseCsName('Halo', 'A'), { text: 'Halo', replaced: 0 })
})

// ── validation ──
const messages = (f, cs = CS) => validateTemplateForm(f, cs).map(i => i.field)

test('a complete form has no issues', () => {
  assert.deepEqual(validateTemplateForm(form({ body: 'Halo {{1}}, promo dari {nama_cs} ya.', examples: { 1: 'Bunda Rina' } }), CS), [])
})

test('blocking issues: empty body, empty slug, no CS', () => {
  assert.deepEqual(messages(form({ baseName: '!!!', body: '  ', selectedCs: [] })), ['baseName', 'body', 'cs'])
})

test('variables must be numbered 1..n, not open or close the body, and each needs an example', () => {
  assert.ok(messages(form({ body: 'Halo {{1}} dan {{3}} ok', examples: { 1: 'a', 3: 'c' } })).includes('body'))
  assert.ok(messages(form({ body: '{{1}} halo', examples: { 1: 'a' } })).includes('body'))
  assert.ok(messages(form({ body: 'halo {{1}}', examples: { 1: 'a' } })).includes('body'))
  assert.ok(messages(form({ body: 'halo {{1}} ya {{2}} ok', examples: { 1: 'a' } })).includes('example-2'))
  assert.ok(messages(form({ body: 'halo {{nama}} ok' })).includes('body'))
  assert.ok(!messages(form({ body: 'halo {{1}} ya {{2}} ok', examples: { 1: 'a', 2: 'b' } })).includes('body'))
})

test('body length counts the longest selected CS name in place of {nama_cs}', () => {
  const body = 'x'.repeat(1015) + '{nama_cs}' // 1024 raw
  assert.ok(!messages(form({ body, selectedCs: ['111'] })).includes('body')) // Tia: 1018
  assert.ok(!messages(form({ body: 'x'.repeat(1014) + '{nama_cs}', selectedCs: ['333'] })).includes('body')) // Siti Asiah: 1024 ok
  assert.ok(messages(form({ body: 'x'.repeat(1015) + '{nama_cs}', selectedCs: ['333'] })).includes('body')) // 1025
})

test('header, footer and button rules', () => {
  assert.ok(messages(form({ headerType: 'image', headerUrl: 'http://x.com/a.jpg' })).includes('headerUrl'))
  assert.ok(!messages(form({ headerType: 'image', headerUrl: 'https://x.com/a.jpg' })).includes('headerUrl'))
  assert.ok(messages(form({ headerType: 'text', headerText: 'x'.repeat(61) })).includes('headerText'))
  assert.ok(messages(form({ footer: 'x'.repeat(61) })).includes('footer'))
  const b = (type, text, url = '', phone = '') => ({ type, text, url, phone })
  assert.ok(messages(form({ buttons: [b('QUICK_REPLY', 'x'.repeat(26))] })).includes('button-0'))
  assert.ok(messages(form({ buttons: [b('URL', 'Buka', 'http://a.com')] })).includes('button-0'))
  assert.ok(messages(form({ buttons: [b('PHONE_NUMBER', 'Telepon', '', '081234567890')] })).includes('button-0'))
  assert.ok(!messages(form({ buttons: [b('PHONE_NUMBER', 'Telepon', '', '+6281234567890')] })).includes('button-0'))
  assert.ok(messages(form({ buttons: [b('QUICK_REPLY', 'a'), b('QUICK_REPLY', 'b'), b('QUICK_REPLY', 'c'), b('QUICK_REPLY', 'd')] })).includes('buttons'))
  assert.ok(isE164('+6281234567890') && !isE164('+0812') && isHttpsUrl('https://amura.id/x') && !isHttpsUrl('https://'))
})

// ── payload ──
test('the payload always says language "id", fills in the CS name and carries body examples', () => {
  const p = buildTemplatePayload(form({
    baseName: 'Lost Megasale Nov', category: 'UTILITY', headerType: 'text', headerText: 'Dari {nama_cs}',
    body: 'Halo {{1}}, ini {nama_cs}. Kode {{2}} ya.', examples: { 1: 'Bunda Rina', 2: 'MEGA50' }, footer: 'Salam, {nama_cs}',
  }), 'Dwi')
  assert.equal(p.language, 'id')
  assert.equal(p.name, 'dwi_lost_megasale_nov')
  assert.equal(p.category, 'UTILITY')
  assert.deepEqual(p.components, [
    { type: 'HEADER', format: 'TEXT', text: 'Dari Dwi' },
    { type: 'BODY', text: 'Halo {{1}}, ini Dwi. Kode {{2}} ya.', example: { body_text: [['Bunda Rina', 'MEGA50']] } },
    { type: 'FOOTER', text: 'Salam, Dwi' },
  ])
})

test('no example block without variables, image header sample url, quick replies first', () => {
  const p = buildTemplatePayload(form({
    headerType: 'image', headerUrl: 'https://cdn.amura.id/banner.jpg',
    buttons: [{ type: 'URL', text: 'Belanja', url: 'https://amura.id', phone: '' }, { type: 'QUICK_REPLY', text: 'Mau', url: '', phone: '' }],
  }), 'Tia')
  assert.deepEqual(p.components[0], { type: 'HEADER', format: 'IMAGE', example: { header_url: ['https://cdn.amura.id/banner.jpg'] } })
  assert.equal(p.components[1].example, undefined)
  assert.deepEqual(p.components[2].buttons, [{ type: 'QUICK_REPLY', text: 'Mau' }, { type: 'URL', text: 'Belanja', url: 'https://amura.id' }])
  for (const cs of CS) assert.equal(buildTemplatePayload(form(), cs.csName).language, 'id')
})

// ── CS targets ──
test('a CS that already holds the exact name is marked existing and cannot stay selected', () => {
  const stored = [tpl('111', 'tia_promo_serum', 'approved'), tpl('222', 'dwi_promo_serum', 'rejected'), tpl('333', 'siti_asiah_promo_serum', 'pending', { language: 'en' })]
  const t = computeCsTargets(CS, 'Promo Serum', stored)
  assert.deepEqual(t.map(x => [x.finalName, x.existing]), [
    ['tia_promo_serum', 'approved'], ['dwi_promo_serum', 'rejected'], ['siti_asiah_promo_serum', null],
  ])
  assert.deepEqual(selectableCs(['111', '222', '333'], t), ['333'])
  assert.deepEqual(computeCsTargets(CS, '', stored).map(x => x.finalName), ['', '', ''])
})

// ── prefill ──
test('copying a synced template rebuilds header, body examples, footer and buttons', () => {
  const components = JSON.stringify([
    { type: 'HEADER', format: 'IMAGE', example: { header_url: ['https://cdn.x/a.jpg'] } },
    { type: 'BODY', text: 'Halo {{1}}, Tia di sini.', example: { body_text: [['Rina']] } },
    { type: 'FOOTER', text: 'Tim Amura' },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Buka', url: 'https://amura.id' }, { type: 'COPY_CODE', example: ['X'] }] },
  ])
  const { form: f, nameReplaced } = formFromTemplate(tpl('111', 'tia_promo', 'approved', { components, category: 'UTILITY' }), 'promo', 'Tia')
  assert.equal(nameReplaced, 1)
  assert.equal(f.baseName, 'promo')
  assert.equal(f.category, 'UTILITY')
  assert.equal(f.headerType, 'image')
  assert.equal(f.headerUrl, 'https://cdn.x/a.jpg')
  assert.equal(f.body, 'Halo {{1}}, {nama_cs} di sini.')
  assert.deepEqual(f.examples, { 1: 'Rina' })
  assert.equal(f.footer, 'Tim Amura')
  assert.deepEqual(f.buttons, [{ type: 'URL', text: 'Buka', url: 'https://amura.id', phone: '' }])
  assert.deepEqual(f.selectedCs, [])
})

test('copying an FT-submitted template restores the form exactly as written, and falls back to the body alone', () => {
  const original = form({ body: 'Halo {{1}} dari {nama_cs} ok', examples: { 1: 'Rina' }, footer: 'f' })
  const { form: f } = formFromTemplate(tpl('111', 'tia_promo', 'pending', { variables: snapshotForStorage(original) }), 'promo', 'Tia')
  assert.equal(f.body, original.body)
  assert.deepEqual(f.examples, { 1: 'Rina' })
  const { form: g } = formFromTemplate(tpl('111', 'x', 'approved', { content: 'Halo Bunda {{}}, ada promo.' }), 'x', 'Tia')
  assert.equal(g.body, 'Halo Bunda {{1}}, ada promo.')
  assert.deepEqual(g.examples, { 1: '' })
})

test('the copy source is the approved cell first, then pending, then rejected', () => {
  const [row] = buildTemplateMatrix([tpl('111', 'tia_p', 'rejected'), tpl('222', 'dwi_p', 'pending')], CS)
  assert.equal(copySource(row, CS).sourceCs.csName, 'Dwi')
})

// ── draft ──
test('drafts survive a round trip and junk is ignored', () => {
  const f = form({ buttons: [{ type: 'QUICK_REPLY', text: 'Ya', url: '', phone: '' }], examples: { 1: 'a' } })
  assert.deepEqual(parseDraft(JSON.stringify(f)), f)
  assert.equal(parseDraft('not json'), null)
  assert.equal(parseDraft('{"x":1}'), null)
  assert.equal(parseDraft(JSON.stringify({ body: 'x', category: 'AUTHENTICATION', buttons: [{ type: 'OTP' }] })).category, 'MARKETING')
  assert.ok(isDraftEmpty(emptyTemplateForm()))
  assert.ok(!isDraftEmpty(form()))
})

// ── write gate ──
test('submitting needs a key saved on this computer; the bundled installer key only reads', () => {
  assert.deepEqual(templateWriteAccess({ builtInKey: 'kdv_live_bundled' }).allowed, false)
  assert.match(templateWriteAccess({ builtInKey: 'kdv_live_bundled' }).reason, /Simpan API key Kirimdev di Pengaturan/)
  assert.equal(templateWriteAccess({}).allowed, false)
  assert.deepEqual(templateWriteAccess({ savedKey: 'kdv_live_saved', builtInKey: 'kdv_live_bundled' }), { allowed: true, key: 'kdv_live_saved', reason: null })
  assert.equal(templateWriteAccess({ builtInKey: 'kdv_live_bundled', requireSavedKey: false }).key, 'kdv_live_bundled')
})

// ── errors ──
test('HTTP failures map to Indonesian sentences', () => {
  assert.equal(mapKirimdevError(409), 'Nama template sudah dipakai di Kirimdev/Meta')
  assert.equal(mapKirimdevError(400, 'BODY text too long'), 'Format tidak valid: BODY text too long')
  assert.equal(mapKirimdevError(401), 'API key tidak punya izin tulis')
  assert.equal(mapKirimdevError(403), 'API key tidak punya izin tulis')
  assert.equal(mapKirimdevError(429), 'Terlalu banyak permintaan, coba ulangi sebentar lagi')
  assert.equal(mapKirimdevError(502), 'Ditolak sementara oleh WhatsApp/Meta')
  assert.match(mapKirimdevError(0, 'network down'), /^Koneksi ke Kirimdev gagal: network down/)
  assert.equal(mapKirimdevError(422, '', 'template_already_exists'), 'Nama template sudah dipakai di Kirimdev/Meta')
})

// ── batch ──
const targets = computeCsTargets(CS, 'Promo', [tpl('333', 'siti_asiah_promo', 'approved')])

test('a batch submits one CS at a time with a stable idempotency key per CS, and lists existing CS as skipped', async () => {
  const plan = planBatch(targets, ['111', '222', '333'])
  assert.deepEqual(plan.map(i => [i.csName, i.state]), [['Tia', 'queued'], ['Dwi', 'queued'], ['Siti Asiah', 'skipped']])
  let inFlight = 0, maxInFlight = 0
  const calls = [], stored = [], progress = []
  const out = await runTemplateBatch(plan, {
    batchId: 'b1',
    submit: async (item, key) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight)
      calls.push([item.templateName, key])
      await new Promise(r => setTimeout(r, 5))
      inFlight--
      return { id: `tpl-${item.phoneNumberId}` }
    },
    onSubmitted: item => { stored.push(item.templateName) },
    onUpdate: (_rows, cur, total) => progress.push(`${cur}/${total}`),
  })
  assert.equal(maxInFlight, 1)
  assert.deepEqual(calls, [['tia_promo', 'ft-tpl-b1-111'], ['dwi_promo', 'ft-tpl-b1-222']])
  assert.deepEqual(stored, ['tia_promo', 'dwi_promo'])
  assert.deepEqual(progress, ['1/2', '1/2', '2/2', '2/2'])
  assert.deepEqual(out.map(i => [i.state, i.templateId]), [['submitted', 'tpl-111'], ['submitted', 'tpl-222'], ['skipped', null]])
  assert.equal(batchIdempotencyKey('b1', '111'), 'ft-tpl-b1-111')
})

test('a partial failure keeps going, and a retry re-runs only the failed CS with the same key', async () => {
  const fail = new Map([['111', { status: 429, message: 'slow down' }], ['222', new Error('fetch failed')]])
  const calls = []
  const submit = async (item, key) => {
    calls.push([item.phoneNumberId, key])
    const e = fail.get(item.phoneNumberId)
    if (e) throw e
    return { id: 'ok' }
  }
  const all = computeCsTargets(CS, 'Promo', [])
  const first = await runTemplateBatch(planBatch(all, ['111', '222', '333']), { batchId: 'b2', submit })
  assert.deepEqual(first.map(i => i.state), ['failed', 'failed', 'submitted'])
  assert.equal(first[0].message, 'Terlalu banyak permintaan, coba ulangi sebentar lagi')
  assert.equal(first[0].httpStatus, 429)
  assert.match(first[1].message, /^Koneksi ke Kirimdev gagal/)
  assert.deepEqual(batchSummary(first), { submitted: 1, failed: 2, skipped: 0 })

  fail.clear()
  calls.length = 0
  const second = await retryFailed(first, { batchId: 'b2', submit })
  assert.deepEqual(calls, [['111', 'ft-tpl-b2-111'], ['222', 'ft-tpl-b2-222']])
  assert.deepEqual(second.map(i => [i.state, i.attempts]), [['submitted', 2], ['submitted', 2], ['submitted', 1]])
})

test('a failing local upsert does not turn a submitted template into a failure', async () => {
  const out = await runTemplateBatch(planBatch(computeCsTargets(CS, 'P', []), ['111']), {
    batchId: 'b3', submit: async () => ({}), onSubmitted: () => { throw new Error('db locked') },
  })
  assert.equal(out[0].state, 'submitted')
})

// ── migration ──
const OLD_SCHEMA = `CREATE TABLE kirimdev_templates (
  phone_number_id TEXT NOT NULL, name TEXT NOT NULL, language TEXT NOT NULL,
  brand TEXT, status TEXT, category TEXT, content TEXT, match_key TEXT, created_at TEXT,
  PRIMARY KEY (phone_number_id, name, language))`

test('the column migration adds what is missing on pooled connections, keeps rows, and is a no-op the second time', () => {
  const path = tempDbPath()
  const setup = new DatabaseSync(path)
  setup.exec(OLD_SCHEMA)
  setup.prepare('INSERT INTO kirimdev_templates (phone_number_id, name, language, status) VALUES (?,?,?,?)').run('111', 'tia_a', 'id', 'approved')
  setup.exec('ALTER TABLE kirimdev_templates ADD COLUMN updated_at TEXT') // a half-migrated install
  const cols = () => setup.prepare('PRAGMA table_info(kirimdev_templates)').all().map(c => c.name)

  const plan = templateColumnMigrations(cols())
  assert.deepEqual(plan, [
    'ALTER TABLE kirimdev_templates ADD COLUMN id TEXT',
    'ALTER TABLE kirimdev_templates ADD COLUMN variables TEXT',
    'ALTER TABLE kirimdev_templates ADD COLUMN submitted_from_ft INTEGER',
    'ALTER TABLE kirimdev_templates ADD COLUMN components TEXT',
  ])
  runPooled(openPool(path), plan.map(sql => ({ sql })))
  assert.deepEqual(templateColumnMigrations(cols()), [])
  const row = setup.prepare('SELECT name, status, submitted_from_ft, variables FROM kirimdev_templates').get()
  assert.deepEqual({ ...row }, { name: 'tia_a', status: 'approved', submitted_from_ft: null, variables: null })
})
