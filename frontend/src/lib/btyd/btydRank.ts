// Orderings and the backtest scoreboard, mirroring btyd.py / btyd_gabungan.py. Rows always arrive
// sorted by customer id (SUMMARY_SQL), so "ties keep input order" equals pandas' stable sort there.

import type { SummaryRow } from './btydModel'

export const LEVELS = [0.3, 0.5, 0.7]
export type Label = 'tinggi' | 'sedang' | 'rendah'

/** Row indices best-first; equal scores keep input order. */
export function orderDesc(scores: number[]): number[] {
  return scores.map((_, i) => i).sort((i, j) => (scores[j] - scores[i]) || (i - j))
}

/** Most recent purchase first ("cara manual"): fewest days since the last purchase. */
export function lastOrderOrder(rows: SummaryRow[]): number[] {
  return orderDesc(rows.map(r => r.recency - r.t))
}

/** pandas rank(method='first'): 1..n ascending, ties by position. */
export function rankFirst(values: number[]): number[] {
  const idx = values.map((_, i) => i).sort((i, j) => (values[i] - values[j]) || (i - j))
  const ranks = new Array<number>(values.length)
  idx.forEach((i, k) => { ranks[i] = k + 1 })
  return ranks
}

/** pandas qcut(values, 5, labels=False) for distinct values: bins 0..4, right-closed, linear quantiles. */
export function quintile(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const q = (p: number) => {
    const h = (n - 1) * p
    const lo = Math.floor(h)
    return sorted[lo] + (h - lo) * (sorted[Math.min(lo + 1, n - 1)] - sorted[lo])
  }
  const edges = [0.2, 0.4, 0.6, 0.8].map(q)
  return values.map(v => { let k = 0; while (k < 4 && v > edges[k]) k++; return k })
}

/** btyd.py rfm_score: R + F + M quintiles (1–5 each) at the cut-off, the "RFM sederhana" baseline. */
export function rfmSimple(rows: SummaryRow[]): number[] {
  const r = quintile(rankFirst(rows.map(x => x.t - x.recency)).map(v => -v))
  const f = quintile(rankFirst(rows.map(x => x.frequency)))
  const m = quintile(rankFirst(rows.map(x => x.monetaryTotal)))
  return rows.map((_, i) => r[i] + f[i] + m[i] + 3)
}

/** btyd_gabungan.py: one from `first`, one from `second`, skipping indices already taken. */
export function gabungan(first: number[], second: number[]): number[] {
  const n = first.length
  const seen = new Set<number>()
  const out: number[] = []
  let a = 0, b = 0
  while (out.length < n) {
    while (seen.has(first[a])) a++
    out.push(first[a]); seen.add(first[a])
    if (out.length === n) break
    while (seen.has(second[b])) b++
    out.push(second[b]); seen.add(second[b])
  }
  return out
}

/** btyd.py capture(): % of `actual` held by the first 30/50/70% of `order`, 1 decimal. */
export function captureAt(order: number[], actual: number[]): number[] | null {
  let total = 0
  for (const v of actual) total += v
  if (!(total > 0)) return null
  const cum: number[] = []
  let run = 0
  for (const i of order) { run += actual[i]; cum.push(run) }
  const n = order.length
  return LEVELS.map(lv => Math.round((1000 * cum[Math.max(Math.floor(n * lv) - 1, 0)]) / total) / 10)
}

export interface Capture { model: number[], rfm_simple: number[], last_order: number[], gabungan: number[] }

/** The mandatory criterion locked on 2026-10-02. */
export function modelBeatsBaselines(c: Capture): boolean {
  return LEVELS.every((_, k) => c.model[k] > c.rfm_simple[k] && c.model[k] > c.last_order[k])
}

export function labelForPercentile(p: number): Label {
  return p < 30 ? 'tinggi' : p < 70 ? 'sedang' : 'rendah'
}
