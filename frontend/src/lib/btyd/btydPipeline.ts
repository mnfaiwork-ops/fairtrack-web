// One brand, start to finish: guards, backtest, full fit, scores. Pure — btyd.worker.ts and
// scripts/btyd-parity/run.mjs call runBrand() directly. Spec "Data flow" and amendments A3, A6.

import {
  fitMbg, fitGg, pAlive, expectedPurchases, expectedOrderValue,
  type SummaryRow, type MbgParams, type GgParams,
} from './btydModel'
import {
  orderDesc, lastOrderOrder, rfmSimple, gabungan, captureAt, modelBeatsBaselines, labelForPercentile,
  type Capture, type Label,
} from './btydRank'

export const HOLDOUT_DAYS = 92
export const HORIZON_DAYS = 90
export const MIN_HISTORY_MONTHS = 6
export const MIN_REPEATERS = 500
export const GG_CORR_WARN = 0.3

export const MSG_FAILED = 'Model belum lolos uji, sementara pakai urutan gabungan.'
export const MSG_INSUFFICIENT_GABUNGAN = 'Data belum cukup untuk menguji model, sementara pakai urutan gabungan.'
export const MSG_INSUFFICIENT_LAST = 'Data belum cukup untuk melatih model, sementara pakai urutan order terakhir.'
export const MSG_FIT_ERROR = 'Model gagal dilatih, skor sebelumnya tetap dipakai.'

export type Brand = 'amura' | 'reglow'
export type BtydStatus = 'passed' | 'failed' | 'insufficient_data' | 'fit_error'
export type RankingMode = 'model' | 'gabungan' | 'last_order'

export interface HoldoutRow { customerId: number, purchases: number, gmv: number }
export interface BrandInput {
  brand: Brand
  referenceDate: string
  calibrationEnd: string
  firstDay: string | null
  full: SummaryRow[]
  calibration: SummaryRow[]
  holdout: HoldoutRow[]
}
export interface Fitted { mbg: MbgParams, gg: GgParams }
export interface Backtest {
  cal_end: string
  holdout_days: number
  params: Fitted
  capture: Capture
  order_error_pct: number
  model_order_ids: number[]
}
export interface ScoreRow {
  customerId: number
  frequency: number
  recency: number
  t: number
  monetary: number
  monetaryTotal: number
  pAlive: number | null
  predOrder90d: number | null
  predAov: number | null
  predGmv90d: number | null
  rank: number
  percentile: number
  label: Label
}
export interface BrandResult {
  brand: Brand
  referenceDate: string
  status: BtydStatus
  rankingMode: RankingMode | null
  nCustomers: number
  nRepeaters: number
  params: Fitted | null
  backtest: Backtest | null
  ggCorr: number | null
  message: string | null
  scores: ScoreRow[]
}
export type WorkerReply = { ok: true, results: BrandResult[] } | { ok: false, error: string }

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function addMonths(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}

interface Predicted { pAlive: number[], predOrder: number[], predAov: number[], predGmv: number[] }

function predict(f: Fitted, rows: SummaryRow[], horizon: number): Predicted | null {
  const out: Predicted = { pAlive: [], predOrder: [], predAov: [], predGmv: [] }
  for (const r of rows) {
    const pa = pAlive(f.mbg, r.frequency, r.recency, r.t)
    const po = expectedPurchases(f.mbg, horizon, r.frequency, r.recency, r.t)
    const aov = r.frequency > 0 ? expectedOrderValue(f.gg, r.frequency, r.monetaryValue) : r.monetaryTotal
    const gmv = po * aov
    // Amendment A6: validity is judged on the predictions, not on a > 1 / q > 1.
    if (![pa, po, aov, gmv].every(v => Number.isFinite(v) && v >= 0)) return null
    out.pAlive.push(pa); out.predOrder.push(po); out.predAov.push(aov); out.predGmv.push(gmv)
  }
  return out
}

/** MBG + GG fit, or null when either does not converge or yields a non-finite / non-positive parameter. */
export function fitBoth(rows: SummaryRow[]): Fitted | null {
  try {
    const m = fitMbg(rows)
    const g = fitGg(rows)
    const values = [m.params.r, m.params.alpha, m.params.a, m.params.b, g.params.p, g.params.q, g.params.v]
    if (!m.converged || !g.converged || !values.every(v => Number.isFinite(v) && v > 0)) return null
    return { mbg: m.params, gg: g.params }
  } catch {
    return null
  }
}

/** The 2026-10-02 backtest on the calibration window. null = no holdout value to test against. */
export function backtestCalibration(
  calibration: SummaryRow[], holdout: HoldoutRow[], calibrationEnd: string,
  fit: (rows: SummaryRow[]) => Fitted | null = fitBoth,
): Backtest | null | 'fit_error' {
  const byId = new Map(holdout.map(h => [h.customerId, h]))
  const actual = calibration.map(r => byId.get(r.customerId)?.gmv ?? 0)
  const actualPurchases = calibration.reduce((s, r) => s + (byId.get(r.customerId)?.purchases ?? 0), 0)
  if (!(actualPurchases > 0)) return null
  const params = fit(calibration)
  if (!params) return 'fit_error'
  const pred = predict(params, calibration, HOLDOUT_DAYS)
  if (!pred) return 'fit_error'
  const model = orderDesc(pred.predGmv)
  const last = lastOrderOrder(calibration)
  const capture: Capture = {
    model: captureAt(model, actual)!,
    rfm_simple: captureAt(orderDesc(rfmSimple(calibration)), actual)!,
    last_order: captureAt(last, actual)!,
    gabungan: captureAt(gabungan(model, last), actual)!,
  }
  const predicted = pred.predOrder.reduce((s, v) => s + v, 0)
  return {
    cal_end: calibrationEnd,
    holdout_days: HOLDOUT_DAYS,
    params,
    capture,
    order_error_pct: Math.round(1000 * (predicted / actualPurchases - 1)) / 10,
    model_order_ids: model.map(i => calibration[i].customerId),
  }
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n < 2) return null
  const mx = xs.reduce((s, v) => s + v, 0) / n
  const my = ys.reduce((s, v) => s + v, 0) / n
  let sxy = 0, sxx = 0, syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null
}

