// MBG/NBD (ModifiedBetaGeoFitter) and Gamma-Gamma, ported from lifetimes 0.11.3 so the in-app model
// reproduces QBR Q3/analisa/btyd.py: same objective (weighted mean negative log-likelihood +
// penalizer × Σ params²), same starting point (every log-parameter 0.1), same MBG time scaling
// (largest T = 1 while fitting, alpha unscaled afterwards). The GG penalizer acts on raw Rupiah
// values, which pushes v and q low (q < 1 is normal here, amendment A6); predictions stay valid.

import { lnGamma, logAddExp0, hyp2f1, minimize } from './btydMath'

export const PENALIZER = 0.001
const X0 = 0.1

export interface SummaryRow {
  customerId: number
  frequency: number      // repeat purchase days
  recency: number        // days from first to last purchase
  t: number              // days from first purchase to the reference date
  monetaryValue: number  // mean value of repeat purchases, 0 without any
  monetaryTotal: number  // sum of all purchase values
}
export interface MbgParams { r: number, alpha: number, a: number, b: number }
export interface GgParams { p: number, q: number, v: number }
export interface FitResult<P> { params: P, converged: boolean, negLogLik: number }

// Customers grouped by (frequency, recency, T) with a weight, as Fader & Hardie and lifetimes'
// `weights` do; frequency-only terms are computed once per distinct frequency.
export interface MbgData {
  xs: number[]
  groups: { xIndex: number, tx: number, T: number, w: number }[]
  wsum: number
}

export function buildMbgData(rows: SummaryRow[], scale: number): MbgData {
  const xs = [...new Set(rows.map(r => r.frequency))].sort((a, b) => a - b)
  const xIndex = new Map(xs.map((x, i) => [x, i]))
  const byKey = new Map<string, { xIndex: number, tx: number, T: number, w: number }>()
  for (const r of rows) {
    const key = `${r.frequency}|${r.recency}|${r.t}`
    const g = byKey.get(key)
    if (g) g.w++
    else byKey.set(key, { xIndex: xIndex.get(r.frequency)!, tx: r.recency * scale, T: r.t * scale, w: 1 })
  }
  return { xs, groups: [...byKey.values()], wsum: rows.length }
}

export function mbgNegLogLik(logParams: number[], data: MbgData, penalizer = PENALIZER): number {
  const [r, alpha, a, b] = logParams.map(Math.exp)
  const lgR = lnGamma(r), lgAB = lnGamma(a + b), lgB = lnGamma(b)
  const logAlpha = Math.log(alpha), logA = Math.log(a)
  const perX = data.xs.map(x => ({
    a12: lnGamma(r + x) - lgR + r * logAlpha + lgAB + lnGamma(b + x + 1) - lgB - lnGamma(a + b + x + 1),
    logRatio: logA - Math.log(b + x),
    rx: r + x,
  }))
  let ll = 0
  for (const g of data.groups) {
    const k = perX[g.xIndex]
    const logAlphaT = Math.log(alpha + g.T)
    const a4 = k.logRatio + k.rx * (logAlphaT - Math.log(alpha + g.tx))
    ll += g.w * (k.a12 - k.rx * logAlphaT + logAddExp0(a4))
  }
  return -ll / data.wsum + penalizer * (r * r + alpha * alpha + a * a + b * b)
}

export function fitMbg(rows: SummaryRow[]): FitResult<MbgParams> & { scale: number } {
  let maxT = 0
  for (const r of rows) if (r.t > maxT) maxT = r.t
  if (!(maxT > 0)) throw new Error('fitMbg: every customer has T = 0')
  const scale = 1 / maxT
  const data = buildMbgData(rows, scale)
  const res = minimize(lp => mbgNegLogLik(lp, data), [X0, X0, X0, X0])
  const [r, alphaScaled, a, b] = res.x.map(Math.exp)
  return { params: { r, alpha: alphaScaled / scale, a, b }, converged: res.converged, negLogLik: res.fx, scale }
}

export function pAlive({ r, alpha, a, b }: MbgParams, x: number, tx: number, T: number): number {
  return 1 / (1 + (a / (b + x)) * Math.pow((alpha + T) / (alpha + tx), r + x))
}

export function expectedPurchases({ r, alpha, a, b }: MbgParams, t: number, x: number, tx: number, T: number): number {
  const hyp = hyp2f1(r + x, b + x + 1, a + b + x, t / (alpha + T + t))
  const first = (a + b + x) / (a - 1)
  const second = 1 - hyp * Math.pow((alpha + T) / (alpha + t + T), r + x)
  const denominator = 1 + (a / (b + x)) * Math.pow((alpha + T) / (alpha + tx), r + x)
  return (first * second) / denominator
}

export interface GgData {
  xs: number[]
  groups: { xIndex: number, m: number, logM: number, w: number }[]
  wsum: number
}

export function buildGgData(rows: SummaryRow[]): GgData {
  const repeaters = rows.filter(r => r.frequency > 0)
  const xs = [...new Set(repeaters.map(r => r.frequency))].sort((a, b) => a - b)
  const xIndex = new Map(xs.map((x, i) => [x, i]))
  const byKey = new Map<string, { xIndex: number, m: number, logM: number, w: number }>()
  for (const r of repeaters) {
    const key = `${r.frequency}|${r.monetaryValue}`
    const g = byKey.get(key)
    if (g) g.w++
    else byKey.set(key, { xIndex: xIndex.get(r.frequency)!, m: r.monetaryValue, logM: Math.log(r.monetaryValue), w: 1 })
  }
  return { xs, groups: [...byKey.values()], wsum: repeaters.length }
}

export function ggNegLogLik(logParams: number[], data: GgData, penalizer = PENALIZER): number {
  const [p, q, v] = logParams.map(Math.exp)
  const lgQ = lnGamma(q), qLogV = q * Math.log(v)
  const perX = data.xs.map(x => ({ px: p * x, c: lnGamma(p * x + q) - lnGamma(p * x) - lgQ + qLogV + p * x * Math.log(x) }))
  let ll = 0
  for (const g of data.groups) {
    const k = perX[g.xIndex]
    const x = data.xs[g.xIndex]
    ll += g.w * (k.c + (k.px - 1) * g.logM - (k.px + q) * Math.log(x * g.m + v))
  }
  return -ll / data.wsum + penalizer * (p * p + q * q + v * v)
}

export function fitGg(rows: SummaryRow[]): FitResult<GgParams> {
  const data = buildGgData(rows)
  if (data.wsum === 0) throw new Error('fitGg: no repeat customers')
  const res = minimize(lp => ggNegLogLik(lp, data), [X0, X0, X0])
  const [p, q, v] = res.x.map(Math.exp)
  return { params: { p, q, v }, converged: res.converged, negLogLik: res.fx }
}

export function expectedOrderValue({ p, q, v }: GgParams, x: number, m: number): number {
  const individualWeight = (p * x) / (p * x + q - 1)
  const populationMean = (v * p) / (q - 1)
  return (1 - individualWeight) * populationMean + individualWeight * m
}
