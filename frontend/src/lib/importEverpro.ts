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

// Export Everpro punya dua bentuk header: Inggris (broadcast, from, to, ...) dan Indonesia. File berheader
// Indonesia dulu masuk sebagai 12.031 baris kosong (batch 21 Sep 2026), karena hanya header Inggris yang dibaca.
const EVERPRO_HEADER_ALIAS: Record<string, string> = {
  'nama broadcast': 'broadcast',
  'nomor pengirim': 'from',
  'nomor penerima': 'to',
  'status broadcast': 'status',
  'keterangan': 'reason',
  'pesan dikirim pada': 'created_at_wib',
}
const EVERPRO_REQUIRED = ['to', 'created_at_wib']

/** Nama kolom baku per posisi. Melempar error kalau kolom wajib tidak ada, supaya file salah tidak masuk kosong. */
export function everproHeader(cols: string[]): string[] {
  const header = cols.map(c => {
    const name = c.replace(/^\uFEFF/, '').trim().toLowerCase()
    return EVERPRO_HEADER_ALIAS[name] ?? name
  })
  const missing = EVERPRO_REQUIRED.filter(k => !header.includes(k))
  if (missing.length) throw new Error(`Header CSV Everpro tidak dikenali (kolom ${missing.join(', ')} tidak ada). Header file: ${cols.join(', ')}`)
  return header
}

/** Export Everpro menulis nilai kosong sebagai teks NULL. */
export function everproCell(value: string | undefined): string | null {
  const v = (value ?? '').trim()
  return v === '' || v === 'NULL' ? null : v
}

export async function importEverproCsv(filePath: string, filename: string, onProgress?: (count: number) => void): Promise<EverproImportResult> {
  const lines = await readTextFileLines(filePath)
  let header: string[] | null = null
  let total = 0, matched = 0, unmatched = 0
  let batchId = 0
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
        // Header dicek sebelum batch dibuat: file yang salah tidak meninggalkan batch kosong.
        header = everproHeader(cols)
        batchId = (await api.post<{ id: number }>('/lead/everpro/batches', { filename })).id
        continue
      }
      const row: Record<string, string | null> = {}
      header.forEach((h, i) => { row[h] = everproCell(cols[i]) })
      buffer.push({
        broadcast: row['broadcast'] ?? null, from: row['from'] ?? null, to: row['to'] ?? null,
        status: row['status'] ?? null, reason: row['reason'] ?? null, created_at_wib: row['created_at_wib'] ?? null,
      })
      total++
      if (buffer.length >= EVERPRO_CHUNK) await flush()
    }
    await flush()
  } catch (e) {
    if (batchId) await api.post(`/lead/everpro/batches/${batchId}/finish`, { total, failed: true })
    throw e
  }
  if (!batchId) throw new Error('File CSV Everpro kosong')
  onProgress?.(total)
  await api.post(`/lead/everpro/batches/${batchId}/finish`, { total })
  return { total, matched, unmatched }
}

export async function deleteEverproBatch(batchId: number): Promise<void> {
  await api.delete(`/lead/everpro/batches/${batchId}`)
}
