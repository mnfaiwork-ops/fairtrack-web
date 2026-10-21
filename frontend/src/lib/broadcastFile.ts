// Cek Broadcast: reading a broadcast or to-be-broadcast file (.xlsx / .csv) and splitting it by
// broadcast history. No database here, so the whole file path is testable under plain Node; the
// queries live in broadcastQueries.ts.
//
// Two shapes reach this in practice (samples 2026-10-12, Documents/App/Improvement FT):
//   - the Blast List Builder / Everpro upload sheet: "Nama pembeli (wajib diisi)", "No. Telp,
//     contoh: 628123456789 (wajib diisi)", Label 1 = "<CS> - <segmen> DD/MM/YYYY", phones as numbers;
//   - a Google Sheets CSV for Kirimdev: phone_number,name, file name "<CS> - <segmen> DD_MM_YYYY - Sheet1.csv".

import * as XLSX from 'xlsx'
import { normalizePhone } from './parser'

export interface Sheet {
  headers: string[]
  rows: string[][]
}

// A number cell from Excel arrives as 6281220082050 (or 6281220082050.0 from some exporters).
// String() of a large integer can switch to exponent form, so integers go through toFixed(0).
function cellText(v: unknown): string {
  if (v == null) return ''
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v)
  return String(v).trim()
}

/**
 * The first sheet as text. CSV is read with raw: true so a phone like 6287871107070 stays the
 * exact digits instead of being parsed into a number first. Trailing empty columns (the Everpro
 * template carries 26) and empty rows are dropped.
 */
export function readSheet(data: Uint8Array | string, kind: 'xlsx' | 'csv'): Sheet {
  const wb = kind === 'csv'
    ? XLSX.read(typeof data === 'string' ? data : new TextDecoder().decode(data), { type: 'string', raw: true })
    : XLSX.read(data, { type: typeof data === 'string' ? 'string' : 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  if (!ws) return { headers: [], rows: [] }
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '' })
  const lines = aoa.map(r => r.map(cellText)).filter(r => r.some(c => c !== ''))
  if (lines.length === 0) return { headers: [], rows: [] }
  // A loop, not Math.max(...rows): spreading 200k rows into one call overflows the stack.
  let width = 0
  for (const r of lines) {
    let w = r.length
    while (w > width && r[w - 1] === '') w--
    if (w > width) width = w
  }
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '')
  const [first, ...rest] = lines.map(pad)
  // A file with no header row starts straight on a phone number. The cell has to be the number
  // alone: the Everpro header "No. Telp, contoh: 628123456789 (wajib diisi)" holds one too.
  if (first.some(c => /^[\d\s+().-]+$/.test(c) && isValidPhone(normalizePhone(c)))) {
    return { headers: first.map((_, i) => `Kolom ${i + 1}`), rows: [first, ...rest] }
  }
  return { headers: first.map((h, i) => h || `Kolom ${i + 1}`), rows: rest }
}

/** An Indonesian mobile number after normalizePhone: 62, then 8 to 13 digits. */
export function isValidPhone(phone: string): boolean {
  return /^62\d{8,13}$/.test(phone)
}

const PHONE_HEADER = /telp|telepon|phone|hp|whatsapp|\bwa\b|nomor|no\.?\s*hp|msisdn|number|kontak/i
const NAME_HEADER = /nama|name/i
const NAME_HEADER_LOOSE = /pembeli|customer|pelanggan/i

/**
 * The column holding the numbers. Header words decide between columns that both hold phones; a
 * column with no matching header still wins if most of its cells are valid numbers. -1 when no
 * column has a valid number in at least half its rows.
 */
export function detectPhoneColumn(sheet: Sheet): number {
  let best = -1, bestScore = 0
  sheet.headers.forEach((h, i) => {
    const filled = sheet.rows.filter(r => r[i] !== '')
    if (filled.length === 0) return
    const valid = filled.filter(r => isValidPhone(normalizePhone(r[i]))).length / filled.length
    if (valid < 0.5) return
    const score = valid + (PHONE_HEADER.test(h) ? 1 : 0)
    if (score > bestScore) { best = i; bestScore = score }
  })
  return best
}

/** "Nama"/"name" first, so a "customer_id" column never wins over "Nama pembeli". */
export function detectNameColumn(sheet: Sheet, phoneCol: number): number {
  const strong = sheet.headers.findIndex((h, i) => i !== phoneCol && NAME_HEADER.test(h))
  return strong >= 0 ? strong : sheet.headers.findIndex((h, i) => i !== phoneCol && NAME_HEADER_LOOSE.test(h) && !/\bid\b|_id/i.test(h))
}

