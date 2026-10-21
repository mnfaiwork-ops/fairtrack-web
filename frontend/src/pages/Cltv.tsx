import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  getCohortTrend, getStatusCounts, getConcentration, getSimulatorInputs, getSurvival, getOrderSteps,
  getEarliestCohortMonth, getOrderLadder, type CltvStatus, type OrderStepRow, type LadderRow,
} from '../lib/cltvQueries'
import { summarizeTrend, poolMonths, decomposeCltvChange, simulateCltv, simulateLadder, type CohortTrendRow, type SimulatorInputs } from '../lib/cltvMath'
import { getCltvRefreshedAt, subscribeCltvStatus, getCltvStatus } from '../lib/cltvEngine'
import type { UpsideKind } from '../lib/cltvUpside'
import {
  STATUS_PLAIN, weakestStep, survivalAt, concentrationBands, ringkasanSheets, polaBeliSheets, type Survival,
} from '../lib/cltvPresent'
import { saveXlsx, fileDateStamp } from '../lib/xlsxSave'
import { cardStyle } from '../lib/styles'
import CltvTrendChart from '../components/CltvTrendChart'
import CltvDataQualityBanner, { CltvRunningNote } from '../components/CltvDataQualityBanner'
import { Skeleton } from '../components/Skeleton'
import CltvKualitas from '../components/CltvKualitas'
import CltvBerpotensi from '../components/CltvBerpotensi'
import CltvRepeatLadder from '../components/CltvRepeatLadder'
import ExportXlsxButton from '../components/ExportXlsxButton'
import { rupiah, pct, monthLabel } from '../lib/cltvFormat'

const TABS = ['Ringkasan', 'Pola Beli', 'Kualitas Customer', 'Berpotensi'] as const
type Tab = typeof TABS[number]

