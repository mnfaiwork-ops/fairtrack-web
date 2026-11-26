// Kirimdev template manager: the pure half. No imports from Tauri, the database or React, so every
// rule here runs under `node --test` (kirimdevTemplateForm.test.mjs) and the screen stays a thin shell.
//
// Contract checked against the Kirimdev create_template schema (2026-11-21): name ^[a-z0-9_]+$,
// language defaults to "en" when left out (the historical bug: templates landed as English), button
// text 1-25 chars, PHONE_NUMBER ^\+[1-9]\d{7,14}$, IMAGE header sample in example.header_url, 409
// template_already_exists for a name+language pair the account already has.

export type TemplateCategory = 'MARKETING' | 'UTILITY'
export type HeaderType = 'none' | 'text' | 'image'
export type ButtonType = 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER'
export type CellStatus = 'approved' | 'pending' | 'rejected' | 'missing'

export const TEMPLATE_LANGUAGE = 'id'
export const BODY_MAX = 1024
export const HEADER_TEXT_MAX = 60
export const FOOTER_MAX = 60
export const BUTTON_TEXT_MAX = 25
export const BUTTONS_MAX = 3
export const NAME_MAX = 512
export const CS_NAME_TOKEN = '{nama_cs}'

/**
 * Submitting needs a key saved in Pengaturan on this computer, not the one baked into the
 * installer: the installers are public (kirimdevKeys.ts), and creating templates is a write.
 * Flip to false to let the bundled key submit too.
 */
export const REQUIRE_SAVED_KEY_FOR_WRITE = true

export interface TemplateButton {
  type: ButtonType
  text: string
  url: string
  phone: string
}

export interface TemplateFormState {
  baseName: string
  category: TemplateCategory
  headerType: HeaderType
  headerText: string
  headerUrl: string
  body: string
  /** Sample value per variable number, keyed "1", "2", ... */
  examples: Record<string, string>
  footer: string
  buttons: TemplateButton[]
  /** phone_number_id of each CS the template goes to. */
  selectedCs: string[]
}

export interface CsAccount { phoneNumberId: string, csName: string }

/** One row of kirimdev_templates, as the matrix reads it. */
export interface StoredTemplate {
  phone_number_id: string
  name: string
  language: string
  status: string | null
  category: string | null
  content: string | null
  created_at: string | null
  components?: string | null
  variables?: string | null
  submitted_from_ft?: number | null
}

export function emptyTemplateForm(): TemplateFormState {
  return {
    baseName: '', category: 'MARKETING', headerType: 'none', headerText: '', headerUrl: '',
    body: '', examples: {}, footer: '', buttons: [], selectedCs: [],
  }
}

// ── Names ──────────────────────────────────────────────────────────────────────────────────────

/** "Lost Megasale Serum Nov!" → "lost_megasale_serum_nov". Accents fold to ASCII, anything else becomes "_". */
export function slugifyTemplateName(input: string): string {
  return input
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, NAME_MAX)
    .replace(/_+$/, '')
}

export function csSlug(csName: string): string {
  return slugifyTemplateName(csName)
}

/** tia + lost_megasale → "tia_lost_megasale". A CS whose name slugs to nothing gets the base alone. */
export function finalTemplateName(csName: string, baseSlug: string): string {
  const prefix = csSlug(csName)
  return (prefix ? `${prefix}_${baseSlug}` : baseSlug).slice(0, NAME_MAX)
}

/**
 * Every prefix a CS's templates may carry: the full name slug ("siti_asiah") and its first word
 * ("siti"). Longest first, so "siti_asiah_promo" strips to "promo", not "asiah_promo".
 */
export function csPrefixes(csNames: string[]): string[] {
  const set = new Set<string>()
  for (const n of csNames) {
    const full = csSlug(n)
    if (!full) continue
    set.add(full)
    set.add(full.split('_')[0])
  }
  return [...set].sort((a, b) => b.length - a.length || a.localeCompare(b))
}