/** "12/10/2026", "12_10_2026", "12-10-2026" or "2026-10-12" anywhere in the text, as YYYY-MM-DD. */
export function parseDateFromText(text: string): string | null {
  const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
  const dmy = text.match(/(\d{1,2})[/_.-](\d{1,2})[/_.-](\d{4})/)
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : []
  if (!y) return null
  const date = new Date(Number(y), Number(m) - 1, Number(d))
  if (date.getFullYear() !== Number(y) || date.getMonth() !== Number(m) - 1 || date.getDate() !== Number(d)) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export interface ListMeta {
  name: string
  csName: string | null
  date: string | null
}

/**
 * The list's name, CS and date. Label 1 is what Everpro groups a broadcast by, so its most common
 * value wins; otherwise the file name without its extension and Google Sheets' " - Sheet1" tail.
 * The CS is the part before the first " - ", which is how both exports name a list.
 */
export function guessListMeta(sheet: Sheet, filename: string): ListMeta {
  const labelCol = sheet.headers.findIndex(h => /^label\s*1$/i.test(h.trim()))
  let name = ''
  if (labelCol >= 0) {
    const counts = new Map<string, number>()
    for (const r of sheet.rows) if (r[labelCol]) counts.set(r[labelCol], (counts.get(r[labelCol]) ?? 0) + 1)
    name = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  }
  if (!name) {
    name = filename.replace(/\.(xlsx|xls|csv)$/i, '').replace(/\s+-\s+Sheet\d*$/i, '')
    // Blast List Builder file names swap spaces for underscores: Dwi_-_Loyal_Customer_12_10_2026.
    if (!name.includes(' ') && name.includes('_-_')) name = name.replace(/_-_/g, ' - ').replace(/(?<=\D)_|_(?=\D)/g, ' ')
  }
  // One spelling for the date inside the name: the Everpro sheet writes 12/10/2026, the Kirimdev CSV
  // of the same list 12_10_2026. Without this the two uploads are two lists and every number counts twice.
  name = name.trim().replace(/(\d{1,2})[_.-](\d{1,2})[_.-](\d{4})/, '$1/$2/$3')
  const dash = name.indexOf(' - ')
  return {
    name,
    csName: dash > 0 ? name.slice(0, dash).trim() : null,
    date: parseDateFromText(name) ?? parseDateFromText(filename),
  }
}

export interface ListMember {
  phone: string
  name: string | null
}

export interface MemberScan {
  members: ListMember[]
  invalid: number
  duplicates: number
}

/** The unique valid numbers of a list, each with the first name the file gave it. */
export function scanMembers(sheet: Sheet, phoneCol: number, nameCol: number): MemberScan {
  const seen = new Map<string, ListMember>()
  let invalid = 0, duplicates = 0
  for (const r of sheet.rows) {
    const phone = normalizePhone(r[phoneCol] ?? '')
    if (!isValidPhone(phone)) { invalid++; continue }
    if (seen.has(phone)) { duplicates++; continue }
    seen.set(phone, { phone, name: nameCol >= 0 ? r[nameCol] || null : null })
  }
  return { members: [...seen.values()], invalid, duplicates }
}

// ── Split ───────────────────────────────────────────────────────────────────────────────────────

/** The latest broadcast of one number inside the chosen window, and how many lists held it there. */
export interface BroadcastHit {
  date: string
  name: string
  count: number
}

export interface SplitRow {
  cells: string[]
  phone: string
}

export interface SplitResult {
  bisa: SplitRow[]
  sudah: (SplitRow & { hit: BroadcastHit })[]
  invalid: SplitRow[]
  duplicates: number
}

/**
 * Splits the file's rows by whether the number was broadcast in the window. A number that appears
 * twice in the file keeps its first row only, so the "bisa" file never sends the same number two
 * messages. The phone cell is rewritten to its normalized 62... form, which Everpro and Kirimdev
 * both accept, so a number typed as 0812... in the file still goes out.
 */
export function splitByHistory(sheet: Sheet, phoneCol: number, hits: Map<string, BroadcastHit>): SplitResult {
  const out: SplitResult = { bisa: [], sudah: [], invalid: [], duplicates: 0 }
  const seen = new Set<string>()
  for (const r of sheet.rows) {
    const phone = normalizePhone(r[phoneCol] ?? '')
    if (!isValidPhone(phone)) { out.invalid.push({ cells: r, phone }); continue }
    if (seen.has(phone)) { out.duplicates++; continue }
    seen.add(phone)
    const cells = r.slice()
    cells[phoneCol] = phone
    const hit = hits.get(phone)
    if (hit) out.sudah.push({ cells, phone, hit })
    else out.bisa.push({ cells, phone })
  }
  return out
}

export interface Window {
  from: string
  to: string | null
}

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * "Dalam X hari terakhir" counts from X days before today, the same bound the Segmentasi field
 * compiles to (date('now','localtime','-X days')), so the page and the filter agree on a number.
 */
export function windowFromDays(days: number, today = new Date()): Window {
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days)
  return { from: isoDate(from), to: null }
}

export function todayIso(today = new Date()): string {
  return isoDate(today)
}

export const SUDAH_EXTRA_HEADERS = ['Broadcast terakhir', 'Nama broadcast terakhir', 'Jumlah broadcast di periode']

/** Rows for the "masih bisa dibroadcast" file: the original columns, nothing added. */
export function bisaTable(sheet: Sheet, split: SplitResult): string[][] {
  return [sheet.headers, ...split.bisa.map(r => r.cells)]
}

/** Rows for the "sudah dibroadcast" file: the original columns plus when and which list. */
export function sudahTable(sheet: Sheet, split: SplitResult): (string | number)[][] {
  return [
    [...sheet.headers, ...SUDAH_EXTRA_HEADERS],
    ...split.sudah.map(r => [...r.cells, r.hit.date, r.hit.name, r.hit.count]),
  ]
}

/** The file bytes for one table. CSV keeps every cell as text, so phone numbers keep their digits. */
export function tableBytes(table: (string | number)[][], format: 'xlsx' | 'csv', sheetName = 'Sheet1'): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(table)
  if (format === 'csv') return new TextEncoder().encode(XLSX.utils.sheet_to_csv(ws))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31))
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))
}
