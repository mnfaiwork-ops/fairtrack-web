// Cek Broadcast: the broadcast lists the team handed to Everpro or Kirimdev, kept per brand.
// Schema in db.ts (broadcast_lists / broadcast_list_members); file reading in broadcastFile.ts.
import { getDB } from './db'
import { api } from '../web/api'
import { normalizePhone } from './parser'
import type { BroadcastHit, ListMember, Window } from './broadcastFile'

export type BroadcastChannel = 'everpro' | 'kirimdev' | 'lainnya'
export type BroadcastSource = 'upload' | 'blast_builder'

export const CHANNEL_TEXT: Record<BroadcastChannel, string> = { everpro: 'Everpro', kirimdev: 'Kirimdev', lainnya: 'Lainnya' }

export interface NewBroadcastList {
  brand: 'amura' | 'reglow'
  name: string
  csName: string | null
  date: string
  channel: BroadcastChannel
  source: BroadcastSource
  filename: string | null
  members: ListMember[]
}

// tauri-plugin-sql binds $1..$n; 300 rows x 3 values stays far below SQLite's variable limit.
/**
 * Saves one list. A list with the same brand, name and date replaces the earlier one, so the same
 * file uploaded twice (or exported from Blast List Builder and uploaded again) counts once.
 * The plugin gives no transaction across calls, so a list that fails half way is removed again
 * rather than left with half its numbers.
 */
export async function saveBroadcastList(list: NewBroadcastList): Promise<{ id: number, replaced: boolean }> {
  // Web: satu transaksi di server, jadi daftar tidak bisa tersimpan setengah.
  return api.post<{ id: number, replaced: boolean }>('/lead/broadcast-lists', {
    brand: list.brand, name: list.name, cs_name: list.csName, date: list.date, channel: list.channel,
    source: list.source, filename: list.filename, members: list.members,
  })
}

export async function deleteBroadcastList(id: number): Promise<void> {
  await api.delete(`/lead/broadcast-lists/${id}`)
}

export interface BroadcastListRow {
  id: number
  name: string
  cs_name: string | null
  broadcast_date: string
  channel: BroadcastChannel | null
  source: BroadcastSource | null
  filename: string | null
  phone_count: number
  customer_count: number
  created_at: string
}

/** Every list of the brand, newest broadcast first, with how many of its numbers are known customers. */
export async function getBroadcastLists(brand: 'amura' | 'reglow'): Promise<BroadcastListRow[]> {
  return getDB().select<BroadcastListRow[]>(
    `SELECT l.id, l.name, l.cs_name, l.broadcast_date, l.channel, l.source, l.filename, l.phone_count, l.created_at,
       (SELECT COUNT(*) FROM broadcast_list_members m WHERE m.list_id = l.id
          AND EXISTS (SELECT 1 FROM customers c WHERE c.customer_phone = m.phone AND c.brand = l.brand)) AS customer_count
     FROM broadcast_lists l WHERE l.brand=$1
     ORDER BY l.broadcast_date DESC, l.id DESC`,
    [brand]
  )
}

/**
 * For each number, its latest list inside the window and how many lists held it there. Numbers with
 * no list in the window are absent from the map, which is what makes them "masih bisa dibroadcast".
 */
export async function getBroadcastHits(brand: 'amura' | 'reglow', phones: string[], win: Window): Promise<Map<string, BroadcastHit>> {
  const hits = new Map<string, BroadcastHit>()
  for (let i = 0; i < phones.length; i += 1000) {
    const chunk = phones.slice(i, i + 1000)
    const params: unknown[] = [brand, win.from, ...chunk]
    let toSql = ''
    if (win.to) { params.push(win.to); toSql = ` AND l.broadcast_date <= $${params.length}` }
    const inList = chunk.map((_, j) => `$${j + 3}`).join(',')
    const rows = await getDB().select<{ phone: string, broadcast_date: string, name: string, n: number }[]>(
      `SELECT phone, broadcast_date, name, n FROM (
         SELECT m.phone, l.broadcast_date, l.name,
           ROW_NUMBER() OVER (PARTITION BY m.phone ORDER BY l.broadcast_date DESC, l.id DESC) AS rn,
           COUNT(*) OVER (PARTITION BY m.phone) AS n
         FROM broadcast_list_members m JOIN broadcast_lists l ON l.id = m.list_id
         WHERE l.brand = $1 AND l.broadcast_date >= $2 AND m.phone IN (${inList})${toSql}
       ) WHERE rn = 1`,
      params
    )
    for (const r of rows) hits.set(r.phone, { date: r.broadcast_date, name: r.name, count: r.n })
  }
  return hits
}

export interface BroadcastSearchRow {
  phone: string
  member_name: string | null
  customer_name: string | null
  list_name: string
  broadcast_date: string
  channel: BroadcastChannel | null
}

/**
 * Broadcast history of the numbers or names matching the query, newest first. A query that is
 * mostly digits is read as a phone number (0812... and 62812... find the same rows); anything else
 * searches the name on the list and the customer's own name.
 */
export async function searchBroadcastHistory(brand: 'amura' | 'reglow', query: string, limit = 200): Promise<BroadcastSearchRow[]> {
  const q = query.trim()
  if (!q) return []
  const digits = q.replace(/\D/g, '')
  const byPhone = digits.length >= 6 && digits.length >= q.replace(/\s/g, '').length - 2
  // A subquery rather than a join: two customer rows sharing one number would list every broadcast twice.
  const customerName = `(SELECT c.customer_name FROM customers c WHERE c.customer_phone = m.phone AND c.brand = l.brand LIMIT 1)`
  const where = byPhone ? 'm.phone LIKE $2' : `(m.name LIKE $2 OR ${customerName} LIKE $2)`
  const term = byPhone ? `%${normalizePhone(digits)}%` : `%${q}%`
  return getDB().select<BroadcastSearchRow[]>(
    `SELECT m.phone, m.name AS member_name, ${customerName} AS customer_name, l.name AS list_name, l.broadcast_date, l.channel
     FROM broadcast_list_members m
     JOIN broadcast_lists l ON l.id = m.list_id
     WHERE l.brand = $1 AND ${where}
     ORDER BY l.broadcast_date DESC, m.phone
     LIMIT ${Math.max(1, Math.floor(limit))}`,
    [brand, term]
  )
}
