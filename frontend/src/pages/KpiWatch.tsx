import { useEffect, useState, useSyncExternalStore } from 'react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  getRunningBusinessDay, getMonthlyDailySeries, getOldestOrderMonth, getRepeatConversionSeries,
  repeatChartWindow,
  type RunningBusinessDay, type DailyKpiPoint, type RepeatConversionSeries,
} from '../lib/kpiWatchQueries'
import { cardStyle } from '../lib/styles'
import { Skeleton } from '../components/Skeleton'
import KpiComparisonChart, { type ComparisonPoint } from '../components/KpiComparisonChart'
import Select from '../components/Select'

type CompareMode = 'last-month' | '3-months-ago' | 'custom'

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']

function formatRupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function formatPercent(n: number): string {
  return `${n >= 0 ? '+' : ''}${Math.round(n * 100)}%`
}

function monthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1]} ${year}`
}

function resolveCompareMonth(mode: CompareMode, customYear: number, customMonth: number): { year: number, month: number } {
  const now = new Date()
  if (mode === 'last-month') {
    const d = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    return { year: d.getFullYear(), month: d.getMonth() + 1 }
  }
  if (mode === '3-months-ago') {
    const d = new Date(now.getFullYear(), now.getMonth() - 3, 1)
    return { year: d.getFullYear(), month: d.getMonth() + 1 }
  }
  return { year: customYear, month: customMonth }
}

function toComparisonPoints(points: DailyKpiPoint[]): ComparisonPoint[] {
  return points.map((p, i) => ({ dayOfMonth: i + 1, value: p.gmv }))
}

// Cumulative-to-date AOV per day (cumGmv/cumOrderCount), not each day's
// isolated AOV — smoother trend given how small a single day's order count
// can be. Confirmed in the spec.
function cumulativeAov(points: DailyKpiPoint[]): ComparisonPoint[] {
  let cumGmv = 0
  let cumOrders = 0
  return points.map((p, i) => {
    cumGmv += p.gmv
    cumOrders += p.order_count
    return { dayOfMonth: i + 1, value: cumOrders > 0 ? cumGmv / cumOrders : 0 }
  })
}

function sumGmv(points: DailyKpiPoint[]): number {
  return points.reduce((s, p) => s + p.gmv, 0)
}

function formatRate(n: number): string {
  return `${n.toFixed(1).replace('.', ',')}%`
}

// Cumulative-to-date return rate: returned GMV as a share of everything ordered (kept + returned).
// Cumulative, not per-day, for the same reason AOV is — a single day can carry two returns and
// one order, and a 60% spike on that day says nothing about the month.
//
// The denominator adds returned_gmv back to gmv on purpose. `gmv` has already had returns removed
// (VALID_ORDER_SCOPE), so dividing by it alone would measure returns against net revenue and read
// high; the question is what share of what we sold came back.
function cumulativeReturnRate(points: DailyKpiPoint[]): ComparisonPoint[] {
  let cumGmv = 0
  let cumReturned = 0
  return points.map((p, i) => {
    cumGmv += p.gmv
    cumReturned += p.returned_gmv
    const base = cumGmv + cumReturned
    return { dayOfMonth: i + 1, value: base > 0 ? (cumReturned / base) * 100 : 0 }
  })
}

function sumReturned(points: DailyKpiPoint[]): { gmv: number, count: number } {
  return points.reduce((acc, p) => ({ gmv: acc.gmv + p.returned_gmv, count: acc.count + p.returned_count }), { gmv: 0, count: 0 })
}

// Exposure-to-date: the value of packages stuck in transit as a share of everything ordered.
//
// The denominator is deliberately NOT `gmv + problem_gmv`. Unlike returns, a `problem` order was
// never taken out of `gmv` — it is still a live sale that may well be delivered — so adding it
// again would count the same rupiah twice and quietly deflate the rate. Compare
// cumulativeReturnRate, where adding returned_gmv back IS correct for exactly the opposite reason.
function cumulativeProblemRate(points: DailyKpiPoint[]): ComparisonPoint[] {
  let cumGmv = 0
  let cumReturned = 0
  let cumProblem = 0
  return points.map((p, i) => {
    cumGmv += p.gmv
    cumReturned += p.returned_gmv
    cumProblem += p.problem_gmv
    const base = cumGmv + cumReturned
    return { dayOfMonth: i + 1, value: base > 0 ? (cumProblem / base) * 100 : 0 }
  })
}

function sumProblem(points: DailyKpiPoint[]): { gmv: number, count: number } {
  return points.reduce((acc, p) => ({ gmv: acc.gmv + p.problem_gmv, count: acc.count + p.problem_count }), { gmv: 0, count: 0 })
}

function lastValue(points: ComparisonPoint[]): number {
  return points.length > 0 ? points[points.length - 1].value : 0
}

export default function KpiWatch() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const [running, setRunning] = useState<RunningBusinessDay | null>(null)
  const [currentSeries, setCurrentSeries] = useState<DailyKpiPoint[] | null>(null)
  const [compareSeries, setCompareSeries] = useState<DailyKpiPoint[] | null>(null)
  const [oldestMonth, setOldestMonth] = useState<{ year: number, month: number } | null>(null)
  const [currentRepeat, setCurrentRepeat] = useState<RepeatConversionSeries | null>(null)
  const [compareRepeat, setCompareRepeat] = useState<RepeatConversionSeries | null>(null)
  const [compareMode, setCompareMode] = useState<CompareMode>('last-month')
  const nowForDefaults = new Date()
  // Default Custom to last month, not the current month — defaulting to the
  // current month would compare it against itself (two overlapping lines,
  // a "▲ Rp 0 (+0%)" badge) the instant the user opens the Custom picker.
  const defaultCustom = resolveCompareMonth('last-month', 0, 0)
  const [customYear, setCustomYear] = useState(defaultCustom.year)
  const [customMonth, setCustomMonth] = useState(defaultCustom.month)

  useEffect(() => {
    let cancelled = false
    getOldestOrderMonth(brand ?? undefined).then(m => { if (!cancelled) setOldestMonth(m) })
    return () => { cancelled = true }
  }, [brand])

  // Running tile + current-month series depend only on the active brand —
  // neither cares which month is being compared against, so this stays in
  // its own effect and doesn't re-fetch (or flash the tiles to skeletons)
  // every time the user just changes compare mode.
  useEffect(() => {
    let cancelled = false
    setRunning(null)
    setCurrentSeries(null)
    setCurrentRepeat(null)
    const now = new Date()
    Promise.all([
      getRunningBusinessDay(brand ?? undefined),
      getMonthlyDailySeries(brand ?? undefined, now.getFullYear(), now.getMonth() + 1),
      getRepeatConversionSeries(brand ?? undefined, now.getFullYear(), now.getMonth() + 1),
    ]).then(([runningResult, curr, repeat]) => {
      if (cancelled) return
      setRunning(runningResult)
      setCurrentSeries(curr)
      setCurrentRepeat(repeat)
    })
    return () => { cancelled = true }
  }, [brand])

  useEffect(() => {
    let cancelled = false
    setCompareSeries(null)
    setCompareRepeat(null)
    const compare = resolveCompareMonth(compareMode, customYear, customMonth)
    Promise.all([
      getMonthlyDailySeries(brand ?? undefined, compare.year, compare.month),
      getRepeatConversionSeries(brand ?? undefined, compare.year, compare.month),
    ]).then(([comp, repeat]) => {
      if (cancelled) return
      setCompareSeries(comp)
      setCompareRepeat(repeat)
    })
    return () => { cancelled = true }
  }, [brand, compareMode, customYear, customMonth])

  const compare = resolveCompareMonth(compareMode, customYear, customMonth)
  const ready = currentSeries != null && compareSeries != null
  const n = ready ? Math.min(currentSeries!.length, compareSeries!.length) : 0
  const currentClamped = ready ? currentSeries!.slice(0, n) : []
  const compareClamped = ready ? compareSeries!.slice(0, n) : []

  const gmvCurrentTotal = sumGmv(currentClamped)
  const gmvCompareTotal = sumGmv(compareClamped)
  const gmvSurplus = ready ? gmvCurrentTotal - gmvCompareTotal : null
  const gmvSurplusPct = gmvSurplus != null && gmvCompareTotal > 0 ? gmvSurplus / gmvCompareTotal : null

  const currentAovSeries = cumulativeAov(currentClamped)
  const compareAovSeries = cumulativeAov(compareClamped)
  const aovCurrentLast = currentAovSeries.length > 0 ? currentAovSeries[currentAovSeries.length - 1].value : 0
  const aovCompareLast = compareAovSeries.length > 0 ? compareAovSeries[compareAovSeries.length - 1].value : 0
  const aovSurplus = ready ? aovCurrentLast - aovCompareLast : null
  const aovSurplusPct = aovSurplus != null && aovCompareLast > 0 ? aovSurplus / aovCompareLast : null

  const currentReturnSeries = cumulativeReturnRate(currentClamped)
  const compareReturnSeries = cumulativeReturnRate(compareClamped)
  const returnCurrentRate = lastValue(currentReturnSeries)
  const returnCompareRate = lastValue(compareReturnSeries)
  // Percentage points, not a percentage of a percentage: "return naik 1,2 poin" is the readable
  // form when both sides are already rates.
  const returnSurplus = ready ? returnCurrentRate - returnCompareRate : null
  const currentReturned = sumReturned(currentClamped)
  const compareReturned = sumReturned(compareClamped)

  const currentProblemSeries = cumulativeProblemRate(currentClamped)
  const compareProblemSeries = cumulativeProblemRate(compareClamped)
  const problemCurrentRate = lastValue(currentProblemSeries)
  const problemCompareRate = lastValue(compareProblemSeries)
  const problemSurplus = ready ? problemCurrentRate - problemCompareRate : null
  const currentProblem = sumProblem(currentClamped)
  const compareProblem = sumProblem(compareClamped)

  const repeatReady = currentRepeat != null && compareRepeat != null
  // Clamped by COHORT AGE, not by the GMV point count `n` above. The repeat series is indexed by
  // cohort age and grows without bound as the cohort matures, while `n` is bounded by days in a
  // month (28-31, or today's day-of-month for the current month) — slicing one by the other is a
  // category error. Measured on production: the May 2026 amura cohort (age 115) was cut to 30
  // points, so the chart read 366 at age 29 while the KPI card read 693 at age 115. The window is
  // defined by the CURRENT cohort's own age so both lines are read at the same age; see
  // repeatChartWindow for the full reasoning. It lives in a pure function so it can be tested
  // without rendering a chart.
  const repeatWindow = repeatChartWindow(currentRepeat, compareRepeat)
  const repeatAgeDays = repeatWindow.ageBound
  // The chart plots points on `dayOfMonth`; for the repeat tracker that axis IS the cohort age
  // (see the "umur 0-N hari" labels below), which is why the age is passed through unchanged.
  const currentRepeatSeries: ComparisonPoint[] = repeatWindow.current.map(p => ({ dayOfMonth: p.ageDays, value: p.value }))
  const compareRepeatSeries: ComparisonPoint[] = repeatWindow.compare.map(p => ({ dayOfMonth: p.ageDays, value: p.value }))
  const repeatExpectedSeries: ComparisonPoint[] = repeatWindow.expected.map(p => ({ dayOfMonth: p.ageDays, value: p.value }))
  const repeatCurrentRate = lastValue(currentRepeatSeries)
  const repeatCompareRate = lastValue(compareRepeatSeries)
  const repeatSurplus = repeatReady ? repeatCurrentRate - repeatCompareRate : null
  const repeatVsExpected = currentRepeat?.expectedRate != null && currentRepeatSeries.length > 0
    ? repeatCurrentRate - currentRepeat.expectedRate
    : null

  const windowStartLabel = running ? (() => {
    const d = new Date(running.window_start.replace(' ', 'T'))
    const dayName = DAY_NAMES[d.getDay()]
    const hh = String(d.getHours()).padStart(2, '0')
    const mi = String(d.getMinutes()).padStart(2, '0')
    return `sejak ${dayName} ${hh}:${mi}`
  })() : ''

  const compareOptions: { value: CompareMode, label: string }[] = [
    { value: 'last-month', label: 'Bulan Lalu' },
    { value: '3-months-ago', label: '3 Bulan Lalu' },
    { value: 'custom', label: 'Custom' },
  ]

  const yearOptions: number[] = []
  if (oldestMonth) {
    for (let y = oldestMonth.year; y <= nowForDefaults.getFullYear(); y++) yearOptions.push(y)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <h1 style={{ fontSize: 20, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>KPI Watch</h1>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div style={{ ...cardStyle, padding: 20 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>GMV Running Hari Ini</div>
          {running ? (
            <>
              <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--color-text-primary)' }}>{formatRupiah(running.gmv)}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>{windowStartLabel}</div>
            </>
          ) : <Skeleton style={{ width: 160, height: 32 }} />}
        </div>
        <div style={{ ...cardStyle, padding: 20 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>AOV Running Hari Ini</div>
          {running ? (
            <>
              <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--color-text-primary)' }}>{formatRupiah(running.aov)}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>{windowStartLabel}</div>
            </>
          ) : <Skeleton style={{ width: 160, height: 32 }} />}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', gap: 4, padding: 3, background: 'var(--color-surface-alt)', borderRadius: 9 }}>
          {compareOptions.map(opt => {
            const disabled = opt.value === 'custom' && !oldestMonth
            return (
              <button
                key={opt.value}
                onClick={() => setCompareMode(opt.value)}
                disabled={disabled}
                style={{
                  border: 'none', borderRadius: 7, padding: '5px 12px', fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
                  cursor: disabled ? 'not-allowed' : 'pointer',
                  opacity: disabled ? 0.5 : 1,
                  background: compareMode === opt.value ? 'var(--color-surface)' : 'transparent',
                  color: compareMode === opt.value ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                  boxShadow: compareMode === opt.value ? 'var(--shadow-sm)' : 'none',
                }}
              >{opt.label}</button>
            )
          })}
        </div>
        {compareMode === 'custom' && oldestMonth && (
          <>
            <Select value={String(customMonth)} onChange={v => setCustomMonth(Number(v))} style={{ width: 140, height: 36 }}>
              {MONTH_NAMES
                .map((name, i) => ({ name, month: i + 1 }))
                .filter(({ month }) => {
                  // Custom can't compare against the current or a future month
                  // (bounded above by the month before the current one), and
                  // can't go earlier than the oldest month with any order data.
                  if (customYear === oldestMonth.year && month < oldestMonth.month) return false
                  if (customYear === nowForDefaults.getFullYear() && month >= nowForDefaults.getMonth() + 1) return false
                  return true
                })
                .map(({ name, month }) => <option key={month} value={String(month)}>{name}</option>)}
            </Select>
            <Select value={String(customYear)} onChange={v => setCustomYear(Number(v))} style={{ width: 100, height: 36 }}>
              {yearOptions.map(y => <option key={y} value={String(y)}>{y}</option>)}
            </Select>
          </>
        )}
      </div>

      <section style={{ ...cardStyle, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
          <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>GMV — Perbandingan</h2>
          {gmvSurplus != null && (
            <span style={{ fontSize: 13, fontWeight: 700, color: gmvSurplus >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
              {gmvSurplus >= 0 ? '▲' : '▼'} {formatRupiah(Math.abs(gmvSurplus))}{gmvSurplusPct != null ? ` (${formatPercent(gmvSurplusPct)})` : ''}
            </span>
          )}
        </div>
        {ready ? (
          <KpiComparisonChart
            currentLabel={`Bulan Ini (1–${n})`}
            currentSeries={toComparisonPoints(currentClamped)}
            compareLabel={`${monthLabel(compare.year, compare.month)} (1–${n})`}
            compareSeries={toComparisonPoints(compareClamped)}
          />
        ) : <Skeleton style={{ width: '100%', height: 200, borderRadius: 10 }} />}
      </section>

      <section style={{ ...cardStyle, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
          <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>AOV — Perbandingan (Kumulatif)</h2>
          {aovSurplus != null && (
            <span style={{ fontSize: 13, fontWeight: 700, color: aovSurplus >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
              {aovSurplus >= 0 ? '▲' : '▼'} {formatRupiah(Math.abs(aovSurplus))}{aovSurplusPct != null ? ` (${formatPercent(aovSurplusPct)})` : ''}
            </span>
          )}
        </div>
        {ready ? (
          <KpiComparisonChart
            currentLabel={`Bulan Ini (1–${n})`}
            currentSeries={currentAovSeries}
            compareLabel={`${monthLabel(compare.year, compare.month)} (1–${n})`}
            compareSeries={compareAovSeries}
          />
        ) : <Skeleton style={{ width: '100%', height: 200, borderRadius: 10 }} />}
      </section>
      <section style={{ ...cardStyle, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
          <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Bermasalah di Jalan — Perbandingan (Kumulatif)</h2>
          {problemSurplus != null && (
            // Same inversion as Return: more packages stuck is the bad direction.
            <span style={{ fontSize: 13, fontWeight: 700, color: problemSurplus <= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
              {problemSurplus <= 0 ? '▼' : '▲'} {formatRate(Math.abs(problemSurplus))} poin
            </span>
          )}
        </div>
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 12px' }}>
          Order yang dilaporkan kurir bermasalah tapi belum kembali — masih bisa diselamatkan.
          Ini <strong>paparan, bukan kerugian</strong>: nilainya masih terhitung di GMV, dan sebagian besar berakhir terkirim.
          {ready && ` Bulan ini ${currentProblem.count} order · ${formatRupiah(currentProblem.gmv)} — ${monthLabel(compare.year, compare.month)} ${compareProblem.count} order · ${formatRupiah(compareProblem.gmv)}.`}
        </p>
        {ready ? (
          <KpiComparisonChart
            currentLabel={`Bulan Ini (1–${n}) · ${formatRate(problemCurrentRate)}`}
            currentSeries={currentProblemSeries}
            compareLabel={`${monthLabel(compare.year, compare.month)} (1–${n}) · ${formatRate(problemCompareRate)}`}
            compareSeries={compareProblemSeries}
            formatValue={formatRate}
          />
        ) : <Skeleton style={{ width: '100%', height: 200, borderRadius: 10 }} />}
      </section>
      <section style={{ ...cardStyle, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
          <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Return — Perbandingan (Kumulatif)</h2>
          {returnSurplus != null && (
            // Inverted colours: a rising return rate is the bad direction, unlike GMV and AOV.
            <span style={{ fontSize: 13, fontWeight: 700, color: returnSurplus <= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
              {returnSurplus <= 0 ? '▼' : '▲'} {formatRate(Math.abs(returnSurplus))} poin
            </span>
          )}
        </div>
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 12px' }}>
          Nilai order yang dikembalikan (termasuk yang masih proses request return) dibagi total order masuk.
          {ready && ` Bulan ini ${currentReturned.count} order · ${formatRupiah(currentReturned.gmv)} — ${monthLabel(compare.year, compare.month)} ${compareReturned.count} order · ${formatRupiah(compareReturned.gmv)}.`}
        </p>
        {ready ? (
          <KpiComparisonChart
            currentLabel={`Bulan Ini (1–${n}) · ${formatRate(returnCurrentRate)}`}
            currentSeries={currentReturnSeries}
            compareLabel={`${monthLabel(compare.year, compare.month)} (1–${n}) · ${formatRate(returnCompareRate)}`}
            compareSeries={compareReturnSeries}
            formatValue={formatRate}
          />
        ) : <Skeleton style={{ width: '100%', height: 200, borderRadius: 10 }} />}
      </section>

      <section style={{ ...cardStyle, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, marginBottom: 4 }}>
          <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Konversi Repeat — Perbandingan (Kumulatif)</h2>
          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
            {repeatVsExpected != null && (
              <span style={{ fontSize: 13, fontWeight: 700, color: repeatVsExpected >= 0 ? 'var(--color-success)' : 'var(--color-warning)' }}>
                Vs ekspektasi {repeatVsExpected >= 0 ? '▲' : '▼'} {formatRate(Math.abs(repeatVsExpected))} poin
              </span>
            )}
            {repeatSurplus != null && (
              <span style={{ fontSize: 11, fontWeight: 600, color: repeatSurplus >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                {repeatSurplus >= 0 ? '▲' : '▼'} {formatRate(Math.abs(repeatSurplus))} poin vs bulan pembanding
              </span>
            )}
          </span>
        </div>
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 12px' }}>
          Customer baru bulan sebelumnya yang sudah balik beli lagi, dihitung per umur cohort (hari
          sejak akhir bulan cohort) — repeat dihitung kapan pun, bukan hanya di bulan kerja.
          {currentRepeat != null && ` Cohort bulan ini ${currentRepeat.cohortCount.toLocaleString('id-ID')} customer`}
          {compareRepeat != null && `, cohort ${monthLabel(compare.year, compare.month)} ${compareRepeat.cohortCount.toLocaleString('id-ID')} customer`}
          {currentRepeat?.expectedRate != null && ` Ekspektasi usia cohort ini ${formatRate(currentRepeat.expectedRate)}.`}
        </p>
        {!brand ? (
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Pilih brand dulu — cohort dihitung per brand.</div>
        ) : repeatReady && currentRepeatSeries.length > 0 ? (
          <KpiComparisonChart
            currentLabel={`Bulan Ini (umur 0–${repeatAgeDays - 1} hari) · ${formatRate(repeatCurrentRate)}`}
            currentSeries={currentRepeatSeries}
            compareLabel={`${monthLabel(compare.year, compare.month)} (umur 0–${repeatAgeDays - 1} hari) · ${formatRate(repeatCompareRate)}`}
            compareSeries={compareRepeatSeries}
            referenceLabel={currentRepeat?.expectedRate != null ? `Ekspektasi · ${formatRate(currentRepeat.expectedRate)}` : undefined}
            referenceSeries={repeatExpectedSeries}
            formatValue={formatRate}
          />
        ) : repeatReady ? (
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Belum ada cohort untuk periode ini.</div>
        ) : <Skeleton style={{ width: '100%', height: 200, borderRadius: 10 }} />}
      </section>

    </div>
  )
}
