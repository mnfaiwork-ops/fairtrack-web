// Which customer on a CP list to contact first (Fai, 2026-11-02). Rules come from 361k Lead orders,
// Jan 2025 to Aug 2026: the share of customers who ordered again in each CP window, by what we knew
// at the order being followed up. They held in two separate periods. Region, payday dates, weekday
// and COD vs transfer made no difference, so they are not used. Report:
// https://claude.ai/artifact/FS54XqpUodsy9k2jveEU4g · Obsidian: 2026-11-02-prioritas-cp-analisis.
// Pure module: the SQL tests import it directly.

export type PriorityTier = 'tinggi' | 'sedang' | 'biasa'

export interface PriorityInput {
  brand: string | null
  /** Total of the order this row follows up. */
  order_total: number | null
  /** 1 for the customer's first order of this brand, 2 for the second, ... */
  order_no: number
  /** Spend on this brand up to and including this order. */
  lifetime_spend: number | null
  /** Days between this order and the customer's previous one of this brand; null for a first order. */
  days_since_prev: number | null
}

export interface Priority {
  /** Null when the data shows nothing to tell these customers apart (new Reglow customers). */
  tier: PriorityTier | null
  /** Repeat customers only: 0 to 8. */
  score: number | null
  reason: string
}

/** First order, Amura: order value. 300rb+ ordered again about twice as often as under 200rb. */
export const NEW_TINGGI_MIN = 300_000
export const NEW_SEDANG_MIN = 200_000
/** Repeat customers: score 7-8 is Tinggi, 3-6 Sedang, 0-2 Biasa. */
export const REPEAT_TINGGI_MIN = 7
export const REPEAT_SEDANG_MIN = 3

const rupiah = (n: number) => n >= 1_000_000
  ? `Rp ${(n / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`
  : `Rp ${Math.round(n / 1000).toLocaleString('id-ID')} rb`

/** Points for a repeat customer: how many orders, how much spent, and how regular. */
export function repeatScore(orderNo: number, lifetimeSpend: number, daysSincePrev: number | null): number {
  const f = orderNo >= 6 ? 3 : orderNo >= 4 ? 2 : orderNo >= 3 ? 1 : 0
  const m = lifetimeSpend >= 1_500_000 ? 3 : lifetimeSpend >= 700_000 ? 2 : lifetimeSpend >= 300_000 ? 1 : 0
  const d = daysSincePrev ?? Infinity
  const r = d <= 40 ? 2 : d <= 70 ? 1 : d <= 120 ? 0 : -1
  return Math.max(0, f + m + r)
}

export function priorityOf(p: PriorityInput): Priority {
  const brand = (p.brand ?? '').toLowerCase()
  const total = p.order_total ?? 0
  if (p.order_no <= 1) {
    if (brand !== 'amura') {
      return { tier: null, score: null, reason: 'Pelanggan baru Reglow: belum ada ciri yang membedakan, urut dari jatuh tempo' }
    }
    const tier: PriorityTier = total >= NEW_TINGGI_MIN ? 'tinggi' : total >= NEW_SEDANG_MIN ? 'sedang' : 'biasa'
    return { tier, score: null, reason: `Order pertama ${rupiah(total)}` }
  }
  const spend = p.lifetime_spend ?? total
  const score = repeatScore(p.order_no, spend, p.days_since_prev)
  const tier: PriorityTier = score >= REPEAT_TINGGI_MIN ? 'tinggi' : score >= REPEAT_SEDANG_MIN ? 'sedang' : 'biasa'
  const gap = p.days_since_prev == null ? '' : ` · jarak ${Math.round(p.days_since_prev)} hari`
  return { tier, score, reason: `Order ke-${p.order_no} · belanja ${rupiah(spend)}${gap} · skor ${score}/8` }
}

/** Sort rank, higher first. A row without a tier sits with Sedang so it is never buried. */
export function priorityRank(tier: PriorityTier | null): number {
  return tier === 'tinggi' ? 3 : tier === 'biasa' ? 1 : 2
}

export const PRIORITY_LABEL: Record<PriorityTier, string> = { tinggi: 'Tinggi', sedang: 'Sedang', biasa: 'Biasa' }
