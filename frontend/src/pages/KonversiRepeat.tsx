import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Download, ChevronLeft, ChevronRight, Users, X } from 'lucide-react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import Select from '../components/Select'
import DatePicker from '../components/DatePicker'
import ConversionFunnelChart from '../components/ConversionFunnelChart'
import { cardStyle, infoBoxStyle, ghostBtnStyle } from '../lib/styles'
import { exportToXLSX } from '../lib/laporanQueries'
import {
  CONVERSION_PAGE_SIZE, CONVERSION_STEPS, UNMAPPED_LABEL, NO_CS_NEW_LABEL,
  getConversionByCsPair, getConversionCustomers, getExcludedPreDataAnchors, funnelFromPairRows, stepRate,
  wholeDaysSince, ageAdjustedStatus,
  type ConversionPairRow, type ConversionStep, type ConversionCustomerRow,
  type ConversionStatusFilter, type ConversionSortColumn, type SortDirection,
} from '../lib/conversionFunnelQueries'

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

function pad2(n: number): string { return n < 10 ? `0${n}` : String(n) }

function toLocalDateString(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** 'YYYY-MM' for the last `n` months, newest first. */
function lastNMonths(n: number): string[] {
  const now = new Date()
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
  })
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

function monthBounds(month: string): { from: string, to: string } {
  const [y, m] = month.split('-').map(Number)
  return { from: `${month}-01`, to: toLocalDateString(new Date(y, m, 0)) }
}

function rupiah(n: number | null): string {
  if (n === null) return '—'
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
}

const STATUS_OPTIONS: { value: ConversionStatusFilter, label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'converted', label: 'Sudah closing' },
  { value: 'not_converted', label: 'Belum closing' },
]

/** Identifies which table row's drill-down is open. `null` csNew = the "semua pasangan" row. */
interface ActivePair { csNew: string | null, csRetention: string | null, label: string }

