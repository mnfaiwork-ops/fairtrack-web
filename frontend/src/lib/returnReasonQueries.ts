import { getDB } from './db'
import type { Brand } from './brandStore'

/**
 * Return reasons, bucketed, per month, for one CS — the "why are we getting returns, and is it
 * getting better or worse than last month" view behind Monitor CS's return panel.
 *
 * `reason_return` is free text copied straight from the courier: 40+ distinct strings today,
 * mixing English J&T codes, Indonesian J&T codes and one-off manual notes, with the same real
 * cause spelled three different ways. Charting it raw produces a long tail nobody can act on, so
 * every string is matched into one of the buckets below.
 */

/**
 * The three stages one parcel moves through, in order. `problem` was excluded here until
 * 2026-09-14 — deliberately at the time, because its reason column was always blank: the stage is
 * raised before the courier states a cause, and upsertReturnAlert never went back to fill it in.
 * With that fixed (see importWarehouse.ts and migrateReturnAlertReasons in db.ts) the stage
 * carries real reasons and belongs in the breakdown, where it is also the earliest point a cause
 * can still be acted on.
 *
 * Rows whose reason has genuinely not arrived yet still land in the `kosong` bucket, which is the
 * honest answer rather than a missing row.
 */
export type ReturnCategory = 'problem' | 'return_process' | 'returned'

export interface ReasonBucket {
  key: string
  label: string
  /** Matched case-insensitively against the raw reason, first bucket in this list wins. */
  patterns: string[]
}

/**
 * Order matters — a reason is assigned to the FIRST bucket whose pattern it contains, so the
 * more specific cause has to come before the more general one. "Menolak pembayaran DFOD / COD"
 * is a COD refusal, not a generic refusal, so `cod` sits above `tolak`.
 *
 * Patterns are substrings, not whole strings: couriers keep adding new phrasings of causes they
 * already report (J&T alone prefixes half of them with "Paket disimpan di gudang J&T - "), and a
 * substring rule absorbs those without a code change. Anything genuinely new still lands in
 * `lainnya` rather than being silently dropped.
 */
export const REASON_BUCKETS: ReasonBucket[] = [
  {
    key: 'cod', label: 'Tolak bayar COD',
    patterns: ['REFUSE TO PAY COD', 'REFUSED TO RECEIVE COD', 'MENOLAK PEMBAYARAN DFOD', 'UANG PEMBAYARAN COD TIDAK SIAP', 'UANG KURANG'],
  },
  {
    key: 'tolak', label: 'Menolak paket',
    patterns: ['MENOLAK TANPA ALASAN', 'MENOLAK MENERIMA PAKET', 'MENOLAK PAKET', 'TIDAK MERASA MEMESAN'],
  },
  {
    key: 'alamat', label: 'Alamat salah / tidak lengkap',
    patterns: ['INCOMPLETE CONSIGNEE ADDRESS', 'ALAMAT / TELEPON TIDAK LENGKAP', 'CONSIGNEE UNKNOWN', 'NOT INHABITED', 'CONSIGNEE MOVED', 'TLC SALAH', 'SALAH DIKIRIMKAN', 'SALAH PENYORTIRAN'],
  },
  {
    key: 'kontak', label: 'Tidak bisa dihubungi',
    patterns: ['TELEPON TIDAK DIANGKAT', 'NOMOR TELEPON SALAH', 'TIDAK DAPAT DIHUBUNGI', 'TIDAK DIKENAL'],
  },
  {
    key: 'absen', label: 'Penerima tidak ada',
    patterns: ['NOBODY AT HOME', 'TIDAK DITEMPAT', 'TIDAK DI LOKASI', 'CLOSED/NOT AVAILABLE'],
  },
  {
    key: 'gudang', label: 'Tertahan di gudang kurir',
    patterns: ['MENUNGGU KONFIRMASI', 'AMBIL SENDIRI', 'PICKED UP BY CONSIGNEE', 'RESCHEDULE', 'SESUAI DENGAN KESEPAKATAN'],
  },
  {
    key: 'kurir', label: 'Kendala kurir / force majeure',
    // 'SHIPMENT%PROBLEM' rather than a literal space: the courier sends both 'SHIPMENT PROBLEM'
    // and 'SHIPMENT  PROBLEM' (two spaces) for the same cause.
    patterns: ['CUACA BURUK', 'BENCANA ALAM', 'FORCE MAJEURE', 'BARANG DILARANG KIRIM', 'DIBATALKAN OLEH CUSTOMER', 'SHIPMENT%PROBLEM', 'DELIVERY PROBLEM', 'MASALAH TEKNIS'],
  },
  { key: 'system', label: 'By System', patterns: ['BY SYSTEM'] },
]

