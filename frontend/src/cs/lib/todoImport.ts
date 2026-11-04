// Padanan todoImport.ts FT CS. Isi file diperiksa di sini, lalu diproses server (cari customer per HP,
// buat yang belum ada, buat To Do). Harga SKU, target CS, dan blast Kirimdev di file tidak dipakai:
// di web datanya sudah satu DB. Karena itu hasilnya tidak punya hitungan pricesApplied dan sejenisnya.
import { open } from '../../web/tauri/plugin-dialog'
import { readTextFile } from '../../web/tauri/plugin-fs'
import { api, ApiError } from '../../web/api'

export interface TodoImportCustomer {
  customer_name: string | null
  customer_phone: string | null
  customer_address: string | null
  customer_district: string | null
  brand: string | null
  rfm_segment: string | null
  total_orders: number
  total_spend: number
}

export interface TodoImportResult {
  todoId: number
  matchedCount: number
  unrecognizedFields: string[]
  pricesApplied?: number
  targetsApplied?: number
  kirimdevApplied?: number
}

export async function pickAndImportTodoFile(): Promise<TodoImportResult | null> {
  const selected = await open({ multiple: false, filters: [{ name: 'To Do CS', extensions: ['json'] }] })
  if (!selected || Array.isArray(selected)) return null

  let data: Record<string, unknown>
  try {
    data = JSON.parse(await readTextFile(selected))
  } catch {
    throw new Error('File To Do bukan JSON yang valid')
  }
  if (!data || typeof data !== 'object' || data.schema_version !== 1) {
    throw new Error('File To Do tidak didukung: schema_version tidak dikenali')
  }
  const customers = (Array.isArray(data.customers) ? data.customers : []) as TodoImportCustomer[]
  if (!customers.some(c => c.customer_phone)) {
    throw new Error('File To Do ini tidak membawa daftar pelanggan. Export ulang dari FairTrack Lead versi terbaru.')
  }
  try {
    const result = await api.post<{ todoId: number, matchedCount: number }>('/todos/import', {
      export_id: data.export_id, title: data.title, description: data.description ?? null, deadline: data.deadline,
      priority: data.priority, brand: data.brand, customers,
    })
    return { ...result, unrecognizedFields: [] }
  } catch (e) {
    throw e instanceof ApiError ? new Error(e.message) : e
  }
}
