import { useEffect, useState, useSyncExternalStore } from 'react'
import AchievementCard from '../components/AchievementCard'
import { UserCheck, MessageCircle, AlertTriangle, ClipboardList, Wallet, TrendingUp, ShoppingBag, PackageX, ArrowUpRight, ArrowDownRight, Repeat } from 'lucide-react'
import { message } from '@tauri-apps/plugin-dialog'
import { getActivityCountForDate, getSummaryByDate, type TrackerStatus } from '../lib/trackerQueries'
import { getScheduleCounts, getScheduleList, markScheduleDone } from '../lib/scheduleQueries'
import { buildDashboardTasks, type DashboardTask } from '../lib/dashboardTasks'
import { getReturnAlertCount, getReturnAlerts } from '../lib/returnAlertQueries'
import MarkDoneDialog from '../components/MarkDoneDialog'
import TaskCardGrid from '../components/TaskCardGrid'
import { waLink } from '../lib/phone'
import { getCSPerformance, getOmzetTerancam, getMoMDailySeries, toCumulative, sameDayDelta, getConversionSeries, toConversionPercent, CONVERSION_KPI_PERCENT, getTargetStatus, type DashboardPeriod, type CSPerformance, type MoMSeries, type SameDayDelta, type ConversionSeries, type TargetStatus } from '../lib/dashboardQueries'
import { getActiveBrand, subscribeActiveBrand } from '../../lib/brandStore'
import { getSegmentCounts, type SegmentCount } from '../lib/dashboardQueries'
import TargetCard from '../components/TargetCard'
import CsDailyRevenueCard from '../components/CsDailyRevenueCard'
import CltvCard from '../components/CltvCard'
import Select from '../../components/Select'
import DatePicker from '../../components/DatePicker'
import MoMChart from '../components/MoMChart'
import DashboardMobile from '../components/mobile/DashboardMobile'
import { useNarrow } from '../lib/useNarrow'

const SEGMENT_META: Record<string, { label: string, color: string }> = {
  new_customer: { label: 'New Customer', color: '#8B5CF6' },
  developing: { label: 'Developing', color: '#3B82F6' },
  active: { label: 'Active', color: '#06B6D4' },
  loyal: { label: 'Loyal', color: '#10B981' },
  at_risk: { label: 'At-Risk', color: '#F97316' },
  lost: { label: 'Lost', color: '#EF4444' },
  unsegmented: { label: 'Belum Tersegmentasi', color: '#94A3B8' },
}
const SEGMENT_ORDER = ['new_customer', 'developing', 'active', 'loyal', 'at_risk', 'lost', 'unsegmented']

interface ReturnAlertPreview {
  id: number
  customer_name: string | null
  category: string
}

const CATEGORY_LABELS: Record<string, string> = {
  problem: 'Bermasalah di Jalan', return_process: 'Dalam Proses Return', returned: 'Sudah Kembali Gudang',
}

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

// Axis-sized rupiah: full formatting is far too wide for a Y tick.
function rupiahShort(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace('.', ',')}M`
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')}jt`
  if (abs >= 1_000) return `${Math.round(n / 1_000)}rb`
  return String(Math.round(n))
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'long' })
}

function DeltaChip({ delta, format }: { delta: SameDayDelta, format: (n: number) => string }) {
  const up = delta.diff >= 0
  const color = delta.diff === 0 ? 'var(--color-text-secondary)' : up ? 'var(--color-success)' : 'var(--color-danger)'
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 8, fontSize: 11, fontWeight: 600, color }}>
      <Icon size={13} />
      <span>{up ? '+' : '−'}{format(Math.abs(delta.diff))}</span>
      <span style={{ color: 'var(--color-text-muted)', fontWeight: 500 }}>
        {delta.pct === null ? '' : `(${up ? '+' : '−'}${Math.abs(delta.pct).toFixed(0)}%) `}vs periode sama bulan lalu
      </span>
    </div>
  )
}

