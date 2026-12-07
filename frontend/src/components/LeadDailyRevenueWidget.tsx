import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { getDB } from '../lib/db'
import { api } from '../web/api'
import { GMV_VALUE, type GmvBasis } from '../lib/gmvValue'
import { getGmvTarget, type TargetBrand } from '../lib/gmvTargets'
import { businessDaysInMonth } from '../lib/gmvPace'
import { cardStyle } from '../lib/styles'
import { useNarrow } from '../lib/useNarrow'
import { Skeleton } from './Skeleton'

interface CsContribution {
  cs: string
  gmv: number
  orders: number
  shipping: number
}

interface HourlyBlock {
  label: string
  gmv: number
  orders: number
  shipping: number
  muted?: boolean
}

interface DayStat {
  gmv: number
  orders: number
  codOrders: number
  shipping: number
  discShipping: number
  netProduct: number
  codFee: number
  otherFee: number
  totalBill: number
  pendingOrders: number
  pendingTotal: number
}

interface DailyRevenueData {
  todayIso: string
  yesterdayIso: string
  todayLabel: string
  todayWindowLabel: string
  yesterdayWindowLabel: string
  today: DayStat
  yesterday: DayStat
  avg7d: DayStat
  pendingAfterCutoffCount: number
  pendingAfterCutoffTotal: number
  dailyTarget: number
  topCs: CsContribution[]
  hourly: HourlyBlock[]
}

function formatRupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function formatCompactRupiah(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1).replace('.', ',')} M`
  if (abs >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1).replace('.', ',')} Jt`
  if (abs >= 1_000) return `Rp ${Math.round(n / 1_000).toLocaleString('id-ID')} rb`
  return formatRupiah(n)
}

function getWibTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const y = parts.find(p => p.type === 'year')?.value ?? '2026'
  const m = parts.find(p => p.type === 'month')?.value ?? '01'
  const d = parts.find(p => p.type === 'day')?.value ?? '01'
  return `${y}-${m}-${d}`
}

function addDaysIso(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d + delta)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

function formatIndoDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('id-ID', {
    weekday: 'long', day: 'numeric', month: 'short', year: 'numeric',
  })
}

function formatShortIndoDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('id-ID', {
    day: '2-digit', month: 'short',
  })
}

function isSundayIso(iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).getDay() === 0
}

function isMondayIso(iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).getDay() === 1
}

const STAT_KEYS: (keyof DayStat)[] = [
  'gmv', 'orders', 'codOrders', 'shipping', 'discShipping', 'netProduct',
  'codFee', 'otherFee', 'totalBill', 'pendingOrders', 'pendingTotal',
]

function addStat(a: DayStat, b: DayStat): DayStat {
  const out = { ...a }
  for (const k of STAT_KEYS) out[k] = a[k] + b[k]
  return out
}

/**
 * Hari bisnis mentah widget ini: tutup 14:00 WIB tanpa geser Minggu, supaya closing hari Minggu
 * bisa dilihat di hari Minggu. Senin lalu dihitung ulang = Minggu + Senin (keputusan Fai 7 Des
 * 2026), jadi angka Senin sama dengan BUSINESS_DAY() di target, KPI, dan laporan lain.
 */
/** Senin mulai Sabtu 14:00 karena order Minggu ikut dihitung. */
function windowLabel(day: string): string {
  const start = addDaysIso(day, isMondayIso(day) ? -2 : -1)
  return `${formatShortIndoDate(start)} ≥14:00 – ${formatShortIndoDate(day)} <14:00 WIB`
}

function WIDGET_DAY(): string {
  return `date(order_at, CASE WHEN CAST(strftime('%H', order_at) AS INTEGER) >= 14 THEN '+1 day' ELSE '+0 days' END)`
}

