// Corong Drop-off (khusus web): panggilan API dan export list blast.
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { api, qs } from '../web/api'
import { logBlastListExport, type BlastListCustomer } from './blastListEngine'
import { LABEL_TEXT } from './btyd/btydQueries'
import type { CorongData, Filter, SkuLists } from './corongDropOff'

const pad = (n: number) => String(n).padStart(2, '0')

/** null = tabel belum pernah dihitung untuk brand ini. */
export async function fetchCorong(f: Filter): Promise<CorongData | null> {
  const data = await api.get<CorongData | { computed_at: null }>(`/lead/corong-dropoff${qs({ brand: f.brand, from: f.from, to: f.to })}`)
  return data.computed_at === null ? null : data as CorongData
}

export function fetchCsSku(f: Filter, gate: number, cs: string): Promise<SkuLists> {
  return api.get<SkuLists>(`/lead/corong-dropoff/sku${qs({ brand: f.brand, from: f.from, to: f.to, gate, cs })}`)
}

/** Id customer drop, maksimal 100 rb (yang masuk tahap paling baru lebih dulu); `total` = semua drop. */
export function fetchDropCustomerIds(f: Filter, gate: number): Promise<{ ids: number[], total: number }> {
  return api.get<{ ids: number[], total: number }>(`/lead/corong-dropoff/drop-customers${qs({ brand: f.brand, from: f.from, to: f.to, gate })}`)
}

function formatDateID(d: Date): string {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
}

function daysSince(dateStr: string | null): number | null {
  if (!dateStr) return null
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000)
}

/**
 * File blast dengan kolom yang sama persis dengan export Blast List Builder (exportBlastList di
 * pages/BlastListBuilder.tsx). Disalin di sini karena file itu salinan desktop dan tidak diubah.
 */
export async function exportCorongBlast(customers: BlastListCustomer[], segmentName: string, csName: string, brand: string | null): Promise<string | null> {
  const today = formatDateID(new Date())
  const rows = customers.map(c => {
    const contact = daysSince(c.last_followup_at), order = daysSince(c.last_order_at)
    const status = c.last_everpro_status
    return {
      'Nama pembeli (wajib diisi)': c.customer_name ?? '',
      'No. Telp, contoh: 628123456789 (wajib diisi)': c.customer_phone ?? '',
      'Email': '',
      'Label 1': `${csName} - ${segmentName} ${today}`,
      'Label 2': c.brand === 'amura' ? 'Amura' : c.brand === 'reglow' ? 'Reglow' : '-',
      'Label 3': contact != null ? `${contact} hari lalu` : 'Belum pernah',
      'Label 4': order != null ? `${order} hari lalu` : '-',
      'Label 5': status ? status.charAt(0).toUpperCase() + status.slice(1) : '-',
    }
  })
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Blast List')
  const ref = customers.map((c, i) => ({
    Urutan: i + 1, Nama: c.customer_name ?? '', 'No. Telp': c.customer_phone ?? '',
    'Peluang beli lagi': c.btyd_label ? LABEL_TEXT[c.btyd_label] : '-',
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ref), 'Peluang Beli Lagi')

  const safe = (s: string, fallback: string) => s.trim().replace(/\s+/g, '_') || fallback
  const filename = `${safe(csName, 'CS')}_-_${safe(segmentName, 'Segmen')}_${today.replace(/\//g, '_')}.xlsx`
  const dest = await save({ defaultPath: filename, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return null
  await writeFile(dest, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })))
  await logBlastListExport(filename, customers.length, segmentName, brand)
  return filename
}
