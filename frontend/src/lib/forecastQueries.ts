// Forecast — proyeksi GMV akhir bulan (EOM) lewat regresi linear atas GMV kumulatif vs hari
// kerja (Senin-Sabtu). Migrasi dari Sinetrack (sinetrack-new/core/engine.py:1375-1467, get_eom_forecast).
//
// Beda dari Runrate (momRunrateQueries.ts), yang memakai rata-rata linear sederhana: Forecast
// memasang garis least-squares ke kurva kumulatif dan mengekstrapolasinya ke akhir bulan, dengan
// R² sebagai ukuran kecocokan. Garis di-anchor ke titik aktual terakhir supaya proyeksi tidak
// meloncat saat slope kecil.
//
// Sumbu x memakai hari kerja, bukan hari kalender: order Minggu dibukukan ke Senin (BUSINESS_DAY),
// jadi Minggu selalu 0 dan tidak boleh ikut memperpanjang proyeksi atau membagi sisa target.
//
// Regresi dihitung sendiri (tanpa scipy/numpy) dan difaktorkan ke fungsi murni yang bisa diuji
// tanpa DB — pola sama dengan computeRunrate. buildForecast() memisahkan seluruh aritmetika dari
// I/O: pengambilan GMV harian dilakukan getForecast().
//
// Basis & scope mengikuti halaman MoM & Runrate (spec D1/D1b): 'omzet' + Net + Tim Repeat default;
// paritas Sinetrack = Gross + Repeat (Sinetrack).

import { getDB } from './db'
import { BUSINESS_DAY } from './orderScopeSql'
import { GMV_VALUE, type GmvBasis } from './gmvValue'
import { momScopeClauses, type ScopeBasis } from './momRunrateQueries'
import { getCsTargetMap } from './gmvTargets'
import { businessDayIndex, businessDaysElapsed } from './gmvPace'
import type { RevenueBasis } from './laporanQueries'

export interface ForecastPoint {
  dayOfMonth: number
  value: number
}

export type ConfidenceLabel = 'Akurasi Tinggi' | 'Akurasi Sedang' | 'Akurasi Rendah'
export type ConfidenceColor = 'green' | 'orange' | 'red'

export interface ForecastResult {
  ok: true
  currentGmv: number
  projectedEomGmv: number
  targetGmv: number
  /** Hari kerja yang sudah berjalan (atau hari kalender bila `dayIndex` identitas). */
  daysElapsed: number
  daysRemaining: number
  /** Jumlah hari kerja sebulan (atau hari kalender bila `dayIndex` identitas). */
  daysInMonth: number
  /** Per hari kerja. */
  requiredDailyRate: number
  pctOfTarget: number
  rSquared: number
  confidenceLabel: ConfidenceLabel
  confidenceColor: ConfidenceColor
  slope: number
  /** Anchored intercept: makes the fitted line pass exactly through the last actual point. */
  intercept: number
  /** Cumulative GMV per elapsed day (day 1..lastDay). */
  actualSeries: ForecastPoint[]
  /** Projected cumulative, only for days after the last actual day. */
  futureSeries: ForecastPoint[]
  upperSeries: ForecastPoint[]
  lowerSeries: ForecastPoint[]
  /** Flat target line, empty when no target is set. */
  targetLine: ForecastPoint[]
}

export interface ForecastError { ok: false, error: string }
export type ForecastOutcome = ForecastResult | ForecastError

export interface CsForecastRow {
  cs: string
  currentGmv: number
  projectedEomGmv: number
  targetGmv: number
  pctOfTarget: number
}

/**
 * Least-squares linear fit y = slope·x + intercept, plus R².
 *
 * R² is the square of the Pearson correlation, computed directly rather than via SSE/SST so it
 * stays 1 for a perfectly flat line (SST = 0 would make SSE/SST a 0/0). When every x is identical
 * the denominator is 0 and the fit is undefined — return slope 0, R² 1 if y is flat (a flat line
 * does describe it) else 0.
 */
export function linearRegression(xs: number[], ys: number[]): { slope: number, intercept: number, rSquared: number } {
  const n = Math.min(xs.length, ys.length)
  if (n === 0) return { slope: 0, intercept: 0, rSquared: 0 }
  const xMean = xs.slice(0, n).reduce((a, b) => a + b, 0) / n
  const yMean = ys.slice(0, n).reduce((a, b) => a + b, 0) / n

  let sxx = 0, syy = 0, sxy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - xMean
    const dy = ys[i] - yMean
    sxx += dx * dx
    syy += dy * dy
    sxy += dx * dy
  }

  if (sxx === 0) {
    // Vertical (or single point): slope undefined. Flat y -> a flat line fits perfectly.
    return { slope: 0, intercept: yMean, rSquared: syy === 0 ? 1 : 0 }
  }

  const slope = sxy / sxx
  const intercept = yMean - slope * xMean
  const rSquared = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy)
  return { slope, intercept, rSquared }
}

