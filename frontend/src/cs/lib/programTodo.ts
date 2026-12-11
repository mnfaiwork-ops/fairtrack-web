import { api, qs } from '../../web/api'

export type ActiveQueueTab = 'hari' | 'belum' | 'due' | 'replied' | 'waiting' | 'done'
export type QueueTab = ActiveQueueTab | 'semua' | `final:${string}`

export interface CsProgramStep {
  step_no: number
  label: string
  offset_days: number
}

export interface CsProgramStatus {
  key: string
  label: string
  sort: number
  is_terminal: boolean
}

export interface CsProgramSummary {
  id: number
  todo_id: number
  brand: string
  name: string
  description: string | null
  sop: string | null
  source: string | null
  starts_on: string
  deadline: string | null
  status: 'aktif' | 'selesai' | string
  closed_at: string | null
  created_at: string
  needs_today: number
  needs_unsent: number
  needs_due: number
  needs_replied: number
  not_started: boolean
  steps: CsProgramStep[]
  statuses: CsProgramStatus[]
  progress: {
    total: number
    contacted: number
    replied: number
    replied_any: number
    reordered: number
    due_today: number
  }
}

export interface CsHistoryProgramItem {
  id: number
  todo_id: number
  name: string
  brand: string
  description: string | null
  sop: string | null
  starts_on: string
  deadline: string | null
  status: 'selesai'
  closed_at: string | null
  total: number
  contacted: number
  replied: number
  reordered: number
  reorder_gmv: number
  reorder_customers: number
}

export interface CsHistoryResponse {
  programs: CsHistoryProgramItem[]
  page: number
  per_page: number
  total: number
  last_page: number
}

export interface CustomerContext {
  tgl_order?: string
  hari_sejak_order?: number
  produk?: string
  nilai_order?: number
  kota?: string
  cs_asal?: string
  segmen_rfm?: string
  flag?: string
}

export interface QueueRow {
  id: number
  todo_id: number
  customer_id: number
  sort_order: number | null
  customer_name: string | null
  customer_phone: string | null
  rfm_segment: string | null
  context: CustomerContext
  script_code: string | null
  flow_status: string
  next_step_no: number | null
  next_due_on: string | null
  customer_reply: string | null
  cs_note: string | null
  contacted_at: string | null
  is_due: boolean
  is_overdue: boolean
  last_step_label?: string | null
  last_sent_at?: string | null
  reorder_gmv?: number | null
}

export interface ClosedProgramMeta {
  id: number
  brand: string
  name: string
  description: string | null
  sop: string | null
  starts_on: string
  deadline: string | null
  status: 'selesai'
  closed_at: string | null
  statuses: CsProgramStatus[]
  reorder_gmv: number
}

export interface QueueResponse {
  program_status: 'aktif' | 'selesai' | string
  program?: ClosedProgramMeta | null
  rows: QueueRow[]
  page: number
  per_page: number
  total: number
  last_page: number
  counts: Record<string, number>
}

export interface CustomerStepDetail {
  step_no: number
  label: string
  offset_days: number
  script_code: string | null
  angle: string | null
  body: string
  sent_at: string | null
}

export interface CustomerEventItem {
  id: number
  step_no: number | null
  kind: string
  flow_status: string | null
  channel: string | null
  body: string | null
  created_by_name: string | null
  created_at: string
}

export interface CustomerDetailResponse {
  customer: QueueRow & {
    customer_address: string | null
    customer_district: string | null
    total_orders: number | null
  }
  steps: CustomerStepDetail[]
  events: CustomerEventItem[]
}

export function listCsPrograms(): Promise<{ programs: CsProgramSummary[]; history_total: number }> {
  return api.get('/todo-programs')
}

export interface ReorderPeriod {
  from: string
  to: string
  customers: number
  gmv: number
}

export interface CsHubInsights {
  today: string
  chatted_today: number
  reorder: { current: ReorderPeriod; previous: ReorderPeriod; previous_full: ReorderPeriod }
  reply_benchmark: { programs: number; avg_pct: number; min_pct: number; max_pct: number } | null
}

export function getCsHubInsights(): Promise<CsHubInsights> {
  return api.get('/todo-programs/insights')
}

export function listCsHistoryPrograms(params: { page?: number; per_page?: number; q?: string }): Promise<CsHistoryResponse> {
  return api.get(`/todo-programs/history${qs({
    page: params.page ?? 1,
    per_page: params.per_page ?? 20,
    q: params.q || undefined,
  })}`)
}

export function getProgramQueue(programId: number, params: { tab?: string; page: number; per_page?: number; q?: string }): Promise<QueueResponse> {
  return api.get(`/todo-programs/${programId}/queue${qs({
    tab: params.tab || undefined,
    page: params.page,
    per_page: params.per_page ?? 50,
    q: params.q || undefined,
  })}`)
}

export function getProgramCustomerDetail(programId: number, todoCustomerId: number): Promise<CustomerDetailResponse> {
  return api.get(`/todo-programs/${programId}/customers/${todoCustomerId}`)
}

export function markStepSent(programId: number, todoCustomerId: number, stepNo: number): Promise<{ id: number; flow_status: string; next_step_no: number | null; next_due_on: string | null; contacted_at: string }> {
  return api.post(`/todo-programs/${programId}/customers/${todoCustomerId}/sent`, { step_no: stepNo })
}

