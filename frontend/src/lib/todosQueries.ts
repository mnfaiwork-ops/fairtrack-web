import { getDB } from './db'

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

export async function getTodos(filters: TodoFilters = {}): Promise<TodoRow[]> {
  const d = getDB()
  const conditions: string[] = []
  const params: unknown[] = []
  if (filters.status) { params.push(filters.status); conditions.push(`t.status = $${params.length}`) }
  if (filters.priority) { params.push(filters.priority); conditions.push(`t.priority = $${params.length}`) }
  if (filters.brand) { params.push(filters.brand); conditions.push(`t.brand = $${params.length}`) }
  if (filters.deadlineFrom) { params.push(filters.deadlineFrom); conditions.push(`t.deadline >= $${params.length}`) }
  if (filters.deadlineTo) { params.push(filters.deadlineTo); conditions.push(`t.deadline <= $${params.length}`) }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  return d.select<TodoRow[]>(
    `SELECT t.id, t.title, t.description, t.source_segment, t.deadline, t.priority, t.status, t.brand, t.created_at,
      (SELECT COUNT(*) FROM todo_customers WHERE todo_id = t.id) as customer_count
     FROM todos t ${whereClause}
     ORDER BY t.deadline IS NULL, t.deadline ASC, t.created_at DESC, t.id ASC`,
    params
  )
}

export interface TodoCustomer {
  id: number
  todo_id: number
  customer_id: number
  note: string | null
  contacted_at: string | null
  customer_name: string | null
  customer_phone: string | null
  rfm_segment: string | null
}

export async function getCustomersInTodo(todoId: number): Promise<TodoCustomer[]> {
  const d = getDB()
  return d.select<TodoCustomer[]>(
    `SELECT tc.id, tc.todo_id, tc.customer_id, tc.note, tc.contacted_at,
      c.customer_name, c.customer_phone, c.rfm_segment
     FROM todo_customers tc JOIN customers c ON c.id = tc.customer_id
     WHERE tc.todo_id = $1 ORDER BY c.customer_name`,
    [todoId]
  )
}

export interface NewTodo {
  title: string
  description: string | null
  deadline: string | null
  priority: TodoPriority
  brand: string | null
  sourceSegment: string | null
}

export async function createTodo(data: NewTodo, customerIds: number[]): Promise<number> {
  const d = getDB()
  const inserted = await d.execute(
    `INSERT INTO todos (title, description, source_segment, deadline, priority, brand) VALUES ($1,$2,$3,$4,$5,$6)`,
    [data.title, data.description, data.sourceSegment, data.deadline, data.priority, data.brand]
  )
  const todoId = inserted.lastInsertId ?? 0
  for (const customerId of customerIds) {
    await d.execute('INSERT INTO todo_customers (todo_id, customer_id) VALUES ($1,$2)', [todoId, customerId])
  }
  return todoId
}

export async function updateTodoStatus(id: number, status: TodoStatus): Promise<void> {
  await getDB().execute(`UPDATE todos SET status=$1, updated_at=datetime('now','localtime') WHERE id=$2`, [status, id])
}

export async function addCustomerContact(todoCustomerId: number, note: string): Promise<void> {
  await getDB().execute(
    `UPDATE todo_customers SET note=$1, contacted_at=datetime('now','localtime') WHERE id=$2`,
    [note, todoCustomerId]
  )
}