/** "tia_lost_megasale" with prefixes [tia, dwi] → { base: "lost_megasale", prefix: "tia" }. No match keeps the full name. */
export function stripCsPrefix(name: string, prefixes: string[]): { base: string, prefix: string | null } {
  for (const p of prefixes) {
    if (name.startsWith(`${p}_`) && name.length > p.length + 1) return { base: name.slice(p.length + 1), prefix: p }
  }
  return { base: name, prefix: null }
}

// ── Status matrix ──────────────────────────────────────────────────────────────────────────────

/** Kirimdev/Meta status → the four states the matrix shows. Paused or disabled templates cannot be blasted either. */
export function normalizeTemplateStatus(status: string | null | undefined): Exclude<CellStatus, 'missing'> {
  const s = (status ?? '').toLowerCase()
  if (s === 'approved' || s === 'active') return 'approved'
  if (s === 'rejected' || s === 'disabled' || s === 'paused' || s === 'deleted' || s === 'pending_deletion') return 'rejected'
  return 'pending'
}

export interface MatrixCell {
  name: string
  status: Exclude<CellStatus, 'missing'>
  rawStatus: string
  template: StoredTemplate
}

export interface MatrixRow {
  key: string
  base: string
  language: string
  category: string | null
  createdAt: string | null
  cells: Record<string, MatrixCell | undefined>
  /** phone_number_ids of the brand's CS with no template under this base name. */
  missing: string[]
  counts: { approved: number, pending: number, rejected: number }
}

/**
 * Template × CS. Templates group by base name (CS prefix stripped) and language; each CS of the
 * brand gets one cell. When one CS somehow holds two names with the same base, the approved one wins.
 */
export function buildTemplateMatrix(templates: StoredTemplate[], cs: CsAccount[]): MatrixRow[] {
  const prefixes = csPrefixes(cs.map(c => c.csName))
  const rank = { approved: 0, pending: 1, rejected: 2 } as const
  const rows = new Map<string, MatrixRow>()
  for (const t of templates) {
    const { base } = stripCsPrefix(t.name, prefixes)
    const language = t.language || TEMPLATE_LANGUAGE
    const key = `${base}|${language}`
    let row = rows.get(key)
    if (!row) {
      row = { key, base, language, category: null, createdAt: null, cells: {}, missing: [], counts: { approved: 0, pending: 0, rejected: 0 } }
      rows.set(key, row)
    }
    row.category = row.category ?? (t.category ? t.category.toUpperCase() : null)
    if (t.created_at && (!row.createdAt || t.created_at < row.createdAt)) row.createdAt = t.created_at
    const status = normalizeTemplateStatus(t.status)
    const prev = row.cells[t.phone_number_id]
    if (!prev || rank[status] < rank[prev.status]) {
      row.cells[t.phone_number_id] = { name: t.name, status, rawStatus: t.status ?? '', template: t }
    }
  }
  for (const row of rows.values()) {
    row.missing = cs.filter(c => !row.cells[c.phoneNumberId]).map(c => c.phoneNumberId)
    for (const c of cs) {
      const cell = row.cells[c.phoneNumberId]
      if (cell) row.counts[cell.status]++
    }
  }
  return [...rows.values()].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.base.localeCompare(b.base))
}

export type MatrixStatusFilter = 'all' | 'pending' | 'rejected' | 'incomplete'

export function filterMatrix(rows: MatrixRow[], f: { status: MatrixStatusFilter, category: string, query: string }): MatrixRow[] {
  const q = f.query.trim().toLowerCase()
  return rows.filter(r => {
    if (f.status === 'pending' && r.counts.pending === 0) return false
    if (f.status === 'rejected' && r.counts.rejected === 0) return false
    if (f.status === 'incomplete' && r.missing.length === 0) return false
    if (f.category && (r.category ?? '') !== f.category) return false
    if (q && !r.base.includes(q) && !Object.values(r.cells).some(c => c?.name.includes(q))) return false
    return true
  })
}

/** Counts individual templates (one per CS number), not base groups. Only numbers of the brand count. */
export function templateKpis(templates: StoredTemplate[], cs: CsAccount[]) {
  const ids = new Set(cs.map(c => c.phoneNumberId))
  const k = { total: 0, approved: 0, pending: 0, rejected: 0 }
  for (const t of templates) {
    if (!ids.has(t.phone_number_id)) continue
    k.total++
    k[normalizeTemplateStatus(t.status)]++
  }
  return k
}

