import { getDB } from './db'

// everpro_blasts.created_at_wib is stored DD-MM-YYYY HH:MM:SS, not ISO — see the same fix in
// everproQueries.ts. This file's correlated subqueries compared it with plain SQLite datetime()
// (which expects ISO), silently matching nothing/wrong rows for the "blasted near this schedule
// date" lookup.
function wibNorm(col: string): string {
  return `datetime(substr(${col},7,4)||'-'||substr(${col},4,2)||'-'||substr(${col},1,2)||' '||substr(${col},12))`
}

export type ScheduleTable = 'onboarding' | 'follow_ups'
export type ScheduleStatus = 'belum' | 'sudah' | 'skip'

export interface ScheduleRow {
  id: number
  order_id: number
  customer_id: number | null
  customer_name: string | null
  customer_phone: string | null
  product_summary: string | null
  brand: string | null
  stage: number
  awb: string | null
  complete_date: string | null
  scheduled_date: string
  sisa_hari: number
  status: ScheduleStatus
  channel: string | null
  note: string | null
  cs_retention_name: string | null
  last_organic_contact: string | null
  everpro_broadcast_name: string | null
  everpro_created_at: string | null
}

export interface ScheduleFilters {
  stage?: 0 | 15 | 30
  statuses?: ScheduleStatus[]
  brand?: 'amura' | 'reglow'
  dateFrom?: string
  dateTo?: string
  cs?: string
}

function buildWhere(filters: ScheduleFilters): { clause: string, params: unknown[] } {
  const conditions: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.cs) {
    params.push(filters.cs)
    conditions.push(`COALESCE(o.cs_retention_name, (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=o.cs_new_name AND m.is_active=1))=$${params.length}`)
  }
  if (filters.stage !== undefined) {
    params.push(filters.stage)
    conditions.push(`t.stage = $${params.length}`)
  }
  if (filters.statuses && filters.statuses.length > 0) {
    const placeholders = filters.statuses.map(s => { params.push(s); return `$${params.length}` })
    conditions.push(`t.status IN (${placeholders.join(',')})`)
  }
  if (filters.brand) {
    params.push(filters.brand)
    conditions.push(`o.brand = $${params.length}`)
  }
  if (filters.dateFrom) {
    params.push(filters.dateFrom)
    conditions.push(`t.scheduled_date >= $${params.length}`)
  }
  if (filters.dateTo) {
    params.push(filters.dateTo)
    conditions.push(`t.scheduled_date <= $${params.length}`)
  }

  return { clause: conditions.join(' AND '), params }
}

export interface ScheduleListResult { rows: ScheduleRow[], total: number }
export const SCHEDULE_LIST_PAGE_SIZE = 50