export default function KonversiRepeat() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const monthOptions = useMemo(() => lastNMonths(12), [])
  const [periodMode, setPeriodMode] = useState<string>(monthOptions[1] ?? monthOptions[0])
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [step, setStep] = useState<ConversionStep>(1)

  const [pairRows, setPairRows] = useState<ConversionPairRow[]>([])
  const [loading, setLoading] = useState(true)
  const [excludedPreData, setExcludedPreData] = useState(0)

  const [activePair, setActivePair] = useState<ActivePair | null>(null)
  const [statusFilter, setStatusFilter] = useState<ConversionStatusFilter>('all')
  const [drillRows, setDrillRows] = useState<ConversionCustomerRow[]>([])
  const [drillTotal, setDrillTotal] = useState(0)
  const [drillPage, setDrillPage] = useState(0)
  const [drillLoading, setDrillLoading] = useState(false)
  const [sortBy, setSortBy] = useState<ConversionSortColumn>('firstOrderAt')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')

  // Custom range only counts once BOTH ends are filled — a half-filled range would silently
  // widen the cohort to every order ever placed.
  const period = useMemo(() => {
    if (periodMode === 'custom') {
      if (!customFrom || !customTo) return null
      return { from: customFrom, to: customTo, label: `${formatDate(customFrom)} – ${formatDate(customTo)}` }
    }
    const { from, to } = monthBounds(periodMode)
    return { from, to, label: monthLabel(periodMode) }
  }, [periodMode, customFrom, customTo])

  // Conversions are counted at any date after the anchor purchase, so a cohort's rate keeps rising
  // for months. Measured 2026-09-03: amura Jul 2026 read 15.1% while Jan 2026 read 32.0% — same
  // query, same brand, seven months' difference in maturity. Two months are not comparable without
  // this, and the page used to show them side by side as if they were.
  //
  // Named `cohortAgeDays` and dated with `wholeDaysSince` - the SAME function the Dashboard grades
  // through - not a local `Date.now()` subtraction. The old local `maturityDays` here was a second
  // implementation of the cohort's age, and a second age basis grades every cohort differently from
  // the page the user just clicked from. Plain `useMemo`, not a state variable: it depends only on
  // `period`, so it recomputes on exactly the same triggers the old memo did.
  const cohortAgeDays = useMemo(() => (period ? wholeDaysSince(period.to) : null), [period])

  useEffect(() => {
    if (!brand || !period) { setPairRows([]); setExcludedPreData(0); setLoading(false); return }
    setActivePair(null); setDrillRows([]); setDrillTotal(0); setDrillPage(0)
    setLoading(true)
    let cancelled = false
    ;(async () => {
      const [rows, excluded] = await Promise.all([
        getConversionByCsPair(brand, period.from, period.to),
        getExcludedPreDataAnchors(brand, period.from, period.to),
      ])
      if (cancelled) return
      setPairRows(rows)
      setExcludedPreData(excluded)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, period])

  // Drill-down is a separate effect (and a separate query) so the customer list is only ever
  // fetched after an explicit click — the aggregate above is cheap, this one is not.
  useEffect(() => {
    if (!brand || !period || !activePair) return
    setDrillLoading(true)
    let cancelled = false
    ;(async () => {
      const { rows, total } = await getConversionCustomers(
        brand, period.from, period.to, step, activePair.csNew, activePair.csRetention,
        statusFilter, drillPage, CONVERSION_PAGE_SIZE, sortBy, sortDir,
      )
      if (cancelled) return
      setDrillRows(rows); setDrillTotal(total); setDrillLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, period, activePair, step, statusFilter, drillPage, sortBy, sortDir])

  const funnel = useMemo(() => funnelFromPairRows(pairRows), [pairRows])
  const sortedPairs = useMemo(
    () => [...pairRows].sort((a, b) => (step === 1 ? b.cohortCount - a.cohortCount : b.reached[step] - a.reached[step])),
    [pairRows, step],
  )
  // With no mapping configured every CS-New falls back to "(belum dipetakan)" and each retention
  // CS splits off into its own "(tanpa CS New)" row — so the table shows the two halves of every
  // pairing as unrelated rows and no conversion can be read per pair. That looks like a data
  // problem rather than a one-click settings gap, so say which it is.
  const unmappedCohort = useMemo(
    () => pairRows.filter(r => r.csRetention === UNMAPPED_LABEL).reduce((s, r) => s + r.cohortCount, 0),
    [pairRows],
  )
  const totalCohort = useMemo(() => pairRows.reduce((s, r) => s + r.cohortCount, 0), [pairRows])
  const mappingMissing = totalCohort > 0 && unmappedCohort / totalCohort > 0.5

  const totals = useMemo(() => ({
    base: pairRows.reduce((s, r) => s + (step === 1 ? r.cohortCount : r.reached[step]), 0),
    converted: pairRows.reduce((s, r) => s + r.reached[step + 1], 0),
    gmv: pairRows.reduce((s, r) => s + r.gmv[step + 1], 0),
  }), [pairRows, step])

  // The age-adjusted grade, from the SAME pure function the Dashboard's KPI row derives its
  // expectedRate / ageAdjustedRate / gradeable from - so the page a Dashboard click lands on cannot
  // tell a different story from the row that was clicked.
  //
  // HONESTY ABOUT WHAT IS GRADED. The table on this page is per-pair and per-step, but this grade is
  // COHORT-LEVEL (every pair summed) and its curve is calibrated for exactly one transition:
  // purchase 1 -> 2, the first repeat. Showing a `Tercapai`/`Belum` badge against, say, 3 -> 4 would
  // state a verdict the curve has no evidence for. So the status is only rendered when step === 1;
  // for any other step the box shows the age and says the grade is calibrated for 1 -> 2 only.
  const grade = brand && cohortAgeDays !== null
    ? ageAdjustedStatus(brand, cohortAgeDays, totals.base, totals.converted)
    : null
  // `mapped` is not folded into `gradeable` by the shared function: the Dashboard excludes its
  // unowned `(belum dipetakan)` row there. A cohort-level grade has no such row to drop, so an
  // entirely-unmapped cohort grades here the same way the page's summary row counts it.
  const onTarget = grade !== null && grade.gradeable && grade.ageAdjustedRate !== null && grade.ageAdjustedRate >= 1

  // The customer list renders below a table that can run dozens of rows long, so opening it from
  // a row near the bottom used to look like nothing had happened.
  const drillRef = useRef<HTMLDivElement>(null)

  function openDrill(pair: ActivePair, status: ConversionStatusFilter = statusFilter) {
    const isOpen = activePair?.csNew === pair.csNew && activePair?.csRetention === pair.csRetention
    if (isOpen && status === statusFilter) { setActivePair(null); return }
    setActivePair(pair)
    setStatusFilter(status)
    setDrillPage(0)
    requestAnimationFrame(() => drillRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  function toggleSort(column: ConversionSortColumn) {
    if (sortBy === column) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortBy(column); setSortDir('desc') }
    setDrillPage(0)
  }

  async function handleExportPairs() {
    if (!period) return
    const data = sortedPairs.map(r => {
      const base = step === 1 ? r.cohortCount : r.reached[step]
      return {
        'CS New': r.csNew,
        'CS Retention': r.csRetention,
        [step === 1 ? 'Cohort' : `Sampai beli ke-${step}`]: base,
        'Sudah closing': r.reached[step + 1],
        'Belum closing': base - r.reached[step + 1],
        'Rate (%)': stepRate(r, step),
        'GMV Repeat': r.gmv[step + 1],
      }
    })
    await exportToXLSX(data, `konversi_pasangan_cs_${step}-${step + 1}_${period.from}_${period.to}.xlsx`, 'pasangan_cs')
  }

  async function handleExport() {
    if (!brand || !period || !activePair) return
    const { rows } = await getConversionCustomers(
      brand, period.from, period.to, step, activePair.csNew, activePair.csRetention,
      statusFilter, 0, Math.max(drillTotal, 1), sortBy, sortDir,
    )
    const data = rows.map(r => ({
      Nama: r.name,
      Telepon: r.phone ?? '',
      'CS New': r.csNew,
      'CS Retention': r.csRetention,
      'Status Konversi': r.converted ? 'Sudah closing' : 'Belum closing',
      [`Tanggal Beli ke-${step}`]: r.stepOrderAt.slice(0, 10),
      [`Produk Beli ke-${step}`]: r.stepProduct ?? '',
      [`Rp Beli ke-${step}`]: r.stepTotal ?? 0,
      [`Tanggal Beli ke-${step + 1}`]: r.nextOrderAt?.slice(0, 10) ?? '',
      [`Produk Beli ke-${step + 1}`]: r.nextProduct ?? '',
      [`Rp Beli ke-${step + 1}`]: r.nextTotal ?? 0,
      'Gap (hari)': r.gapDays ?? '',
    }))
    await exportToXLSX(data, `konversi_repeat_${step}-${step + 1}_${period.from}_${period.to}.xlsx`, 'konversi_repeat')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={infoBoxStyle}>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          Cohort dikunci ke <b>bulan pembelian pertama</b> (closing Team New). Konversi dihitung kapan pun repeat-nya
          terjadi setelah itu — closing Agustus yang baru repeat November tetap masuk cohort Agustus. Pasangan CS
          diambil dari Pengaturan → Mapping CS New.
        </span>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Select value={periodMode} onChange={setPeriodMode} style={{ width: 190 }}>
          {monthOptions.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          <option value="custom">Rentang custom…</option>
        </Select>
        {periodMode === 'custom' && (
          <>
            <DatePicker value={customFrom} onChange={setCustomFrom} placeholder="Dari tanggal" style={{ width: 150 }} />
            <DatePicker value={customTo} onChange={setCustomTo} placeholder="Sampai tanggal" style={{ width: 150 }} />
          </>
        )}
        <Select value={String(step)} onChange={v => { setStep(Number(v) as ConversionStep); setDrillPage(0) }} style={{ width: 200 }}>
          {CONVERSION_STEPS.map(s => <option key={s} value={String(s)}>{`Pembelian ${s} → ${s + 1}`}</option>)}
        </Select>
      </div>

      {!brand ? (
        <Empty text="Pilih brand dulu di header." />
      ) : !period ? (
        <Empty text="Lengkapi tanggal awal dan akhir untuk rentang custom." />
      ) : (
        <>
          <div style={{ ...cardStyle, padding: 20 }}>
            <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>
              Funnel Konversi — cohort {period.label}
            </h2>
            <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 16px' }}>
              Klik salah satu tahap untuk pindah step tabel di bawah.
            </p>
            {loading ? <SkeletonRow /> : (
              <ConversionFunnelChart stages={funnel} activeStep={step} onStageClick={s => { setStep(s as ConversionStep); setDrillPage(0) }} />
            )}
          </div>

          {cohortAgeDays !== null && (
            <div style={{ ...infoBoxStyle, flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
              <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                {cohortAgeDays < 60 ? (
                  <>
                    <strong>Cohort ini baru berumur {cohortAgeDays} hari.</strong> Konversi dihitung kapan pun
                    setelah pembelian pertama, jadi angka bulan terbaru selalu terlihat paling kecil dan masih
                    akan naik. Jangan dibandingkan langsung dengan bulan yang sudah lama.
                  </>
                ) : (
                  <>Cohort ini sudah berumur {cohortAgeDays} hari - angkanya relatif matang.</>
                )}
              </span>
              {/* The grade the Dashboard shows for this same cohort. Only for step 1: the curve is
                  calibrated for purchase 1 -> 2, and the table below is per-step and per-pair while
                  this verdict is cohort-level, so the wording says which it is. */}
              {grade !== null && step === 1 && (
                <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                  Umur cohort <b>{cohortAgeDays} hari</b>, ekspektasi untuk umur ini <b>{grade.expectedRate.toFixed(1)}%</b>{' '}
                  {'-'} rasio{' '}
                  <b style={{ color: grade.ageAdjustedRate === null ? 'var(--color-text-muted)' : onTarget ? 'var(--color-success)' : 'var(--color-warning)' }}>
                    {grade.ageAdjustedRate === null ? '-' : `${grade.ageAdjustedRate.toFixed(2)}x`}
                  </b>
                  {' '}dari ekspektasi.{' '}
                  {!grade.gradeable ? (
                    <span style={{ fontStyle: 'italic', color: 'var(--color-text-muted)' }}>terlalu muda untuk dinilai</span>
                  ) : (
                    <span style={{
                      padding: '2px 7px', borderRadius: 6, fontSize: 10, fontWeight: 700,
                      background: onTarget ? 'var(--color-success-subtle)' : 'var(--color-surface-alt)',
                      color: onTarget ? 'var(--color-success)' : 'var(--color-warning)',
                    }}>{onTarget ? 'Tercapai' : 'Belum'}</span>
                  )}{' '}
                  Status ini cohort-level (semua pasangan digabung), bukan per pasangan CS, dan hanya untuk
                  pembelian 1 → 2.
                </span>
              )}
              {grade !== null && step !== 1 && (
                <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                  Status age-adjusted (Tercapai/Belum) hanya ditampilkan untuk pembelian 1 → 2: kurva ekspektasinya
                  dikalibrasi untuk repeat pertama, jadi langkah {step} → {step + 1} belum punya pembanding yang sahih.
                </span>
              )}
              {/* The gap floor applies to every cohort, so it cannot live inside the <60-day branch:
                  a mature cohort is read by the same rule and needs to know a split order was not
                  counted as its repeat. */}
              <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                Repeat dihitung kapan pun setelah pembelian pertama, dengan jeda minimum 7 hari — order
                yang dipecah dalam sepekan dianggap satu pembelian, bukan konversi.
              </span>
              {excludedPreData > 0 && (
                <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                  <strong>{excludedPreData.toLocaleString('id-ID')}</strong> pelanggan dikeluarkan dari cohort
                  karena order pertamanya di database sudah ditandai repeat — pembelian pertama mereka yang
                  asli terjadi sebelum data masuk.
                </span>
              )}
            </div>
          )}

          {mappingMissing && (
            <div style={{ ...infoBoxStyle, borderColor: 'var(--color-warning)' }}>
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                <b style={{ color: 'var(--color-warning)' }}>Pasangan CS belum diisi.</b>{' '}
                {Math.round((unmappedCohort / totalCohort) * 100)}% cohort periode ini belum punya pasangan Retention, jadi tabel di bawah
                menampilkan CS New dan CS Retention sebagai baris terpisah — konversi per pasangan belum bisa dibaca.
                Buka <b>Pengaturan → Mapping CS New</b> lalu tekan <b>Isi preset pasangan</b>.
              </span>
            </div>
          )}

          <div style={{ ...cardStyle, padding: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px 4px' }}>
              <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0, flex: 1 }}>
                Konversi {step} → {step + 1} per Pasangan CS
              </h2>
              <button onClick={handleExportPairs} disabled={sortedPairs.length === 0} style={{ ...ghostBtnStyle, height: 32, fontSize: 12, opacity: sortedPairs.length === 0 ? 0.5 : 1 }}>
                <Download size={13} /> Export tabel
              </button>
            </div>
            <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 18px 10px' }}>
              Klik angka <b>Sudah closing</b> / <b>Belum closing</b> untuk lihat daftar customer-nya per CS — atau
              tombol <b>Lihat customer</b> untuk keduanya. Daftar dimuat hanya saat diklik, lalu bisa di-export.
              Baris <b>Semua pasangan</b> (paling atas) adalah <b>angka cohort-level</b>: seluruh CS dijumlahkan
              jadi satu rata-rata. Wajar kalau angka itu berbeda dari kolom "Rate" per CS di Dashboard — yang
              satu adalah rata-rata brand, yang lain cuma bagian satu CS.
            </p>
            {loading ? <SkeletonRow /> : sortedPairs.length === 0 ? <Empty /> : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                      <th style={{ padding: '8px 10px', fontWeight: 600 }}>Pasangan CS (New → Retention)</th>
                      <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>
                        {step === 1 ? 'Cohort' : `Sampai beli ke-${step}`}
                      </th>
                      <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Sudah closing</th>
                      <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Belum closing</th>
                      <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Rate</th>
                      <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>GMV Repeat</th>
                      <th style={{ padding: '8px 10px', fontWeight: 600 }} />
                    </tr>
                  </thead>
                  <tbody>
                    <SummaryRow
                      totals={totals}
                      active={activePair?.csNew === null && activePair?.csRetention === null}
                      onOpen={status => openDrill({ csNew: null, csRetention: null, label: 'Semua pasangan' }, status)}
                    />
                    {sortedPairs.map(r => {
                      const base = step === 1 ? r.cohortCount : r.reached[step]
                      const pair: ActivePair = { csNew: r.csNew, csRetention: r.csRetention, label: `${r.csNew} → ${r.csRetention}` }
                      const isActive = activePair?.csNew === r.csNew && activePair?.csRetention === r.csRetention
                      return (
                        <tr
                          key={`${r.csNew}|${r.csRetention}`}
                          style={{
                            borderTop: '1px solid var(--color-border)',
                            background: isActive ? 'var(--color-surface-alt)' : undefined,
                          }}
                        >
                          <td style={{ padding: '9px 10px' }}><PairLabel csNew={r.csNew} csRetention={r.csRetention} /></td>
                          <td style={{ padding: '9px 10px', textAlign: 'right' }}>{base.toLocaleString('id-ID')}</td>
                          <CountCell value={r.reached[step + 1]} tone="success" onClick={() => openDrill(pair, 'converted')} />
                          <CountCell value={base - r.reached[step + 1]} tone="muted" onClick={() => openDrill(pair, 'not_converted')} />
                          <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 700, color: rateColor(stepRate(r, step)) }}>
                            {stepRate(r, step)}%
                          </td>
                          <td style={{ padding: '9px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{rupiah(r.gmv[step + 1])}</td>
                          <td style={{ padding: '9px 10px' }}>
                            <button onClick={() => openDrill(pair, 'all')} style={{ ...ghostBtnStyle, height: 30, padding: '0 10px', fontSize: 12, whiteSpace: 'nowrap' }}>
                              <Users size={13} /> Lihat customer
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {activePair && (
            <div ref={drillRef} style={{ ...cardStyle, padding: 4, scrollMarginTop: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '14px 18px 10px' }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', flex: 1 }}>
                  {activePair.label} · pembelian {step} → {step + 1}
                </div>
                <Select value={statusFilter} onChange={v => { setStatusFilter(v as ConversionStatusFilter); setDrillPage(0) }} style={{ width: 170 }}>
                  {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
                <button onClick={handleExport} disabled={drillTotal === 0} style={{ ...ghostBtnStyle, height: 36, opacity: drillTotal === 0 ? 0.5 : 1 }}>
                  <Download size={14} /> Export .xlsx
                </button>
                <button onClick={() => setActivePair(null)} style={{ ...ghostBtnStyle, height: 36 }}>
                  <X size={14} /> Tutup
                </button>
              </div>

              {drillLoading ? <SkeletonRow /> : drillRows.length === 0 ? <Empty /> : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                        <SortableTh label="Nama" column="name" activeColumn={sortBy} sortDir={sortDir} onClick={toggleSort} />
                        <th style={{ padding: '8px 10px', fontWeight: 600 }}>Telepon</th>
                        <th style={{ padding: '8px 10px', fontWeight: 600 }}>Status</th>
                        <SortableTh label={`Beli ke-${step}`} column="firstOrderAt" activeColumn={sortBy} sortDir={sortDir} onClick={toggleSort} />
                        <SortableTh label={`Rp ke-${step}`} column="stepTotal" activeColumn={sortBy} sortDir={sortDir} onClick={toggleSort} />
                        <SortableTh label={`Beli ke-${step + 1}`} column="nextOrderAt" activeColumn={sortBy} sortDir={sortDir} onClick={toggleSort} />
                        <SortableTh label="Gap" column="gapDays" activeColumn={sortBy} sortDir={sortDir} onClick={toggleSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {drillRows.map((r, i) => (
                        <tr key={i} style={{ borderTop: '1px solid var(--color-border)' }}>
                          <td style={{ padding: '9px 10px' }}>{r.name}</td>
                          <td style={{ padding: '9px 10px', color: 'var(--color-text-secondary)' }}>{r.phone ?? '—'}</td>
                          <td style={{ padding: '9px 10px' }}>
                            <span style={{
                              padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                              background: r.converted ? 'var(--color-success-subtle)' : 'var(--color-surface-alt)',
                              color: r.converted ? 'var(--color-success)' : 'var(--color-text-secondary)',
                            }}>{r.converted ? 'Sudah closing' : 'Belum closing'}</span>
                          </td>
                          <td style={{ padding: '9px 10px' }}>
                            <div>{formatDate(r.stepOrderAt)}</div>
                            <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.stepProduct ?? '—'}</div>
                          </td>
                          <td style={{ padding: '9px 10px' }}>{rupiah(r.stepTotal)}</td>
                          <td style={{ padding: '9px 10px' }}>
                            <div>{formatDate(r.nextOrderAt)}</div>
                            <div className="font-mono" style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{r.nextProduct ?? '—'}</div>
                          </td>
                          <td style={{ padding: '9px 10px', fontWeight: 600 }}>{r.gapDays !== null ? `${r.gapDays} hari` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {drillTotal > 0 && (
                <div style={{ padding: '10px 18px 14px' }}>
                  <PaginationBar page={drillPage} total={drillTotal} onPageChange={setDrillPage} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function rateColor(rate: number): string {
  if (rate >= 25) return 'var(--color-success)'
  if (rate >= 10) return 'var(--color-text-primary)'
  return 'var(--color-warning)'
}

/**
 * One pairing on one line, "CS New → CS Retention". Two separate columns read as two independent
 * facts about a row; the unit the retention team actually works with is the handover itself.
 * An unresolved half is greyed rather than hidden, so a missing mapping stays obvious.
 */
function PairLabel({ csNew, csRetention }: { csNew: string, csRetention: string }) {
  const newUnknown = csNew === NO_CS_NEW_LABEL
  const retUnknown = csRetention === UNMAPPED_LABEL
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      <span style={{ fontWeight: 600, color: newUnknown ? 'var(--color-text-muted)' : 'var(--color-text-primary)' }}>{csNew}</span>
      <span style={{ color: 'var(--color-text-muted)' }}>→</span>
      <span style={{ color: retUnknown ? 'var(--color-warning)' : 'var(--color-text-secondary)' }}>{csRetention}</span>
    </span>
  )
}

/**
 * A count that opens the customer list already filtered to what the number counts — clicking "412
 * sudah closing" should show those 412 people, not the whole cohort with a filter still to set.
 */
function CountCell({ value, tone, onClick }: { value: number, tone: 'success' | 'muted', onClick: () => void }) {
  const enabled = value > 0
  return (
    <td style={{ padding: '9px 10px', textAlign: 'right' }}>
      <button
        onClick={onClick}
        disabled={!enabled}
        title={enabled ? 'Lihat daftar customer-nya' : undefined}
        style={{
          border: 'none', background: 'transparent', padding: 0, fontFamily: 'inherit', fontSize: 13,
          fontWeight: 600, cursor: enabled ? 'pointer' : 'default',
          textDecoration: enabled ? 'underline' : 'none', textUnderlineOffset: 3,
          color: !enabled ? 'var(--color-text-muted)' : tone === 'success' ? 'var(--color-success)' : 'var(--color-text-secondary)',
        }}
      >{value.toLocaleString('id-ID')}</button>
    </td>
  )
}

function SummaryRow({ totals, active, onOpen }: {
  totals: { base: number, converted: number, gmv: number }, active: boolean,
  onOpen: (status: ConversionStatusFilter) => void,
}) {
  const rate = totals.base > 0 ? Math.round((totals.converted / totals.base) * 1000) / 10 : 0
  return (
    <tr style={{
      borderTop: '1px solid var(--color-border)', fontWeight: 700,
      background: active ? 'var(--color-surface-alt)' : 'var(--color-primary-subtle)',
    }}>
      <td style={{ padding: '9px 10px', color: 'var(--color-text-primary)' }}>Semua pasangan</td>
      <td style={{ padding: '9px 10px', textAlign: 'right' }}>{totals.base.toLocaleString('id-ID')}</td>
      <CountCell value={totals.converted} tone="success" onClick={() => onOpen('converted')} />
      <CountCell value={totals.base - totals.converted} tone="muted" onClick={() => onOpen('not_converted')} />
      <td style={{ padding: '9px 10px', textAlign: 'right', color: rateColor(rate) }}>{rate}%</td>
      <td style={{ padding: '9px 10px', textAlign: 'right' }}>{rupiah(totals.gmv)}</td>
      <td style={{ padding: '9px 10px' }}>
        <button onClick={() => onOpen('all')} style={{ ...ghostBtnStyle, height: 30, padding: '0 10px', fontSize: 12, whiteSpace: 'nowrap' }}>
          <Users size={13} /> Lihat customer
        </button>
      </td>
    </tr>
  )
}

function SkeletonRow() {
  return <div className="skeleton" style={{ height: 40, borderRadius: 8, margin: 12 }} />
}

function SortableTh({ label, column, activeColumn, sortDir, onClick }: {
  label: string, column: ConversionSortColumn, activeColumn: ConversionSortColumn, sortDir: SortDirection,
  onClick: (column: ConversionSortColumn) => void,
}) {
  const active = activeColumn === column
  return (
    <th
      style={{ padding: '8px 10px', fontWeight: 600, cursor: 'pointer', userSelect: 'none' }}
      onClick={() => onClick(column)}
    >{label} {active ? (sortDir === 'asc' ? '▲' : '▼') : ''}</th>
  )
}

function PaginationBar({ page, total, onPageChange }: { page: number, total: number, onPageChange: (page: number) => void }) {
  const pageCount = Math.max(1, Math.ceil(total / CONVERSION_PAGE_SIZE))
  const from = page * CONVERSION_PAGE_SIZE + 1
  const to = Math.min(total, page * CONVERSION_PAGE_SIZE + CONVERSION_PAGE_SIZE)
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-secondary)' }}>
      <span>{from}–{to} dari {total}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button
          onClick={() => onPageChange(Math.max(0, page - 1))} disabled={page === 0}
          style={{ ...ghostBtnStyle, height: 32, padding: '0 10px', opacity: page === 0 ? 0.5 : 1 }}
        ><ChevronLeft size={14} /> Prev</button>
        <span>Hal {page + 1} / {pageCount}</span>
        <button
          onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))} disabled={page >= pageCount - 1}
          style={{ ...ghostBtnStyle, height: 32, padding: '0 10px', opacity: page >= pageCount - 1 ? 0.5 : 1 }}
        >Next <ChevronRight size={14} /></button>
      </div>
    </div>
  )
}

function Empty({ text = 'Tidak ada data.' }: { text?: string }) {
  return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>{text}</div>
}