export default function LeadDailyRevenueWidget({ brand, gmvBasis }: { brand: TargetBrand, gmvBasis: GmvBasis | null }) {
  const navigate = useNavigate()
  const narrow = useNarrow()
  const [mode, setMode] = useState<'today' | 'yesterday' | 'avg7'>('today')
  const [data, setData] = useState<DailyRevenueData | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [syncNote, setSyncNote] = useState<{ ok: boolean, text: string } | null>(null)

  const loadData = useCallback(async () => {
    if (!brand) return
    try {
      const db = getDB()
      const todayIso = getWibTodayIso()
      const yestIso = addDaysIso(todayIso, -1)
      // Satu hari ekstra supaya Senin paling awal di rentang tetap mendapat order Minggu sebelumnya.
      const from10 = addDaysIso(todayIso, -11)
      const bd = WIDGET_DAY()
      // Top CS hari ini: kalau hari ini Senin, order Minggu ikut dihitung.
      const csFrom = isMondayIso(todayIso) ? yestIso : todayIso
      // Saring order_at dulu supaya date() sqlite_compat tidak dihitung untuk semua order brand.
      const scanFrom = addDaysIso(from10, -1)
      const gmvExpr = GMV_VALUE(gmvBasis ?? 'omzet')
      const validWhere = `brand = $1 AND cs_retention_name IS NOT NULL AND trim(cs_retention_name) != '' AND COALESCE(status_order, '') NOT IN ('cancelled','returned') AND COALESCE(status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return')`
      const pendingCond = `(LOWER(COALESCE(status_order, '')) = 'pending' OR COALESCE(trim(order_id), '') IN ('', '0'))`

      const [dailyRows, csRows, hourRows, pendingAfterRows, tgt] = await Promise.all([
        db.select<{
          bday: string
          gmv: number
          orders: number
          cod_orders: number
          shipping: number
          disc_shipping: number
          net_product: number
          cod_fee: number
          other_fee: number
          total_bill: number
          pending_orders: number
          pending_total: number
        }[]>(
          `SELECT ${bd} AS bday,
                  COALESCE(SUM(${gmvExpr}), 0) AS gmv,
                  COUNT(*) AS orders,
                  SUM(CASE WHEN UPPER(COALESCE(payment_method, '')) LIKE '%COD%' THEN 1 ELSE 0 END) AS cod_orders,
                  COALESCE(SUM(shipping_fee), 0) AS shipping,
                  COALESCE(SUM(discount_shipping_fee), 0) AS disc_shipping,
                  COALESCE(SUM(COALESCE(product_price, 0) - COALESCE(discount, 0)), 0) AS net_product,
                  COALESCE(SUM(COALESCE(cod_fee, 0)), 0) AS cod_fee,
                  COALESCE(SUM(COALESCE(other_fee, 0)), 0) AS other_fee,
                  COALESCE(SUM(COALESCE(total, 0)), 0) AS total_bill,
                  SUM(CASE WHEN ${pendingCond} THEN 1 ELSE 0 END) AS pending_orders,
                  COALESCE(SUM(CASE WHEN ${pendingCond} THEN COALESCE(total, 0) ELSE 0 END), 0) AS pending_total
             FROM orders
            WHERE ${validWhere} AND order_at >= $4 AND ${bd} >= $2 AND ${bd} <= $3
            GROUP BY bday
            ORDER BY bday DESC`,
          [brand, from10, todayIso, scanFrom]
        ),
        db.select<{ cs: string, gmv: number, orders: number, shipping: number }[]>(
          `SELECT cs_retention_name AS cs,
                  COALESCE(SUM(${gmvExpr}), 0) AS gmv,
                  COUNT(*) AS orders,
                  COALESCE(SUM(shipping_fee), 0) AS shipping
             FROM orders
            WHERE ${validWhere} AND order_at >= $3 AND ${bd} >= $4 AND ${bd} <= $2
            GROUP BY cs
            ORDER BY gmv DESC
            LIMIT 5`,
          [brand, todayIso, addDaysIso(csFrom, -1), csFrom]
        ),
        db.select<{ hh: number, gmv: number, orders: number, shipping: number }[]>(
          `SELECT CAST(substr(order_at, 12, 2) AS INTEGER) AS hh,
                  COALESCE(SUM(${gmvExpr}), 0) AS gmv,
                  COUNT(*) AS orders,
                  COALESCE(SUM(shipping_fee), 0) AS shipping
             FROM orders
            WHERE ${validWhere} AND substr(order_at, 1, 10) = $2
            GROUP BY hh`,
          [brand, todayIso]
        ),
        db.select<{ cnt: number, tot: number }[]>(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(COALESCE(total, 0)), 0) AS tot
             FROM orders
            WHERE ${validWhere}
              AND substr(order_at, 1, 10) = $2
              AND CAST(substr(order_at, 12, 2) AS INTEGER) >= 14
              AND ${pendingCond}`,
          [brand, todayIso]
        ),
        getGmvTarget(brand, todayIso.slice(0, 7)),
      ])

      const emptyStat: DayStat = {
        gmv: 0, orders: 0, codOrders: 0, shipping: 0, discShipping: 0,
        netProduct: 0, codFee: 0, otherFee: 0, totalBill: 0, pendingOrders: 0, pendingTotal: 0,
      }
      const rawByDay = new Map<string, DayStat>(dailyRows.map(r => [r.bday, {
        gmv: Number(r.gmv),
        orders: Number(r.orders),
        codOrders: Number(r.cod_orders ?? 0),
        shipping: Number(r.shipping ?? 0),
        discShipping: Number(r.disc_shipping ?? 0),
        netProduct: Number(r.net_product ?? 0),
        codFee: Number(r.cod_fee ?? 0),
        otherFee: Number(r.other_fee ?? 0),
        totalBill: Number(r.total_bill ?? 0),
        pendingOrders: Number(r.pending_orders ?? 0),
        pendingTotal: Number(r.pending_total ?? 0),
      }]))
      // Minggu tampil sebagai hari sendiri, lalu dihitung lagi ke Senin berikutnya.
      const byDay = new Map<string, DayStat>()
      for (const [day, stat] of rawByDay) {
        const sunday = rawByDay.get(addDaysIso(day, -1))
        byDay.set(day, isMondayIso(day) && sunday ? addStat(stat, sunday) : stat)
      }
      for (const day of rawByDay.keys()) {
        if (isSundayIso(day)) {
          const monday = addDaysIso(day, 1)
          if (!byDay.has(monday) && monday <= todayIso) byDay.set(monday, rawByDay.get(day)!)
        }
      }
      const todayStat = byDay.get(todayIso) ?? emptyStat
      const yestStat = byDay.get(yestIso) ?? emptyStat

      // Rata-rata tetap 7 hari kerja (Senin-Sabtu): Minggu sepi dan tidak punya target, jadi tidak ikut dibandingkan.
      const past7 = [...byDay.entries()]
        .filter(([day]) => day < todayIso && !isSundayIso(day))
        .sort(([a], [b]) => (a < b ? 1 : -1))
        .slice(0, 7)
        .map(([, stat]) => stat)
      const p7Len = past7.length
      const avg7d: DayStat = { ...emptyStat }
      if (p7Len > 0) {
        for (const k of STAT_KEYS) {
          const avg = past7.reduce((sum, st) => sum + st[k], 0) / p7Len
          avg7d[k] = k === 'orders' || k === 'codOrders' || k === 'pendingOrders' ? Math.round(avg) : avg
        }
      }

      const workdaysMonth = Math.max(1, businessDaysInMonth(todayIso.slice(0, 7)))
      const dailyTarget = tgt.amount && tgt.amount > 0 ? tgt.amount / workdaysMonth : 0

      const blocks: HourlyBlock[] = [
        { label: '08:00 – 10:00 WIB', gmv: 0, orders: 0, shipping: 0 },
        { label: '10:00 – 12:00 WIB', gmv: 0, orders: 0, shipping: 0 },
        { label: '12:00 – 14:00 WIB', gmv: 0, orders: 0, shipping: 0 },
        { label: '> 14:00 (Masuk Besok)', gmv: 0, orders: 0, shipping: 0, muted: true },
      ]
      for (const hr of hourRows) {
        const h = Number(hr.hh)
        const idx = h < 10 ? 0 : h < 12 ? 1 : h < 14 ? 2 : 3
        blocks[idx].gmv += Number(hr.gmv)
        blocks[idx].orders += Number(hr.orders)
        blocks[idx].shipping += Number(hr.shipping ?? 0)
      }

      setData({
        todayIso,
        yesterdayIso: yestIso,
        todayLabel: formatIndoDay(todayIso),
        todayWindowLabel: windowLabel(todayIso),
        yesterdayWindowLabel: windowLabel(yestIso),
        today: todayStat,
        yesterday: yestStat,
        avg7d,
        pendingAfterCutoffCount: Number(pendingAfterRows[0]?.cnt ?? 0),
        pendingAfterCutoffTotal: Number(pendingAfterRows[0]?.tot ?? 0),
        dailyTarget,
        topCs: csRows.map(r => ({
          cs: r.cs,
          gmv: Number(r.gmv),
          orders: Number(r.orders),
          shipping: Number(r.shipping ?? 0),
        })),
        hourly: blocks,
      })
    } catch {
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [brand, gmvBasis])

  useEffect(() => {
    setLoading(true)
    setSyncNote(null)
    void loadData()
  }, [loadData])

  async function handleSyncNow() {
    if (syncing || !brand) return
    setSyncing(true)
    setSyncNote(null)
    try {
      const res = await api.post<{ results?: { brand: string, status: string, rows_upserted?: number, error?: string }[] }>('/sync/pull-now', { brand })
      const item = res.results?.[0]
      if (item?.status === 'success') {
        const n = item.rows_upserted ?? 0
        setSyncNote({ ok: true, text: n > 0 ? `Sinkron selesai · ${n} order diperbarui` : 'Sinkron selesai · data sudah terbaru' })
        await loadData()
      } else {
        setSyncNote({ ok: false, text: item?.error || 'Sinkronisasi belum berhasil' })
      }
    } catch (e) {
      setSyncNote({ ok: false, text: e instanceof Error ? e.message : 'Gagal menghubungi API Soscom' })
    } finally {
      setSyncing(false)
    }
  }

  if (loading) {
    return <Skeleton style={{ width: '100%', height: 260, borderRadius: 14 }} />
  }
  if (!data) return null

  const activeStat = mode === 'today' ? data.today : mode === 'yesterday' ? data.yesterday : data.avg7d
  const activeGmv = activeStat.gmv
  const activeOrders = activeStat.orders
  const activeCod = activeStat.codOrders
  const activeNonCod = Math.max(0, activeOrders - activeCod)
  const activeShipping = activeStat.shipping
  const activeDiscShipping = activeStat.discShipping
  const activeNetShipping = Math.max(0, activeShipping - activeDiscShipping)
  const activeNetProduct = activeStat.netProduct
  const activeCodFee = activeStat.codFee
  const activeOtherFee = activeStat.otherFee
  const activeTotalBill = activeStat.totalBill
  const activePendingOrders = activeStat.pendingOrders
  const activePendingTotal = activeStat.pendingTotal
  const activeWindowLabel = mode === 'today' ? data.todayWindowLabel : mode === 'yesterday' ? data.yesterdayWindowLabel : '7 hari kerja terakhir (cutoff 14:00 WIB)'
  const basisLabel = (gmvBasis ?? 'omzet') === 'finance' ? 'GMV Finance' : 'Total Tagihan'
  const activeAov = activeOrders > 0 ? activeGmv / activeOrders : 0
  const activeAvgShipping = activeOrders > 0 ? activeShipping / activeOrders : 0
  const activeShippingPct = activeGmv > 0 ? (activeShipping / activeGmv) * 100 : 0
  const vsYestPct = data.yesterday.gmv > 0 ? ((data.today.gmv - data.yesterday.gmv) / data.yesterday.gmv) * 100 : null
  const vsAvg7Pct = data.avg7d.gmv > 0 ? ((activeGmv - data.avg7d.gmv) / data.avg7d.gmv) * 100 : null
  const activeIsSunday = mode !== 'avg7' && isSundayIso(mode === 'today' ? data.todayIso : data.yesterdayIso)
  const targetPct = data.dailyTarget > 0 && !activeIsSunday ? (activeGmv / data.dailyTarget) * 100 : null
  const targetGap = data.dailyTarget > 0 ? data.dailyTarget - activeGmv : 0
  const maxCsGmv = Math.max(1, ...data.topCs.map(c => c.gmv))
  const maxHourGmv = Math.max(1, ...data.hourly.map(h => h.gmv))

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...cardStyle, padding: narrow ? 16 : 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Header bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{
              fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
              background: 'rgba(22, 163, 74, 0.14)', color: '#15803D',
            }}>
              ● LIVE HARI INI · {data.todayLabel.toUpperCase()}
            </span>
            <span
              title="FairTrack mengelompokkan hari bisnis berdasarkan Order At (cut-off 14:00 WIB). UI Soccom memfilter berdasarkan Created dengan cut-off 14:01 WIB dan kartu Omsetnya mencakup order cancelled."
              style={{ fontSize: 12, color: 'var(--color-text-muted)' }}
            >
              Rentang hari bisnis: <strong style={{ color: 'var(--color-text-secondary)' }}>{activeWindowLabel}</strong> (Order At) · Sync Soscom tiap 5 menit
            </span>
            {syncNote && (
              <span style={{
                fontSize: 11, fontWeight: 600,
                color: syncNote.ok ? '#15803D' : '#DC2626',
              }}>
                {syncNote.text}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncNow()}
              title="Tarik order terbaru dari API Soscom sekarang"
              style={{
                height: 32, padding: '0 11px', borderRadius: 8,
                border: '1px solid var(--color-border)', background: 'var(--color-surface)',
                color: 'var(--color-text-primary)', fontSize: 12, fontWeight: 600,
                display: 'inline-flex', alignItems: 'center', gap: 6,
                cursor: syncing ? 'wait' : 'pointer', fontFamily: 'inherit',
                opacity: syncing ? 0.65 : 1,
              }}
            >
              <RefreshCw size={13} className={syncing ? 'spin' : undefined} />
              {syncing ? 'Menyinkron...' : 'Sync Soscom'}
            </button>
            <div style={{ display: 'inline-flex', gap: 4, background: 'var(--color-surface-alt)', padding: 3, borderRadius: 9, border: '1px solid var(--color-border)' }}>
              {([
                ['today', 'Hari Ini'],
                ['yesterday', 'Kemarin'],
                ['avg7', 'Rata-rata 7 Hari'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMode(k)}
                  style={{
                    border: 'none', borderRadius: 7, padding: '5px 11px', fontSize: 12, fontWeight: 600,
                    cursor: 'pointer', fontFamily: 'inherit',
                    background: mode === k ? 'var(--color-primary)' : 'transparent',
                    color: mode === k ? '#fff' : 'var(--color-text-secondary)',
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div style={{ height: 1, background: 'var(--color-border)' }} />

        {/* Main Split Row */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: narrow ? '1fr' : '1.35fr 1fr',
          gap: 22,
          alignItems: 'start',
        }}>
          {/* Left: Hero Omzet + 3 mini cards + target bar */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
              {mode === 'today' ? 'Omzet Hari Ini' : mode === 'yesterday' ? `Omzet Kemarin (${data.yesterdayIso})` : 'Rata-rata 7 Hari Kerja'} · {brand.toUpperCase()} (Tim Repeat · {basisLabel})
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: narrow ? 28 : 34, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--color-text-primary)', lineHeight: 1.1 }}>
                {formatRupiah(activeGmv)}
              </span>
              {mode === 'today' && vsYestPct !== null && (
                <span style={{
                  fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
                  background: vsYestPct >= 0 ? 'rgba(22, 163, 74, 0.14)' : 'rgba(220, 38, 38, 0.12)',
                  color: vsYestPct >= 0 ? '#15803D' : '#DC2626',
                }}>
                  {vsYestPct >= 0 ? '▲ +' : '▼ '}{vsYestPct.toFixed(1).replace('.', ',')}% vs kemarin
                </span>
              )}
              {activePendingOrders > 0 && (
                <span
                  title="Order berstatus pending atau order_id = 0 (belum mendapat AWB) yang masuk dalam rentang hari bisnis ini"
                  style={{
                    fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
                    background: 'rgba(217, 119, 6, 0.14)', color: '#B45309',
                  }}
                >
                  ⏳ {activePendingOrders} order pending ({formatRupiah(activePendingTotal)})
                </span>
              )}
              {mode === 'today' && data.pendingAfterCutoffCount > 0 && (
                <span
                  title="Order pending / order_id = 0 yang masuk hari ini setelah cutoff 14:00 WIB (akan masuk hari bisnis besok)"
                  style={{
                    fontSize: 11, fontWeight: 600, padding: '4px 10px', borderRadius: 999,
                    background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', color: 'var(--color-text-secondary)',
                  }}
                >
                  &gt;14:00 WIB: {data.pendingAfterCutoffCount} pending ({formatRupiah(data.pendingAfterCutoffTotal)})
                </span>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: narrow ? 'repeat(2, 1fr)' : 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Order Sah</div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 3 }}>{activeOrders.toLocaleString('id-ID')} order</div>
                <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 3 }}>
                  COD {activeCod.toLocaleString('id-ID')} · Non-COD {activeNonCod.toLocaleString('id-ID')}
                </div>
              </div>
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>AOV</div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 3 }}>{formatRupiah(activeAov)}</div>
                <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 3 }}>Net per order sah</div>
              </div>
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Rata-rata 7 HK</div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 3 }}>{formatRupiah(data.avg7d.gmv)}</div>
                <div style={{
                  fontSize: 10, marginTop: 3, fontWeight: 600,
                  color: mode !== 'avg7' && vsAvg7Pct !== null ? (vsAvg7Pct >= 0 ? '#15803D' : '#DC2626') : 'var(--color-text-muted)',
                }}>
                  {mode !== 'avg7' && vsAvg7Pct !== null
                    ? `${vsAvg7Pct >= 0 ? '+' : ''}${vsAvg7Pct.toFixed(1).replace('.', ',')}% ${vsAvg7Pct >= 0 ? 'di atas' : 'di bawah'} avg 7 HK`
                    : `Avg ongkir ${formatCompactRupiah(data.avg7d.shipping)}`}
                </div>
              </div>
              <div style={{
                padding: '10px 12px', borderRadius: 10,
                background: 'rgba(79, 70, 229, 0.06)',
                border: '1px solid rgba(79, 70, 229, 0.25)',
                gridColumn: narrow ? 'span 2' : undefined,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase' }}>
                    {mode === 'today' ? 'Total Ongkir (Live)' : mode === 'yesterday' ? 'Total Ongkir' : 'Avg Ongkir 7 HK'}
                  </span>
                  <span style={{
                    fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: 999,
                    background: 'var(--color-primary)', color: '#fff', letterSpacing: '0.03em',
                  }}>
                    ONGKIR
                  </span>
                </div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 3, color: 'var(--color-primary)' }}>
                  {formatRupiah(activeShipping)}
                </div>
                <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                  Avg {formatRupiah(activeAvgShipping)}/ord · {activeShippingPct.toFixed(1).replace('.', ',')}% omzet
                  {activeDiscShipping > 0 ? ` · Disc ${formatCompactRupiah(activeDiscShipping)}` : ''}
                </div>
              </div>
            </div>

            {/* Breakdown komponen tagihan: Produk Bersih + Ongkir Neto + COD Fee + Other Fee (+) = Total Customer */}
            <div style={{
              display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px',
              padding: '8px 12px', borderRadius: 9,
              background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)',
              fontSize: 11, color: 'var(--color-text-secondary)',
            }}>
              <span>Produk Bersih: <strong style={{ color: 'var(--color-text-primary)' }}>{formatRupiah(activeNetProduct)}</strong></span>
              <span>·</span>
              <span>Ongkir Neto: <strong style={{ color: 'var(--color-primary)' }}>{formatRupiah(activeNetShipping)}</strong></span>
              <span>·</span>
              <span>COD Fee: <strong style={{ color: 'var(--color-text-primary)' }}>{formatRupiah(activeCodFee)}</strong></span>
              <span>·</span>
              <span title="Pendapatan non-penjualan produk (diskon agregator Lincah yang tetap ditagihkan ke customer — bersifat penambahan pada Total Tagihan)">
                Other Fee (+): <strong style={{ color: '#15803D' }}>+{formatRupiah(activeOtherFee)}</strong>
              </span>
              <span>·</span>
              <span>Total Tagihan Customer: <strong style={{ color: 'var(--color-text-primary)' }}>{formatRupiah(activeTotalBill)}</strong></span>
            </div>

            {activeIsSunday && (
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Minggu bukan hari kerja target. Omzet hari ini tetap tampil, tapi tidak dibandingkan dengan target harian.
              </div>
            )}

            {data.dailyTarget > 0 && targetPct !== null && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                    Progres Target Harian ({formatRupiah(data.dailyTarget)} / hari kerja)
                  </span>
                  <span style={{ fontWeight: 700, color: targetPct >= 100 ? '#15803D' : 'var(--color-primary)' }}>
                    {targetPct.toFixed(1).replace('.', ',')}% · {targetGap <= 0 ? `+${formatRupiah(Math.abs(targetGap))} di atas target` : `Kurang ${formatRupiah(targetGap)}`}
                  </span>
                </div>
                <div style={{ height: 9, borderRadius: 999, background: 'var(--color-surface-alt)', overflow: 'hidden', border: '1px solid var(--color-border)' }}>
                  <div style={{
                    height: '100%',
                    width: `${Math.min(100, Math.max(0, targetPct))}%`,
                    background: targetPct >= 100 ? '#16A34A' : 'var(--color-primary)',
                    borderRadius: 999,
                    transition: 'width 0.3s ease',
                  }} />
                </div>
              </div>
            )}
          </div>

          {/* Right: Top CS Hari Ini */}
          <div style={{
            display: 'flex', flexDirection: 'column', gap: 10,
            paddingLeft: narrow ? 0 : 20,
            borderLeft: narrow ? 'none' : '1px solid var(--color-border)',
            borderTop: narrow ? '1px solid var(--color-border)' : 'none',
            paddingTop: narrow ? 14 : 0,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                Kontribusi CS Hari Ini (Top {Math.max(1, data.topCs.length)})
              </span>
              <button
                type="button"
                onClick={() => navigate('/monitor-cs')}
                style={{ border: 'none', background: 'none', padding: 0, fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Lihat semua CS →
              </button>
            </div>
            {data.topCs.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)', padding: '12px 0' }}>
                Belum ada order masuk untuk hari bisnis ini.
              </div>
            ) : (
              data.topCs.map((c, idx) => (
                <div key={c.cs} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, fontSize: 12, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{idx + 1}. {c.cs}</span>
                    <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                      {formatRupiah(c.gmv)}{' '}
                      <span style={{ fontWeight: 500, color: 'var(--color-text-muted)' }}>· {c.orders} ord</span>
                      <span style={{ fontWeight: 600, color: 'var(--color-primary)' }}> · Ongkir {formatCompactRupiah(c.shipping)}</span>
                    </span>
                  </div>
                  <div style={{ height: 6, borderRadius: 999, background: 'var(--color-surface-alt)', overflow: 'hidden' }}>
                    <div style={{
                      height: '100%',
                      width: `${Math.max(4, (c.gmv / maxCsGmv) * 100)}%`,
                      background: idx === 0 ? '#16A34A' : 'var(--color-primary)',
                      borderRadius: 999,
                    }} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Hourly breakdown strip */}
        <div style={{ paddingTop: 12, borderTop: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--color-text-secondary)' }}>
            <span style={{ fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>Aliran Omzet & Ongkir per Blok Jam (WIB)</span>
            <span>Cutoff 14:00 WIB</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : 'repeat(4, 1fr)', gap: 10 }}>
            {data.hourly.map(h => {
              const hPct = h.gmv > 0 ? (h.shipping / h.gmv) * 100 : 0
              return (
                <div key={h.label} style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: h.muted ? 'var(--color-text-muted)' : 'var(--color-text-secondary)' }}>{h.label}</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: h.muted ? 'var(--color-text-muted)' : 'var(--color-text-primary)' }}>
                    {formatRupiah(h.gmv)} <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-muted)' }}>({h.orders} ord)</span>
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: h.muted ? 'var(--color-text-muted)' : 'var(--color-primary)' }}>
                    Ongkir: {formatRupiah(h.shipping)}{h.gmv > 0 ? ` (${hPct.toFixed(1).replace('.', ',')}%)` : ''}
                  </div>
                  <div style={{ height: 5, borderRadius: 999, background: 'var(--color-border)', overflow: 'hidden', marginTop: 1 }}>
                    <div style={{
                      height: '100%',
                      width: `${h.gmv > 0 ? Math.max(6, (h.gmv / maxHourGmv) * 100) : 0}%`,
                      background: h.muted ? '#94A3B8' : 'var(--color-primary)',
                      borderRadius: 999,
                    }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
