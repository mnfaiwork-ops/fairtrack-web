// MoM & Runrate — migrasi dari Sinetrack (sinetrack-new/core/engine.py:259-383).
//
// Halaman ini punya dua tab:
//   MoM     — GMV kumulatif bulan ini vs bulan lalu, dibandingkan hari ke-N vs hari ke-N
//             (1-10 Okt vs 1-10 Sep), bukan bulan penuh. Per brand, tanpa dimensi sales.
//   Runrate — proyeksi akhir bulan dari rata-rata harian, terhadap target tim.
//
// Semua query memakai fragmen scope bersama dari orderScopeSql.ts, bukan salinannya sendiri:
//   BUSINESS_DAY()      — hari operasional, cutoff 14:00 WIB, Minggu -> Senin.
//   RETENTION_SCOPE()   — revenue yang dipegang CS retention (parity Dashboard).
//   VALID_ORDER_SCOPE() — order cancelled/returned bukan revenue (parity Dashboard).
//
// Dua parameter scope, diputuskan di spec 2026-10-10 (D1, D1b):
//   basis: 'net'   — buang order returned/cancelled (default, parity Dashboard)
//          'gross' — semua closing (parity Sinetrack)
//   scope: 'retention' — hanya order tim repeat (default, parity Dashboard)
//          'brand'     — semua order brand (parity Sinetrack)
// Parity Sinetrack yang sah = 'gross' + 'brand'.

import { getDB } from './db'
import { RETENTION_SCOPE, VALID_ORDER_SCOPE, BUSINESS_DAY } from './orderScopeSql'
import { GMV_VALUE, type GmvBasis } from './gmvValue'
import type { RevenueBasis } from './laporanQueries'

export type ScopeBasis = 'retention' | 'repeat' | 'brand'

export interface MomDayRow {
  day: number
  currentDailyGmv: number
  compareDailyGmv: number
  currentCumulativeGmv: number
  compareCumulativeGmv: number
}

export interface RunrateResult {
  currentGmv: number
  targetGmv: number
  daysElapsed: number
  daysInMonth: number
  daysRemaining: number
  requiredDailyRate: number
  projectedEomGmv: number
  pctOfTarget: number
}

export interface RunrateTrendPoint {
  date: string
  actualCumulative: number
  projectedCumulative: number
}

// Fragmen WHERE bersama untuk semua query di file ini. Urutannya bukan pilihan estetika: retensi
// dan pengecualian status selalu digabung dengan AND, jadi urutan tidak mengubah hasil.
//
// scope:
//   'retention' — order yang dipegang CS retention (parity Dashboard). Default.
//   'repeat'    — order leads='REPEAT' saja (parity Sinetrack, yang hanya menyimpan order repeat).
//   'brand'     — semua order brand, semua leads (bukan parity Sinetrack; ~2x lipatnya).
export function momScopeClauses(basis: RevenueBasis, scope: ScopeBasis): string[] {
  const out: string[] = []
  if (scope === 'retention') out.push(RETENTION_SCOPE())
  if (scope === 'repeat') out.push(`leads = 'REPEAT'`)
  if (basis === 'net') out.push(VALID_ORDER_SCOPE())
  return out
}


/**
 * SQL GMV harian satu bulan, diekspor supaya test bisa menjalankannya apa adanya terhadap fixture
 * (tanpa menyalin SQL ke file test — salinan akan menyimpang dan berhenti menjaga apa pun).
 * Params: $1 = awal bulan, $2 = akhir bulan, $3 = brand.
 */
export function momDailyGmvSql(value: GmvBasis, basis: RevenueBasis, scope: ScopeBasis): string {
  const bd = BUSINESS_DAY()
  const where = [`${bd} >= $1`, `${bd} <= $2`, `brand = $3`, ...momScopeClauses(basis, scope)].join(' AND ')
  return `SELECT CAST(strftime('%d', ${bd}) AS INTEGER) as day,
            COALESCE(SUM(${GMV_VALUE(value)}),0) as gmv
     FROM orders
     WHERE ${where}
     GROUP BY day ORDER BY day`
}

function daysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

/** Jumlah hari dalam bulan berjalan (1-31), untuk menghitung daysElapsed. */
function todayDayOfMonth(): number {
  return new Date().getDate()
}

/**
 * GMV harian satu bulan, di-key oleh nomor hari (1..N). Dibucket pada hari operasional, bukan
 * tanggal kalender order_at, supaya konsisten dengan setiap angka lain di app yang memakai cutoff
 * 14:00 WIB.
 */
