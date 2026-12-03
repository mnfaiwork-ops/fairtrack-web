import { getDB } from './db'

export type ReturnAnalyticsPeriod = '30d' | '90d' | '180d' | 'all'

export interface CsReturnStat {
  cs: string
  totalOrders: number
  returnCount: number
  returnRate: number
  atRiskRevenue: number
  shippingLoss: number
  status: 'Perlu Evaluasi' | 'Pantau Ketat' | 'Rata-rata Tim' | 'Baik' | 'Terbaik'
}

export interface CourierReturnStat {
  courier: string
  totalOrders: number
  returnCount: number
  returnRate: number
  atRiskRevenue: number
  shippingLoss: number
  topReason: string
}

export interface MatrixCell {
  cs: string
  courier: string
  totalOrders: number
  returnCount: number
  returnRate: number
}

export interface ReturnAnalyticsData {
  period: ReturnAnalyticsPeriod
  totalOrders: number
  totalReturnPackages: number
  overallRate: number
  atRiskRevenue: number
  estimatedShippingLoss: number
  topExpedition: CourierReturnStat | null
  topCs: CsReturnStat | null
  byCs: CsReturnStat[]
  byCourier: CourierReturnStat[]
  matrixCouriers: string[]
  matrixRows: {
    cs: string
    csRate: number
    cells: MatrixCell[]
  }[]
  highestRiskCellKey: string | null
  csInsight: string | null
  courierInsight: string | null
}

function periodModifier(period: ReturnAnalyticsPeriod): string | null {
  if (period === '30d') return '-30 days'
  if (period === '90d') return '-90 days'
  if (period === '180d') return '-180 days'
  return null
}

function fmtPct(n: number): string {
  return `${n.toFixed(1).replace('.', ',')}%`
}

