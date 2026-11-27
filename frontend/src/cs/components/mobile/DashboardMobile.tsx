import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import AchievementCard from '../AchievementCard'
import TargetCard from '../TargetCard'
import MoMChart from '../MoMChart'
import TaskListMobile from './TaskListMobile'
import type { DashboardTask } from '../../lib/dashboardTasks'
import type { SameDayDelta, TargetStatus } from '../../lib/dashboardQueries'
import { MBar, MBadge, MChips, MEmpty, MGrid, MList, MPage, MRow, MSection, MSegmented, MStat, MTitle, mHeroCard } from './ui'

export type DashPeriod = 'today' | 'this_month' | 'all_time' | 'custom'

export interface DashboardMobileData {
  stats: { onboardingToday: number, followUpPending: number, returnActive: number, trackerToday: number }
  tasks: DashboardTask[]
  onMarkDone: (t: DashboardTask) => void
  onChatWa: (t: DashboardTask) => void
  targetStatus: TargetStatus | null
  period: DashPeriod
  setPeriod: (p: DashPeriod) => void
  customRange: ReactNode
  perf: { gmv: string, aov: string, closing: string, terancam: string, terancamDanger: boolean }
  deltas: { gmv: SameDayDelta | null, aov: SameDayDelta | null, closing: SameDayDelta | null }
  formatRupiah: (n: number) => string
  mom: null | {
    today: number, curLabel: string, prevLabel: string
    gmv: [number[], number[]], closing: [number[], number[]], aov: [number[], number[]]
    rupiahShort: (n: number) => string
  }
  conversion: null | {
    pct: number, converted: number, size: number, kpi: number, shortfall: number, cohortLabel: string
  }
  returns: { id: number, customer_name: string | null, category: string }[]
  categoryLabels: Record<string, string>
  tracker: Record<string, number>
  cltv: ReactNode
  segments: { key: string, label: string, color: string, count: number }[]
}

function Delta({ delta, format }: { delta: SameDayDelta | null, format: (n: number) => string }) {
  if (!delta) return null
  const up = delta.diff >= 0
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: delta.diff === 0 ? 'var(--color-text-secondary)' : up ? 'var(--color-success)' : 'var(--color-danger)', fontWeight: 600 }}>
      <Icon size={12} />{up ? '+' : '−'}{format(Math.abs(delta.diff))} vs bln lalu
    </span>
  )
}

type Metric = 'gmv' | 'closing' | 'aov'

