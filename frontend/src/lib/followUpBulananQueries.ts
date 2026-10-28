import { getDB } from './db'

export type FollowUpBulananMode = 'berjalan' | 'sebelumnya'

export interface FollowUpBulananRow {
  customer_id: number
  customer_name: string | null
  customer_phone: string | null
  cs: string | null
  tipe: 'lama' | '1x_beli' | null
  tanggal_beli: string | null
  jenis_barang: string | null
  harga_terakhir: number | null
  closing_date: string | null
}

export interface FollowUpBulananResult {
  rows: FollowUpBulananRow[]
  total: number
}

export const FOLLOW_UP_BULANAN_PAGE_SIZE = 50

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

// month='2026-07', deltaMonths=-1 -> { start: '2026-06-01', end: '2026-07-01' } (end is exclusive)
function monthRange(month: string, deltaMonths: number): { start: string, end: string } {
  const [y, m] = month.split('-').map(Number)
  const startDate = new Date(y, m - 1 + deltaMonths, 1)
  const endDate = new Date(y, m + deltaMonths, 1)
  return {
    start: `${startDate.getFullYear()}-${pad2(startDate.getMonth() + 1)}-01`,
    end: `${endDate.getFullYear()}-${pad2(endDate.getMonth() + 1)}-01`,
  }
}

export async function getFollowUpBulanan(
  mode: FollowUpBulananMode, month: string,
  brand?: 'amura' | 'reglow', cs?: string, page = 0, pageSize = FOLLOW_UP_BULANAN_PAGE_SIZE,
): Promise<FollowUpBulananResult> {
  const d = getDB()

  if (mode === 'berjalan') {
    const base = monthRange(month, -1)
    const cur = monthRange(month, 0)
    const params: unknown[] = [base.start, base.end]
    let csClause = ''
    if (cs) {
      params.push(cs)
      csClause = `AND (COALESCE(o.cs_retention_name, (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=o.cs_new_name AND m.is_active=1))=$${params.length})`
    }
    let brandClause = ''
    let brandPlaceholder = ''
    if (brand) { params.push(brand); brandPlaceholder = `$${params.length}`; brandClause = `AND o.brand=${brandPlaceholder}` }
    params.push(cur.start)
    const curStartIdx = params.length
    params.push(cur.end)
    const curEndIdx = params.length

    // "Lama" must mean "bought this brand before" — without the brand scope, a customer who's
    // only ever bought the OTHER brand before now would wrongly show as a returning customer for
    // this brand's cohort (reported live: a customer's first-ever Reglow order, right after an
    // earlier Amura purchase, showed "Lama" instead of "1x Beli").
    const core = `SELECT c.id as customer_id, c.customer_name, c.customer_phone,
        COALESCE(o2.cs_new_name, o2.cs_retention_name, o2.cs_raw) as cs,
        CASE WHEN EXISTS (SELECT 1 FROM orders px WHERE px.customer_id=c.id AND px.order_at < $1 ${brand ? `AND px.brand=${brandPlaceholder}` : ''}) THEN 'lama' ELSE '1x_beli' END as tipe,
        bo.tanggal_beli, o2.product_summary as jenis_barang, o2.total as harga_terakhir,
        (SELECT MIN(cur.order_at) FROM orders cur WHERE cur.customer_id=c.id AND cur.order_at >= $${curStartIdx} AND cur.order_at < $${curEndIdx}) as closing_date
       FROM customers c
       JOIN (
         SELECT o.customer_id, MAX(o.order_at) as tanggal_beli
         FROM orders o
         WHERE o.order_at >= $1 AND o.order_at < $2 ${csClause} ${brandClause}
         GROUP BY o.customer_id
       ) bo ON bo.customer_id = c.id
       JOIN orders o2 ON o2.id = (
         SELECT x.id FROM orders x
         WHERE x.customer_id = c.id AND x.order_at = bo.tanggal_beli
         ORDER BY x.id DESC LIMIT 1
       )`

    const [{ c: total }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c FROM (${core})`, params)

    const pageParams = [...params, pageSize, page * pageSize]
    const rows = await d.select<FollowUpBulananRow[]>(
      `${core} ORDER BY bo.tanggal_beli DESC, c.id ASC LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
      pageParams
    )
    return { rows, total }
  }

  // mode === 'sebelumnya': customers whose most recent order (under this CS) falls exactly
  // in month-2 — being their *most recent* order already rules out anything in month-1/month.
  const target = monthRange(month, -2)
  const params: unknown[] = []
  const subConds: string[] = []
  if (cs) {
    params.push(cs)
    subConds.push(`(COALESCE(o.cs_retention_name, (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=o.cs_new_name AND m.is_active=1))=$${params.length})`)
  }
  if (brand) {
    params.push(brand)
    subConds.push(`o.brand=$${params.length}`)
  }
  const subWhere = subConds.length ? `WHERE ${subConds.join(' AND ')}` : ''
  params.push(target.start)
  const targetStartIdx = params.length
  params.push(target.end)
  const targetEndIdx = params.length

  const core = `SELECT c.id as customer_id, c.customer_name, c.customer_phone,
      COALESCE(o2.cs_new_name, o2.cs_retention_name, o2.cs_raw) as cs,
      NULL as tipe,
      lo.tanggal_beli, o2.product_summary as jenis_barang, o2.total as harga_terakhir,
      NULL as closing_date
     FROM customers c
     JOIN (
       SELECT o.customer_id, MAX(o.order_at) as tanggal_beli
       FROM orders o
       ${subWhere}
       GROUP BY o.customer_id
     ) lo ON lo.customer_id = c.id
     JOIN orders o2 ON o2.id = (
       SELECT x.id FROM orders x
       WHERE x.customer_id = c.id AND x.order_at = lo.tanggal_beli
       ORDER BY x.id DESC LIMIT 1
     )
     WHERE lo.tanggal_beli >= $${targetStartIdx} AND lo.tanggal_beli < $${targetEndIdx}`

  const [{ c: total }] = await d.select<{ c: number }[]>(`SELECT COUNT(*) as c FROM (${core})`, params)

  const pageParams = [...params, pageSize, page * pageSize]
  const rows = await d.select<FollowUpBulananRow[]>(
    `${core} ORDER BY lo.tanggal_beli DESC, c.id ASC LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
    pageParams
  )
  return { rows, total }
}