export default function Cltv() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [tab, setTab] = useState<Tab>('Ringkasan')
  const [kind, setKind] = useState<UpsideKind>('telat_repeat')
  const [trend, setTrend] = useState<CohortTrendRow[] | null>(null)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)
  const [earliest, setEarliest] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { running, version } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)
  const shownBrand = useRef<string | null>(null)

  useEffect(() => {
    if (!brand) return
    // A finished refresh re-reads quietly; only a brand switch blanks the page.
    if (shownBrand.current !== brand) {
      shownBrand.current = brand
      setTrend(null)
      setEarliest(null)
      setRefreshedAt(null)
    }
    setError(null)
    let cancelled = false
    ;(async () => {
      try {
        const [t, e, r] = await Promise.all([getCohortTrend(brand), getEarliestCohortMonth(brand), getCltvRefreshedAt()])
        if (cancelled) return
        setTrend(t)
        setEarliest(e)
        setRefreshedAt(r)
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => { cancelled = true }
  }, [brand, version])

  const summary = useMemo(() => (trend ? summarizeTrend(trend) : null), [trend])
  // The last 3 cohort months with a mature 12-month value: the window the decomposition, simulator,
  // survival and the headline all describe.
  const recentMature = useMemo(() => (trend ?? []).filter(r => r.cltv_12m != null).slice(-3), [trend])
  const baseMature = useMemo(() => (trend ?? []).filter(r => r.cltv_12m != null).slice(-6, -3), [trend])

  // Ringkasan and Pola Beli point at a Berpotensi list; this opens it.
  function openList(k: UpsideKind) {
    setKind(k)
    setTab('Berpotensi')
  }

  if (!brand) return null
  if (error) {
    return <div style={{ ...cardStyle, padding: 24, fontSize: 14, color: 'var(--color-danger)' }}>Gagal memuat CLTV: {error}</div>
  }
  if (trend === null) return <Skeleton style={{ width: '100%', height: 320, borderRadius: 16 }} />
  if (trend.length === 0) {
    return (
      <div style={{ ...cardStyle, padding: 24, fontSize: 14, color: 'var(--color-text-secondary)' }}>
        {running
          ? 'CLTV sedang dihitung… (±20 detik)'
          : 'Belum ada data CLTV. Kalau order sudah ada, klik "Hitung ulang CLTV" di Pengaturan › Harga SKU.'}
      </div>
    )
  }

  return (
    <div className="focus-scope" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* The page title comes from AppShell's PAGE_TITLES map, like every other page. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <CltvDataQualityBanner brand={brand} no12mSince={summary?.latest12m ? null : earliest} refreshedAt={refreshedAt} />
        <CltvRunningNote />
        <nav aria-label="Bagian CLTV" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
          {TABS.map(t => {
            const on = tab === t
            return (
              <button key={t} type="button" aria-current={on ? 'page' : undefined} onClick={() => setTab(t)} style={{
                height: 40, padding: '0 14px', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14,
                fontWeight: on ? 700 : 500, color: on ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                borderBottom: `2px solid ${on ? 'var(--color-primary)' : 'transparent'}`, marginBottom: -1,
              }}>{t}</button>
            )
          })}
        </nav>
      </div>

      {tab === 'Ringkasan' && <Ringkasan brand={brand} trend={trend} summary={summary!} recent={recentMature} base={baseMature} onOpenList={openList} />}
      {tab === 'Pola Beli' && <PolaBeli brand={brand} recent={recentMature} onOpenList={openList} />}
      {tab === 'Kualitas Customer' && <CltvKualitas brand={brand} />}
      {tab === 'Berpotensi' && <CltvBerpotensi brand={brand} kind={kind} onKind={setKind} />}
    </div>
  )
}

function TabHead({ title, sub, action }: { title: string, sub: string, action?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
      <div>
        <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>{title}</h2>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)' }}>{sub}</p>
      </div>
      {action}
    </div>
  )
}

const cardH3 = { margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' } as const
const muted = { fontSize: 12, color: 'var(--color-text-secondary)' } as const
const linkBtn = {
  border: 'none', background: 'transparent', padding: 0, color: 'var(--color-primary)', fontSize: 12, fontWeight: 600,
  cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' as const,
}
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${rupiah(Math.abs(n))}`

function Ringkasan({ brand, trend, summary, recent, base, onOpenList }: {
  brand: 'amura' | 'reglow', trend: CohortTrendRow[], summary: ReturnType<typeof summarizeTrend>,
  recent: CohortTrendRow[], base: CohortTrendRow[], onOpenList: (k: UpsideKind) => void,
}) {
  const navigate = useNavigate()
  const [statuses, setStatuses] = useState<{ status: CltvStatus, n: number }[]>([])
  const [conc, setConc] = useState<{ top10: number | null, top20: number | null, top50: number | null } | null>(null)
  const [sim, setSim] = useState<SimulatorInputs | null>(null)
  const [repeatPts, setRepeatPts] = useState(5)
  const [gapDays, setGapDays] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const { version } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)

  useEffect(() => {
    let cancelled = false
    setError(null)
    ;(async () => {
      try {
        const [s, c, si] = await Promise.all([
          getStatusCounts(brand),
          getConcentration(brand),
          recent.length > 0 ? getSimulatorInputs(brand, recent[0].month, recent[recent.length - 1].month) : Promise.resolve(null),
        ])
        if (cancelled) return
        setStatuses(s)
        setConc(c)
        setSim(si)
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to load Ringkasan data:', err)
          setError(err instanceof Error ? err.message : String(err))
        }
      }
    })()
    return () => { cancelled = true }
  }, [brand, recent, version])

  const latest = summary.latest12m
  const delta = latest && summary.prev12mAvg != null ? latest.cltv - summary.prev12mAvg : null
  const pooledRecent = poolMonths(recent)
  const pooledBase = poolMonths(base)
  const decomp = pooledRecent && pooledBase ? decomposeCltvChange(pooledBase, pooledRecent) : null
  const simResult = sim ? simulateCltv(sim, { repeatPts, gapDaysShorter: gapDays }) : null
  const bands = concentrationBands(conc)
  const countOf = (s: CltvStatus) => statuses.find(r => r.status === s)?.n ?? 0
  const freqText = (n: number) => n.toFixed(2).replace('.', ',') + '×'

  if (error) return <div style={{ fontSize: 13, color: 'var(--color-danger)' }}>Gagal memuat data: {error}</div>

  const statusBoxes: { s: CltvStatus, action: ReactNode, tint?: boolean }[] = [
    { s: 'baru', action: <button type="button" style={linkBtn} onClick={() => onOpenList('kandidat_order_2')}>Lihat daftar Siap order ke-2</button> },
    { s: 'aktif', action: <span style={muted}>Tidak perlu tindakan</span> },
    { s: 'telat', tint: true, action: <button type="button" style={linkBtn} onClick={() => onOpenList('telat_repeat')}>Lihat daftar Telat beli lagi</button> },
    { s: 'berhenti', action: <button type="button" style={linkBtn} onClick={() => navigate('/blast-list-builder')}>Ajak kembali lewat Blast List</button> },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <TabHead
        title="Seberapa bernilai pelanggan kita?"
        sub="CLTV = total belanja satu pelanggan di 12 bulan pertamanya. Dihitung dari pelanggan yang order pertamanya sudah lewat 12 bulan."
        action={<ExportXlsxButton onExport={() => saveXlsx(`CLTV_Ringkasan_${brand}_${fileDateStamp()}.xlsx`, ringkasanSheets(trend, statuses, conc))} />}
      />

      <section style={{ ...cardStyle, padding: 20, display: 'flex', flexWrap: 'wrap', gap: 24 }}>
        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>Belanja per pelanggan, 12 bulan pertama</div>
          <div style={{ fontSize: 40, fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em', color: 'var(--color-text-primary)' }}>{latest ? rupiah(latest.cltv) : 'Belum ada'}</div>
          {delta != null && (
            <div style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>
              {delta >= 0 ? 'Naik' : 'Turun'} {rupiah(Math.abs(delta))} dibanding rata-rata 3 bulan sebelumnya
            </div>
          )}
          {latest ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: 12, borderRadius: 11, background: 'var(--color-surface-alt)', fontSize: 13, color: 'var(--color-text-primary)' }}>
                <span><b>{freqText(latest.freq)}</b> beli dalam 12 bulan</span>
                <span style={muted}>×</span>
                <span><b>{rupiah(latest.aov)}</b> per pembelian</span>
                <span style={muted}>=</span>
                <span><b>{rupiah(latest.cltv)}</b></span>
              </div>
              <div style={muted}>
                Pelanggan yang order pertamanya {monthLabel(latest.month)}
                {summary.latestRepeat3m ? ` · ${pct(summary.latestRepeat3m.rate)} beli lagi dalam 3 bulan (order pertama ${monthLabel(summary.latestRepeat3m.month)})` : ''}
              </div>
            </>
          ) : <div style={muted}>Belum ada pelanggan yang order pertamanya sudah lewat 12 bulan.</div>}
        </div>
        <div style={{ flex: '2 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h3 style={cardH3}>Per bulan order pertama</h3>
          <CltvTrendChart rows={trend.slice(-24)} />
        </div>
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={cardH3}>Kenapa naik atau turun</h3>
          {decomp && pooledRecent && pooledBase ? (
            <>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>3 bulan terakhir <b>{decomp.total >= 0 ? 'naik' : 'turun'} {rupiah(Math.abs(decomp.total))}</b> dibanding 3 bulan sebelumnya.</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span>Seberapa sering beli ({freqText(pooledBase.freq)} jadi {freqText(pooledRecent.freq)})</span><b>{signed(decomp.fromFrequency)}</b>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span>Nilai per beli ({rupiah(pooledBase.aov)} jadi {rupiah(pooledRecent.aov)})</span><b>{signed(decomp.fromAov)}</b>
                </div>
              </div>
            </>
          ) : <div style={muted}>Butuh minimal 6 bulan pelanggan yang sudah lewat 12 bulan.</div>}
        </section>

        <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={cardH3}>Kalau kita bisa…</h3>
          {sim && simResult ? (
            <>
              <label style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
                Menaikkan pelanggan yang beli lagi +{repeatPts} poin (sekarang {pct(sim.p2)})
                <input type="range" min={0} max={20} value={repeatPts} onChange={e => setRepeatPts(Number(e.target.value))} />
              </label>
              <label style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
                Mempercepat jarak beli {gapDays} hari (sekarang ±{Math.round(sim.gapDays)} hari)
                <input type="range" min={0} max={Math.max(0, Math.round(sim.gapDays) - 7)} value={gapDays} onChange={e => setGapDays(Number(e.target.value))} />
              </label>
              <div style={{ padding: '10px 12px', borderRadius: 11, background: 'var(--color-primary-subtle)', fontSize: 13, color: 'var(--color-text-primary)' }}>
                Belanja per pelanggan jadi <b>{rupiah(simResult.projected)}</b> ({signed(simResult.delta)})
              </div>
              <div style={muted}>Perkiraan dari {sim.n.toLocaleString('id-ID')} pelanggan di 3 bulan terakhir yang sudah lewat 12 bulan.</div>
            </>
          ) : <div style={muted}>Belum ada pelanggan yang sudah lewat 12 bulan.</div>}
        </section>

        <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={cardH3}>Siapa yang memegang belanja</h3>
          {conc ? (
            <>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}><b>10%</b> pelanggan teratas memegang <b>{pct(conc.top10, 0)}</b> dari semua belanja.</p>
              {bands.length > 0 && (
                <div style={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', background: 'var(--color-border)' }} aria-hidden="true">
                  <div style={{ width: `${bands[0] * 100}%`, background: 'var(--color-primary)' }} />
                  <div style={{ width: `${bands[1] * 100}%`, background: 'var(--color-primary)', opacity: 0.6 }} />
                  <div style={{ width: `${bands[2] * 100}%`, background: 'var(--color-primary)', opacity: 0.3 }} />
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, ...muted }}>
                <span>10% teratas: {pct(conc.top10, 0)}</span><span>20% teratas: {pct(conc.top20, 0)}</span><span>50% teratas: {pct(conc.top50, 0)}</span>
              </div>
            </>
          ) : <Skeleton style={{ width: '100%', height: 60 }} />}
        </section>
      </div>

      <section style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={cardH3}>Status pelanggan hari ini</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          {statusBoxes.map(b => (
            <div key={b.s} style={{ padding: 12, borderRadius: 11, background: b.tint ? 'var(--color-warning-subtle)' : 'var(--color-surface-alt)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={muted}>{STATUS_PLAIN[b.s]}</span>
              <span style={{ fontSize: 20, fontWeight: 700, color: 'var(--color-text-primary)' }}>{statuses.length ? countOf(b.s).toLocaleString('id-ID') : '…'}</span>
              {b.action}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function PolaBeli({ brand, recent, onOpenList }: { brand: 'amura' | 'reglow', recent: CohortTrendRow[], onOpenList: (k: UpsideKind) => void }) {
  const [survival, setSurvival] = useState<Survival | null>(null)
  const [steps, setSteps] = useState<OrderStepRow[] | null>(null)
  const [ladder, setLadder] = useState<LadderRow[] | null>(null)
  const [upliftPct, setUpliftPct] = useState(25)
  const [error, setError] = useState<string | null>(null)
  const { version } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)

  useEffect(() => {
    let cancelled = false
    setError(null)
    ;(async () => {
      try {
        const [s, st, ld] = await Promise.all([
          recent.length > 0 ? getSurvival(brand, recent[0].month, recent[recent.length - 1].month) : Promise.resolve(null),
          getOrderSteps(brand),
          getOrderLadder(brand),
        ])
        if (cancelled) return
        setSurvival(s)
        setSteps(st)
        setLadder(ld)
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to load PolaBeli data:', err)
          setError(err instanceof Error ? err.message : String(err))
        }
      }
    })()
    return () => { cancelled = true }
  }, [brand, recent, version])

  if (error) return <div style={{ fontSize: 13, color: 'var(--color-danger)' }}>Gagal memuat data: {error}</div>

  const weak = steps ? weakestStep(steps) : null
  const first = steps?.[0]
  const m3 = survivalAt(survival, 3)
  const m12 = survivalAt(survival, 12)
  const maxRate = survival && survival.cohort > 0 ? Math.max(0.0001, ...survival.months.map(m => m.active / survival.cohort)) : 1
  const days = (n: number | null) => (n != null ? `${Math.round(n)} hari` : '-')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <TabHead
        title="Kapan pelanggan berhenti beli?"
        sub="Dua cara melihatnya: per langkah order ke-1, ke-2, ke-3, dan per bulan sejak order pertama."
        action={<ExportXlsxButton disabled={!steps} onExport={() => saveXlsx(`CLTV_Pola_Beli_${brand}_${fileDateStamp()}.xlsx`, polaBeliSheets(steps ?? [], survival, ladder ? { upliftPct, steps: simulateLadder(ladder, upliftPct).steps } : undefined))} />}
      />

      <section style={{ ...cardStyle, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
          <h3 style={{ ...cardH3, fontSize: 14 }}>Langkah yang paling banyak hilang</h3>
          <span style={muted}>Hanya pelanggan yang sudah 180 hari sejak order di langkah itu, supaya pembeli baru tidak menurunkan angka</span>
        </div>
        {steps === null ? <Skeleton style={{ width: '100%', height: 90 }} /> : steps.length === 0 ? (
          <div style={muted}>Belum ada data langkah order.</div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 8 }}>
            <div style={{ flex: '1 1 150px', padding: 14, borderRadius: 11, background: 'var(--color-surface-alt)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={muted}>Order ke-1</span>
              <span style={{ fontSize: 20, fontWeight: 700 }}>{first ? first.reached.toLocaleString('id-ID') : '-'}</span>
              <span style={muted}>pelanggan</span>
            </div>
            {steps.map((s, i) => {
              const isWeak = i === weak
              return (
                <div key={s.step} style={{
                  flex: '1 1 150px', padding: 14, borderRadius: 11, display: 'flex', flexDirection: 'column', gap: 4,
                  background: isWeak ? 'var(--color-warning-subtle)' : 'var(--color-surface-alt)',
                  border: isWeak ? '2px solid var(--color-warning)' : '2px solid transparent',
                }}>
                  <span style={muted}>Lanjut ke order ke-{s.step + 1}</span>
                  <span style={{ fontSize: 20, fontWeight: 700 }}>{pct(s.reached ? s.converted / s.reached : null)}</span>
                  <span style={muted}>{isWeak ? 'Paling banyak berhenti di sini · ' : ''}biasanya {days(s.median_gap_days)}</span>
                </div>
              )
            })}
          </div>
        )}
        {weak === 0 && first && (
          <div style={{ padding: '10px 12px', borderRadius: 11, background: 'var(--color-primary-subtle)', fontSize: 13, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
            <span>Fokus ke pelanggan yang baru sekali beli{first.median_gap_days != null ? `: yang lanjut biasanya order lagi dalam ${days(first.median_gap_days)}` : ''}.</span>
            <button type="button" style={{ ...linkBtn, fontSize: 13 }} onClick={() => onOpenList('kandidat_order_2')}>Buka daftar Siap order ke-2</button>
          </div>
        )}
        {weak != null && weak > 0 && steps && (
          <div style={{ padding: '10px 12px', borderRadius: 11, background: 'var(--color-primary-subtle)', fontSize: 13 }}>
            Paling banyak berhenti setelah order ke-{steps[weak].step}.
          </div>
        )}
      </section>

      <CltvRepeatLadder ladder={ladder} upliftPct={upliftPct} onUplift={setUpliftPct} />

      <section style={{ ...cardStyle, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <h3 style={{ ...cardH3, fontSize: 14, marginBottom: 4 }}>Masih beli di bulan ke-berapa</h3>
          {m3 != null && (
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
              Di bulan ke-3 tinggal <b>{pct(m3, 0)}</b> yang masih beli{m12 != null ? <>, di bulan ke-12 <b>{pct(m12, 0)}</b></> : ''}.
            </p>
          )}
        </div>
        {!survival || survival.cohort === 0 ? (
          <div style={muted}>Belum ada pelanggan yang order pertamanya sudah lewat 12 bulan.</div>
        ) : (
          <>
            <div style={{ height: 200, display: 'flex', alignItems: 'flex-end', gap: 8, borderBottom: '1px solid var(--color-border)' }}>
              {survival.months.map(m => {
                const rate = m.active / survival.cohort
                return (
                  <div key={m.month} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}>
                    <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{pct(rate, 0)}</span>
                    <div style={{ width: '100%', borderRadius: '4px 4px 0 0', background: 'var(--color-primary)', opacity: 0.55, height: `${(rate / maxRate) * 85}%` }} />
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {survival.months.map(m => <span key={m.month} style={{ flex: 1, textAlign: 'center', fontSize: 11, color: 'var(--color-text-secondary)' }}>Bln {m.month}</span>)}
            </div>
            <div style={muted}>Dari {survival.cohort.toLocaleString('id-ID')} pelanggan yang order pertamanya {monthLabel(recent[0].month)} sampai {monthLabel(recent[recent.length - 1].month)}.</div>
          </>
        )}
      </section>
    </div>
  )
}