/** Dashboard CS di HP: tugas hari ini paling atas, angka performa di bawahnya. */
export default function DashboardMobile({ d }: { d: DashboardMobileData }) {
  const navigate = useNavigate()
  const [metric, setMetric] = useState<Metric>('gmv')
  const s = d.stats
  const today = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })
  const late = d.tasks.filter(t => t.urgency === 'telat').length

  const quick = [
    { label: 'Onboarding hari ini', value: s.onboardingToday, color: s.onboardingToday > 0 ? 'var(--color-warning)' : undefined, to: '/onboarding' },
    { label: 'Follow up tertunda', value: s.followUpPending, color: s.followUpPending > 0 ? 'var(--color-danger)' : undefined, to: '/follow-up' },
    { label: 'Return alert aktif', value: s.returnActive, color: s.returnActive > 0 ? 'var(--color-danger)' : undefined, to: '/return-alert' },
    { label: 'Daily Tracker', value: s.trackerToday > 0 ? `${s.trackerToday} entri` : 'Belum diisi', color: s.trackerToday > 0 ? 'var(--color-success)' : 'var(--color-danger)', to: '/daily-tracker' },
  ]

  const metricMeta: Record<Metric, { title: string, axis: (n: number) => string, value: (n: number) => string }> = {
    gmv: { title: 'GMV Finance', axis: d.mom?.rupiahShort ?? String, value: d.formatRupiah },
    closing: { title: 'Closingan', axis: n => String(Math.round(n)), value: n => `${Math.round(n)} closing` },
    aov: { title: 'AOV', axis: d.mom?.rupiahShort ?? String, value: d.formatRupiah },
  }
  const m = metricMeta[metric]
  const c = d.conversion

  return (
    <MPage>
      <MTitle title="Dashboard" sub={today} />

      <MGrid>
        {quick.map(q => <MStat key={q.label} label={q.label} value={q.value} color={q.color} onClick={() => navigate(q.to)} />)}
      </MGrid>

      <MSection title="Tugas hari ini" action={<span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{d.tasks.length} tugas{late > 0 && <> · <b style={{ color: 'var(--color-danger)' }}>{late} telat</b></>}</span>}>
        <TaskListMobile tasks={d.tasks} onMarkDone={d.onMarkDone} onChatWa={d.onChatWa} />
      </MSection>

      <AchievementCard />

      <TargetCard status={d.targetStatus} />

      <MSection title="Performa saya">
        <MSegmented<DashPeriod> label="Periode" value={d.period} onChange={d.setPeriod} options={[
          { value: 'today', label: 'Hari Ini' }, { value: 'this_month', label: 'Bulan Ini' },
          { value: 'all_time', label: 'All Time' }, { value: 'custom', label: 'Custom' },
        ]} />
        {d.period === 'custom' && d.customRange}
        <MGrid>
          <MStat label="GMV Finance" value={d.perf.gmv} hint={<Delta delta={d.deltas.gmv} format={d.formatRupiah} />} />
          <MStat label="AOV" value={d.perf.aov} hint={<Delta delta={d.deltas.aov} format={d.formatRupiah} />} />
          <MStat label="Closingan" value={d.perf.closing} hint={<Delta delta={d.deltas.closing} format={n => String(Math.round(n))} />} />
          <MStat label="Omzet terancam" value={d.perf.terancam} color={d.perf.terancamDanger ? 'var(--color-danger)' : undefined} />
        </MGrid>
      </MSection>

      {d.mom && (
        <MSection title={`${m.title} kumulatif`} sub={`${d.mom.curLabel} dibanding ${d.mom.prevLabel} di tanggal yang sama`}>
          <MChips<Metric> label="Pilih angka" value={metric} onChange={setMetric} options={[
            { value: 'gmv', label: 'GMV' }, { value: 'closing', label: 'Closingan' }, { value: 'aov', label: 'AOV' },
          ]} />
          <div style={{ display: 'flex' }}>
            <MoMChart
              title={`${m.title} kumulatif`}
              current={d.mom[metric][0]}
              previous={d.mom[metric][1]}
              today={d.mom.today}
              currentLabel={d.mom.curLabel}
              previousLabel={d.mom.prevLabel}
              formatAxis={m.axis}
              formatValue={m.value}
              height={200}
            />
          </div>
        </MSection>
      )}

      {c && (
        <div style={{ ...mHeroCard, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Konversi New → Repeat</h2>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 30, fontWeight: 700, color: 'var(--color-text-primary)' }}>{c.pct.toFixed(1).replace('.', ',')}%</span>
            <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}><b style={{ color: 'var(--color-text-primary)' }}>{c.converted}</b> dari <b style={{ color: 'var(--color-text-primary)' }}>{c.size}</b> customer baru {c.cohortLabel}</span>
          </div>
          <MBar pct={c.kpi > 0 ? (c.pct / c.kpi) * 100 : 0} color={c.pct >= c.kpi ? 'var(--color-success)' : 'var(--color-primary)'} height={10} />
          <div style={{ fontSize: 13, fontWeight: 600, color: c.pct >= c.kpi ? 'var(--color-success)' : 'var(--color-text-secondary)' }}>
            {c.size === 0 ? `Belum ada customer baru di ${c.cohortLabel} untuk dikonversi`
              : c.pct >= c.kpi ? `KPI ${c.kpi}% tercapai` : `Kurang ${c.shortfall} customer lagi untuk KPI ${c.kpi}%`}
          </div>
        </div>
      )}

      <MSection title="Return alert" action={<button type="button" onClick={() => navigate('/return-alert')} style={{ minHeight: 44, border: 'none', background: 'transparent', color: 'var(--color-primary-text)', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Lihat semua</button>}>
        {d.returns.length === 0 ? <MEmpty>Tidak ada return alert aktif.</MEmpty> : (
          <MList>
            {d.returns.map((r, i) => (
              <MRow key={r.id} first={i === 0}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.customer_name ?? '(Tanpa nama)'}</span>
                <MBadge bg="var(--color-danger-subtle)" fg="var(--color-danger)">{d.categoryLabels[r.category] ?? r.category}</MBadge>
              </MRow>
            ))}
          </MList>
        )}
      </MSection>

      <MSection title="Daily Tracker hari ini">
        {Object.keys(d.tracker).length === 0 ? <MEmpty>Belum ada entri.</MEmpty> : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {Object.entries(d.tracker).map(([status, n]) => (
              <span key={status} style={{ padding: '6px 10px', borderRadius: 8, background: 'var(--color-surface)', border: '1px solid var(--color-border)', fontSize: 13, color: 'var(--color-text-secondary)' }}>
                {status} <b style={{ color: 'var(--color-text-primary)' }}>{n}</b>
              </span>
            ))}
          </div>
        )}
      </MSection>

      {d.cltv}

      <MSection title="Segmen pelanggan saya">
        <MGrid cols={3}>
          {d.segments.map(sg => (
            <div key={sg.key} style={{ padding: 12, borderRadius: 14, background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: sg.color, flexShrink: 0 }} />{sg.label}
              </div>
              <div style={{ marginTop: 4, fontSize: 20, fontWeight: 700, color: 'var(--color-text-primary)' }}>{sg.count}</div>
            </div>
          ))}
        </MGrid>
      </MSection>
    </MPage>
  )
}