export default function Dashboard() {
  // Di web data mengikuti workspace aktif, jadi pilihan Semua Brand desktop tidak ada.
  const brand = (useSyncExternalStore(subscribeActiveBrand, getActiveBrand) ?? '') as 'amura' | 'reglow' | ''
  const [period, setPeriod] = useState<'today' | 'this_month' | 'all_time' | 'custom'>('this_month')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [stats, setStats] = useState<{ onboardingToday: number, followUpPending: number, returnActive: number, trackerToday: number } | null>(null)
  const [taskRows, setTaskRows] = useState<DashboardTask[]>([])
  const [markDoneTask, setMarkDoneTask] = useState<DashboardTask | null>(null)
  const [returnPreview, setReturnPreview] = useState<ReturnAlertPreview[]>([])
  const [trackerSummary, setTrackerSummary] = useState<Record<string, number>>({})
  const [segmentCounts, setSegmentCounts] = useState<SegmentCount[]>([])
  const [csPerf, setCsPerf] = useState<CSPerformance>({ gmv: 0, aov: 0, closingCount: 0 })
  const [omzetTerancam, setOmzetTerancam] = useState(0)
  const [momSeries, setMomSeries] = useState<MoMSeries | null>(null)
  const [conversion, setConversion] = useState<ConversionSeries | null>(null)
  const [targetStatus, setTargetStatus] = useState<TargetStatus | null>(null)
  const narrow = useNarrow()
  useEffect(() => {
    (async () => {
      const today = new Date().toISOString().slice(0, 10)
      const brandFilter = brand ? { brand } : {}
      // Same CS-scope + per-stage overdue cutoff as the Onboarding/Follow Up pages themselves
      // (scheduleQueries.ts's buildWhere) — this used to be hand-rolled SQL here with no cutoff,
      // so these cards and the "urgent" table below could show orders hundreds of days overdue
      // and wildly disagree with what the actual pages showed under "Semua".
      const obCounts = await getScheduleCounts('onboarding', { statuses: ['belum'], ...brandFilter })
      const fuCounts = await getScheduleCounts('follow_ups', { statuses: ['belum'], ...brandFilter })
      const raCount = await getReturnAlertCount({ isHandled: false, ...brandFilter })
      const trCount = await getActivityCountForDate(today)
      setStats({ onboardingToday: obCounts.all, followUpPending: fuCounts.all, returnActive: raCount, trackerToday: trCount })

      const urgentOb = await getScheduleList('onboarding', { statuses: ['belum'], ...brandFilter })
      const urgentFu = await getScheduleList('follow_ups', { statuses: ['belum'], ...brandFilter })
      const merged = [
        ...buildDashboardTasks(urgentOb, 'onboarding'),
        ...buildDashboardTasks(urgentFu, 'follow_ups'),
      ].sort((a, b) => a.sisaHari - b.sisaHari)
      setTaskRows(merged)

      const returnRows = await getReturnAlerts({ isHandled: false, ...brandFilter })
      setReturnPreview(returnRows.slice(0, 3).map(r => ({ id: r.id, customer_name: r.customer_name, category: r.category })))

      setTrackerSummary(await getSummaryByDate(today))

      setSegmentCounts(await getSegmentCounts(brand || undefined))
    })()
  }, [brand])

  useEffect(() => {
    (async () => {
      const brandFilter = brand ? { brand } : undefined
      const dashboardPeriod: DashboardPeriod = period === 'custom' ? { from: customFrom, to: customTo } : period
      setCsPerf(await getCSPerformance({ period: dashboardPeriod, brand: brandFilter?.brand }))
      setOmzetTerancam(await getOmzetTerancam({ brand: brandFilter?.brand }))
    })()
  }, [brand, period, customFrom, customTo])

  useEffect(() => {
    getTargetStatus(brand || undefined).then(setTargetStatus).catch(e => console.error('target status', e))
  }, [brand])

  // The MoM charts and the delta chips are always "this month vs last month" — they deliberately
  // ignore the period dropdown, which only drives the stat-card numbers above them.
  useEffect(() => {
    (async () => {
      setMomSeries(await getMoMDailySeries(brand ? { brand } : {}))
      setConversion(await getConversionSeries(brand ? { brand } : {}))
    })()
  }, [brand])

  async function refreshScheduleStats() {
    const brandFilter = brand ? { brand } : {}
    const [obCounts, fuCounts] = await Promise.all([
      getScheduleCounts('onboarding', { statuses: ['belum'], ...brandFilter }),
      getScheduleCounts('follow_ups', { statuses: ['belum'], ...brandFilter }),
    ])
    setStats(prev => prev ? { ...prev, onboardingToday: obCounts.all, followUpPending: fuCounts.all } : prev)
  }

  async function handleMarkDoneConfirm(channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string) {
    const t = markDoneTask
    if (!t) return
    try {
      await markScheduleDone(t.table, t.id, channel, status, note)
    } catch (e) {
      await message(`Gagal menandai selesai: ${String(e)}`, { title: 'Tandai Selesai', kind: 'error' })
      return // card stays — do NOT remove on failure
    }
    setTaskRows(prev => prev.filter(x => !(x.table === t.table && x.id === t.id)))
    setMarkDoneTask(null)
    // Best-effort refresh of the two schedule stat cards only (onboardingToday, followUpPending).
    refreshScheduleStats().catch(() => {})
  }

  if (!stats) {
    return <div style={{ color: 'var(--color-text-secondary)', padding: 24 }}>Memuat dashboard...</div>
  }

  const momCurrent = momSeries ? toCumulative(momSeries.current) : []
  const momPrevious = momSeries ? toCumulative(momSeries.previous) : []
  const curMonthLabel = momSeries ? monthLabel(momSeries.currentMonth) : ''
  const prevMonthLabel = momSeries ? monthLabel(momSeries.previousMonth) : ''
  // Comparing month-to-date against the same stretch of last month only makes sense while the
  // cards themselves show the running month.
  // Conversion: the denominator is fixed for the whole month (last month's first-buyer cohort),
  // so "converted so far" is just the cumulative curve read at today.
  const convCurrentPct = conversion ? toConversionPercent(conversion.current) : []
  const convPreviousPct = conversion ? toConversionPercent(conversion.previous) : []
  const convDay = conversion ? Math.min(conversion.today, conversion.current.convertedByDay.length) : 0
  const convConverted = conversion ? (conversion.current.convertedByDay[convDay - 1] ?? 0) : 0
  const convSize = conversion?.current.cohortSize ?? 0
  const convPct = convSize > 0 ? (convConverted / convSize) * 100 : 0
  // Ceil, not round: 10% of 84 is 8.4 customers and converting 8 is not hitting the target.
  const convTarget = Math.ceil(convSize * (CONVERSION_KPI_PERCENT / 100))
  const convShortfall = Math.max(convTarget - convConverted, 0)
  const convCohortLabel = conversion ? monthLabel(conversion.current.cohortMonth) : ''
  const convCurLabel = conversion ? monthLabel(conversion.current.conversionMonth) : ''
  const convPrevLabel = conversion ? monthLabel(conversion.previous.conversionMonth) : ''

  const showDelta = momSeries !== null && period === 'this_month'
  const gmvDelta = showDelta ? sameDayDelta(momSeries!, 'gmv') : null
  const aovDelta = showDelta ? sameDayDelta(momSeries!, 'aov') : null
  const closingDelta = showDelta ? sameDayDelta(momSeries!, 'closingCount') : null

  const cards = [
    { label: 'Onboarding Hari Ini', value: stats.onboardingToday, icon: UserCheck, color: stats.onboardingToday > 0 ? 'var(--color-warning)' : 'var(--color-text-primary)' },
    { label: 'Follow Up Tertunda', value: stats.followUpPending, icon: MessageCircle, color: stats.followUpPending > 0 ? 'var(--color-danger)' : 'var(--color-text-primary)' },
    { label: 'Return Alert Aktif', value: stats.returnActive, icon: AlertTriangle, color: stats.returnActive > 0 ? 'var(--color-danger)' : 'var(--color-text-primary)' },
    { label: 'Daily Tracker Hari Ini', value: stats.trackerToday > 0 ? `${stats.trackerToday} entri` : 'Belum diisi', icon: ClipboardList, color: stats.trackerToday > 0 ? 'var(--color-success)' : 'var(--color-danger)' },
  ]

  const markDoneDialog = markDoneTask && (
    <MarkDoneDialog
      everproInfo={markDoneTask.everproBroadcastName
        ? { broadcast_name: markDoneTask.everproBroadcastName, created_at_wib: markDoneTask.everproCreatedAt ?? '' }
        : null}
      onConfirm={handleMarkDoneConfirm}
      onCancel={() => setMarkDoneTask(null)}
    />
  )

  // Layar sempit: urutan dibalik, tugas hari ini paling atas (desain FTWeb Mobile v2).
  if (narrow) {
    return (
      <>
        <DashboardMobile d={{
          stats,
          tasks: taskRows,
          onMarkDone: t => setMarkDoneTask(t),
          onChatWa: t => { if (t.customerPhone) window.open(waLink(t.customerPhone), '_blank') },
          targetStatus,
          period,
          setPeriod,
          customRange: (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              <DatePicker value={customFrom} onChange={setCustomFrom} placeholder="Dari tanggal" />
              <DatePicker value={customTo} onChange={setCustomTo} placeholder="Sampai tanggal" />
            </div>
          ),
          perf: { gmv: rupiah(csPerf.gmv), aov: rupiah(csPerf.aov), closing: String(csPerf.closingCount), terancam: rupiah(omzetTerancam), terancamDanger: omzetTerancam > 0 },
          deltas: { gmv: gmvDelta, aov: aovDelta, closing: closingDelta },
          formatRupiah: rupiah,
          mom: momSeries ? {
            today: momSeries.today, curLabel: curMonthLabel, prevLabel: prevMonthLabel, rupiahShort,
            gmv: [momCurrent.map(p => p.gmv), momPrevious.map(p => p.gmv)],
            closing: [momCurrent.map(p => p.closingCount), momPrevious.map(p => p.closingCount)],
            aov: [momCurrent.map(p => p.aov), momPrevious.map(p => p.aov)],
          } : null,
          conversion: conversion ? { pct: convPct, converted: convConverted, size: convSize, kpi: conversion.kpiPercent, shortfall: convShortfall, cohortLabel: convCohortLabel } : null,
          returns: returnPreview,
          categoryLabels: CATEGORY_LABELS,
          tracker: trackerSummary,
          cltv: brand ? <CltvCard brand={brand} /> : null,
          segments: SEGMENT_ORDER.map(seg => ({ key: seg, label: SEGMENT_META[seg].label, color: SEGMENT_META[seg].color, count: segmentCounts.find(s => s.segment === seg)?.count ?? 0 })),
        }} />
        {markDoneDialog}
      </>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        {period === 'custom' && (
          <>
            <DatePicker value={customFrom} onChange={setCustomFrom} style={{ width: 150 }} placeholder="Dari tanggal" />
            <DatePicker value={customTo} onChange={setCustomTo} style={{ width: 150 }} placeholder="Sampai tanggal" />
          </>
        )}
        <Select value={period} onChange={v => setPeriod(v as 'today' | 'this_month' | 'all_time' | 'custom')} style={{ width: 160 }}>
          <option value="today">Hari Ini</option>
          <option value="this_month">Bulan Ini</option>
          <option value="all_time">All Time</option>
          <option value="custom">Custom</option>
        </Select>
      </div>

      <AchievementCard />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 16 }}>
        {cards.map(c => {
          const Icon = c.icon
          return (
            <div key={c.label} style={{
              background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12,
              padding: 18, boxShadow: 'var(--shadow-sm)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <div style={{
                  width: 34, height: 34, borderRadius: 9, background: 'var(--color-primary-subtle)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-primary)',
                }}><Icon size={17} /></div>
              </div>
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{c.label}</div>
              <div style={{ fontSize: 28, fontWeight: 700, lineHeight: 1, color: c.color }}>{c.value}</div>
            </div>
          )
        })}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 16 }}>
        {[
          { label: 'GMV Finance', value: rupiah(csPerf.gmv), icon: Wallet, color: 'var(--color-text-primary)', delta: gmvDelta, deltaFormat: rupiah },
          { label: 'AOV', value: rupiah(csPerf.aov), icon: TrendingUp, color: 'var(--color-text-primary)', delta: aovDelta, deltaFormat: rupiah },
          { label: 'Closingan CS', value: String(csPerf.closingCount), icon: ShoppingBag, color: 'var(--color-text-primary)', delta: closingDelta, deltaFormat: (n: number) => String(Math.round(n)) },
          { label: 'Omzet Terancam', value: rupiah(omzetTerancam), icon: PackageX, color: omzetTerancam > 0 ? 'var(--color-danger)' : 'var(--color-text-primary)', delta: null, deltaFormat: rupiah },
        ].map(c => {
          const Icon = c.icon
          return (
            <div key={c.label} style={{
              background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12,
              padding: 18, boxShadow: 'var(--shadow-sm)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <div style={{
                  width: 34, height: 34, borderRadius: 9, background: 'var(--color-primary-subtle)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-primary)',
                }}><Icon size={17} /></div>
              </div>
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{c.label}</div>
              <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1, color: c.color }}>{c.value}</div>
              {c.delta && <DeltaChip delta={c.delta} format={c.deltaFormat} />}
            </div>
          )
        })}
      </div>

      <TargetCard status={targetStatus} />

      <CsDailyRevenueCard brand={brand} />

      {momSeries && (
        <div style={{ display: 'flex', gap: 16, alignItems: 'stretch', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 62%', display: 'flex', minWidth: 320 }}>
            <MoMChart
              title={`GMV Finance Kumulatif: ${curMonthLabel} vs ${prevMonthLabel}`}
              current={momCurrent.map(p => p.gmv)}
              previous={momPrevious.map(p => p.gmv)}
              today={momSeries.today}
              currentLabel={curMonthLabel}
              previousLabel={prevMonthLabel}
              formatAxis={rupiahShort}
              formatValue={rupiah}
              height={320}
            />
          </div>
          <div style={{ flex: '1 1 34%', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 280 }}>
            <MoMChart
              title="Closingan Kumulatif"
              current={momCurrent.map(p => p.closingCount)}
              previous={momPrevious.map(p => p.closingCount)}
              today={momSeries.today}
              currentLabel={curMonthLabel}
              previousLabel={prevMonthLabel}
              formatAxis={n => String(Math.round(n))}
              formatValue={n => `${Math.round(n)} closing`}
              height={152}
            />
            <MoMChart
              title="AOV Kumulatif"
              current={momCurrent.map(p => p.aov)}
              previous={momPrevious.map(p => p.aov)}
              today={momSeries.today}
              currentLabel={curMonthLabel}
              previousLabel={prevMonthLabel}
              formatAxis={rupiahShort}
              formatValue={rupiah}
              height={152}
            />
          </div>
        </div>
      )}

      {conversion && (
        <div style={{ display: 'flex', gap: 16, alignItems: 'stretch', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 62%', display: 'flex', minWidth: 320 }}>
            <MoMChart
              title={`Konversi New \u2192 Repeat: ${convCurLabel} vs ${convPrevLabel}`}
              current={convCurrentPct}
              previous={convPreviousPct}
              today={conversion.today}
              currentLabel={convCurLabel}
              previousLabel={convPrevLabel}
              formatAxis={n => `${Math.round(n)}%`}
              formatValue={n => `${n.toFixed(1).replace('.', ',')}%`}
              referenceLine={{ value: conversion.kpiPercent, label: `KPI ${conversion.kpiPercent}%` }}
              height={260}
            />
          </div>
          <div style={{
            flex: '1 1 34%', minWidth: 280, background: 'var(--color-surface)',
            border: '1px solid var(--color-border)', borderRadius: 12, padding: 16, boxShadow: 'var(--shadow-sm)',
            display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Repeat size={15} color="var(--color-primary)" />
              <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>
                Konversi New &rarr; Repeat
              </h2>
            </div>

            <div style={{ fontSize: 34, fontWeight: 700, color: 'var(--color-text-primary)', lineHeight: 1.1 }}>
              {convPct.toFixed(1).replace('.', ',')}%
            </div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              <strong style={{ color: 'var(--color-text-primary)' }}>{convConverted}</strong> dari{' '}
              <strong style={{ color: 'var(--color-text-primary)' }}>{convSize}</strong> customer baru {convCohortLabel}
            </div>

            <div style={{ height: 8, background: 'var(--color-border)', borderRadius: 999, overflow: 'hidden' }}>
              <div style={{
                width: `${Math.min((convPct / conversion.kpiPercent) * 100, 100)}%`, height: '100%',
                background: convPct >= conversion.kpiPercent ? 'var(--color-success)' : 'var(--color-primary)',
                borderRadius: 999,
              }} />
            </div>

            <div style={{
              fontSize: 12, fontWeight: 600,
              color: convPct >= conversion.kpiPercent ? 'var(--color-success)' : 'var(--color-text-secondary)',
            }}>
              {convSize === 0
                ? `Belum ada customer baru di ${convCohortLabel} untuk dikonversi`
                : convPct >= conversion.kpiPercent
                  ? `KPI ${conversion.kpiPercent}% tercapai`
                  : `Kurang ${convShortfall} customer lagi untuk KPI ${conversion.kpiPercent}%`}
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 300px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, padding: 16, boxShadow: 'var(--shadow-sm)' }}>
            <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 10px' }}>Return Alert</h2>
            {returnPreview.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Tidak ada return alert aktif.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {returnPreview.map(r => (
                  <div key={r.id} style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                    <strong style={{ color: 'var(--color-text-primary)' }}>{r.customer_name}</strong> · {CATEGORY_LABELS[r.category] ?? r.category}
                  </div>
                ))}
              </div>
            )}
          </div>

          {brand && <CltvCard brand={brand} />}

          <div style={{ flex: '1 1 300px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, padding: 16, boxShadow: 'var(--shadow-sm)' }}>
            <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 10px' }}>Daily Tracker Hari Ini</h2>
            {Object.keys(trackerSummary).length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Belum ada entri.</div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {Object.entries(trackerSummary).map(([status, c]) => (
                  <span key={status} style={{ fontSize: 11, fontWeight: 600, padding: '4px 9px', borderRadius: 7, background: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' }}>{status}: {c}</span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div style={{
          width: '100%', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12,
          padding: 16, boxShadow: 'var(--shadow-sm)',
        }}>
          <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 12px' }}>Tugas Hari Ini</h2>
          <TaskCardGrid
            tasks={taskRows}
            onMarkDone={t => setMarkDoneTask(t)}
            onChatWa={t => { if (t.customerPhone) window.open(waLink(t.customerPhone), '_blank') }}
          />
        </div>

      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {SEGMENT_ORDER.map(seg => {
          const data = segmentCounts.find(s => s.segment === seg)
          const meta = SEGMENT_META[seg]
          return (
            <div key={seg} style={{
              flex: '1 1 140px', padding: '10px 14px', borderRadius: 10, borderLeft: `3px solid ${meta.color}`,
              background: 'var(--color-surface)', border: '1px solid var(--color-border)',
            }}>
              <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 2 }}>{meta.label}</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>{data?.count ?? 0}</div>
            </div>
          )
        })}
      </div>

      {markDoneDialog}
    </div>
  )
}
