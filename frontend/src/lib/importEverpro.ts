import Papa from 'papaparse'
import { readTextFileLines } from '@tauri-apps/plugin-fs'
import { getDB } from './db'
import { normalizePhone } from './parser'

export interface EverproImportResult {
  total: number
  matched: number
  unmatched: number
}

export async function importEverproCsv(filePath: string, filename: string, onProgress?: (count: number) => void): Promise<EverproImportResult> {
  const d = getDB()
  const lines = await readTextFileLines(filePath)

  let header: string[] | null = null
  let total = 0, matched = 0, unmatched = 0

  const batch = await d.execute(`INSERT INTO import_batches (import_type, filename, total_rows, status) VALUES ('everpro',$1,0,'running')`, [filename])
  const batchId = batch.lastInsertId ?? null

  try {
    const customerRows = await d.select<{ id: number, customer_phone: string }[]>('SELECT id, customer_phone FROM customers WHERE customer_phone IS NOT NULL')
    const customerByPhone = new Map(customerRows.map(r => [normalizePhone(r.customer_phone), r.id]))

    for await (const line of lines) {
      if (!line.trim()) continue
      const parsed = Papa.parse<string[]>(line)
      const cols = parsed.data[0]
      if (!cols) continue

      if (!header) {
        header = cols.map(c => c.trim().toLowerCase())
        continue
      }

      const row: Record<string, string> = {}
      header.forEach((h, i) => { row[h] = (cols[i] ?? '').trim() })

      const toNumber = row['to'] || null
      const customerId = toNumber ? customerByPhone.get(normalizePhone(toNumber)) ?? null : null
      if (customerId) matched++; else unmatched++

      await d.execute(
        `INSERT INTO everpro_blasts (import_batch_id, broadcast_name, from_number, to_number, blast_status, reason, created_at_wib, customer_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [batchId, row['broadcast'] || null, row['from'] || null, toNumber, row['status'] || null, row['reason'] || null, row['created_at_wib'] || null, customerId]
      )
      total++
      if (total % 100 === 0) onProgress?.(total)
    }
  } catch (e) {
    await d.execute(`UPDATE import_batches SET status='failed' WHERE id=$1`, [batchId])
    throw e
  }

  onProgress?.(total)
  await d.execute("UPDATE import_batches SET total_rows=$1, success_rows=$2, status='success' WHERE id=$3", [total, total, batchId])
  return { total, matched, unmatched }
}

export async function deleteEverproBatch(batchId: number): Promise<void> {
  const d = getDB()
  await d.execute('DELETE FROM everpro_blasts WHERE import_batch_id=$1', [batchId])
  await d.execute('DELETE FROM import_batches WHERE id=$1', [batchId])
}
