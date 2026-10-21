// Cek Broadcast: the broadcast lists the team handed to Everpro or Kirimdev, kept per brand.
// Schema in db.ts (broadcast_lists / broadcast_list_members); file reading in broadcastFile.ts.
import { getDB } from './db'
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
const CHUNK = 300

/**
 * Saves one list. A list with the same brand, name and date replaces the earlier one, so the same
 * file uploaded twice (or exported from Blast List Builder and uploaded again) counts once.
 * The plugin gives no transaction across calls, so a list that fails half way is removed again
 * rather than left with half its numbers.
 */
export async function saveBroadcastList(list: NewBroadcastList): Promise<{ id: number, replaced: boolean }> {
  const d = getDB()
  const existing = await d.select<{ id: number }[]>(
    'SELECT id FROM broadcast_lists WHERE brand=$1 AND name=$2 AND broadcast_date=$3', [list.brand, list.name, list.date]
  )
  let id: number
  const replaced = existing.length > 0
  if (replaced) {
    id = existing[0].id
    await d.execute('DELETE FROM broadcast_list_members WHERE list_id=$1', [id])
    await d.execute(
      `UPDATE broadcast_lists SET cs_name=$1, channel=$2, source=$3, filename=$4, phone_count=$5, created_at=datetime('now','localtime') WHERE id=$6`,
      [list.csName, list.channel, list.source, list.filename, list.members.length, id]
    )
  } else {
    const res = await d.execute(
      `INSERT INTO broadcast_lists (brand, name, cs_name, broadcast_date, channel, source, filename, phone_count) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [list.brand, list.name, list.csName, list.date, list.channel, list.source, list.filename, list.members.length]
    )
    id = Number(res.lastInsertId)
    if (!Number.isFinite(id) || id <= 0) {
      const [row] = await d.select<{ id: number }[]>(
        'SELECT id FROM broadcast_lists WHERE brand=$1 AND name=$2 AND broadcast_date=$3', [list.brand, list.name, list.date]
      )
      if (!row) throw new Error('List tersimpan tanpa id. Coba simpan ulang.')
      id = row.id
    }
  }
  try {
    for (let i = 0; i < list.members.length; i += CHUNK) {
      const chunk = list.members.slice(i, i + CHUNK)
      const values = chunk.map((_, j) => `($${j * 3 + 1},$${j * 3 + 2},$${j * 3 + 3})`).join(',')
      await d.execute(
        `INSERT OR IGNORE INTO broadcast_list_members (list_id, phone, name) VALUES ${values}`,
        chunk.flatMap(m => [id, m.phone, m.name])
      )
    }
  } catch (e) {
    await deleteBroadcastList(id)
    throw e
  }
  return { id, replaced }
}

export async function deleteBroadcastList(id: number): Promise<void> {
  const d = getDB()
  await d.execute('DELETE FROM broadcast_list_members WHERE list_id=$1', [id])
  await d.execute('DELETE FROM broadcast_lists WHERE id=$1', [id])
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
