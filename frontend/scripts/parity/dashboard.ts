// Paritas semua data Dashboard (Task 2.1). Lihat harness.ts untuk cara menjalankan.
import { runParity, type ExpectedDiff, type ParityCase } from './harness'
import { getDB } from '../../src/lib/db'
import { getDailyRevenue, getMonitorCsKpi } from '../../src/lib/laporanQueries'
import { getSegmentBreakdownForCs, getReturnAlertsByCsPeriod, getCsActivityDetail } from '../../src/lib/dashboardQueries'
import { getRepeatKpiByRetentionCs } from '../../src/lib/conversionFunnelQueries'
import { getCohortTrend, getDataQuality } from '../../src/lib/cltvQueries'
import { computeRoas, getEverproDataRange } from '../../src/lib/roasEngine'
import { getGmvBasis, getGmvTarget, getCsTargetMap } from '../../src/lib/gmvTargets'

type Brand = 'amura' | 'reglow'
const BRANDS: Brand[] = ['amura', 'reglow']
const PERIODS = [
  { name: 'Okt 1–20', from: '2026-10-01', to: '2026-10-20' },
  { name: 'Sep 1–20', from: '2026-09-01', to: '2026-09-20' },
  { name: 'Sep penuh', from: '2026-09-01', to: '2026-09-30' },
  { name: '30 hari', from: '2026-09-21', to: '2026-10-20' },
]
const BASES = ['omzet', 'finance'] as const

const cases: ParityCase[] = [{ name: 'getGmvBasis', run: () => getGmvBasis() }]

for (const brand of [...BRANDS, null]) {
  const b = brand ?? 'semua'
  for (const p of PERIODS) {
    for (const v of BASES) {
      for (const basis of ['gross', 'net'] as const) {
        cases.push({ name: `getDailyRevenue ${b} ${p.name} ${v} ${basis}`, run: () => getDailyRevenue(brand ?? undefined, p.from, p.to, basis, v) })
      }
      cases.push({ name: `getMonitorCsKpi ${b} ${p.name} ${v}`, run: () => getMonitorCsKpi(brand ?? undefined, p.from, p.to, v) })
    }
    cases.push({ name: `computeRoas ${b} ${p.name}`, run: () => computeRoas({ from: p.from, to: p.to, windowDays: 14, brand }) })
    cases.push({ name: `getReturnAlertsByCsPeriod ${b} ${p.name}`, run: () => getReturnAlertsByCsPeriod(brand, p.from, p.to) })
    // Baris dengan total seri tidak punya urutan tetap (GROUP BY tanpa ORDER BY), di desktop pun.
    cases.push({
      name: `getCsActivityDetail ${b} ${p.name}`,
      run: async () => (await getCsActivityDetail(brand, p.from, p.to)).sort((x, y) => y.total - x.total || x.cs.localeCompare(y.cs)),
    })
  }
  cases.push({ name: `getEverproDataRange ${b}`, run: () => getEverproDataRange(brand) })
  for (const month of ['2026-09', '2026-10']) {
    cases.push({ name: `getGmvTarget ${b} ${month}`, run: () => getGmvTarget(brand, month) })
    cases.push({ name: `getCsTargetMap ${b} ${month}`, run: () => getCsTargetMap(month, brand) })
  }
}

for (const brand of BRANDS) {
  cases.push({ name: `getRepeatKpiByRetentionCs ${brand} 2026-10`, run: () => getRepeatKpiByRetentionCs(brand, '2026-10') })
  cases.push({ name: `getRepeatKpiByRetentionCs ${brand} 2026-09`, run: () => getRepeatKpiByRetentionCs(brand, '2026-09') })
  cases.push({ name: `getCohortTrend ${brand}`, run: () => getCohortTrend(brand) })
  cases.push({ name: `getDataQuality ${brand}`, run: () => getDataQuality(brand) })
}

for (const [cs, brand] of [['Nurul Khadijah', 'amura'], ['Siti Asiah', 'amura'], ['CS Indah', 'reglow'], ['Agita', 'reglow']] as [string, Brand][]) {
  for (const v of BASES) {
    cases.push({ name: `getSegmentBreakdownForCs ${cs} ${v}`, run: () => getSegmentBreakdownForCs(cs, brand, '2026-10-01', '2026-10-20', 'gross', v) })
  }
}

// Query yang ditulis langsung di Dashboard.tsx (Perlu Perhatian).
for (const brand of BRANDS) {
  cases.push({
    name: `Dashboard inline returnActive ${brand}`,
    run: () => getDB().select(`SELECT COUNT(*) as c FROM return_alerts ra JOIN orders o ON o.id=ra.order_id WHERE ra.is_handled=0 AND o.brand=$1`, [brand]),
  })
  cases.push({
    name: `Dashboard inline csList ${brand}`,
    run: async () => (await getDB().select<{ name: string }[]>(
      `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1
       UNION SELECT DISTINCT dt.cs_name as name FROM daily_tracker dt LEFT JOIN customers c ON c.id=dt.customer_id WHERE dt.cs_name IS NOT NULL AND c.brand=$1`,
      [brand],
    )).map(r => r.name).sort(),
  })
}
cases.push({ name: 'Dashboard inline returnActive semua', run: () => getDB().select('SELECT COUNT(*) as c FROM return_alerts WHERE is_handled=0') })
cases.push({
  name: 'Dashboard inline trackedToday',
  run: async () => (await getDB().select<{ cs_name: string }[]>('SELECT DISTINCT cs_name FROM daily_tracker WHERE track_date=$1', ['2026-10-14'])).map(r => r.cs_name).sort(),
})

const expected: ExpectedDiff[] = [
  {
    cases: /^computeRoas /,
    paths: /^\.(cost|roas|billedBlastCount)$/,
    reason: 'everpro_blasts desktop berisi impor CSV yang sama dua kali (Sep 25.245 baris, 18.501 unik); ETL web membuang kembarannya',
  },
  {
    cases: /^getCsActivityDetail /,
    paths: /\.lastReportAt$/,
    reason: 'web tidak menggabung file DB CS; "Update Report" = waktu terakhir CS menulis tracker/todo (view sqlite_compat.cs_db_imports)',
  },
]

await runParity('Dashboard', cases, expected)
