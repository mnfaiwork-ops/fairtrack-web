// Send limit for Blast List Builder: a message count, or a budget divided by the channel's
// per-message rate (Kirimdev: blast_rate_marketing; Everpro: blast_rate_marketing_everpro).
export type LimitMode = 'none' | 'count' | 'budget'
export type BlastChannel = 'everpro' | 'kirimdev'

export function sendLimit(mode: LimitMode, amount: number | null, rate: number): number | null {
  if (mode === 'none' || amount === null || !(amount > 0)) return null
  if (mode === 'count') return Math.floor(amount)
  return rate > 0 ? Math.floor(amount / rate) : null
}

/** Share of the filtered list's predicted 90-day value held by its first n rows; null if unknown. A customer without a score counts 0. */
export function capturedShare(predGmv: number[], n: number): number | null {
  let total = 0
  let head = 0
  for (let i = 0; i < predGmv.length; i++) {
    const v = predGmv[i]
    total += v
    if (i < n) head += v
  }
  return total > 0 ? head / total : null
}