// Paginated: onboarding/follow_ups can run into six figures of rows on a mature install (a real
// prod DB hit 188k onboarding / 93k follow_ups), and this was previously loaded unpaginated —
// reported live as Laporan freezing/never finishing on those two reports. Pagination is now the
// only mode (no "load everything" escape hatch) so it can't regress back into that freeze.
export async function getScheduleList(
  table: ScheduleTable, filters: ScheduleFilters = {}, page = 0, pageSize = SCHEDULE_LIST_PAGE_SIZE
): Promise<ScheduleListResult> {
  const d = getDB()
  const { clause, params } = buildWhere(filters)
  const lastOrganicCol = table === 'follow_ups' ? 't.last_organic_contact' : 'NULL'

  const [{ c: total }] = await d.select<{ c: number }[]>(
    `SELECT COUNT(*) as c FROM ${table} t JOIN orders o ON o.id = t.order_id LEFT JOIN customers c ON c.id = t.customer_id WHERE ${clause}`,
    params
  )

  const pageParams = [...params, pageSize, page * pageSize]
  // t.id breaks scheduled_date ties: Postgres does not keep tie order stable between LIMIT/OFFSET pages.
  const rows = await d.select<Omit<ScheduleRow, 'sisa_hari'>[]>(
    `SELECT
      t.id, t.order_id, t.customer_id, t.stage, t.scheduled_date, t.status, t.channel, t.note,
      ${lastOrganicCol} as last_organic_contact,
      o.awb, o.complete_date, o.product_summary, o.brand, o.cs_retention_name,
      c.customer_name, c.customer_phone,
      (SELECT eb.broadcast_name FROM everpro_blasts eb
        WHERE eb.to_number = c.customer_phone AND eb.blast_status IN ('success','delivered','read')
        AND ${wibNorm('eb.created_at_wib')} BETWEEN datetime(t.scheduled_date,'-3 days') AND datetime(t.scheduled_date,'+3 days')
        LIMIT 1) as everpro_broadcast_name,
      (SELECT eb.created_at_wib FROM everpro_blasts eb
        WHERE eb.to_number = c.customer_phone AND eb.blast_status IN ('success','delivered','read')
        AND ${wibNorm('eb.created_at_wib')} BETWEEN datetime(t.scheduled_date,'-3 days') AND datetime(t.scheduled_date,'+3 days')
        LIMIT 1) as everpro_created_at
    FROM ${table} t
    JOIN orders o ON o.id = t.order_id
    LEFT JOIN customers c ON c.id = t.customer_id
    WHERE ${clause}
    ORDER BY t.scheduled_date ASC, t.id ASC
    LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
    pageParams
  )

  const today = new Date().toISOString().slice(0, 10)
  const todayMs = new Date(today).getTime()
  return {
    total,
    rows: rows.map(r => ({
      ...r,
      sisa_hari: Math.round((new Date(r.scheduled_date).getTime() - todayMs) / 86400000),
    })),
  }
}

export async function getScheduleCounts(table: ScheduleTable, filters: ScheduleFilters = {}): Promise<{ all: number, day0: number, day15: number, day30: number }> {
  const d = getDB()
  const { clause, params } = buildWhere({ ...filters, stage: undefined })
  const rows = await d.select<{ stage: number, cnt: number }[]>(
    `SELECT t.stage, COUNT(*) as cnt FROM ${table} t
     JOIN orders o ON o.id = t.order_id
     LEFT JOIN customers c ON c.id = t.customer_id
     WHERE ${clause}
     GROUP BY t.stage`,
    params
  )
  const result = { all: 0, day0: 0, day15: 0, day30: 0 }
  for (const r of rows) {
    result.all += r.cnt
    if (r.stage === 0) result.day0 = r.cnt
    else if (r.stage === 15) result.day15 = r.cnt
    else if (r.stage === 30) result.day30 = r.cnt
  }
  return result
}

export async function markScheduleDone(table: ScheduleTable, id: number, channel: 'organic_wa' | 'everpro', note: string): Promise<void> {
  const d = getDB()
  await d.execute(
    `UPDATE ${table} SET status='sudah', channel=$1, note=$2, completed_at=datetime('now','localtime'), updated_at=datetime('now','localtime') WHERE id=$3`,
    [channel, note || null, id]
  )
  const [row] = await d.select<{ customer_id: number | null }[]>(`SELECT customer_id FROM ${table} WHERE id=$1`, [id])
  if (row?.customer_id) {
    await d.execute(
      `UPDATE customers SET last_followup_at=datetime('now','localtime'), last_followup_channel=$1 WHERE id=$2`,
      [channel, row.customer_id]
    )
  }
  if (table === 'follow_ups' && channel === 'organic_wa') {
    await d.execute(`UPDATE follow_ups SET last_organic_contact=datetime('now','localtime') WHERE id=$1`, [id])
  }
}

export async function markScheduleSkip(table: ScheduleTable, id: number, reason: string): Promise<void> {
  const d = getDB()
  await d.execute(
    `UPDATE ${table} SET status='skip', skip_reason=$1, updated_at=datetime('now','localtime') WHERE id=$2`,
    [reason, id]
  )
}

export async function bulkMarkScheduleDone(table: ScheduleTable, ids: number[], channel: 'organic_wa' | 'everpro', note: string): Promise<void> {
  for (const id of ids) await markScheduleDone(table, id, channel, note)
}

export async function bulkMarkScheduleSkip(table: ScheduleTable, ids: number[], reason: string): Promise<void> {
  for (const id of ids) await markScheduleSkip(table, id, reason)
}