function confidenceOf(rSquared: number): { label: ConfidenceLabel, color: ConfidenceColor } {
  if (rSquared >= 0.85) return { label: 'Akurasi Tinggi', color: 'green' }
  if (rSquared >= 0.60) return { label: 'Akurasi Sedang', color: 'orange' }
  return { label: 'Akurasi Rendah', color: 'red' }
}

/**
 * Seluruh aritmetika Forecast, murni (tanpa DB). `daily` = GMV per hari kalender yang sudah
 * diambil pemanggil; boleh tidak rapat (hari tanpa order absen, bukan 0 — kumulatif tetap benar
 * karena dijumlahkan berurutan).
 *
 * `dayIndex` memetakan hari kalender ke posisi di sumbu x. getForecast memberi nomor hari kerja
 * (Minggu sama dengan Sabtu sebelumnya); default identitas = hari kalender, seperti Sinetrack.
 * `daysElapsed` disupply pemanggil dalam satuan yang sama dengan `dayIndex`. Meniru
 * engine.py:1388-1467, kecuali sumbu x.
 */
export function buildForecast(
  daily: { day: number, gmv: number }[],
  daysInMonth: number,
  daysElapsed: number,
  targetGmv: number,
  dayIndex: (day: number) => number = d => d,
): ForecastOutcome {
  if (daily.length < 3) {
    return { ok: false, error: 'Data terlalu sedikit untuk bulan ini (minimal 3 hari). Coba pilih bulan lain dari daftar di atas.' }
  }

  const sorted = [...daily].sort((a, b) => a.day - b.day)
  const days: number[] = []
  const xs: number[] = []
  const ys: number[] = []
  let cum = 0
  for (const d of sorted) {
    cum += d.gmv
    days.push(d.day)
    xs.push(dayIndex(d.day))
    ys.push(cum)
  }

  const { slope, rSquared } = linearRegression(xs, ys)

  const lastDayNum = days[days.length - 1]
  const lastX = xs[xs.length - 1]
  const lastCumGmv = ys[ys.length - 1]
  const currentGmv = lastCumGmv
  const totalX = dayIndex(daysInMonth)

  // Anchor: the fitted slope stays, but the line is shifted to pass through the last real point.
  const anchoredIntercept = lastCumGmv - slope * lastX
  let projectedEomGmv = slope * totalX + anchoredIntercept
  projectedEomGmv = Math.max(projectedEomGmv, currentGmv)

  const daysRemaining = totalX - daysElapsed
  const requiredDailyRate = (daysRemaining > 0 && targetGmv > 0)
    ? (targetGmv - currentGmv) / daysRemaining
    : 0
  // Sinetrack divides projected EOM by target (engine.py:1424), not current GMV.
  const pctOfTarget = targetGmv > 0 ? (projectedEomGmv / targetGmv) * 100 : 0

  const { label: confidenceLabel, color: confidenceColor } = confidenceOf(rSquared)

  const actualSeries: ForecastPoint[] = days.map((day, i) => ({ dayOfMonth: day, value: ys[i] }))

  const futureSeries: ForecastPoint[] = []
  const upperSeries: ForecastPoint[] = []
  const lowerSeries: ForecastPoint[] = []
  for (let d = lastDayNum + 1; d <= daysInMonth; d++) {
    const x = dayIndex(d)
    futureSeries.push({ dayOfMonth: d, value: slope * x + anchoredIntercept })
    // ±10% heuristic band (Sinetrack engine.py:1438-1439), NOT a statistical prediction interval.
    upperSeries.push({ dayOfMonth: d, value: slope * 1.10 * x + anchoredIntercept })
    lowerSeries.push({ dayOfMonth: d, value: slope * 0.90 * x + anchoredIntercept })
  }

  const targetLine: ForecastPoint[] = targetGmv > 0
    ? [{ dayOfMonth: 1, value: targetGmv }, { dayOfMonth: daysInMonth, value: targetGmv }]
    : []

  return {
    ok: true,
    currentGmv,
    projectedEomGmv,
    targetGmv,
    daysElapsed,
    daysRemaining,
    daysInMonth: totalX,
    requiredDailyRate,
    pctOfTarget,
    rSquared,
    confidenceLabel,
    confidenceColor,
    slope,
    intercept: anchoredIntercept,
    actualSeries,
    futureSeries,
    upperSeries,
    lowerSeries,
    targetLine,
  }
}