function score(rows: SummaryRow[], fitted: Fitted | null, mode: RankingMode): ScoreRow[] {
  const pred = fitted ? predict(fitted, rows, HORIZON_DAYS) : null
  const last = lastOrderOrder(rows)
  const order = !pred || mode === 'last_order' ? last
    : mode === 'model' ? orderDesc(pred.predGmv)
      : gabungan(orderDesc(pred.predGmv), last)
  const n = rows.length
  const out = new Array<ScoreRow>(n)
  order.forEach((i, k) => {
    const r = rows[i]
    const percentile = (100 * k) / n
    out[i] = {
      customerId: r.customerId, frequency: r.frequency, recency: r.recency, t: r.t,
      monetary: r.monetaryValue, monetaryTotal: r.monetaryTotal,
      pAlive: pred ? pred.pAlive[i] : null,
      predOrder90d: pred ? pred.predOrder[i] : null,
      predAov: pred ? pred.predAov[i] : null,
      predGmv90d: pred ? pred.predGmv[i] : null,
      rank: k + 1, percentile, label: labelForPercentile(percentile),
    }
  })
  return out
}

function corrWarning(rows: SummaryRow[]): { corr: number | null, suffix: string } {
  const rep = rows.filter(r => r.frequency > 0)
  const corr = pearson(rep.map(r => r.frequency), rep.map(r => r.monetaryValue))
  const suffix = corr !== null && corr > GG_CORR_WARN
    ? ` Perkiraan nilai order mungkin bias (korelasi frekuensi–nilai ${corr.toFixed(2)}).`
    : ''
  return { corr, suffix }
}

export function runBrand(input: BrandInput, fit: (rows: SummaryRow[]) => Fitted | null = fitBoth): BrandResult {
  const { brand, referenceDate, full, calibration } = input
  const base = {
    brand, referenceDate,
    nCustomers: full.length,
    nRepeaters: full.filter(r => r.frequency > 0).length,
  }
  const { corr, suffix } = corrWarning(full)
  const fitError = (): BrandResult => ({
    ...base, status: 'fit_error', rankingMode: null, params: null, backtest: null, ggCorr: corr,
    message: MSG_FIT_ERROR, scores: [],
  })
  const insufficient = (): BrandResult => {
    const fitted = full.length > 0 ? fit(full) : null
    const mode: RankingMode = fitted ? 'gabungan' : 'last_order'
    const scores = score(full, fitted, mode)
    // If fit converged but predictions are invalid, fall back to last order
    if (fitted && scores.some(s => s.predGmv90d === null)) {
      return {
        ...base, status: 'insufficient_data', rankingMode: 'last_order', params: null, backtest: null, ggCorr: corr,
        message: MSG_INSUFFICIENT_LAST, scores: score(full, null, 'last_order'),
      }
    }
    return {
      ...base, status: 'insufficient_data', rankingMode: mode, params: fitted, backtest: null, ggCorr: corr,
      message: fitted ? MSG_INSUFFICIENT_GABUNGAN + suffix : MSG_INSUFFICIENT_LAST,
      scores,
    }
  }

  const enoughHistory = input.firstDay !== null
    && input.firstDay <= addMonths(input.calibrationEnd, -MIN_HISTORY_MONTHS)
  const calRepeaters = calibration.filter(r => r.frequency > 0).length
  if (!enoughHistory || calRepeaters < MIN_REPEATERS) return insufficient()

  const backtest = backtestCalibration(calibration, input.holdout, input.calibrationEnd, fit)
  if (backtest === 'fit_error') return fitError()
  if (backtest === null) return insufficient()

  const fitted = fit(full)
  if (!fitted) return fitError()
  const passed = modelBeatsBaselines(backtest.capture)
  const mode: RankingMode = passed ? 'model' : 'gabungan'
  const scores = score(full, fitted, mode)
  if (scores.some(s => s.predGmv90d === null)) return fitError()
  const message = (passed ? '' : MSG_FAILED) + suffix
  return {
    ...base, status: passed ? 'passed' : 'failed', rankingMode: mode, params: fitted, backtest, ggCorr: corr,
    message: message === '' ? null : message, scores,
  }
}

/** Runs every brand on its own: a throw in one brand becomes that brand's fit_error result. */
export function runBrandsSafely(inputs: BrandInput[], run: (i: BrandInput) => BrandResult = runBrand): BrandResult[] {
  return inputs.map(input => {
    try {
      return run(input)
    } catch {
      return {
        brand: input.brand, referenceDate: input.referenceDate, status: 'fit_error', rankingMode: null,
        nCustomers: input.full.length, nRepeaters: input.full.filter(r => r.frequency > 0).length,
        params: null, backtest: null, ggCorr: null, message: MSG_FIT_ERROR, scores: [],
      }
    }
  })
}
