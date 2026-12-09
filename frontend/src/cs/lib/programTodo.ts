import { api, qs } from '../../web/api'

export type QueueTab = 'hari' | 'belum' | 'due' | 'replied' | 'waiting' | 'done'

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
  status: string
  created_at: string
  steps: CsProgramStep[]
  statuses: CsProgramStatus[]
  progress: {
    total: number
    contacted: number
    replied: number
    reordered: number
    due_today: number
  }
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
}

export interface QueueCounts {
  hari: number
  belum: number
  due: number
  replied: number
  waiting: number
  done: number
  total: number
  contacted: number
  reordered: number
}

export interface QueueResponse {
  rows: QueueRow[]
  page: number
  per_page: number
  total: number
  last_page: number
  counts: QueueCounts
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

export function listCsPrograms(): Promise<{ programs: CsProgramSummary[] }> {
  return api.get('/todo-programs')
}

export function getProgramQueue(programId: number, params: { tab: QueueTab; page: number; per_page?: number }): Promise<QueueResponse> {
  return api.get(`/todo-programs/${programId}/queue${qs({ tab: params.tab, page: params.page, per_page: params.per_page ?? 50 })}`)
}

export function getProgramCustomerDetail(programId: number, todoCustomerId: number): Promise<CustomerDetailResponse> {
  return api.get(`/todo-programs/${programId}/customers/${todoCustomerId}`)
}

export function markStepSent(programId: number, todoCustomerId: number, stepNo: number): Promise<{ id: number; flow_status: string; next_step_no: number | null; next_due_on: string | null; contacted_at: string }> {
  return api.post(`/todo-programs/${programId}/customers/${todoCustomerId}/sent`, { step_no: stepNo })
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
