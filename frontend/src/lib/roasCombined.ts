// khusus web: ROAS Blast gabungan Everpro + Kirimdev untuk Dashboard (tidak ada di desktop).
// Biaya = pesan template Everpro + Kirimdev × tarif kategori. Biaya service per bubble belum termasuk (Beta).
// Revenue = order complete yang blast terakhirnya (channel mana pun) mendarat ≤ windowDays sebelum order dan
// di dalam [from, to]. Satu order dihitung sekali. Aturannya sama dengan isAttributed di roasCombinedMath.ts.
import { getDB } from './db'
import { getBlastRates, EFFECTIVE_CATEGORY, BILLABLE_STATUSES, WIB_NORM, type BlastCategory } from './roasEngine'
import { getKirimdevDataRange, CATEGORY_FROM_META, WIB, IS_BLAST, DELIVERED_OR_BETTER } from './kirimdevQueries'
import { sumCost } from './roasCombinedMath'

type BrandId = 'amura' | 'reglow'

export interface CombinedRoas {
  brand: BrandId
  cost: number
  costEverpro: number
  costKirimdev: number
  revenue: number
  roas: number | null
  attributedOrderCount: number
  uncategorizedEverpro: number
  uncategorizedKirimdev: number
  kirimdevMaxDate: string | null
}

export async function computeCombinedRoas(p: { from: string, to: string, windowDays: number, brand: BrandId }): Promise<CombinedRoas> {
  const d = getDB()
  const { from, to, windowDays, brand } = p

  // Subquery luar: lihat catatan HAVING di computeRoas (roasEngine.ts).
  const evRows = await d.select<{ category: BlastCategory | null, cnt: number }[]>(
    `SELECT category, COUNT(*) AS cnt FROM (
       SELECT ${EFFECTIVE_CATEGORY} AS category
       FROM everpro_blasts eb
       LEFT JOIN everpro_broadcast_categories bc ON bc.broadcast_name = eb.broadcast_name
       JOIN customers c ON c.id = eb.customer_id AND c.brand = $3
       WHERE eb.blast_status IN ${BILLABLE_STATUSES} AND ${WIB_NORM('eb')} >= $1 AND ${WIB_NORM('eb')} < date($2, '+1 day')
     ) x
     GROUP BY category`,
    [from, to, brand]
  )
  const kdRows = await d.select<{ category: string | null, cnt: number }[]>(
    `SELECT (SELECT t.category FROM kirimdev_templates t WHERE t.phone_number_id = m.phone_number_id AND t.name = m.template_name LIMIT 1) AS category,
            COUNT(*) AS cnt
     FROM kirimdev_blasts m
     WHERE ${IS_BLAST()} AND m.status IN ${DELIVERED_OR_BETTER} AND m.brand = $3
       AND ${WIB()} >= $1 AND ${WIB()} < date($2, '+1 day')
     GROUP BY category`,
    [from, to, brand]
  )
  const rates = await getBlastRates()
  const ev = sumCost(evRows.map(r => ({ category: r.category, cnt: Number(r.cnt) })), rates)
  const kd = sumCost(kdRows.map(r => ({ category: (r.category && CATEGORY_FROM_META[r.category]) || null, cnt: Number(r.cnt) })), rates)

  // ev_last / kd_last: blast terakhir tiap channel sebelum order. Dipilih dengan CASE (bukan MAX(a,b)/GREATEST)
  // karena perlakuan NULL-nya beda antara SQLite dan Postgres. Order sebelum `from` tidak mungkin teratribusi.
  const [rev] = await d.select<{ revenue: number | null, order_count: number }[]>(
    `SELECT COALESCE(SUM(z.total), 0) AS revenue, COUNT(*) AS order_count
     FROM (
       SELECT y.total, y.order_at,
              CASE WHEN y.kd_last IS NULL THEN y.ev_last
                   WHEN y.ev_last IS NULL THEN y.kd_last
                   WHEN y.kd_last > y.ev_last THEN y.kd_last
                   ELSE y.ev_last END AS last_at
       FROM (
         SELECT o.total, o.order_at,
           (SELECT MAX(${WIB_NORM('eb')}) FROM everpro_blasts eb
             WHERE eb.customer_id = o.customer_id AND eb.blast_status IN ${BILLABLE_STATUSES}
               AND ${WIB_NORM('eb')} <= o.order_at) AS ev_last,
           (SELECT MAX(${WIB()}) FROM kirimdev_blasts m
             WHERE m.customer_id = o.customer_id AND m.brand = $4 AND ${IS_BLAST()} AND m.status IN ${DELIVERED_OR_BETTER}
               AND ${WIB()} <= o.order_at) AS kd_last
         FROM orders o
         WHERE o.status_fulfillment = 'complete' AND o.brand = $4 AND o.order_at >= $1 AND o.order_at < date($2, '+1 day')
       ) y
     ) z
     WHERE z.last_at IS NOT NULL
       AND z.last_at >= date(z.order_at, '-' || $3 || ' days')
       AND z.last_at >= $1 AND z.last_at < date($2, '+1 day')`,
    [from, to, windowDays, brand]
  )
  const { maxDate } = await getKirimdevDataRange(brand)

  const cost = ev.cost + kd.cost
  const revenue = Number(rev?.revenue ?? 0)
  return {
    brand,
    cost,
    costEverpro: ev.cost,
    costKirimdev: kd.cost,
    revenue,
    roas: cost > 0 ? revenue / cost : null,
    attributedOrderCount: Number(rev?.order_count ?? 0),
    uncategorizedEverpro: ev.uncategorized,
    uncategorizedKirimdev: kd.uncategorized,
    kirimdevMaxDate: maxDate,
  }
}