export const NO_REASON_KEY = 'kosong'
export const NO_REASON_LABEL = 'Tanpa alasan'
export const OTHER_REASON_KEY = 'lainnya'
export const OTHER_REASON_LABEL = 'Lainnya'

/** Every bucket key in display order, including the two synthetic ones. */
export const REASON_KEYS: string[] = [...REASON_BUCKETS.map(b => b.key), NO_REASON_KEY, OTHER_REASON_KEY]

export const REASON_LABELS: Record<string, string> = {
  ...Object.fromEntries(REASON_BUCKETS.map(b => [b.key, b.label])),
  [NO_REASON_KEY]: NO_REASON_LABEL,
  [OTHER_REASON_KEY]: OTHER_REASON_LABEL,
}

/**
 * The bucketing CASE, built from REASON_BUCKETS so the SQL and the UI's labels/ordering can
 * never drift apart.
 *
 * UPPER() on both sides rather than SQLite's default LIKE case-folding: that folding is
 * ASCII-only *and* only applies to LIKE, so an explicit fold keeps this readable and makes the
 * patterns above safe to write in whatever case reads best.
 */
function reasonBucketSql(alias = 'ra'): string {
  const r = `UPPER(TRIM(COALESCE(${alias}.reason_return, '')))`
  const arms = REASON_BUCKETS.map(b => {
    const test = b.patterns.map(p => `${r} LIKE '%${p.replace(/'/g, "''")}%'`).join(' OR ')
    return `WHEN ${test} THEN '${b.key}'`
  })
  return `CASE WHEN ${r} = '' THEN '${NO_REASON_KEY}' ${arms.join(' ')} ELSE '${OTHER_REASON_KEY}' END`
}

/**
 * "Whose book is this return in" — the ownership form from orderScopeSql.ts's doc comment, i.e.
 * the order's own retention CS first, then the CS-New → CS-Retention mapping. Deliberately NOT
 * the revenue form (`cs_retention_name IS NOT NULL`): a first-purchase order carries no
 * retention CS at all, and the CS paired to that CS-New is exactly who has to work the return.
 *
 * ORDER BY id DESC LIMIT 1 for the same reason as conversionFunnelQueries.ts — the table has no
 * unique constraint and older databases can hold more than one active row per CS-New.
 */
const CS_OWNER_EXPR = `COALESCE(
  NULLIF(TRIM(o.cs_retention_name), ''),
  (SELECT m.cs_retention_name FROM cs_new_mappings m
    WHERE m.cs_new_name = o.cs_new_name AND m.is_active = 1 ORDER BY m.id DESC LIMIT 1)
)`

export interface ReasonRow {
  reasonKey: string
  category: ReturnCategory
  now: number
  prev: number
}

export interface ReturnReasonBreakdown {
  rows: ReasonRow[]
  totalNow: number
  totalPrev: number
}

/**
 * Month is taken from `orders.order_at`, not from `return_alerts.detected_at` and not from
 * `orders.complete_date`:
 *
 * - `detected_at` is when the alert row was written in FairTrack, which is when somebody last
 *   ran a warehouse import. Measured 2026-09-04, 5.944 of 7.153 alerts carry an August
 *   `detected_at` purely because that is when the backlog was imported — as a month axis it
 *   reports import activity, not return activity.
 * - `complete_date` is null on 6.585 of 7.153 rows.
 *
 * Order month means the current month is always immature: its packages have not finished their
 * delivery attempts yet, so its bars will keep growing after you read them. That is a real
 * caveat for month-over-month comparison and the panel says so on screen.
 */