function daysInMonthOf(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

/** GMV harian satu bulan, di-key nomor hari (1..N), dibucket pada hari operasional 14:00 WIB. */
async function monthlyDailyGmv(
  brand: string,
  yearMonth: string,
  value: GmvBasis,
  basis: RevenueBasis,
  scope: ScopeBasis,
): Promise<{ day: number, gmv: number }[]> {
  const d = getDB()
  const bd = BUSINESS_DAY()
  const where = [`${bd} >= $1`, `${bd} <= $2`, `brand = $3`, ...momScopeClauses(basis, scope)].join(' AND ')
  const dim = daysInMonthOf(yearMonth)
  const rows = await d.select<{ day: number, gmv: number }[]>(
    `SELECT CAST(strftime('%d', ${bd}) AS INTEGER) as day, COALESCE(SUM(${GMV_VALUE(value)}),0) as gmv
     FROM orders WHERE ${where} GROUP BY day ORDER BY day`,
    [`${yearMonth}-01`, `${yearMonth}-${String(dim).padStart(2, '0')}`, brand]
  )
  return rows.map(r => ({ day: Number(r.day), gmv: Number(r.gmv) }))
}

export async function getForecast(
  brand: string,
  yearMonth: string,
  targetGmv: number,
  value: GmvBasis = 'omzet',
  basis: RevenueBasis = 'net',
  scope: ScopeBasis = 'retention',
): Promise<ForecastOutcome> {
  const dim = daysInMonthOf(yearMonth)
  const daily = await monthlyDailyGmv(brand, yearMonth, value, basis, scope)
  // Hari kerja Senin-Sabtu (Fai 30 Nov 2026): bulan berjalan sampai hari ini, lampau penuh, depan 0.
  const daysElapsed = businessDaysElapsed(yearMonth)
  return buildForecast(daily, dim, daysElapsed, targetGmv, d => businessDayIndex(yearMonth, d))
}

/**
 * Proyeksi per CS: GMV saat ini dan proyeksi EOM dengan **rata-rata linear sederhana**
 * (current/daysElapsed × daysInMonth, keduanya hari kerja dari getForecast) — BUKAN regresi. Ini meniru Sinetrack (forecast.py:344) apa adanya:
 * tabel per-CS sengaja berbeda metode dari kurva agregat di atasnya.
 */
export async function getCsForecast(
  brand: string,
  yearMonth: string,
  daysElapsed: number,
  daysInMonth: number,
  value: GmvBasis = 'omzet',
  basis: RevenueBasis = 'net',
  scope: ScopeBasis = 'retention',
): Promise<CsForecastRow[]> {
  const d = getDB()
  const lastCalendarDay = daysInMonthOf(yearMonth)
  const bd = BUSINESS_DAY()
  // Scope harus mengikuti toggle halaman, sama seperti kurva agregat di atasnya — kalau tidak,
  // tabel per-CS memakai definisi berbeda dari KPI di header dan angkanya tak bisa direkonsiliasi.
  // `momScopeClauses` sudah menambahkan `cs_retention_name IS NOT NULL` khusus untuk scope
  // 'retention', jadi tidak ditambah manual di sini.
  const where = [`${bd} >= $1`, `${bd} <= $2`, `brand = $3`, ...momScopeClauses(basis, scope)].join(' AND ')
  const rows = await d.select<{ cs: string, gmv: number }[]>(
    `SELECT cs_retention_name as cs, COALESCE(SUM(${GMV_VALUE(value)}),0) as gmv
     FROM orders
     WHERE ${where}
       AND cs_retention_name IS NOT NULL
     GROUP BY cs_retention_name
     ORDER BY gmv DESC`,
    [`${yearMonth}-01`, `${yearMonth}-${String(lastCalendarDay).padStart(2, '0')}`, brand]
  )

  const targetMap = await getCsTargetMap(yearMonth, brand as 'amura' | 'reglow')
  const denom = Math.max(daysElapsed, 1)

  return rows.map(r => {
    const current = Number(r.gmv)
    const projectedEom = (current / denom) * daysInMonth
    const target = targetMap.get(r.cs) ?? 0
    return {
      cs: r.cs,
      currentGmv: current,
      projectedEomGmv: projectedEom,
      targetGmv: target,
      pctOfTarget: target > 0 ? (projectedEom / target) * 100 : 0,
    }
  })
}
