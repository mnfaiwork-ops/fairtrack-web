// Padanan todosQueries.ts FT CS: nama fungsi sama, data lewat /api/todos milik akun yang login.
import { api, qs } from '../../web/api'
import type { TrackerStatus } from './trackerQueries'

export type TodoStatus = 'belum' | 'dalam_proses' | 'selesai'
export type TodoPriority = 'rendah' | 'sedang' | 'tinggi'

export interface TodoRow {
  id: number
  title: string
  description: string | null
  source_segment: string | null
  deadline: string | null
  priority: TodoPriority
  status: TodoStatus
  brand: string | null
  created_at: string
  customer_count: number
}

export interface TodoFilters {
  status?: TodoStatus
  priority?: TodoPriority
  brand?: 'amura' | 'reglow'
  deadlineFrom?: string
  deadlineTo?: string
}

export const TODOS_PAGE_SIZE = 50

interface TodoPage { rows: TodoRow[], total: number }

function fetchTodos(filters: TodoFilters, page: number, pageSize: number): Promise<TodoPage> {
  return api.get<TodoPage>(`/todos${qs({
    status: filters.status, priority: filters.priority, brand: filters.brand,
    deadline_from: filters.deadlineFrom, deadline_to: filters.deadlineTo, page, page_size: pageSize,
  })}`)
}

// pageSize -1 = semua baris (dipakai export), sama seperti LIMIT -1 di SQLite desktop.
export async function getTodos(filters: TodoFilters = {}, page = 0, pageSize = TODOS_PAGE_SIZE): Promise<TodoRow[]> {
  return (await fetchTodos(filters, page, pageSize === -1 ? 5000 : pageSize)).rows
}

export async function countTodos(filters: TodoFilters = {}): Promise<number> {
  return (await fetchTodos(filters, 0, 1)).total
}

export interface TodoCustomer {
  id: number
  todo_id: number
  customer_id: number
  note: string | null
  status: TrackerStatus | null
  channel: 'organic_wa' | 'everpro' | null
  contacted_at: string | null
  customer_name: string | null
  customer_phone: string | null
  rfm_segment: string | null
  total_orders: number
  product_history: string | null
  global_last_followup_at: string | null
  global_last_followup_channel: string | null
}

export async function getCustomersInTodo(todoId: number): Promise<TodoCustomer[]> {
  return (await api.get<{ rows: TodoCustomer[] }>(`/todos/${todoId}/customers`)).rows
}

export interface NewTodo {
  title: string
  description: string | null
  deadline: string | null
  priority: TodoPriority
  brand: string | null
  sourceSegment: string | null
  importUid?: string | null
}

export async function createTodo(data: NewTodo, customerIds: number[]): Promise<number> {
  const { id } = await api.post<{ id: number }>('/todos', {
    title: data.title, description: data.description, deadline: data.deadline, priority: data.priority,
    brand: data.brand, source_segment: data.sourceSegment, customer_ids: customerIds,
  })
  return id
}

export async function updateTodoStatus(id: number, status: TodoStatus): Promise<void> {
  await api.put(`/todos/${id}/status`, { status })
}

export async function addCustomerContact(todoCustomerId: number, channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string, _customerId: number): Promise<void> {
  await api.post(`/todo-customers/${todoCustomerId}/contact`, { channel, status, note: note || null })
}
