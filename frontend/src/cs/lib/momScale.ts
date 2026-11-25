// Every caller rounds axis labels to whole numbers (rupiah, counts, percent), so a fractional step
// printed duplicate labels: an all-zero month showed 1, 1, 1, 0, 0, and a 10% KPI showed 3% and 8%.
// The step is 1, 2 or 5 times a power of ten and never below 1, with at most four steps.
export function niceScale(v: number): { max: number, step: number } {
  if (v <= 0) return { max: 1, step: 1 }
  const raw = v / 4
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = Math.max(1, ([1, 2, 5, 10].map(m => m * magnitude).find(s => s >= raw) ?? 10 * magnitude))
  return { max: Math.ceil(v / step) * step, step }
}