async function monthlyDailyGmv(
  brand: string,
  yearMonth: string,
  value: GmvBasis,
  basis: RevenueBasis,
  scope: ScopeBasis,
): Promise<{ byDay: Map<number, number>, total: number }> {
  const d = getDB()
  const dim = daysInMonth(yearMonth)
  const rows = await d.select<{ day: number, gmv: number }[]>(
    momDailyGmvSql(value, basis, scope),
    [`${yearMonth}-01`, `${yearMonth}-${String(dim).padStart(2, '0')}`, brand]
  )
  const byDay = new Map<number, number>(rows.map(r => [Number(r.day), Number(r.gmv)]))
  let total = 0
  for (const v of byDay.values()) total += v
  return { byDay, total }
}

/**
 * Perbandingan MoM: mengembalikan seri harian + kumulatif untuk `compareMonth` dipotong di hari
 * yang sama dengan hari terakhir data di `currentMonth`.
 *
 * Cap ke hari terakhir data current (bukan akhir bulan) adalah inti definisinya: bulan yang belum
 * selesai tidak boleh dibandingkan dengan bulan penuh — 10 Okt dibanding 10 Sep, bukan 10 Okt
 * dibanding seluruh September.
 *
 * Penting: alignment sengaja berbasis HARI KALENDER, bukan hari kerja. Minggu bisa bernilai 0 di
 * satu bulan dan bukan di bulan lain; itu cyclicality nyata yang jatuh pada nomor hari berbeda,
 * bukan kesalahan hitung. Yang akurat adalah total kumulatif untuk rentang hari kalender yang
 * sama. Ini meniru komentar Sinetrack engine.py:287-295 — jangan "diperbaiki" jadi weekday-aligned.
 */
export async function getMomDailyComparison(
  brand: string,
  currentMonth: string,
  compareMonth: string,
  value: GmvBasis = 'omzet',
  basis: RevenueBasis = 'net',
  scope: ScopeBasis = 'retention',
): Promise<MomDayRow[]> {
  const cur = await monthlyDailyGmv(brand, currentMonth, value, basis, scope)
  if (cur.byDay.size === 0) return []

  const cmp = await monthlyDailyGmv(brand, compareMonth, value, basis, scope)

  const latestDay = Math.max(...cur.byDay.keys())
  const capDay = Math.min(latestDay, daysInMonth(compareMonth))

  const rows: MomDayRow[] = []
  let curCum = 0
  let cmpCum = 0
  for (let day = 1; day <= capDay; day++) {
    const curDaily = cur.byDay.get(day) ?? 0
    const cmpDaily = cmp.byDay.get(day) ?? 0
    curCum += curDaily
    cmpCum += cmpDaily
    rows.push({
      day,
      currentDailyGmv: curDaily,
      compareDailyGmv: cmpDaily,
      currentCumulativeGmv: curCum,
      compareCumulativeGmv: cmpCum,
    })
  }
  return rows
}

/**
 * Hitungan Runrate murni, dipisah dari I/O supaya bisa diuji tanpa DB. `daysElapsed` disupply
 * pemanggil (getRunrate menghitungnya dari tanggal hari ini) — di sini hanya aritmetika.
 *
 * Menjaga dari divide-by-zero: bulan yang belum mulai (daysElapsed = 0) tidak menghasilkan NaN,
 * dan requiredDailyRate hanya bermakna bila masih ada hari tersisa dan target diisi.
 */
export function computeRunrate(
  currentGmv: number,
  daysInMonth: number,
  daysElapsed: number,
  targetGmv: number,
): RunrateResult {
  const daysRemaining = daysInMonth - daysElapsed
  const requiredDailyRate = (daysRemaining > 0 && targetGmv > 0)
    ? (targetGmv - currentGmv) / daysRemaining
    : 0
  const projectedEomGmv = daysElapsed > 0
    ? Math.max(currentGmv, (currentGmv / daysElapsed) * daysInMonth)
    : currentGmv
  const pctOfTarget = targetGmv > 0 ? (currentGmv / targetGmv) * 100 : 0
  return {
    currentGmv,
    targetGmv,
    daysElapsed,
    daysInMonth,
    daysRemaining,
    requiredDailyRate,
    projectedEomGmv,
    pctOfTarget,
  }
}

/**
 * Runrate bulan berjalan: proyeksi akhir bulan dari rata-rata harian, dan berapa lagi yang harus
 * masuk per hari untuk mencapai target.
 *
 * daysElapsed memakai HARI KALENDER, meniru Sinetrack (engine.py:319-326). Ini beda dari
 * gmvPace.businessDaysBetween() yang menghitung hari kerja Senin-Sabtu — penyatuan keduanya
 * sengaja ditunda (spec D2), karena Runrate sedang dimigrasi apa adanya.
 *
 * projectedEom sudah dijaga >= currentGmv supaya bulan yang baru mulai tidak menampilkan proyeksi
 * di bawah realisasi.
 */
