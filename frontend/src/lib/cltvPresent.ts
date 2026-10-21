// Plain-language wording, derived figures and Excel sheets for the CLTV page (redesign approved on
// the Claude Design canvas "CLTV sederhana", 2026-10-06). No DB access here, so all of it is tested.
import type { UpsideKind } from './cltvUpside'
import type { CltvStatus, OrderStepRow } from './cltvQueries'
import type { CohortTrendRow, LadderStep } from './cltvMath'

/** Card order on the Berpotensi tab: the lists the team works most often first. */
export const UPSIDE_ORDER: UpsideKind[] = ['telat_repeat', 'kandidat_order_2', 'bernilai_melambat', 'bawah_kelompok']

export const UPSIDE_PLAIN: Record<UpsideKind, { title: string, who: string, saran: string, sortText: string }> = {
  telat_repeat: {
    title: 'Telat beli lagi',
    who: 'Sudah beli 2 kali atau lebih, tapi sekarang melewati jarak belinya yang biasa.',
    saran: 'ingatkan dengan produk yang biasa dia beli.',
    sortText: 'Urut dari total belanja terbesar',
  },
  kandidat_order_2: {
    title: 'Siap order ke-2',
    who: 'Baru beli sekali, order pertamanya 14 sampai 90 hari lalu.',
    saran: 'tanya hasil produk pertama, tawarkan lanjutannya.',
    sortText: 'Urut dari nilai order pertama terbesar',
  },
  bernilai_melambat: {
    title: 'Pelanggan besar mulai jarang',
    who: 'Termasuk 20% belanja tertinggi, tapi sudah 1,5 kali lebih lama dari jarak belinya.',
    saran: 'dihubungi langsung oleh CS-nya, jangan lewat blast.',
    sortText: 'Urut dari total belanja terbesar',
  },
  bawah_kelompok: {
    title: 'Belanja di bawah pelanggan sejenis',
    who: 'Sudah 12 bulan jadi pelanggan, belanjanya kurang dari separuh pelanggan sejenis.',
    saran: 'tawarkan bundle atau ukuran yang lebih besar.',
    sortText: 'Urut dari yang paling jauh di bawah',
  },
}

export const STATUS_PLAIN: Record<CltvStatus, string> = {
  baru: 'Baru (1 kali beli)',
  aktif: 'Aktif (masih rutin)',
  telat: 'Telat dari jarak biasanya',
  berhenti: 'Berhenti (lebih dari 180 hari)',
}

/** "Kirim N teratas": null is the whole list. */
export const LIMIT_CHOICES: { value: number | null, label: string }[] = [
  { value: null, label: 'Semua' },
  { value: 50, label: '50 teratas' },
  { value: 100, label: '100 teratas' },
  { value: 200, label: '200 teratas' },
  { value: 500, label: '500 teratas' },
]

const num = (n: number) => Math.round(n).toLocaleString('id-ID')
const ok = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

export interface ReasonFields {
  days_since_last?: number | null
  expected_gap_days?: number | null
  median_gap_days?: number | null
  days_since_first?: number | null
  first_order_value?: number | null
  peer_gap_pct?: number | null
}

/** Why this customer is on the list, in one line. Missing figures fall back to the list's rule. */
export function upsideReason(kind: UpsideKind, r: ReasonFields): string {
  switch (kind) {
    case 'telat_repeat':
      if (ok(r.days_since_last) && ok(r.expected_gap_days)) {
        return `Telat ${num(r.days_since_last - r.expected_gap_days)} hari · biasanya beli tiap ${num(r.expected_gap_days)} hari`
      }
      return 'Lewat jarak beli yang biasa'
    case 'kandidat_order_2':
      if (ok(r.days_since_first)) {
        return `Order pertama ${num(r.days_since_first)} hari lalu${ok(r.first_order_value) ? ` · Rp ${num(r.first_order_value)}` : ''}`
      }
      return 'Baru sekali beli'
    case 'bernilai_melambat':
      if (ok(r.days_since_last) && ok(r.median_gap_days) && r.median_gap_days > 0) {
        const times = (r.days_since_last / r.median_gap_days).toFixed(1).replace('.', ',')
        return `${times}× jarak belinya · ${num(r.days_since_last)} hari, biasanya ${num(r.median_gap_days)} hari`
      }
      return 'Lebih jarang dari biasanya'
    case 'bawah_kelompok':
      if (ok(r.peer_gap_pct)) return `${num(Math.abs(r.peer_gap_pct))}% di bawah pelanggan sejenis`
      return 'Di bawah pelanggan sejenis'
  }
}

/** Index of the order step with the lowest share going on to the next order; null when none has data. */
export function weakestStep(steps: OrderStepRow[]): number | null {
  let best: number | null = null
  steps.forEach((s, i) => {
    if (s.reached <= 0) return
    if (best === null || s.converted / s.reached < steps[best].converted / steps[best].reached) best = i
  })
  return best
}

interface QualityLike { grp: string, customers: number, n12: number, cltv_12m: number | null, small: boolean }

/** Highest and lowest 12-month value among groups big enough to trust; null when fewer than two. */
export function qualityExtremes<T extends QualityLike>(rows: T[]): { top: T, bottom: T } | null {
  const usable = rows.filter(r => !r.small && r.n12 > 0 && r.cltv_12m != null)
  if (usable.length < 2) return null
  const sorted = [...usable].sort((a, b) => (b.cltv_12m as number) - (a.cltv_12m as number))
  return { top: sorted[0], bottom: sorted[sorted.length - 1] }
}

export interface Survival { cohort: number, months: { month: number, active: number }[] }

