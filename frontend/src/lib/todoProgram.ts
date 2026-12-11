import * as XLSX from 'xlsx'
import { api, qs } from '../web/api'

export interface ImportRow {
  no?: number | null
  nama?: string
  no_wa?: string
  kota?: string
  tgl_order?: string
  hari_sejak_order?: number | null
  produk?: string
  nilai_order?: number | null
  kode_naskah?: string
  angle?: string
  cs_asal?: string
  segmen_rfm?: string
  flag?: string
}

export interface ImportSheet {
  tab_name: string
  cs_user_id?: number | null
  rows: ImportRow[]
}

export interface ProgramStepInput {
  step_no: number
  label: string
  offset_days: number
}

export interface ProgramScriptInput {
  code: string
  angle: string
  step_no: number
  body: string
}

export interface ProgramStatusInput {
  key: string
  label: string
  sort: number
  is_terminal: boolean
}

export interface ParsedWorkbook {
  fileName: string
  suggestedName: string
  description: string
  sop: string
  steps: ProgramStepInput[]
  scripts: ProgramScriptInput[]
  sheets: ImportSheet[]
  ignoredTabs: string[]
  sampleRow: ImportRow | null
}

export interface CsUserOption {
  id: number
  username: string
  display_name: string
  brand_scope: string | null
}

export interface PreviewSheetSummary {
  tab_name: string
  row_count: number
  matched_user: { id: number; username: string; display_name: string } | null
  ready: number
  not_found: number
  duplicate_active: number
  dead: number
  wrong_brand: number
  duplicate_in_file: number
}

export interface ImportPreviewResponse {
  summary: {
    total_rows: number
    ready: number
    order_shipping: number
    order_problem: number
    already_repeated: number
    overlap_cp: number
    not_found: number
    duplicate_active: number
    dead: number
    wrong_brand: number
    duplicate_in_file: number
  }
  sheets: PreviewSheetSummary[]
  cs_users: CsUserOption[]
  issues: {
    not_found: { tab: string; no: number | null; nama: string; no_wa: string }[]
    duplicate_active: { tab: string; no: number | null; nama: string; no_wa: string; program_name: string }[]
    duplicate_in_file: { tab: string; no: number | null; nama: string; no_wa: string; first_tab: string }[]
    dead: { tab: string; no: number | null; nama: string; no_wa: string }[]
    wrong_brand: { tab: string; no: number | null; nama: string; no_wa: string; brand: string }[]
    order_problem: { tab: string; no: number | null; nama: string; status: string }[]
    order_shipping: { tab: string; no: number | null; nama: string; order_date: string }[]
    already_repeated: { tab: string; no: number | null; nama: string; file_date: string; latest_date: string }[]
    overlap_cp: { tab: string; no: number | null; nama: string; reason: string }[]
  }
}

export interface CreateProgramResponse {
  id: number
  name: string
  summary: {
    created_todos: number
    created_customers: number
    skipped_not_found: number
    skipped_dead: number
    skipped_wrong_brand: number
    skipped_duplicate: number
    skipped_order_problem: number
    skipped_shipping: number
    skipped_repeated: number
    skipped_overlap_cp: number
  }
}

export const DEFAULT_PROGRAM_STEPS: ProgramStepInput[] = [
  { step_no: 1, label: 'Pesan 1', offset_days: 0 },
  { step_no: 2, label: 'Pesan 2', offset_days: 3 },
]

export const DEFAULT_PROGRAM_STATUSES: ProgramStatusInput[] = [
  { key: 'belum', label: 'Belum dichat', sort: 1, is_terminal: false },
  { key: 'p1_sent', label: 'Sudah kirim Pesan 1', sort: 2, is_terminal: false },
  { key: 'replied', label: 'Dibalas - konsultasi', sort: 3, is_terminal: false },
  { key: 'p2_sent', label: 'Sudah kirim Pesan 2', sort: 4, is_terminal: false },
  { key: 'reordered', label: 'Order lagi', sort: 5, is_terminal: true },
  { key: 'no_response', label: 'Tidak respon', sort: 6, is_terminal: true },
  { key: 'dead', label: 'Dead / tidak cocok', sort: 7, is_terminal: true },
]

const IGNORED_TABS = new Set(['cara kerja', 'ringkasan', 'naskah', 'semua'])

function cellStr(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return String(v)
  return String(v).trim()
}

function cellNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const cleaned = String(v).replace(/[^\d.-]/g, '')
  if (!cleaned) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