export async function getRunrate(
  brand: string,
  yearMonth: string,
  targetGmv: number,
  value: GmvBasis = 'omzet',
  basis: RevenueBasis = 'net',
  scope: ScopeBasis = 'retention',
): Promise<RunrateResult> {
  const dim = daysInMonth(yearMonth)
  const { total: currentGmv } = await monthlyDailyGmv(brand, yearMonth, value, basis, scope)

  const now = new Date()
  const [y, m] = yearMonth.split('-').map(Number)
  let daysElapsed: number
  if (now.getFullYear() === y && now.getMonth() === m - 1) {
    daysElapsed = todayDayOfMonth()
  } else if (new Date(y, m - 1, 1) > now) {
    daysElapsed = 0
  } else {
    daysElapsed = dim
  }

  return computeRunrate(currentGmv, dim, daysElapsed, targetGmv)
}

/**
 * Seri kumulatif untuk chart Runrate: aktual sampai hari ini, dan proyeksi linear dari total
 * aktual (contekan Sinetrack engine.py:376-382). Proyeksi di sini rata-rata linear sederhana,
 * BUKAN regresi — regresi adalah Forecast, halaman terpisah.
 */
export async function getDailyRunrateTrend(
  brand: string,
  yearMonth: string,
  value: GmvBasis = 'omzet',
  basis: RevenueBasis = 'net',
  scope: ScopeBasis = 'retention',
): Promise<RunrateTrendPoint[]> {
  const dim = daysInMonth(yearMonth)
  const { byDay, total } = await monthlyDailyGmv(brand, yearMonth, value, basis, scope)

  const rows: RunrateTrendPoint[] = []
  let cum = 0
  for (let day = 1; day <= dim; day++) {
    cum += byDay.get(day) ?? 0
    rows.push({
      date: `${yearMonth}-${String(day).padStart(2, '0')}`,
      actualCumulative: cum,
      projectedCumulative: (total / dim) * day,
    })
  }
  return rows
}

/**
 * Bulan yang punya data order untuk brand ini ('YYYY-MM'), terbaru dulu. Dipakai dropdown bulan
 * di kedua tab. Memakai order_at mentah (bukan business day) karena tujuannya memilih bulan, bukan
 * menghitung revenue.
 */
export async function getAvailableMonths(brand: string): Promise<string[]> {
  const rows = await getDB().select<{ m: string }[]>(
    `SELECT DISTINCT strftime('%Y-%m', order_at) as m
     FROM orders WHERE brand = $1 ORDER BY m DESC`,
    [brand]
  )
  return rows.map(r => r.m)
}

/**
 * Jumlah HARI berbeda yang punya order valid (scope halaman) per bulan, di-key 'YYYY-MM'.
 *
 * Ini pemisah penting dari getAvailableMonths: bulan terbaru menurut order_at mentah bisa saja
 * hampir kosong — Amura punya order bertanggal 2026-11/12 yang 0 hari untuk scope Tim Repeat.
 * Memilih default dari sini menghindari default ke bulan yang secara praktis tidak berdata.
 *
 * MURNI terhadap pemilihan bulan (pemanggil memutuskan mana yang dipakai).
 */
export async function getMonthDayCounts(
  brand: string, basis: RevenueBasis, scope: ScopeBasis,
): Promise<Map<string, number>> {
  const bd = BUSINESS_DAY()
  const where = [`brand = $1`, ...momScopeClauses(basis, scope)].join(' AND ')
  const rows = await getDB().select<{ m: string, days: number }[]>(
    `SELECT strftime('%Y-%m', ${bd}) as m, COUNT(DISTINCT ${bd}) as days
     FROM orders WHERE ${where} GROUP BY m`,
    [brand]
  )
  return new Map(rows.map(r => [r.m, Number(r.days)]))
}

/**
 * MURNI: pilih bulan default dari jumlah hari berdata per bulan.
 *
 * Aturan (spec fix-forecast-default-month F2): bulan berjalan dulu bila ≥ minDays; kalau tidak,
 * bulan berdata terbaru yang ≤ bulan berjalan; kalau tak ada, bulan berjalan (agar UI tetap
 * menampilkan sesuatu, bukan error). Bulan masa depan (mis. order nyasar) sengaja diabaikan.
 */
export function pickDefaultMonth(
  monthCounts: Map<string, number>, today: string, minDays = 3,
): string {
  const current = today.slice(0, 7)
  if ((monthCounts.get(current) ?? 0) >= minDays) return current

  let best = ''
  for (const [m, days] of monthCounts) {
    if (m > current) continue                 // bulan masa depan: jangan dipakai sebagai default
    if (days < minDays) continue
    if (m > best) best = m
  }
  return best || current
}

/** Bulan default yang punya data valid untuk scope halaman (spec F2). */
export async function getDefaultMonth(
  brand: string, basis: RevenueBasis, scope: ScopeBasis,
): Promise<string> {
  const counts = await getMonthDayCounts(brand, basis, scope)
  const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
  return pickDefaultMonth(counts, today)
}