export function survivalAt(s: Survival | null, month: number): number | null {
  if (!s || s.cohort <= 0) return null
  const m = s.months.find(x => x.month === month)
  return m ? m.active / s.cohort : null
}

/** The 10% / next 10% / next 30% slices of the concentration bar. */
export function concentrationBands(c: { top10: number | null, top20: number | null, top50: number | null } | null): number[] {
  if (!c || c.top10 == null || c.top20 == null || c.top50 == null) return []
  return [c.top10, Math.max(0, c.top20 - c.top10), Math.max(0, c.top50 - c.top20)]
}

// ---- Excel sheets: raw numbers (not "Rp …" text) so they can be summed in Excel ----

export interface Sheet { name: string, rows: Record<string, string | number | null>[] }
const pct100 = (r: number | null | undefined) => (ok(r) ? Math.round(r * 1000) / 10 : null)
const round = (n: number | null | undefined) => (ok(n) ? Math.round(n) : null)

export interface BerpotensiRow extends ReasonFields {
  customer_name: string | null
  customer_phone: string | null
  cs_retention_name: string | null
  cltv_to_date?: number | null
  cltv_12m?: number | null
}

export function berpotensiSheet(kind: UpsideKind, rows: BerpotensiRow[]): Record<string, string | number | null>[] {
  return rows.map((r, i) => ({
    Urutan: i + 1,
    Nama: r.customer_name ?? '',
    'No. Telp': r.customer_phone ?? '',
    CS: r.cs_retention_name ?? '',
    'Kenapa masuk daftar': upsideReason(kind, r),
    'Total belanja': round(r.cltv_to_date),
    'Belanja 12 bulan': round(r.cltv_12m),
    'Order terakhir (hari lalu)': round(r.days_since_last),
    Daftar: UPSIDE_PLAIN[kind].title,
  }))
}

export function ringkasanSheets(
  trend: CohortTrendRow[], statuses: { status: CltvStatus, n: number }[],
  conc: { top10: number | null, top20: number | null, top50: number | null } | null,
): Sheet[] {
  return [
    {
      name: 'Per bulan order pertama',
      rows: trend.map(t => ({
        'Bulan order pertama': t.month,
        Pelanggan: t.customers,
        'CLTV 3 bulan': round(t.cltv_3m),
        'CLTV 6 bulan': round(t.cltv_6m),
        'CLTV 12 bulan': round(t.cltv_12m),
        'Beli per pelanggan (12 bulan)': ok(t.freq_12m) ? Math.round(t.freq_12m * 100) / 100 : null,
        'Nilai per beli (12 bulan)': round(t.aov_12m),
        'Beli lagi dalam 3 bulan (%)': pct100(t.repeat_3m),
      })),
    },
    { name: 'Status pelanggan', rows: statuses.map(s => ({ Status: STATUS_PLAIN[s.status], Pelanggan: s.n })) },
    {
      name: 'Sebaran belanja',
      rows: conc
        ? [['10%', conc.top10], ['20%', conc.top20], ['50%', conc.top50]].map(([k, v]) => ({ 'Pelanggan teratas': k as string, 'Porsi belanja (%)': pct100(v as number | null) }))
        : [],
    },
  ]
}

export function polaBeliSheets(steps: OrderStepRow[], survival: Survival | null, ladder?: { upliftPct: number, steps: LadderStep[] }): Sheet[] {
  return [
    ...(ladder ? [{
      name: 'Tangga repeat',
      rows: ladder.steps.map(s => ({
        'Order ke-': s.step,
        Pelanggan: s.reached,
        'Dari langkah sebelumnya (%)': s.rate == null ? null : pct100(s.rate),
        'Nilai order rata-rata': round(s.avgValue),
        [`Simulasi +${ladder.upliftPct}%`]: Math.round(s.projected),
        'Tambahan pelanggan': Math.round(s.extraCustomers),
        'Tambahan omzet': Math.round(s.extraRevenue),
      })),
    }] : []),
    {
      name: 'Langkah order',
      rows: steps.map(s => ({
        Langkah: `Order ${s.step} ke ${s.step + 1}`,
        Pelanggan: s.reached,
        Lanjut: s.converted,
        'Lanjut (%)': s.reached > 0 ? pct100(s.converted / s.reached) : null,
        'Median jarak (hari)': round(s.median_gap_days),
      })),
    },
    {
      name: 'Masih beli per bulan',
      rows: survival && survival.cohort > 0
        ? survival.months.map(m => ({ Bulan: m.month, 'Masih beli': m.active, 'Masih beli (%)': pct100(m.active / survival.cohort) }))
        : [],
    },
  ]
}

interface QualitySheetRow extends QualityLike {
  n3: number, cltv_3m: number | null, n6: number, cltv_6m: number | null, repeat_3m: number | null, aov: number | null
}

export function kualitasSheet(dimLabel: string, rows: QualitySheetRow[]): Record<string, string | number | null>[] {
  return rows.map(r => ({
    [dimLabel]: r.grp,
    Pelanggan: r.customers,
    'CLTV 3 bulan': round(r.cltv_3m), 'n 3 bulan': r.n3,
    'CLTV 6 bulan': round(r.cltv_6m), 'n 6 bulan': r.n6,
    'CLTV 12 bulan': round(r.cltv_12m), 'n 12 bulan': r.n12,
    'Beli lagi dalam 3 bulan (%)': pct100(r.repeat_3m),
    'Nilai per beli': round(r.aov),
    'Kelompok kecil': r.small ? 'ya' : 'tidak',
  }))
}
