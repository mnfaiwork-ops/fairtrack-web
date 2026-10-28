import { getDB } from './db'

export type TrackerStatus =
  | 'closing' | 'konsultasi' | 'follow_up_resi' | 'janji_transfer'
  | 'tidak_respon' | 'komplain_retur' | 'lain_lain'

export interface TrackerEntry {
  id: number
  track_date: string
  customer_id: number | null
  customer_name: string
  customer_phone: string | null
  channel: 'organic_wa' | 'everpro'
  status: TrackerStatus
  note: string | null
  created_at: string
  rfm_segment: string | null
}

export interface NewTrackerEntry {
  customer_id: number | null
  customer_name: string
  customer_phone: string | null
  channel: 'organic_wa' | 'everpro'
  status: TrackerStatus
  note: string | null
}

export interface CustomerSuggestion {
  id: number
  customer_name: string
  customer_phone: string
  rfm_segment: string | null
}

// Desktop columns only, in desktop order: the web table adds user_id, which would otherwise
// leak into the Daily Tracker XLSX export. Queries below end with dt.id DESC, the order SQLite
// gives rows logged in the same second; Postgres leaves those ties unordered.
const TRACKER_COLS = 'dt.id, dt.track_date, dt.customer_id, dt.customer_name, dt.customer_phone, dt.channel, dt.status, dt.note, dt.cs_name, dt.created_at'

function todayStr(): string {
  return new Date().toISOString().slice(0, 10)
}

export async function getEntriesByDate(date: string): Promise<TrackerEntry[]> {
  const d = getDB()
  return d.select<TrackerEntry[]>(
    `SELECT ${TRACKER_COLS}, c.rfm_segment FROM daily_tracker dt
     LEFT JOIN customers c ON dt.customer_id = c.id
     WHERE dt.track_date = $1 ORDER BY dt.created_at DESC, dt.id DESC`,
    [date]
  )
}

export async function getTodayEntries(): Promise<TrackerEntry[]> {
  return getEntriesByDate(todayStr())
}

export async function getEntriesInRange(dateFrom?: string, dateTo?: string, cs?: string, brand?: 'amura' | 'reglow'): Promise<TrackerEntry[]> {
  const d = getDB()
  const conditions: string[] = []
  const params: unknown[] = []
  if (dateFrom) { params.push(dateFrom); conditions.push(`dt.track_date >= $${params.length}`) }
  if (dateTo) { params.push(dateTo); conditions.push(`dt.track_date <= $${params.length}`) }
  if (cs) { params.push(cs); conditions.push(`dt.cs_name = $${params.length}`) }
  if (brand) { params.push(brand); conditions.push(`c.brand = $${params.length}`) }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  return d.select<TrackerEntry[]>(
    `SELECT ${TRACKER_COLS}, c.rfm_segment FROM daily_tracker dt
     LEFT JOIN customers c ON dt.customer_id = c.id
     ${whereClause} ORDER BY dt.track_date DESC, dt.created_at DESC, dt.id DESC`,
    params
  )
}

export async function getSummaryByDate(date: string): Promise<Record<string, number>> {
  const d = getDB()
  const rows = await d.select<{ status: TrackerStatus, c: number }[]>(
    'SELECT status, COUNT(*) as c FROM daily_tracker WHERE track_date = $1 GROUP BY status',
    [date]
  )
  const summary: Record<string, number> = {}
  for (const r of rows) summary[r.status] = r.c
  return summary
}

export async function getTodaySummary(): Promise<Record<string, number>> {
  return getSummaryByDate(todayStr())
}

export async function addEntry(entry: NewTrackerEntry): Promise<void> {
  const d = getDB()
  const date = todayStr()
  await d.execute(
    `INSERT INTO daily_tracker (track_date, customer_id, customer_name, customer_phone, channel, status, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [date, entry.customer_id, entry.customer_name, entry.customer_phone, entry.channel, entry.status, entry.note]
  )
  if (entry.status === 'closing' && entry.customer_id) {
    await d.execute(
      `UPDATE customers SET last_closing_at=datetime('now','localtime') WHERE id=$1`,
      [entry.customer_id]
    )
  }
}

export async function updateEntry(id: number, fields: Partial<NewTrackerEntry>): Promise<void> {
  const d = getDB()
  const cols = Object.keys(fields)
  if (cols.length === 0) return
  const setClause = cols.map((c, i) => `${c}=$${i + 1}`).join(',')
  await d.execute(
    `UPDATE daily_tracker SET ${setClause} WHERE id=$${cols.length + 1}`,
    [...cols.map(c => (fields as Record<string, unknown>)[c]), id]
  )
}

export async function deleteEntry(id: number): Promise<void> {
  await getDB().execute('DELETE FROM daily_tracker WHERE id=$1', [id])
}

export async function searchCustomerForTracker(query: string): Promise<CustomerSuggestion[]> {
  const d = getDB()
  const q = `%${query.trim()}%`
  return d.select<CustomerSuggestion[]>(
    `SELECT id, customer_name, customer_phone, rfm_segment FROM customers
     WHERE customer_name LIKE $1 OR customer_phone LIKE $1
     ORDER BY customer_name LIMIT 10`,
    [q]
  )
}

export async function hasEntriesForDate(date: string): Promise<boolean> {
  const d = getDB()
  const [row] = await d.select<{ c: number }[]>('SELECT COUNT(*) as c FROM daily_tracker WHERE track_date=$1', [date])
  return (row?.c ?? 0) > 0
}