export async function getReturnAnalytics(
  brand: 'amura' | 'reglow',
  period: ReturnAnalyticsPeriod = '30d',
): Promise<ReturnAnalyticsData> {
  const db = getDB()
  const mod = periodModifier(period)

  const csExpr = `COALESCE(NULLIF(trim(o.cs_retention_name), ''), (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name = o.cs_new_name AND m.is_active = 1 LIMIT 1), '')`
  const courierExpr = `COALESCE(NULLIF(trim(o.courier), ''), 'Tidak diketahui')`
  const dateFilter = mod ? `AND o.order_at >= date('now', '${mod}')` : ''

  const [comboRows, reasonRows] = await Promise.all([
    db.select<{
      cs: string
      courier: string
      total_orders: number
      return_count: number
      at_risk_revenue: number
      shipping_loss: number
    }[]>(
      `SELECT ${csExpr} AS cs,
              ${courierExpr} AS courier,
              COUNT(*) AS total_orders,
              SUM(CASE WHEN EXISTS (SELECT 1 FROM return_alerts ra WHERE ra.order_id = o.id) THEN 1 ELSE 0 END) AS return_count,
              COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM return_alerts ra WHERE ra.order_id = o.id) THEN COALESCE(o.total, 0) ELSE 0 END), 0) AS at_risk_revenue,
              COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM return_alerts ra WHERE ra.order_id = o.id) THEN COALESCE(o.shipping_fee, 0) ELSE 0 END), 0) AS shipping_loss
         FROM orders o
        WHERE o.brand = $1
          AND COALESCE(o.status_order, '') != 'cancelled'
          ${dateFilter}
        GROUP BY cs, courier`,
      [brand],
    ),
    db.select<{ courier: string, reason: string, cnt: number }[]>(
      `SELECT ${courierExpr} AS courier,
              trim(ra.reason_return) AS reason,
              COUNT(DISTINCT ra.order_id) AS cnt
         FROM return_alerts ra
         JOIN orders o ON o.id = ra.order_id
        WHERE o.brand = $1
          AND ra.reason_return IS NOT NULL
          AND trim(ra.reason_return) != ''
          ${dateFilter}
        GROUP BY courier, reason
        ORDER BY cnt DESC`,
      [brand],
    ),
  ])

  const topReasonByCourier = new Map<string, string>()
  for (const r of reasonRows) {
    if (!topReasonByCourier.has(r.courier)) {
      topReasonByCourier.set(r.courier, r.reason)
    }
  }

  let totalOrders = 0
  let totalReturnPackages = 0
  let atRiskRevenue = 0
  let estimatedShippingLoss = 0

  const csMap = new Map<string, { totalOrders: number, returnCount: number, atRiskRevenue: number, shippingLoss: number }>()
  const courierMap = new Map<string, { totalOrders: number, returnCount: number, atRiskRevenue: number, shippingLoss: number }>()
  const cellMap = new Map<string, { totalOrders: number, returnCount: number }>()

  for (const r of comboRows) {
    const orders = Number(r.total_orders ?? 0)
    const ret = Number(r.return_count ?? 0)
    const rev = Number(r.at_risk_revenue ?? 0)
    const ship = Number(r.shipping_loss ?? 0)

    totalOrders += orders
    totalReturnPackages += ret
    atRiskRevenue += rev
    estimatedShippingLoss += ship

    const cPrev = courierMap.get(r.courier) ?? { totalOrders: 0, returnCount: 0, atRiskRevenue: 0, shippingLoss: 0 }
    cPrev.totalOrders += orders
    cPrev.returnCount += ret
    cPrev.atRiskRevenue += rev
    cPrev.shippingLoss += ship
    courierMap.set(r.courier, cPrev)

    if (r.cs) {
      const sPrev = csMap.get(r.cs) ?? { totalOrders: 0, returnCount: 0, atRiskRevenue: 0, shippingLoss: 0 }
      sPrev.totalOrders += orders
      sPrev.returnCount += ret
      sPrev.atRiskRevenue += rev
      sPrev.shippingLoss += ship
      csMap.set(r.cs, sPrev)

      const key = `${r.cs}|||${r.courier}`
      const kPrev = cellMap.get(key) ?? { totalOrders: 0, returnCount: 0 }
      kPrev.totalOrders += orders
      kPrev.returnCount += ret
      cellMap.set(key, kPrev)
    }
  }

  const overallRate = totalOrders > 0 ? (totalReturnPackages / totalOrders) * 100 : 0

  // Determine lowest rate among CS with meaningful volume (>= 10 orders) for 'Terbaik' badge
  const csRaw = Array.from(csMap.entries()).map(([cs, v]) => ({
    cs,
    ...v,
    returnRate: v.totalOrders > 0 ? (v.returnCount / v.totalOrders) * 100 : 0,
  }))
  const qualifiedForBest = csRaw.filter(c => c.totalOrders >= 10)
  const bestCsName = qualifiedForBest.length > 1
    ? qualifiedForBest.reduce((best, cur) => (cur.returnRate < best.returnRate ? cur : best)).cs
    : null

  const byCs: CsReturnStat[] = csRaw
    .map(c => {
      let status: CsReturnStat['status']
      if (c.cs === bestCsName && c.returnRate < 5) status = 'Terbaik'
      else if (c.returnRate >= 8) status = 'Perlu Evaluasi'
      else if (c.returnRate >= 5) status = 'Pantau Ketat'
      else if (Math.abs(c.returnRate - overallRate) <= 0.8 && overallRate > 0) status = 'Rata-rata Tim'
      else status = 'Baik'
      return { ...c, status }
    })
    .sort((a, b) => {
      // Prioritize CS with >= 5 orders so 1/1 edge cases don't bury active CS
      const aQual = a.totalOrders >= 5 ? 1 : 0
      const bQual = b.totalOrders >= 5 ? 1 : 0
      if (aQual !== bQual) return bQual - aQual
      if (b.returnRate !== a.returnRate) return b.returnRate - a.returnRate
      return b.returnCount - a.returnCount
    })

  const byCourier: CourierReturnStat[] = Array.from(courierMap.entries())
    .map(([courier, v]) => ({
      courier,
      ...v,
      returnRate: v.totalOrders > 0 ? (v.returnCount / v.totalOrders) * 100 : 0,
      topReason: topReasonByCourier.get(courier) ?? 'Belum ada alasan kurir',
    }))
    .sort((a, b) => {
      const aQual = a.totalOrders >= 5 ? 1 : 0
      const bQual = b.totalOrders >= 5 ? 1 : 0
      if (aQual !== bQual) return bQual - aQual
      if (b.returnRate !== a.returnRate) return b.returnRate - a.returnRate
      return b.returnCount - a.returnCount
    })

  const topExpedition = byCourier.find(c => c.returnCount > 0) ?? null
  const topCs = byCs.find(c => c.returnCount > 0) ?? null

  // Matrix: top 5 expeditions (by return count, fallback to volume) × top 8 CS (by return rate/count)
  const matrixCouriers = [...byCourier]
    .sort((a, b) => b.returnCount - a.returnCount || b.totalOrders - a.totalOrders)
    .slice(0, 5)
    .map(c => c.courier)

  const matrixCsList = byCs.slice(0, 8)
  let highestRiskCellKey: string | null = null
  let highestRiskScore = 0

  const matrixRows = matrixCsList.map(csRow => ({
    cs: csRow.cs,
    csRate: csRow.returnRate,
    cells: matrixCouriers.map(courier => {
      const key = `${csRow.cs}|||${courier}`
      const raw = cellMap.get(key) ?? { totalOrders: 0, returnCount: 0 }
      const rate = raw.totalOrders > 0 ? (raw.returnCount / raw.totalOrders) * 100 : 0
      if (raw.returnCount >= 2 && rate > 8 && rate > highestRiskScore) {
        highestRiskScore = rate
        highestRiskCellKey = key
      }
      return {
        cs: csRow.cs,
        courier,
        totalOrders: raw.totalOrders,
        returnCount: raw.returnCount,
        returnRate: rate,
      }
    }),
  }))

  // Auto-generated insights
  let csInsight: string | null = null
  const qualCs = byCs.filter(c => c.totalOrders >= 10)
  if (qualCs.length >= 2) {
    const worst = qualCs[0]
    const best = qualCs[qualCs.length - 1]
    if (worst.returnCount > 0 && best.returnRate > 0) {
      const ratio = worst.returnRate / best.returnRate
      csInsight = `${worst.cs} punya rate retur ${ratio.toFixed(1).replace('.', ',')}× lebih tinggi dari ${best.cs} (${fmtPct(worst.returnRate)} vs ${fmtPct(best.returnRate)}). Perlu cek konfirmasi alamat & edukasi COD sebelum kirim pada order ${worst.cs}.`
    } else if (worst.returnCount > 0) {
      csInsight = `${worst.cs} mencatat rate retur tertinggi di tim (${fmtPct(worst.returnRate)}, ${worst.returnCount} dari ${worst.totalOrders} order). Perlu review konfirmasi alamat & pengiriman.`
    }
  }

  let courierInsight: string | null = null
  if (topExpedition && totalReturnPackages > 0 && totalOrders > 0) {
    const retShare = (topExpedition.returnCount / totalReturnPackages) * 100
    const volShare = (topExpedition.totalOrders / totalOrders) * 100
    const saferCourier = [...byCourier]
      .filter(c => c.totalOrders >= 20 && c.courier !== topExpedition.courier)
      .sort((a, b) => a.returnRate - b.returnRate)[0]
    courierInsight = `${topExpedition.courier} menyumbang ${fmtPct(retShare)} total retur (dari ${fmtPct(volShare)} volume order) dengan rate ${fmtPct(topExpedition.returnRate)}.${saferCourier ? ` Pertimbangkan alihkan rute COD bermasalah ke ${saferCourier.courier} (${fmtPct(saferCourier.returnRate)}).` : ''}`
  }

  return {
    period,
    totalOrders,
    totalReturnPackages,
    overallRate,
    atRiskRevenue,
    estimatedShippingLoss,
    topExpedition,
    topCs,
    byCs,
    byCourier,
    matrixCouriers,
    matrixRows,
    highestRiskCellKey,
    csInsight,
    courierInsight,
  }
}
