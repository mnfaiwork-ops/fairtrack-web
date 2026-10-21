// Pure arithmetic over rows cltvQueries.ts already aggregated. No DB, no React — so it is unit
// tested directly and can be copied into FairTrack CS (release 4).

export interface CohortTrendRow {
  month: string
  customers: number
  cltv_3m: number | null
  cltv_6m: number | null
  cltv_12m: number | null
  freq_12m: number | null
  aov_12m: number | null
  repeat_3m: number | null
}

export interface TrendSummary {
  latest12m: { month: string, cltv: number, freq: number, aov: number } | null
  prev12mAvg: number | null
  latestRepeat3m: { month: string, rate: number } | null
}

// Rows are sorted by month ascending. A NULL window means that cohort month is not fully mature
// yet, so the newest NON-null month is the headline, never the newest month.
export function summarizeTrend(rows: CohortTrendRow[]): TrendSummary {
  const mature = rows.filter(r => r.cltv_12m != null && r.freq_12m != null && r.aov_12m != null)
  const last = mature[mature.length - 1]
  const prev = mature.slice(-4, -1)
  const repeat = rows.filter(r => r.repeat_3m != null)
  const lastRepeat = repeat[repeat.length - 1]
  return {
    latest12m: last ? { month: last.month, cltv: last.cltv_12m!, freq: last.freq_12m!, aov: last.aov_12m! } : null,
    prev12mAvg: prev.length > 0 ? prev.reduce((s, r) => s + r.cltv_12m!, 0) / prev.length : null,
    latestRepeat3m: lastRepeat ? { month: lastRepeat.month, rate: lastRepeat.repeat_3m! } : null,
  }
}

// Combines several cohort months into one, weighting by customers and purchases, so a small month
// cannot swing the pooled figure. Months without a mature 12-month value are ignored.
export function poolMonths(rows: CohortTrendRow[]): { customers: number, freq: number, aov: number, cltv: number } | null {
  let customers = 0, purchases = 0, value = 0
  for (const r of rows) {
    if (r.cltv_12m == null || r.freq_12m == null || r.aov_12m == null) continue
    customers += r.customers
    const p = r.freq_12m * r.customers
    purchases += p
    value += r.aov_12m * p
  }
  if (customers === 0 || purchases === 0) return null
  return { customers, freq: purchases / customers, aov: value / purchases, cltv: value / customers }
}

export interface Decomposition { total: number, fromFrequency: number, fromAov: number }

// CLTV-12 = purchases per customer (freq) x value per purchase (aov). The change splits exactly
// into a frequency part valued at the old aov and an aov part counted at the new frequency.
export function decomposeCltvChange(base: { freq: number, aov: number }, recent: { freq: number, aov: number }): Decomposition {
  const fromFrequency = (recent.freq - base.freq) * base.aov
  const fromAov = (recent.aov - base.aov) * recent.freq
  return { total: recent.freq * recent.aov - base.freq * base.aov, fromFrequency, fromAov }
}

export interface SimulatorInputs {
  n: number
  p2: number               // share of customers with 2+ purchases in 12 months
  v1: number               // average CLTV-12 of one-purchase customers
  v2: number               // average CLTV-12 of repeaters
  repeatPurchases: number  // average purchases in 12 months among repeaters
  repeatAov: number        // value per purchase among repeaters
  gapDays: number          // average of repeaters' own median gap
}

const MIN_GAP_DAYS = 7

// A deliberately simple, explainable projection, labelled "perkiraan" in the UI:
// - more repeat: repeatPts percentage points of customers move from v1 to v2;
// - shorter gap: each repeater's purchases after the first scale by gap / (gap - shorter), with the
//   new gap floored at 7 days (the repeat rule's own floor).
export function simulateCltv(inp: SimulatorInputs, change: { repeatPts: number, gapDaysShorter: number }): { baseline: number, projected: number, delta: number } {
  const baseline = (1 - inp.p2) * inp.v1 + inp.p2 * inp.v2
  const p2 = Math.min(1, Math.max(0, inp.p2 + change.repeatPts / 100))
  const newGap = Math.max(MIN_GAP_DAYS, inp.gapDays - change.gapDaysShorter)
  const factor = inp.gapDays > 0 ? inp.gapDays / newGap : 1
  const v2 = inp.v2 + inp.repeatAov * Math.max(0, inp.repeatPurchases - 1) * (factor - 1)
  const projected = (1 - p2) * inp.v1 + p2 * v2
  return { baseline, projected, delta: projected - baseline }
}

export interface QualityGroupRow {
  grp: string
  sort_key: number | null
  customers: number
  n3: number, cltv_3m: number | null
  n6: number, cltv_6m: number | null
  n12: number, cltv_12m: number | null
  repeat_3m: number | null
  aov: number | null
}

// Below this many customers a group's averages swing on one or two people: greyed and listed last.
export const MIN_GROUP_N = 30

// Big groups first, then small ones. Within each part: a dimension with a natural order (value
// bands) keeps it via sort_key; otherwise the larger group first, ties by name.
export function rankQualityGroups(rows: QualityGroupRow[]): (QualityGroupRow & { small: boolean })[] {
  return rows
    .map(r => ({ ...r, small: r.customers < MIN_GROUP_N }))
    .sort((a, b) => {
      if (a.small !== b.small) return a.small ? 1 : -1
      if (a.sort_key != null && b.sort_key != null && a.sort_key !== b.sort_key) return a.sort_key - b.sort_key
      if (a.customers !== b.customers) return b.customers - a.customers
      return a.grp.localeCompare(b.grp)
    })
}

export interface LadderStep {
  step: number
  reached: number
  rate: number | null          // share of the step before that reached this one
  avgValue: number | null      // average order value at this step
  projected: number
  projectedRate: number | null
  extraCustomers: number
  extraRevenue: number
}

// The director's "what if 25% more people bought again at every step": each repeat step (2nd
// purchase onward) gets upliftPct more customers, but never more than the step before it in the
// same projection, since nobody makes a 3rd purchase without a 2nd. Each extra customer at a step
// is one extra order at that step's average value. The 1st purchase stays as it is: new customers
// are acquisition, not retention.
export function simulateLadder(rows: { step: number, reached: number, revenue: number }[], upliftPct: number): {
  steps: LadderStep[], baseOrders: number, baseRevenue: number, extraOrders: number, extraRevenue: number
} {
  const sorted = [...rows].sort((a, b) => a.step - b.step)
  const factor = 1 + Math.max(0, upliftPct) / 100
  const steps: LadderStep[] = []
  sorted.forEach((r, i) => {
    const prev = steps[i - 1]
    const projected = i === 0 ? r.reached : Math.min(r.reached * factor, prev.projected)
    const extra = Math.max(0, projected - r.reached)
    const avgValue = r.reached > 0 ? r.revenue / r.reached : null
    steps.push({
      step: r.step,
      reached: r.reached,
      rate: prev && prev.reached > 0 ? r.reached / prev.reached : null,
      avgValue,
      projected,
      projectedRate: prev && prev.projected > 0 ? projected / prev.projected : null,
      extraCustomers: extra,
      extraRevenue: extra * (avgValue ?? 0),
    })
  })
  return {
    steps,
    baseOrders: sorted.reduce((t, r) => t + r.reached, 0),
    baseRevenue: sorted.reduce((t, r) => t + r.revenue, 0),
    extraOrders: steps.reduce((t, s) => t + s.extraCustomers, 0),
    extraRevenue: steps.reduce((t, s) => t + s.extraRevenue, 0),
  }
}
