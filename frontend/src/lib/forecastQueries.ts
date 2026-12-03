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
export type ForecastMethod = 'hybrid' | 'linear'

export interface HistoricalMonthDaily {
  yearMonth: string
  daily: { day: number, gmv: number }[]
}

export interface ForecastResult {
  ok: true
  method: ForecastMethod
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
  /** Bulan historis yang dipakai oleh model hybrid (maks 3 bulan sebelum bulan target). */
  historyMonthsUsed?: string[]
  /** Rentang estimasi empiris (mis. 0.12 = ±12%) untuk model hybrid. */
  errorMarginPct?: number
  /** Bobot relatif hari kerja Senin (1) sampai Sabtu (6) dari data historis. */
  dowWeights?: Record<number, number>
  /** Catatan jika hybrid otomatis fallback ke linear karena belum ada data historis. */
  fallbackNote?: string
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
    method: 'linear',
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

/** 0 = Minggu, 1 = Senin .. 6 = Sabtu. */
function dayOfWeekOf(yearMonth: string, day: number): number {
  const [y, m] = yearMonth.split('-').map(Number)
  return new Date(y, m - 1, day).getDay()
}

function workdaysOf(yearMonth: string): number[] {
  const dim = daysInMonthOf(yearMonth)
  const res: number[] = []
  for (let d = 1; d <= dim; d++) {
    if (dayOfWeekOf(yearMonth, d) !== 0) res.push(d)
  }
  return res
}

function prevYearMonths(yearMonth: string, count: number): string[] {
  const [y0, m0] = yearMonth.split('-').map(Number)
  const out: string[] = []
  for (let i = count; i >= 1; i--) {
    const dt = new Date(y0, m0 - 1 - i, 1)
    out.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/**
 * Forecast Hybrid Historis + Bobot Hari Kerja (Senin–Sabtu):
 * - Memakai pola kumulatif 3 bulan sebelumnya pada posisi hari kerja yang sama + bobot hari
 *   (Senin menampung order Minggu+Senin sehingga bobotnya lebih tinggi dari Sabtu).
 * - Di awal bulan, menyusut halus (shrinkage) ke prior 3 bulan supaya 1 hari ramai/sepi tidak
 *   membuat proyeksi melompat liar, dan bisa jalan sejak hari kerja ke-1.
 * - Rentang atas/bawah & label keyakinan memakai estimasi margin error empiris (bukan R² kumulatif).
 * - Jika belum ada bulan historis sama sekali, fallback otomatis ke `buildForecast` (linear).
 */
export function buildHybridForecast(
  yearMonth: string,
  daily: { day: number, gmv: number }[],
  historyMonths: HistoricalMonthDaily[],
  daysElapsed: number,
  targetGmv: number,
): ForecastOutcome {
  const dim = daysInMonthOf(yearMonth)
  const validHist = historyMonths
    .map(h => {
      const map = new Map<number, number>()
      let total = 0
      for (const r of h.daily) {
        const prev = map.get(r.day) ?? 0
        map.set(r.day, prev + r.gmv)
        total += r.gmv
      }
      return { yearMonth: h.yearMonth, map, total, workdays: workdaysOf(h.yearMonth) }
    })
    .filter(h => h.total > 0 && h.workdays.length > 0)

  if (validHist.length === 0) {
    const lin = buildForecast(daily, dim, daysElapsed, targetGmv, d => businessDayIndex(yearMonth, d))
    if (!lin.ok) return lin
    return { ...lin, fallbackNote: 'Belum ada data bulan sebelumnya — memakai regresi linear.' }
  }

  if (daily.length === 0) {
    return { ok: false, error: 'Belum ada transaksi untuk bulan ini. Coba pilih bulan lain dari daftar di atas.' }
  }

  // 1. Bobot relatif hari kerja (Senin=1..Sabtu=6) dari bulan-bulan historis.
  const dowSums: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }
  const dowCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }
  for (const h of validHist) {
    for (const d of h.workdays) {
      const dow = dayOfWeekOf(h.yearMonth, d)
      if (dow >= 1 && dow <= 6) {
        dowSums[dow] += h.map.get(d) ?? 0
        dowCounts[dow] += 1
      }
    }
  }
  const dowAvgs: number[] = []
  const rawDowAvg: Record<number, number> = {}
  for (let dw = 1; dw <= 6; dw++) {
    if (dowCounts[dw] > 0) {
      rawDowAvg[dw] = dowSums[dw] / dowCounts[dw]
      dowAvgs.push(rawDowAvg[dw])
    }
  }
  const meanDow = dowAvgs.length > 0 ? dowAvgs.reduce((a, b) => a + b, 0) / dowAvgs.length : 1
  const dowWeights: Record<number, number> = {}
  for (let dw = 1; dw <= 6; dw++) {
    const ratio = (meanDow > 0 && rawDowAvg[dw] !== undefined) ? rawDowAvg[dw] / meanDow : 1
    dowWeights[dw] = clamp(ratio, 0.65, 1.50)
  }

  // 2. Kurva porsi kumulatif historis pada posisi hari kerja ke-k (1..totalWorkdays).
  const wdsTarget = workdaysOf(yearMonth)
  const totalWorkdays = wdsTarget.length
  const cumShares: number[] = [0]
  const histSharesAtK: number[][] = [[]]
  for (let k = 1; k <= totalWorkdays; k++) {
    const frac = k / totalWorkdays
    const perMonthShares: number[] = []
    for (const h of validHist) {
      const kp = clamp(Math.round(frac * h.workdays.length), 1, h.workdays.length)
      let c = 0
      for (let i = 0; i < kp; i++) c += h.map.get(h.workdays[i]) ?? 0
      perMonthShares.push(c / h.total)
    }
    const avg = perMonthShares.reduce((a, b) => a + b, 0) / perMonthShares.length
    cumShares.push(Math.max(cumShares[cumShares.length - 1], avg))
    histSharesAtK.push(perMonthShares)
  }
  cumShares[totalWorkdays] = 1

  // 3. Porsi harian bulan target: gabungkan kurva intra-bulan & bobot hari kerja, Minggu = 0.
  const rawDayWeight = new Map<number, number>()
  let sumWeight = 0
  let wdCursor = 0
  for (let d = 1; d <= dim; d++) {
    const dow = dayOfWeekOf(yearMonth, d)
    if (dow === 0) {
      rawDayWeight.set(d, 0)
    } else {
      wdCursor++
      const inc = Math.max(0.002, cumShares[wdCursor] - cumShares[wdCursor - 1])
      const w = inc * dowWeights[dow]
      rawDayWeight.set(d, w)
      sumWeight += w
    }
  }
  const dayShare = new Map<number, number>()
  for (let d = 1; d <= dim; d++) {
    dayShare.set(d, sumWeight > 0 ? (rawDayWeight.get(d) ?? 0) / sumWeight : 0)
  }

  // 4. Seri aktual kumulatif bulan berjalan.
  const sorted = [...daily].sort((a, b) => a.day - b.day)
  const actualSeries: ForecastPoint[] = []
  let cum = 0
  for (const r of sorted) {
    cum += r.gmv
    actualSeries.push({ dayOfMonth: r.day, value: cum })
  }
  const lastDayNum = sorted[sorted.length - 1].day
  const lastWorkdayIdx = Math.max(1, businessDayIndex(yearMonth, lastDayNum))
  const currentGmv = cum

  let elapsedShare = 0
  for (let d = 1; d <= lastDayNum; d++) elapsedShare += dayShare.get(d) ?? 0
  const remainingShare = Math.max(0, 1 - elapsedShare)

  const priorEom = validHist.reduce((a, h) => a + h.total, 0) / validHist.length
  const curveEom = elapsedShare > 0 ? currentGmv / elapsedShare : priorEom
  // Shrinkage ringan (kekuatan prior = 3 hari kerja): stabil di awal bulan, cepat ikut aktual.
  const blendWeight = lastWorkdayIdx / (lastWorkdayIdx + 3)
  const curveRemaining = Math.max(0, curveEom - currentGmv)
  const priorRemaining = priorEom * remainingShare
  const projectedRemaining = remainingShare > 0
    ? blendWeight * curveRemaining + (1 - blendWeight) * priorRemaining
    : 0
  const projectedEomGmv = Math.max(currentGmv, currentGmv + projectedRemaining)

  // 5. Estimasi margin error empiris (bukan hardcode ±10% & bukan R² kumulatif).
  const sharesHere = histSharesAtK[clamp(lastWorkdayIdx, 1, totalWorkdays)] ?? []
  let dispersion = 0
  if (sharesHere.length >= 2) {
    const meanS = sharesHere.reduce((a, b) => a + b, 0) / sharesHere.length
    const mad = sharesHere.reduce((a, s) => a + Math.abs(s - meanS), 0) / sharesHere.length
    dispersion = meanS > 0 ? mad / meanS : 0
  }
  const errorMarginPct = remainingShare <= 0
    ? 0
    : clamp(0.05 + 0.14 * remainingShare + 0.35 * dispersion, 0.06, 0.25)

  const confidenceLabel: ConfidenceLabel = (errorMarginPct <= 0.10 || daysElapsed >= 15)
    ? 'Akurasi Tinggi'
    : (errorMarginPct <= 0.16 || daysElapsed >= 7)
      ? 'Akurasi Sedang'
      : 'Akurasi Rendah'
  const confidenceColor: ConfidenceColor = confidenceLabel === 'Akurasi Tinggi'
    ? 'green'
    : confidenceLabel === 'Akurasi Sedang'
      ? 'orange'
      : 'red'

  // 6. Seri proyeksi harian: datar di hari Minggu (dayShare = 0), mendarat tepat di projectedEomGmv.
  const futureSeries: ForecastPoint[] = []
  const upperSeries: ForecastPoint[] = []
  const lowerSeries: ForecastPoint[] = []
  let futureCum = currentGmv
  for (let d = lastDayNum + 1; d <= dim; d++) {
    const s = dayShare.get(d) ?? 0
    const add = remainingShare > 0 ? projectedRemaining * (s / remainingShare) : 0
    futureCum += add
    const deltaFromNow = futureCum - currentGmv
    futureSeries.push({ dayOfMonth: d, value: futureCum })
    upperSeries.push({ dayOfMonth: d, value: currentGmv + deltaFromNow * (1 + errorMarginPct) })
    lowerSeries.push({ dayOfMonth: d, value: currentGmv + deltaFromNow * Math.max(0, 1 - errorMarginPct) })
  }

  const daysRemaining = Math.max(0, totalWorkdays - daysElapsed)
  const requiredDailyRate = (daysRemaining > 0 && targetGmv > 0)
    ? (targetGmv - currentGmv) / daysRemaining
    : 0
  const pctOfTarget = targetGmv > 0 ? (projectedEomGmv / targetGmv) * 100 : 0
  const targetLine: ForecastPoint[] = targetGmv > 0
    ? [{ dayOfMonth: 1, value: targetGmv }, { dayOfMonth: dim, value: targetGmv }]
    : []

  const avgDailySlope = totalWorkdays > 0 ? projectedEomGmv / totalWorkdays : 0

  return {
    ok: true,
    method: 'hybrid',
    currentGmv,
    projectedEomGmv,
    targetGmv,
    daysElapsed,
    daysRemaining,
    daysInMonth: totalWorkdays,
    requiredDailyRate,
    pctOfTarget,
    rSquared: Math.max(0, 1 - errorMarginPct),
    confidenceLabel,
    confidenceColor,
    slope: avgDailySlope,
    intercept: currentGmv - avgDailySlope * lastWorkdayIdx,
    actualSeries,
    futureSeries,
    upperSeries,
    lowerSeries,
    targetLine,
    historyMonthsUsed: validHist.map(h => h.yearMonth),
    errorMarginPct,
    dowWeights,
  }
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

/** Tarik GMV harian untuk bulan target + 3 bulan sebelumnya sekaligus dalam satu query. */
async function multiMonthDailyGmv(
  brand: string,
  startMonth: string,
  endMonth: string,
  value: GmvBasis,
  basis: RevenueBasis,
  scope: ScopeBasis,
): Promise<Map<string, { day: number, gmv: number }[]>> {
  const d = getDB()
  const bd = BUSINESS_DAY()
  const where = [`${bd} >= $1`, `${bd} <= $2`, `brand = $3`, ...momScopeClauses(basis, scope)].join(' AND ')
  const endDim = daysInMonthOf(endMonth)
  const rows = await d.select<{ ym: string, day: number, gmv: number }[]>(
    `SELECT substr(${bd}, 1, 7) as ym, CAST(strftime('%d', ${bd}) AS INTEGER) as day, COALESCE(SUM(${GMV_VALUE(value)}),0) as gmv
     FROM orders WHERE ${where} GROUP BY ym, day ORDER BY ym, day`,
    [`${startMonth}-01`, `${endMonth}-${String(endDim).padStart(2, '0')}`, brand]
  )
  const grouped = new Map<string, { day: number, gmv: number }[]>()
  for (const r of rows) {
    const list = grouped.get(r.ym) ?? []
    list.push({ day: Number(r.day), gmv: Number(r.gmv) })
    grouped.set(r.ym, list)
  }
  return grouped
}

export async function getForecast(
  brand: string,
  yearMonth: string,
  targetGmv: number,
  value: GmvBasis = 'omzet',
  basis: RevenueBasis = 'net',
  scope: ScopeBasis = 'retention',
  method: ForecastMethod = 'hybrid',
): Promise<ForecastOutcome> {
  const dim = daysInMonthOf(yearMonth)
  // Hari kerja Senin-Sabtu (Fai 30 Nov 2026): bulan berjalan sampai hari ini, lampau penuh, depan 0.
  const daysElapsed = businessDaysElapsed(yearMonth)
  if (method === 'linear') {
    const daily = await monthlyDailyGmv(brand, yearMonth, value, basis, scope)
    return buildForecast(daily, dim, daysElapsed, targetGmv, d => businessDayIndex(yearMonth, d))
  }
  const prevMonths = prevYearMonths(yearMonth, 3)
  const grouped = await multiMonthDailyGmv(brand, prevMonths[0], yearMonth, value, basis, scope)
  const currentDaily = grouped.get(yearMonth) ?? []
  const historyMonths: HistoricalMonthDaily[] = prevMonths
    .map(ym => ({ yearMonth: ym, daily: grouped.get(ym) ?? [] }))
    .filter(h => h.daily.length > 0)
  return buildHybridForecast(yearMonth, currentDaily, historyMonths, daysElapsed, targetGmv)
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
