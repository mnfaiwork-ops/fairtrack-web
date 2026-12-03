import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { getDB } from '../lib/db'
import { api } from '../web/api'
import { BUSINESS_DAY } from '../lib/orderScopeSql'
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
}

interface HourlyBlock {
  label: string
  gmv: number
  orders: number
  muted?: boolean
}

interface DailyRevenueData {
  todayIso: string
  yesterdayIso: string
  todayLabel: string
  todayGmv: number
  todayOrders: number
  yesterdayGmv: number
  yesterdayOrders: number
  avg7dGmv: number
  avg7dOrders: number
  dailyTarget: number
  topCs: CsContribution[]
  hourly: HourlyBlock[]
}

function formatRupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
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
      // Previous non-Sunday workday for "Kemarin"
      let yestIso = addDaysIso(todayIso, -1)
      const [yy, ym, yd] = yestIso.split('-').map(Number)
      if (new Date(yy, ym - 1, yd).getDay() === 0) {
        yestIso = addDaysIso(yestIso, -1)
      }
      const from10 = addDaysIso(todayIso, -10)
      const bd = BUSINESS_DAY()
      const gmvExpr = GMV_VALUE(gmvBasis ?? 'omzet')
      const validWhere = `brand = $1 AND cs_retention_name IS NOT NULL AND trim(cs_retention_name) != '' AND status_order NOT IN ('cancelled','returned') AND status_fulfillment NOT IN ('cancelled','request_cancel','request_return')`

      const [dailyRows, csRows, hourRows, tgt] = await Promise.all([
        db.select<{ bday: string, gmv: number, orders: number }[]>(
          `SELECT ${bd} AS bday, COALESCE(SUM(${gmvExpr}), 0) AS gmv, COUNT(*) AS orders
             FROM orders
            WHERE ${validWhere} AND ${bd} >= $2 AND ${bd} <= $3
            GROUP BY bday
            ORDER BY bday DESC`,
          [brand, from10, todayIso]
        ),
        db.select<{ cs: string, gmv: number, orders: number }[]>(
          `SELECT cs_retention_name AS cs, COALESCE(SUM(${gmvExpr}), 0) AS gmv, COUNT(*) AS orders
             FROM orders
            WHERE ${validWhere} AND ${bd} = $2
            GROUP BY cs
            ORDER BY gmv DESC
            LIMIT 5`,
          [brand, todayIso]
        ),
        db.select<{ hh: number, gmv: number, orders: number }[]>(
          `SELECT CAST(substr(order_at, 12, 2) AS INTEGER) AS hh,
                  COALESCE(SUM(${gmvExpr}), 0) AS gmv, COUNT(*) AS orders
             FROM orders
            WHERE ${validWhere} AND substr(order_at, 1, 10) = $2
            GROUP BY hh`,
          [brand, todayIso]
        ),
        getGmvTarget(brand, todayIso.slice(0, 7)),
      ])

      const byDay = new Map(dailyRows.map(r => [r.bday, { gmv: Number(r.gmv), orders: Number(r.orders) }]))
      const todayStat = byDay.get(todayIso) ?? { gmv: 0, orders: 0 }
      const yestStat = byDay.get(yestIso) ?? { gmv: 0, orders: 0 }

      const past7 = dailyRows.filter(r => r.bday < todayIso).slice(0, 7)
      const avg7dGmv = past7.length > 0 ? past7.reduce((s, r) => s + Number(r.gmv), 0) / past7.length : 0
      const avg7dOrders = past7.length > 0 ? Math.round(past7.reduce((s, r) => s + Number(r.orders), 0) / past7.length) : 0

      const workdaysMonth = Math.max(1, businessDaysInMonth(todayIso.slice(0, 7)))
      const dailyTarget = tgt.amount && tgt.amount > 0 ? tgt.amount / workdaysMonth : 0

      const blocks: HourlyBlock[] = [
        { label: '08:00 – 10:00 WIB', gmv: 0, orders: 0 },
        { label: '10:00 – 12:00 WIB', gmv: 0, orders: 0 },
        { label: '12:00 – 14:00 WIB', gmv: 0, orders: 0 },
        { label: '> 14:00 (Masuk Besok)', gmv: 0, orders: 0, muted: true },
      ]
      for (const hr of hourRows) {
        const h = Number(hr.hh)
        const idx = h < 10 ? 0 : h < 12 ? 1 : h < 14 ? 2 : 3
        blocks[idx].gmv += Number(hr.gmv)
        blocks[idx].orders += Number(hr.orders)
      }

      setData({
        todayIso,
        yesterdayIso: yestIso,
        todayLabel: formatIndoDay(todayIso),
        todayGmv: todayStat.gmv,
        todayOrders: todayStat.orders,
        yesterdayGmv: yestStat.gmv,
        yesterdayOrders: yestStat.orders,
        avg7dGmv,
        avg7dOrders,
        dailyTarget,
        topCs: csRows.map(r => ({ cs: r.cs, gmv: Number(r.gmv), orders: Number(r.orders) })),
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

  const activeGmv = mode === 'today' ? data.todayGmv : mode === 'yesterday' ? data.yesterdayGmv : data.avg7dGmv
  const activeOrders = mode === 'today' ? data.todayOrders : mode === 'yesterday' ? data.yesterdayOrders : data.avg7dOrders
  const activeAov = activeOrders > 0 ? activeGmv / activeOrders : 0
  const vsYestPct = data.yesterdayGmv > 0 ? ((data.todayGmv - data.yesterdayGmv) / data.yesterdayGmv) * 100 : null
  const targetPct = data.dailyTarget > 0 ? (activeGmv / data.dailyTarget) * 100 : null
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
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
              Hari bisnis cutoff 14:00 WIB · Sinkron Soscom tiap 5 menit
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
              {mode === 'today' ? 'Omzet Hari Ini' : mode === 'yesterday' ? `Omzet Kemarin (${data.yesterdayIso})` : 'Rata-rata 7 Hari Kerja'} · {brand.toUpperCase()} (Tim Repeat · Net)
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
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
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Order Sah</div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 3 }}>{activeOrders.toLocaleString('id-ID')} order</div>
              </div>
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>AOV</div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 3 }}>{formatRupiah(activeAov)}</div>
              </div>
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>Rata-rata 7 HK</div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 3 }}>{formatRupiah(data.avg7dGmv)}</div>
              </div>
            </div>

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
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{idx + 1}. {c.cs}</span>
                    <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                      {formatRupiah(c.gmv)} <span style={{ fontWeight: 500, color: 'var(--color-text-muted)' }}>· {c.orders} ord</span>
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
            <span style={{ fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>Aliran Omzet per Blok Jam (WIB)</span>
            <span>Cutoff 14:00 WIB</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : 'repeat(4, 1fr)', gap: 10 }}>
            {data.hourly.map(h => (
              <div key={h.label} style={{ padding: '8px 10px', borderRadius: 9, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: h.muted ? 'var(--color-text-muted)' : 'var(--color-text-secondary)' }}>{h.label}</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: h.muted ? 'var(--color-text-muted)' : 'var(--color-text-primary)' }}>
                  {formatRupiah(h.gmv)} <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-muted)' }}>({h.orders})</span>
                </div>
                <div style={{ height: 5, borderRadius: 999, background: 'var(--color-border)', overflow: 'hidden' }}>
                  <div style={{
                    height: '100%',
                    width: `${h.gmv > 0 ? Math.max(6, (h.gmv / maxHourGmv) * 100) : 0}%`,
                    background: h.muted ? '#94A3B8' : 'var(--color-primary)',
                    borderRadius: 999,
                  }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
