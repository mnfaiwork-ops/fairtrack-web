import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import type { Sheet } from './cltvPresent'

// Library xlsx kehabisan memori di 300 rb baris (heap 4 GB); 100 rb baris masih selesai sekitar 30 detik.
export const EXPORT_MAX_ROWS = 100_000

/** Menolak export sebelum data ditarik; pesannya tampil di tombol export. */
export function assertExportSize(total: number): void {
  if (total > EXPORT_MAX_ROWS) {
    const fmt = (n: number) => n.toLocaleString('id-ID')
    throw new Error(`${fmt(total)} baris, batas ${fmt(EXPORT_MAX_ROWS)}. Persempit filter dulu.`)
  }
}

/** Today as DD_MM_YYYY, the date stamp the app's other export file names use. */
export function fileDateStamp(d = new Date()): string {
  return `${String(d.getDate()).padStart(2, '0')}_${String(d.getMonth() + 1).padStart(2, '0')}_${d.getFullYear()}`
}

/** Writes one workbook after the save dialog. False when the user cancels the dialog. */
export async function saveXlsx(defaultName: string, sheets: Sheet[]): Promise<boolean> {
  const wb = XLSX.utils.book_new()
  for (const s of sheets) {
    // Excel caps sheet names at 31 characters.
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s.rows), s.name.slice(0, 31))
  }
  const dest = await save({ defaultPath: defaultName, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return false
  await writeFile(dest, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })))
  return true
}