/** "2026-11-20T03:04:05Z" → "20/11/26". */
export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : '—'
}

// ── Body text ──────────────────────────────────────────────────────────────────────────────────

export function substituteCsName(text: string, csName: string): string {
  return text.split(CS_NAME_TOKEN).join(csName)
}

/** The numbers used as {{n}}, ascending and unique. */
export function extractVariables(text: string): number[] {
  const set = new Set<number>()
  for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) set.add(Number(m[1]))
  return [...set].sort((a, b) => a - b)
}

/** Any {{...}} that is not a plain number: {{}}, {{ 1 }}, {{nama}}. */
export function malformedVariables(text: string): string[] {
  return [...text.matchAll(/\{\{([^}]*)\}\}/g)].filter(m => !/^\d+$/.test(m[1])).map(m => m[0])
}

export function nextVariableNumber(text: string): number {
  const vars = extractVariables(text)
  return vars.length ? vars[vars.length - 1] + 1 : 1
}

/** Inserts `token` at the cursor; returns the new text and where the cursor lands. */
export function insertAt(text: string, token: string, start: number, end = start): { text: string, cursor: number } {
  const s = Math.max(0, Math.min(start, text.length))
  const e = Math.max(s, Math.min(end, text.length))
  return { text: text.slice(0, s) + token + text.slice(e), cursor: s + token.length }
}

/**
 * Bodies synced from Kirimdev can show variables as bare {{}}. Numbers them after the highest
 * {{n}} already present, so a copied template starts out valid.
 */
export function numberBareVariables(text: string): string {
  let n = extractVariables(text).pop() ?? 0
  return text.replace(/\{\{\s*\}\}/g, () => `{{${++n}}}`)
}

/** Copying a CS's own template: whole-word occurrences of that CS's name go back to {nama_cs}. */
export function reverseCsName(text: string, csName: string): { text: string, replaced: number } {
  const name = csName.trim()
  if (name.length < 2) return { text, replaced: 0 }
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu')
  let replaced = 0
  const out = text.replace(re, () => { replaced++; return CS_NAME_TOKEN })
  return { text: out, replaced }
}

// ── Validation ─────────────────────────────────────────────────────────────────────────────────

export interface FormIssue { field: string, message: string }