export async function getReturnReasonBreakdown(
  brand: Brand | null,
  csRetention: string | null,
  month: string,
  prevMonth: string,
): Promise<ReturnReasonBreakdown> {
  const d = getDB()
  const params: unknown[] = [month, prevMonth]
  const conds = [
    `ra.category IN ('problem','return_process','returned')`,
    `o.order_at IS NOT NULL`,
    `strftime('%Y-%m', o.order_at) IN ($1, $2)`,
  ]
  if (brand) { params.push(brand); conds.push(`o.brand = $${params.length}`) }
  if (csRetention) { params.push(csRetention); conds.push(`${CS_OWNER_EXPR} = $${params.length}`) }

  const rows = await d.select<{ reason_key: string, category: ReturnCategory, m: string, c: number }[]>(
    `SELECT ${reasonBucketSql()} AS reason_key, ra.category AS category,
            strftime('%Y-%m', o.order_at) AS m, COUNT(*) AS c
     FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
     WHERE ${conds.join(' AND ')}
     GROUP BY reason_key, ra.category, m`,
    params
  )

  const byKey = new Map<string, ReasonRow>()
  let totalNow = 0
  let totalPrev = 0
  for (const r of rows) {
    const id = `${r.reason_key}:${r.category}`
    let row = byKey.get(id)
    if (!row) { row = { reasonKey: r.reason_key, category: r.category, now: 0, prev: 0 }; byKey.set(id, row) }
    if (r.m === month) { row.now += r.c; totalNow += r.c }
    else { row.prev += r.c; totalPrev += r.c }
  }
  return { rows: [...byKey.values()], totalNow, totalPrev }
}

export interface ReturnMonthPoint { month: string, problem: number, returnProcess: number, returned: number }

/** Trailing `months` months of return volume, so the reason breakdown is read against a trend. */
export async function getReturnMonthlyTrend(
  brand: Brand | null,
  csRetention: string | null,
  endMonth: string,
  months = 6,
): Promise<ReturnMonthPoint[]> {
  const d = getDB()
  // Month arithmetic in SQLite needs a full date; the first of the month is unambiguous.
  const startMonth = monthShift(endMonth, -(months - 1))
  const params: unknown[] = [startMonth, endMonth]
  const conds = [
    `ra.category IN ('problem','return_process','returned')`,
    `o.order_at IS NOT NULL`,
    `strftime('%Y-%m', o.order_at) BETWEEN $1 AND $2`,
  ]
  if (brand) { params.push(brand); conds.push(`o.brand = $${params.length}`) }
  if (csRetention) { params.push(csRetention); conds.push(`${CS_OWNER_EXPR} = $${params.length}`) }

  const rows = await d.select<{ m: string, category: ReturnCategory, c: number }[]>(
    `SELECT strftime('%Y-%m', o.order_at) AS m, ra.category AS category, COUNT(*) AS c
     FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
     WHERE ${conds.join(' AND ')}
     GROUP BY m, ra.category`,
    params
  )

  // Build every month in the window, not just the ones with rows — a month with zero returns is
  // the single most interesting point on this chart and must not be silently skipped.
  const out: ReturnMonthPoint[] = []
  for (let i = 0; i < months; i++) out.push({ month: monthShift(startMonth, i), problem: 0, returnProcess: 0, returned: 0 })
  const index = new Map(out.map(p => [p.month, p]))
  for (const r of rows) {
    const p = index.get(r.m)
    if (!p) continue
    if (r.category === 'returned') p.returned += r.c
    else if (r.category === 'problem') p.problem += r.c
    else p.returnProcess += r.c
  }
  return out
}

/** 'YYYY-MM' plus/minus n months, wrapping the year correctly for any n. */
export function monthShift(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const total = y * 12 + (m - 1) + n
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/** Months that actually carry return data, newest first — drives the panel's month picker. */
export async function getReturnMonths(brand: Brand | null): Promise<string[]> {
  const d = getDB()
  const params: unknown[] = []
  const conds = [`ra.category IN ('problem','return_process','returned')`, `o.order_at IS NOT NULL`]
  if (brand) { params.push(brand); conds.push(`o.brand = $${params.length}`) }
  const rows = await d.select<{ m: string }[]>(
    `SELECT DISTINCT strftime('%Y-%m', o.order_at) AS m
     FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
     WHERE ${conds.join(' AND ')} ORDER BY m DESC`,
    params
  )
  return rows.map(r => r.m)
}