export function undoStepSent(programId: number, todoCustomerId: number, stepNo: number): Promise<{ id: number; flow_status: string; next_step_no: number | null; next_due_on: string | null; contacted_at: string | null }> {
  return api.post(`/todo-programs/${programId}/customers/${todoCustomerId}/undo-sent`, { step_no: stepNo })
}

export function saveCustomerOutcome(
  programId: number,
  todoCustomerId: number,
  payload: { flow_status?: string | null; customer_reply?: string | null; cs_note?: string | null },
): Promise<{ id: number; flow_status: string; next_step_no: number | null; next_due_on: string | null; is_terminal: boolean }> {
  return api.post(`/todo-programs/${programId}/customers/${todoCustomerId}/outcome`, payload)
}

export function escalateCustomer(programId: number, todoCustomerId: number, note: string): Promise<{ id: number; event_id: number }> {
  return api.post(`/todo-programs/${programId}/customers/${todoCustomerId}/escalate`, { note })
}

export function buildWaLink(phone: string | null | undefined, message: string): string {
  const digits = String(phone ?? '').replace(/\D/g, '')
  const intl = digits.startsWith('62') ? digits : digits.startsWith('0') ? '62' + digits.slice(1) : '62' + digits
  return `https://wa.me/${intl}?text=${encodeURIComponent(message)}`
}

export interface Step2GuardWarning {
  reason: 'p1_unsent' | 'p2_not_due' | 'already_replied'
  title: string
  body: string
}

function formatDateLabel(raw?: string | null): string | null {
  if (!raw) return null
  const d = raw.slice(0, 10)
  const parts = d.split('-')
  if (parts.length !== 3) return raw
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  const m = Number(parts[1])
  const datePart = `${Number(parts[2])} ${months[m - 1] ?? parts[1]} ${parts[0]}`
  const timePart = raw.length >= 16 ? raw.slice(11, 16) : ''
  return timePart ? `${datePart} ${timePart}` : datePart
}

/**
 * Peringatan khusus web sebelum CS menyalin / membuka WA / menandai Pesan 2 terkirim,
 * supaya Pesan 2 tidak tidak sengaja langsung dikirim saat Pesan 1 belum dikirim,
 * baru dikirim (belum jatuh tempo), atau customer sudah membalas.
 */
export function getStep2GuardWarning(params: {
  step1SentAt?: string | null
  step2SentAt?: string | null
  step2OffsetDays?: number | null
  flowStatus?: string | null
  isDue?: boolean
  nextDueOn?: string | null
}): Step2GuardWarning | null {
  if (params.step2SentAt) return null
  if (params.isDue) return null

  if (params.flowStatus === 'replied') {
    return {
      reason: 'already_replied',
      title: 'Customer sudah membalas Pesan 1',
      body: 'Status customer ini sudah Dibalas. Sebaiknya lanjutkan percakapan sesuai balasan customer di WhatsApp, bukan mengirim template Pesan 2 agar konteks pembicaraan tetap tepat.',
    }
  }

  if (!params.step1SentAt) {
    return {
      reason: 'p1_unsent',
      title: 'Pesan 1 belum terkirim',
      body: 'Pesan 1 belum ditandai terkirim untuk customer ini. Kirim Pesan 1 lebih dulu agar alur dan konteks pembicaraan tidak langsung melompat ke Pesan 2.',
    }
  }

  const sentLabel = formatDateLabel(params.step1SentAt)
  const dueLabel = formatDateLabel(params.nextDueOn)
  const scheduleHint = dueLabel
    ? `Jadwal follow-up Pesan 2 jatuh tempo pada ${dueLabel}.`
    : typeof params.step2OffsetDays === 'number' && params.step2OffsetDays > 0
      ? `Pesan 2 dijadwalkan H+${params.step2OffsetDays} setelah Pesan 1.`
      : 'Pesan 2 belum jatuh tempo.'

  return {
    reason: 'p2_not_due',
    title: 'Pesan 1 baru dikirim, belum waktunya Pesan 2',
    body: `${sentLabel ? `Pesan 1 baru dikirim (${sentLabel}). ` : ''}${scheduleHint} Tunggu balasan customer dulu sebelum follow-up dengan Pesan 2 agar konteks pembicaraannya tepat.`,
  }
}

// Posisi terakhir CS per program (sessionStorage, khusus web T15). Dipakai antrean dan hub ("Lanjut dari #N").
export interface SavedPosition {
  tab: string
  page: number
  selectedId: number | null
  rowNo?: number | null
}

function posKey(userId: number | string, programId: number): string {
  return `ftweb.todo.pos.${userId}.${programId}`
}

export function readSavedPosition(userId: number | string, programId: number): SavedPosition | null {
  try {
    const raw = sessionStorage.getItem(posKey(userId, programId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SavedPosition>
    if (typeof parsed.tab !== 'string' || typeof parsed.page !== 'number') return null
    return {
      tab: parsed.tab,
      page: Math.max(1, parsed.page),
      selectedId: typeof parsed.selectedId === 'number' ? parsed.selectedId : null,
      rowNo: typeof parsed.rowNo === 'number' ? parsed.rowNo : null,
    }
  } catch {
    return null
  }
}

export function writeSavedPosition(userId: number | string, programId: number, pos: SavedPosition): void {
  try {
    sessionStorage.setItem(posKey(userId, programId), JSON.stringify(pos))
  } catch {
    // Abaikan jika sessionStorage penuh/tidak tersedia
  }
}