const HTTPS_URL = /^https:\/\/[^\s/$.?#][^\s]*$/i
const E164 = /^\+[1-9]\d{7,14}$/

export function isHttpsUrl(url: string): boolean {
  return HTTPS_URL.test(url.trim())
}

export function isE164(phone: string): boolean {
  return E164.test(phone.trim())
}

/** Every blocking problem, in the order the form shows its fields. An empty list means it can be submitted. */
export function validateTemplateForm(form: TemplateFormState, cs: CsAccount[]): FormIssue[] {
  const issues: FormIssue[] = []
  const add = (field: string, message: string) => issues.push({ field, message })
  const slug = slugifyTemplateName(form.baseName)

  if (!slug) add('baseName', 'Nama dasar template wajib diisi (huruf atau angka).')
  else if (!/^[a-z0-9_]+$/.test(slug)) add('baseName', 'Nama template hanya boleh huruf kecil, angka, dan garis bawah.')

  if (form.headerType === 'text') {
    const h = form.headerText.trim()
    if (!h) add('headerText', 'Teks header kosong. Isi atau pilih "Tidak ada".')
    else if (h.length > HEADER_TEXT_MAX) add('headerText', `Teks header maksimal ${HEADER_TEXT_MAX} karakter.`)
    if (/\{\{/.test(h)) add('headerText', 'Header tidak mendukung variabel {{n}}.')
    if (/\n/.test(form.headerText)) add('headerText', 'Header tidak boleh berisi baris baru.')
  }
  if (form.headerType === 'image' && !isHttpsUrl(form.headerUrl)) add('headerUrl', 'URL gambar header harus diawali https://')

  const body = form.body
  const trimmed = body.trim()
  if (!trimmed) add('body', 'Isi pesan (body) wajib diisi.')
  else {
    const longest = cs.filter(c => form.selectedCs.includes(c.phoneNumberId)).reduce((m, c) => Math.max(m, c.csName.length), 0)
    const length = substituteCsName(body, 'x'.repeat(longest)).length
    if (length > BODY_MAX) add('body', `Isi pesan ${length} karakter, maksimal ${BODY_MAX}.`)
    const bad = malformedVariables(body)
    if (bad.length) add('body', `Variabel ${bad[0]} tidak valid. Pakai format {{1}}, {{2}}, dan seterusnya.`)
    const vars = extractVariables(body)
    if (vars.some((v, i) => v !== i + 1)) add('body', `Variabel harus berurutan mulai {{1}}. Sekarang: ${vars.map(v => `{{${v}}}`).join(', ')}.`)
    if (/^\{\{\d+\}\}/.test(trimmed)) add('body', 'Isi pesan tidak boleh diawali variabel. Tambahkan teks sebelum {{1}}.')
    if (/\{\{\d+\}\}$/.test(trimmed)) add('body', 'Isi pesan tidak boleh diakhiri variabel. Tambahkan teks setelahnya.')
    for (const v of vars) if (!(form.examples[String(v)] ?? '').trim()) add(`example-${v}`, `Contoh untuk {{${v}}} wajib diisi supaya tidak ditolak Meta.`)
  }

  if (form.footer.trim().length > FOOTER_MAX) add('footer', `Footer maksimal ${FOOTER_MAX} karakter.`)
  if (/\{\{/.test(form.footer)) add('footer', 'Footer tidak mendukung variabel.')

  if (form.buttons.length > BUTTONS_MAX) add('buttons', `Maksimal ${BUTTONS_MAX} tombol.`)
  if (form.buttons.filter(b => b.type === 'URL').length > 2) add('buttons', 'Maksimal 2 tombol URL.')
  if (form.buttons.filter(b => b.type === 'PHONE_NUMBER').length > 1) add('buttons', 'Maksimal 1 tombol telepon.')
  form.buttons.forEach((b, i) => {
    const n = i + 1
    if (!b.text.trim()) add(`button-${i}`, `Tombol ${n}: label wajib diisi.`)
    else if (b.text.trim().length > BUTTON_TEXT_MAX) add(`button-${i}`, `Tombol ${n}: label maksimal ${BUTTON_TEXT_MAX} karakter.`)
    if (b.type === 'URL' && !isHttpsUrl(b.url)) add(`button-${i}`, `Tombol ${n}: URL harus diawali https://`)
    if (b.type === 'PHONE_NUMBER' && !isE164(b.phone)) add(`button-${i}`, `Tombol ${n}: nomor harus format internasional, contoh +6281234567890.`)
  })

  if (form.selectedCs.length === 0) add('cs', 'Pilih minimal 1 CS tujuan.')
  else if (slug) {
    const tooLong = cs.find(c => form.selectedCs.includes(c.phoneNumberId) && csSlug(c.csName).length + 1 + slug.length > NAME_MAX)
    if (tooLong) add('baseName', `Nama template untuk ${tooLong.csName} lebih dari ${NAME_MAX} karakter.`)
  }
  return issues
}

// ── Payload ────────────────────────────────────────────────────────────────────────────────────

export interface MetaButton { type: ButtonType, text: string, url?: string, phone_number?: string }
export interface MetaComponent {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS'
  format?: 'TEXT' | 'IMAGE'
  text?: string
  example?: { header_url?: string[], body_text?: string[][] }
  buttons?: MetaButton[]
}
export interface TemplatePayload {
  name: string
  category: TemplateCategory
  language: typeof TEMPLATE_LANGUAGE
  components: MetaComponent[]
}

/**
 * The body POSTed to /v1/{phone_number_id}/templates for one CS. {nama_cs} is replaced with that
 * CS's name in header, body and footer. language is always "id". Quick replies go first, since
 * Meta rejects a button list where they are not grouped together.
 */
export function buildTemplatePayload(form: TemplateFormState, csName: string): TemplatePayload {
  const sub = (s: string) => substituteCsName(s, csName).trim()
  const components: MetaComponent[] = []
  if (form.headerType === 'text' && form.headerText.trim()) components.push({ type: 'HEADER', format: 'TEXT', text: sub(form.headerText) })
  if (form.headerType === 'image' && form.headerUrl.trim()) components.push({ type: 'HEADER', format: 'IMAGE', example: { header_url: [form.headerUrl.trim()] } })
  const bodyText = sub(form.body)
  const vars = extractVariables(bodyText)
  const body: MetaComponent = { type: 'BODY', text: bodyText }
  if (vars.length) body.example = { body_text: [vars.map(v => (form.examples[String(v)] ?? '').trim())] }
  components.push(body)
  if (form.footer.trim()) components.push({ type: 'FOOTER', text: sub(form.footer) })
  if (form.buttons.length) {
    const ordered = [...form.buttons.filter(b => b.type === 'QUICK_REPLY'), ...form.buttons.filter(b => b.type !== 'QUICK_REPLY')]
    components.push({
      type: 'BUTTONS',
      buttons: ordered.map(b => b.type === 'URL' ? { type: 'URL', text: b.text.trim(), url: b.url.trim() }
        : b.type === 'PHONE_NUMBER' ? { type: 'PHONE_NUMBER', text: b.text.trim(), phone_number: b.phone.trim() }
          : { type: 'QUICK_REPLY', text: b.text.trim() }),
    })
  }
  return { name: finalTemplateName(csName, slugifyTemplateName(form.baseName)), category: form.category, language: TEMPLATE_LANGUAGE, components }
}

// ── CS targets ─────────────────────────────────────────────────────────────────────────────────

export interface CsTarget extends CsAccount {
  finalName: string
  /** Status of the template already stored under this exact name, or null when it is free. */
  existing: Exclude<CellStatus, 'missing'> | null
}

/** Each CS of the brand with its final template name and whether (phone_number_id, name, "id") already exists. */
export function computeCsTargets(cs: CsAccount[], baseName: string, templates: StoredTemplate[]): CsTarget[] {
  const slug = slugifyTemplateName(baseName)
  const stored = new Map(templates.filter(t => (t.language || TEMPLATE_LANGUAGE) === TEMPLATE_LANGUAGE).map(t => [`${t.phone_number_id}|${t.name}`, t]))
  return cs.map(c => {
    const finalName = slug ? finalTemplateName(c.csName, slug) : ''
    const hit = finalName ? stored.get(`${c.phoneNumberId}|${finalName}`) : undefined
    return { ...c, finalName, existing: hit ? normalizeTemplateStatus(hit.status) : null }
  })
}

/** Drops CS whose name is taken, so a stale selection never reaches the submit. */
export function selectableCs(selected: string[], targets: CsTarget[]): string[] {
  const free = new Set(targets.filter(t => !t.existing).map(t => t.phoneNumberId))
  return selected.filter(id => free.has(id))
}

// ── Prefill ("Salin ke CS lain") ───────────────────────────────────────────────────────────────

interface StoredFormSnapshot { v: 1, form: Omit<TemplateFormState, 'selectedCs' | 'baseName'> }

/** What the variables column stores for a template submitted from FT: the form before {nama_cs} was filled in. */
export function snapshotForStorage(form: TemplateFormState): string {
  const { selectedCs: _s, baseName: _b, ...rest } = form
  const snap: StoredFormSnapshot = { v: 1, form: rest }
  return JSON.stringify(snap)
}

function buttonsFromComponents(components: unknown[]): TemplateButton[] {
  const btn = components.find((c): c is { type: string, buttons?: unknown[] } => !!c && typeof c === 'object' && (c as { type?: string }).type === 'BUTTONS')
  return (btn?.buttons ?? []).slice(0, BUTTONS_MAX).flatMap(raw => {
    const b = raw as { type?: string, text?: string, url?: string, phone_number?: string }
    if (b.type !== 'QUICK_REPLY' && b.type !== 'URL' && b.type !== 'PHONE_NUMBER') return []
    return [{ type: b.type, text: b.text ?? '', url: b.url ?? '', phone: b.phone_number ?? '' }]
  })
}

function parseJson(s: string | null | undefined): unknown {
  if (!s) return null
  try { return JSON.parse(s) } catch { return null }
}

/**
 * A form copied from one CS's template. FT-submitted templates come back exactly as written; others
 * are rebuilt from their components (or the body alone), with the source CS's name turned back into
 * {nama_cs}. `nameReplaced` says how many names were swapped so the form can ask to double-check.
 */
export function formFromTemplate(t: StoredTemplate, base: string, sourceCsName: string): { form: TemplateFormState, nameReplaced: number } {
  const form = emptyTemplateForm()
  form.baseName = base
  form.category = (t.category ?? '').toUpperCase() === 'UTILITY' ? 'UTILITY' : 'MARKETING'

  const snap = parseJson(t.variables) as StoredFormSnapshot | null
  if (snap && snap.v === 1 && snap.form && typeof snap.form.body === 'string') {
    return { form: { ...form, ...snap.form, examples: { ...snap.form.examples }, buttons: snap.form.buttons.map(b => ({ ...b })) }, nameReplaced: 0 }
  }

  const components = (parseJson(t.components) as unknown[] | null) ?? []
  type C = { type?: string, format?: string, text?: string, example?: { header_url?: string[], header_handle?: string[], body_text?: string[][] } }
  const find = (type: string) => components.find((c): c is C => !!c && typeof c === 'object' && (c as C).type === type)
  const header = find('HEADER'), bodyC = find('BODY'), footer = find('FOOTER')

  let replaced = 0
  const rev = (s: string) => { const r = reverseCsName(s, sourceCsName); replaced += r.replaced; return r.text }

  if (header?.format === 'TEXT' && header.text) { form.headerType = 'text'; form.headerText = rev(header.text) }
  else if (header?.format === 'IMAGE') {
    const url = header.example?.header_url?.[0] ?? header.example?.header_handle?.[0] ?? ''
    form.headerType = 'image'; form.headerUrl = /^https:\/\//i.test(url) ? url : ''
  }
  form.body = numberBareVariables(rev(bodyC?.text ?? t.content ?? ''))
  const samples = bodyC?.example?.body_text?.[0] ?? []
  for (const v of extractVariables(form.body)) form.examples[String(v)] = samples[v - 1] ?? ''
  form.footer = footer?.text ? rev(footer.text) : ''
  form.buttons = buttonsFromComponents(components)
  return { form, nameReplaced: replaced }
}

/** For a matrix row: the cells a copy goes to (missing CS) and the CS whose template is the source. */
export function copySource(row: MatrixRow, cs: CsAccount[]): { source: MatrixCell, sourceCs: CsAccount } | null {
  const order: Exclude<CellStatus, 'missing'>[] = ['approved', 'pending', 'rejected']
  for (const s of order) {
    const c = cs.find(x => row.cells[x.phoneNumberId]?.status === s)
    if (c) return { source: row.cells[c.phoneNumberId]!, sourceCs: c }
  }
  return null
}

// ── Draft ──────────────────────────────────────────────────────────────────────────────────────

/** Reads a stored draft back, ignoring anything malformed rather than crashing the form. */
export function parseDraft(raw: string | null): TemplateFormState | null {
  const d = parseJson(raw) as Partial<TemplateFormState> | null
  if (!d || typeof d !== 'object' || typeof d.body !== 'string') return null
  const base = emptyTemplateForm()
  const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback)
  return {
    baseName: str(d.baseName, ''),
    category: d.category === 'UTILITY' ? 'UTILITY' : 'MARKETING',
    headerType: d.headerType === 'text' || d.headerType === 'image' ? d.headerType : 'none',
    headerText: str(d.headerText, ''),
    headerUrl: str(d.headerUrl, ''),
    body: d.body,
    examples: d.examples && typeof d.examples === 'object' ? Object.fromEntries(Object.entries(d.examples).filter(([, v]) => typeof v === 'string')) as Record<string, string> : base.examples,
    footer: str(d.footer, ''),
    buttons: Array.isArray(d.buttons) ? d.buttons.slice(0, BUTTONS_MAX).filter(b => b && ['QUICK_REPLY', 'URL', 'PHONE_NUMBER'].includes(b.type))
      .map(b => ({ type: b.type, text: str(b.text, ''), url: str(b.url, ''), phone: str(b.phone, '') })) : [],
    selectedCs: Array.isArray(d.selectedCs) ? d.selectedCs.filter((s): s is string => typeof s === 'string') : [],
  }
}

export function isDraftEmpty(f: TemplateFormState): boolean {
  return !f.baseName.trim() && !f.body.trim() && !f.headerText.trim() && !f.headerUrl.trim() && !f.footer.trim() && f.buttons.length === 0
}

// ── Write access ───────────────────────────────────────────────────────────────────────────────

export function templateWriteAccess(o: { savedKey?: string, builtInKey?: string, requireSavedKey?: boolean }): { allowed: boolean, key: string | null, reason: string | null } {
  const require = o.requireSavedKey ?? REQUIRE_SAVED_KEY_FOR_WRITE
  if (o.savedKey) return { allowed: true, key: o.savedKey, reason: null }
  if (o.builtInKey && !require) return { allowed: true, key: o.builtInKey, reason: null }
  return {
    allowed: false, key: null,
    reason: o.builtInKey
      ? 'Simpan API key Kirimdev di Pengaturan untuk mengaktifkan pengajuan template.'
      : 'Belum ada API key Kirimdev untuk brand ini. Simpan di Pengaturan › Kirimdev.',
  }
}

// ── Errors ─────────────────────────────────────────────────────────────────────────────────────

/** Kirimdev HTTP failure → one Indonesian sentence for the result table. status 0 means no response at all. */
export function mapKirimdevError(status: number, message?: string | null, code?: string | null): string {
  const detail = (message ?? '').trim()
  if (status === 409 || code === 'template_already_exists') return 'Nama template sudah dipakai di Kirimdev/Meta'
  if (status === 400 || status === 422) return `Format tidak valid: ${detail || 'cek isi template'}`
  if (status === 401 || status === 403) return 'API key tidak punya izin tulis'
  if (status === 429) return 'Terlalu banyak permintaan, coba ulangi sebentar lagi'
  if (status === 502 || status === 503 || status === 504) return 'Ditolak sementara oleh WhatsApp/Meta'
  if (status === 0) return `Koneksi ke Kirimdev gagal${detail ? `: ${detail}` : ''}`
  return `Gagal (HTTP ${status})${detail ? `: ${detail}` : ''}`
}

// ── Sequential batch ───────────────────────────────────────────────────────────────────────────

export type BatchState = 'queued' | 'running' | 'submitted' | 'failed' | 'skipped'

export interface BatchItem {
  phoneNumberId: string
  csName: string
  templateName: string
  state: BatchState
  /** Indonesian message for failed and skipped rows. */
  message: string | null
  httpStatus: number | null
  attempts: number
  templateId: string | null
}

export interface SubmitError { status: number, message?: string | null, code?: string | null }

export function batchIdempotencyKey(batchId: string, phoneNumberId: string): string {
  return `ft-tpl-${batchId}-${phoneNumberId}`
}

export function newBatchId(now = Date.now(), rand = Math.random()): string {
  return `${now.toString(36)}${Math.floor(rand * 36 ** 6).toString(36).padStart(6, '0')}`
}

/** The starting rows: each selected CS queued, each CS whose name is taken listed as skipped. */
export function planBatch(targets: CsTarget[], selected: string[]): BatchItem[] {
  const chosen = new Set(selected)
  const item = (t: CsTarget, state: BatchState, message: string | null): BatchItem =>
    ({ phoneNumberId: t.phoneNumberId, csName: t.csName, templateName: t.finalName, state, message, httpStatus: null, attempts: 0, templateId: null })
  return [
    ...targets.filter(t => chosen.has(t.phoneNumberId) && !t.existing).map(t => item(t, 'queued', null)),
    ...targets.filter(t => t.existing).map(t => item(t, 'skipped', 'Sudah ada di CS ini')),
  ]
}

function toSubmitError(e: unknown): SubmitError {
  if (e && typeof e === 'object' && 'status' in e && typeof (e as { status: unknown }).status === 'number') {
    const x = e as { status: number, message?: string, code?: string }
    return { status: x.status, message: x.message, code: x.code }
  }
  return { status: 0, message: e instanceof Error ? e.message : String(e) }
}

/**
 * Submits the queued rows one CS at a time (never in parallel, so a 429 on one does not cascade).
 * The idempotency key stays the same per (batch, CS) across retries: a retry of a request that did
 * reach Kirimdev replays the first result instead of creating a second template.
 *
 * `submit` throws on failure (anything with a numeric `status` is mapped, anything else is a
 * connection failure). `onSubmitted` runs right after each success, before the next CS starts.
 */
export async function runTemplateBatch(
  items: BatchItem[],
  opts: {
    batchId: string
    only?: (item: BatchItem) => boolean
    submit: (item: BatchItem, idempotencyKey: string) => Promise<{ id?: string | null }>
    onSubmitted?: (item: BatchItem) => Promise<void> | void
    onUpdate?: (items: BatchItem[], current: number, total: number) => void
  },
): Promise<BatchItem[]> {
  const run = opts.only ?? ((i: BatchItem) => i.state === 'queued')
  let rows = items.map(i => ({ ...i }))
  const todo = rows.map((r, idx) => (run(r) ? idx : -1)).filter(idx => idx >= 0)
  const set = (idx: number, patch: Partial<BatchItem>) => { rows = rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)) }
  for (let n = 0; n < todo.length; n++) {
    const idx = todo[n]
    set(idx, { state: 'running', message: null, httpStatus: null, attempts: rows[idx].attempts + 1 })
    opts.onUpdate?.(rows, n + 1, todo.length)
    try {
      const res = await opts.submit(rows[idx], batchIdempotencyKey(opts.batchId, rows[idx].phoneNumberId))
      set(idx, { state: 'submitted', templateId: res?.id ?? null })
      try { await opts.onSubmitted?.(rows[idx]) } catch { /* the template exists in Kirimdev; the next sync stores it */ }
    } catch (e) {
      const err = toSubmitError(e)
      set(idx, { state: 'failed', httpStatus: err.status, message: mapKirimdevError(err.status, err.message, err.code) })
    }
    opts.onUpdate?.(rows, n + 1, todo.length)
  }
  return rows
}

/** Runs only the failed rows again; submitted and skipped rows are left as they are. */
export function retryFailed(items: BatchItem[], opts: Omit<Parameters<typeof runTemplateBatch>[1], 'only'>): Promise<BatchItem[]> {
  return runTemplateBatch(items, { ...opts, only: i => i.state === 'failed' })
}

export function batchSummary(items: BatchItem[]) {
  return {
    submitted: items.filter(i => i.state === 'submitted').length,
    failed: items.filter(i => i.state === 'failed').length,
    skipped: items.filter(i => i.state === 'skipped').length,
  }
}

// ── Migration ──────────────────────────────────────────────────────────────────────────────────

/** Nullable columns the template manager adds to kirimdev_templates on existing installs. */
export const KIRIMDEV_TEMPLATE_EXTRA_COLUMNS: { name: string, type: string }[] = [
  { name: 'id', type: 'TEXT' },
  { name: 'updated_at', type: 'TEXT' },
  { name: 'variables', type: 'TEXT' },
  { name: 'submitted_from_ft', type: 'INTEGER' },
  { name: 'components', type: 'TEXT' },
]

/** ALTER statements for the columns `existing` lacks; empty once migrated, so running it again is a no-op. */
export function templateColumnMigrations(existing: Iterable<string>): string[] {
  const have = new Set([...existing].map(c => c.toLowerCase()))
  return KIRIMDEV_TEMPLATE_EXTRA_COLUMNS.filter(c => !have.has(c.name)).map(c => `ALTER TABLE kirimdev_templates ADD COLUMN ${c.name} ${c.type}`)
}