function formatDateCell(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v)
    if (d) {
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`
    }
  }
  return String(v).trim()
}

function normHeader(h: unknown): string {
  return String(h ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

export async function parseProgramXlsx(file: File): Promise<ParsedWorkbook> {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })

  let sop = ''
  let description = ''
  const scripts: ProgramScriptInput[] = []
  const sheets: ImportSheet[] = []
  const ignoredTabs: string[] = []
  let sampleRow: ImportRow | null = null

  // 1. Tab Cara Kerja -> SOP & deskripsi
  const sopName = wb.SheetNames.find(n => normHeader(n) === 'cara kerja')
  if (sopName) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sopName], { header: 1, defval: '' })
    const lines = rows
      .map(r => r.map(cellStr).filter(Boolean).join(' ').trim())
      .filter(Boolean)
    const numbered = lines.filter(l => /^\d+\./.test(l))
    sop = (numbered.length > 0 ? numbered : lines.slice(1)).join('\n')
    const descLine = lines.find(l => l.toLowerCase().startsWith('sumber data') || l.toLowerCase().startsWith('total '))
    if (descLine) description = descLine
  }

  // 2. Tab Naskah -> scripts
  const scriptName = wb.SheetNames.find(n => normHeader(n) === 'naskah')
  if (scriptName) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[scriptName], { header: 1, defval: '' })
    const headerIdx = rows.findIndex(r => r.some(c => normHeader(c) === 'kode'))
    if (headerIdx >= 0) {
      const headers = rows[headerIdx].map(normHeader)
      const iKode = headers.findIndex(h => h === 'kode')
      const iAngle = headers.findIndex(h => h.includes('angle'))
      const iP1 = headers.findIndex(h => h.includes('pesan 1'))
      const iP2 = headers.findIndex(h => h.includes('pesan 2'))

      for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i]
        const code = iKode >= 0 ? cellStr(r[iKode]) : ''
        if (!code) continue
        const angle = iAngle >= 0 ? cellStr(r[iAngle]) : ''
        const p1 = iP1 >= 0 ? cellStr(r[iP1]) : ''
        const p2 = iP2 >= 0 ? cellStr(r[iP2]) : ''
        if (p1) scripts.push({ code, angle, step_no: 1, body: p1 })
        if (p2) scripts.push({ code, angle, step_no: 2, body: p2 })
      }
    }
  }

  // 3. Tab CS (abaikan Cara Kerja, Ringkasan, Naskah, Semua)
  for (const name of wb.SheetNames) {
    if (IGNORED_TABS.has(normHeader(name))) {
      ignoredTabs.push(name)
      continue
    }
    const raw = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' })
    const headerIdx = raw.findIndex(r => {
      const hs = r.map(normHeader)
      return hs.some(h => h === 'no wa' || h === 'no_wa' || h === 'no hp')
    })
    if (headerIdx < 0) {
      ignoredTabs.push(name)
      continue
    }

    const headers = raw[headerIdx].map(normHeader)
    const idx = (preds: ((h: string) => boolean)[]) =>
      headers.findIndex(h => preds.some(fn => fn(h)))

    const iNo = idx([h => h === 'no'])
    const iCsAsal = idx([h => h.includes('cs new') || h.includes('asal')])
    const iSegmen = idx([h => h.includes('segmen')])
    const iNama = idx([h => h === 'nama'])
    const iWa = idx([h => h === 'no wa' || h === 'no_wa' || h === 'no hp'])
    const iKota = idx([h => h.includes('kecamatan') || h.includes('kota')])
    const iTgl = idx([h => h.includes('tgl order') || h.includes('tanggal order')])
    const iHari = idx([h => h.includes('hari sejak')])
    const iProduk = idx([h => h.includes('produk')])
    const iNilai = idx([h => h.includes('nilai order')])
    const iKode = idx([h => h.includes('kode naskah')])
    const iAngle = idx([h => h.includes('angle')])
    const iP1 = idx([h => h.includes('pesan 1')])

    const parsedRows: ImportRow[] = []
    for (let i = headerIdx + 1; i < raw.length; i++) {
      const r = raw[i]
      const wa = iWa >= 0 ? cellStr(r[iWa]) : ''
      const nama = iNama >= 0 ? cellStr(r[iNama]) : ''
      if (!wa && !nama) continue

      const p1Text = iP1 >= 0 ? cellStr(r[iP1]) : ''
      const flag = p1Text.toLowerCase().includes('cek panggilan') || nama.toLowerCase().includes('cek panggilan')
        ? 'Cek panggilan'
        : undefined

      const row: ImportRow = {
        no: iNo >= 0 ? cellNum(r[iNo]) : parsedRows.length + 1,
        nama,
        no_wa: wa,
        kota: iKota >= 0 ? cellStr(r[iKota]) : '',
        tgl_order: iTgl >= 0 ? formatDateCell(r[iTgl]) : '',
        hari_sejak_order: iHari >= 0 ? cellNum(r[iHari]) : null,
        produk: iProduk >= 0 ? cellStr(r[iProduk]) : '',
        nilai_order: iNilai >= 0 ? cellNum(r[iNilai]) : null,
        kode_naskah: iKode >= 0 ? cellStr(r[iKode]) : '',
        angle: iAngle >= 0 ? cellStr(r[iAngle]) : '',
        cs_asal: iCsAsal >= 0 ? cellStr(r[iCsAsal]) : '',
        segmen_rfm: iSegmen >= 0 ? cellStr(r[iSegmen]) : '',
        ...(flag ? { flag } : {}),
      }
      parsedRows.push(row)
      if (!sampleRow) sampleRow = row
    }

    if (parsedRows.length > 0) {
      sheets.push({ tab_name: name, rows: parsedRows })
    }
  }

  const baseName = file.name
    .replace(/\.xlsx?$/i, '')
    .replace(/^\d{4}-\d{2}-\d{2}\s*/, '')
    .replace(/\s*-\s*To Do CS$/i, '')
    .trim()

  return {
    fileName: file.name,
    suggestedName: baseName ? `Follow Up ${baseName}` : 'Program To Do Baru',
    description,
    sop,
    steps: DEFAULT_PROGRAM_STEPS,
    scripts,
    sheets,
    ignoredTabs,
    sampleRow,
  }
}

export function previewProgramImport(payload: {
  brand: string
  source: string
  sheets: ImportSheet[]
}): Promise<ImportPreviewResponse> {
  return api.post<ImportPreviewResponse>('/lead/todo-programs/import/preview', payload)
}

export function createTodoProgram(payload: {
  brand: string
  name: string
  description: string
  sop: string
  source: string
  deadline: string | null
  include_duplicates: boolean
  include_order_problem: boolean
  include_shipping: boolean
  include_repeated: boolean
  include_overlap_cp: boolean
  steps: ProgramStepInput[]
  scripts: ProgramScriptInput[]
  statuses: ProgramStatusInput[]
  sheets: ImportSheet[]
}): Promise<CreateProgramResponse> {
  return api.post<CreateProgramResponse>('/lead/todo-programs', payload)
}

export interface LeadProgramListItem {
  id: number
  brand: string
  name: string
  description: string | null
  source: string | null
  starts_on: string
  deadline: string | null
  status: 'aktif' | 'selesai' | string
  closed_at: string | null
  created_at: string
  not_started: boolean
  cs_count: number
  total_customers: number
  contacted: number
  replied: number
  reordered: number
  open_escalations: number
}

export interface LeadProgramsListResponse {
  programs: LeadProgramListItem[]
  total: number
  page: number
  per_page: number
  last_page: number
  counts: {
    aktif: number
    selesai: number
    semua: number
  }
}

export function listLeadPrograms(params: {
  status?: 'aktif' | 'selesai' | 'semua'
  brand?: string
  q?: string
  page?: number
  per_page?: number
} = {}): Promise<LeadProgramsListResponse> {
  return api.get(`/lead/todo-programs${qs({
    status: params.status ?? 'aktif',
    brand: params.brand || undefined,
    q: params.q || undefined,
    page: params.page ?? 1,
    per_page: params.per_page ?? 20,
  })}`)
}

export interface ControlRoomCsRow {
  todo_id: number
  user_id: number | null
  cs_name: string
  total: number
  contacted: number
  replied: number
  replied_pct: number
  due_count: number
  overdue_count: number
  max_overdue_days: number
  reordered: number
  reorder_revenue: number | null
  initial_order_value: number
  last_active_at: string | null
  active_today: boolean
}

export interface ControlRoomPosition {
  key: string
  label: string
  count: number
  color: string
  filter: string
}

export interface ControlRoomEscalation {
  todo_customer_id: number
  todo_id: number
  sort_order: number | null
  cs_name: string
  customer_name: string | null
  body: string | null
  created_at: string
}

export interface ControlRoomScriptRow {
  code: string
  angle: string | null
  total: number
  contacted: number
  replied: number
  replied_pct: number
  reordered: number
}

export interface ControlRoomResponse {
  program: {
    id: number
    brand: string
    name: string
    description: string | null
    source: string | null
    starts_on: string
    deadline: string | null
    status: string
    attribution_days: number
    created_at: string
    cs_count: number
    steps: { step_no: number; label: string; offset_days: number }[]
  }
  summary: {
    total: number
    contacted: number
    replied: number
    replied_pct: number
    due_count: number
    overdue_count: number
    reordered: number
    reorder_revenue: number | null
    initial_order_value: number
  }
  by_cs: ControlRoomCsRow[]
  positions: ControlRoomPosition[]
  attention: {
    escalations: ControlRoomEscalation[]
    overdue_cs: ControlRoomCsRow[]
    inactive_today_cs: ControlRoomCsRow[]
    lagging_cs: { todo_id: number; cs_name: string; contacted: number; total: number; avg_others: number }[]
  }
  scripts: ControlRoomScriptRow[]
}

export interface LeadProgramCustomerRow {
  id: number
  todo_id: number
  customer_id: number
  cs_name: string
  sort_order: number | null
  customer_name: string | null
  customer_phone: string | null
  script_code: string | null
  flow_status: string
  next_step_no: number | null
  next_due_on: string | null
  is_due: boolean
  is_overdue: boolean
  customer_reply: string | null
  cs_note: string | null
  contacted_at: string | null
  context: {
    tgl_order?: string
    hari_sejak_order?: number
    produk?: string
    nilai_order?: number
    kota?: string
    flag?: string
  }
  latest_escalation: string | null
}

export interface LeadProgramCustomersResponse {
  rows: LeadProgramCustomerRow[]
  page: number
  per_page: number
  total: number
  last_page: number
}

export function getControlRoom(programId: number): Promise<ControlRoomResponse> {
  return api.get(`/lead/todo-programs/${programId}/control-room`)
}

export function getLeadProgramCustomers(
  programId: number,
  params: {
    todo_id?: number | null
    filter?: string
    script_code?: string
    q?: string
    page?: number
    per_page?: number
  },
): Promise<LeadProgramCustomersResponse> {
  return api.get(`/lead/todo-programs/${programId}/customers${qs({
    todo_id: params.todo_id ?? undefined,
    filter: params.filter && params.filter !== 'all' ? params.filter : undefined,
    script_code: params.script_code || undefined,
    q: params.q || undefined,
    page: params.page ?? 1,
    per_page: params.per_page ?? 50,
  })}`)
}

export function listLeadCsUsers(brand: string): Promise<{ users: CsUserOption[] }> {
  return api.get(`/lead/todo-programs/cs-users${qs({ brand })}`)
}

export function reassignProgramCustomers(
  programId: number,
  payload:
    | { mode: 'selected'; target_user_id: number; todo_customer_ids: number[] }
    | { mode: 'bottom_uncontacted'; target_user_id: number; source_todo_id: number; count: number },
): Promise<{ moved_count: number; target_cs: string }> {
  return api.post(`/lead/todo-programs/${programId}/reassign`, payload)
}

export function appendProgramBatch(
  programId: number,
  payload: {
    include_duplicates: boolean
    include_order_problem: boolean
    include_shipping: boolean
    include_repeated: boolean
    include_overlap_cp: boolean
    sheets: ImportSheet[]
  },
): Promise<{ id: number; added_customers: number }> {
  return api.post(`/lead/todo-programs/${programId}/batch`, payload)
}

export interface ProgramCustomerSearchRow {
  id: number
  customer_name: string | null
  customer_phone: string | null
  in_program: boolean
}

export function searchProgramCustomers(programId: number, q: string): Promise<{ customers: ProgramCustomerSearchRow[] }> {
  return api.get(`/lead/todo-programs/${programId}/customer-search${qs({ q })}`)
}

export interface AddCustomersFlags {
  include_duplicates?: boolean
  include_order_problem?: boolean
  include_shipping?: boolean
  include_repeated?: boolean
  include_overlap_cp?: boolean
}

export interface AddCustomersSkipped {
  cs: string
  customer_id: number | null
  nama: string | null
  no_wa: string | null
  status: string
  keterangan: string
}

export interface AddCustomersResponse {
  applied: boolean
  added: number
  todos_baru: number
  per_cs: { cs: string; user_id: number; todo_id: number | null; todo: string; ditambah: number; dilewati: number }[]
  skipped: AddCustomersSkipped[]
}

export function addProgramCustomers(
  programId: number,
  payload: AddCustomersFlags & {
    apply: boolean
    items: { customer_id?: number; customer_phone?: string; user_id: number }[]
  },
): Promise<AddCustomersResponse> {
  return api.post(`/lead/todo-programs/${programId}/customers/add`, payload)
}

export interface RemoveCustomersResponse {
  applied: boolean
  removed: { todo_customer_id: number }[]
  skipped: { todo_customer_id: number; status: string; keterangan: string }[]
}

export function removeProgramCustomers(
  programId: number,
  payload: { mode: 'remove'; todo_customer_ids: number[]; force_contacted?: boolean; apply?: boolean },
): Promise<RemoveCustomersResponse> {
  return api.post(`/lead/todo-programs/${programId}/customers/remove`, payload)
}

export function markProgramCustomersDead(
  programId: number,
  payload: { todo_customer_ids: number[]; note?: string },
): Promise<{ marked_dead: number }> {
  return api.post(`/lead/todo-programs/${programId}/customers/remove`, { mode: 'mark_dead', ...payload })
}

export interface MoveCustomersResponse {
  applied: boolean
  program_tujuan: { id: number; name: string }
  moved: { todo_customer_id: number }[]
  per_cs: { cs: string; user_id: number; todo_tujuan: number | 'baru'; dipindah: number }[]
  skipped: { todo_customer_id: number; status: string; keterangan: string }[]
  warnings: { todo_customer_id: number; alasan: string; keterangan: string }[]
  todo_sumber_kosong: number[]
  program_sumber_kosong: number[]
}

export function moveProgramCustomers(
  programId: number,
  payload: { todo_customer_ids: number[]; target_program_id: number; target_user_id?: number; close_empty_source?: boolean; apply: boolean },
): Promise<MoveCustomersResponse> {
  return api.post(`/lead/todo-programs/${programId}/customers/move`, payload)
}

export function getProgramScripts(programId: number): Promise<{ scripts: { id: number; code: string; angle: string | null; step_no: number; body: string }[] }> {
  return api.get(`/lead/todo-programs/${programId}/scripts`)
}

export function updateProgramScripts(
  programId: number,
  scripts: { code: string; angle: string | null; step_no: number; body: string }[],
): Promise<{ updated: number }> {
  return api.put(`/lead/todo-programs/${programId}/scripts`, { scripts })
}

export function closeTodoProgram(programId: number): Promise<{ id: number; status: string }> {
  return api.post(`/lead/todo-programs/${programId}/close`, {})
}

export function updateProgramAttribution(programId: number, attributionDays: number): Promise<{ id: number; attribution_days: number }> {
  return api.put(`/lead/todo-programs/${programId}/attribution`, { attribution_days: attributionDays })
}

export interface ProgramExportRow {
  cs_name: string
  no: number | null
  cs_asal: string
  segmen_rfm: string
  nama: string
  no_wa: string
  kota: string
  tgl_order: string
  hari_sejak_order: number | string
  produk: string
  nilai_order: number | string
  kode_naskah: string
  angle: string
  status: string
  tgl_chat: string
  respon_customer: string
  catatan_cs: string
}

export async function exportProgramXlsx(programId: number): Promise<number> {
  const res = await api.get<{ program_name: string; brand: string; rows: ProgramExportRow[] }>(
    `/lead/todo-programs/${programId}/export`,
  )
  const wb = XLSX.utils.book_new()
  const byCs = new Map<string, ProgramExportRow[]>()
  for (const r of res.rows) {
    const arr = byCs.get(r.cs_name) ?? []
    arr.push(r)
    byCs.set(r.cs_name, arr)
  }

  const headers = [
    'No', 'CS New (Asal)', 'Segmen RFM', 'Nama', 'No WA', 'Kecamatan/Kota',
    'Tgl Order', 'Hari Sejak Order', 'Produk Dibeli', 'Nilai Order',
    'Kode Naskah', 'Angle Obrolan', 'Status', 'Tgl Chat', 'Respon Customer', 'Catatan CS',
  ]

  const safeCell = (v: string | number | null | undefined): string | number => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'number') return v
    return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  }

  for (const [csName, list] of byCs.entries()) {
    const aoa: (string | number)[][] = [headers]
    for (const r of list) {
      aoa.push([
        safeCell(r.no), safeCell(r.cs_asal), safeCell(r.segmen_rfm), safeCell(r.nama),
        safeCell(r.no_wa), safeCell(r.kota), safeCell(r.tgl_order), safeCell(r.hari_sejak_order),
        safeCell(r.produk), safeCell(r.nilai_order), safeCell(r.kode_naskah), safeCell(r.angle),
        safeCell(r.status), safeCell(r.tgl_chat), safeCell(r.respon_customer), safeCell(r.catatan_cs),
      ])
    }
    const safeSheet = csName.replace(/[\\/*?:[\]]/g, '').slice(0, 31) || 'CS'
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), safeSheet)
  }

  const safeFile = `${res.program_name || 'program-todo'}.xlsx`.replace(/[\\/:*?"<>|]/g, '-')
  XLSX.writeFile(wb, safeFile)
  return res.rows.length
}
