import Papa from 'papaparse'
import { readTextFileLines } from '@tauri-apps/plugin-fs'
import { api } from '../web/api'

export interface EverproImportResult {
  total: number
  matched: number
  unmatched: number
}

// Web: file dibaca di browser dan dikirim per 1.000 baris; server mencocokkan customer dan menyimpan.
const EVERPRO_CHUNK = 1000

export async function importEverproCsv(filePath: string, filename: string, onProgress?: (count: number) => void): Promise<EverproImportResult> {
  const lines = await readTextFileLines(filePath)
  let header: string[] | null = null
  let total = 0, matched = 0, unmatched = 0
  const { id: batchId } = await api.post<{ id: number }>('/lead/everpro/batches', { filename })
  let buffer: Record<string, string | null>[] = []

  const flush = async () => {
    if (buffer.length === 0) return
    const res = await api.post<{ matched: number, unmatched: number }>(`/lead/everpro/batches/${batchId}/rows`, { rows: buffer })
    matched += res.matched
    unmatched += res.unmatched
    buffer = []
    onProgress?.(total)
  }

  try {
    for await (const line of lines) {
      if (!line.trim()) continue
      const cols = Papa.parse<string[]>(line).data[0]
      if (!cols) continue
      if (!header) {
        header = cols.map(c => c.trim().toLowerCase())
        continue
      }
      const row: Record<string, string> = {}
      header.forEach((h, i) => { row[h] = (cols[i] ?? '').trim() })
      buffer.push({
        broadcast: row['broadcast'] || null, from: row['from'] || null, to: row['to'] || null,
        status: row['status'] || null, reason: row['reason'] || null, created_at_wib: row['created_at_wib'] || null,
      })
      total++
      if (buffer.length >= EVERPRO_CHUNK) await flush()
    }
    await flush()
  } catch (e) {
    await api.post(`/lead/everpro/batches/${batchId}/finish`, { total, failed: true })
    throw e
  }
  onProgress?.(total)
  await api.post(`/lead/everpro/batches/${batchId}/finish`, { total })
  return { total, matched, unmatched }
}

export async function deleteEverproBatch(batchId: number): Promise<void> {
  await api.delete(`/lead/everpro/batches/${batchId}`)
}
