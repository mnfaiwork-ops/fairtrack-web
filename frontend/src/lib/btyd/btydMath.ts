// Numerical helpers for the BTYD model ("Peluang beli lagi"). Pure: no DB, no DOM, so node --test,
// scripts/btyd-parity and btyd.worker.ts all run the same code.
// Spec: docs/superpowers/specs/2026-10-05-btyd-peluang-beli-lagi-design.md

const LANCZOS_G = 7
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
]

/** ln Γ(x) for x > 0 (Lanczos, g = 7). Agrees with scipy.special.gammaln to ~1e-15 relative. */
export function lnGamma(x: number): number {
  if (!(x > 0)) return NaN
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x)
  const y = x - 1
  let s = LANCZOS[0]
  for (let i = 1; i < LANCZOS.length; i++) s += LANCZOS[i] / (y + i)
  const t = y + LANCZOS_G + 0.5
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(s)
}

/** log(exp(x) + 1) without overflow: numpy.logaddexp(x, 0), which lifetimes' MBG likelihood uses. */
export function logAddExp0(x: number): number {
  return x > 0 ? x + Math.log1p(Math.exp(-x)) : Math.log1p(Math.exp(x))
}

const HYP2F1_MAX_TERMS = 500_000
const HYP2F1_TOL = 1e-15

/**
 * Gauss hypergeometric 2F1(a, b; c; z) by its power series. Only called with a, b, c > 0 and
 * z = t / (alpha + T + t) in [0, 1), where every term is positive and the series converges.
 */
export function hyp2f1(a: number, b: number, c: number, z: number): number {
  if (!(z >= 0 && z < 1)) throw new RangeError(`hyp2f1: z=${z} is outside [0, 1)`)
  let term = 1
  let sum = 1
  for (let n = 0; n < HYP2F1_MAX_TERMS; n++) {
    term *= ((a + n) * (b + n) * z) / ((c + n) * (n + 1))
    sum += term
    if (term <= HYP2F1_TOL * sum) return sum
  }
  throw new Error(`hyp2f1 did not converge (a=${a}, b=${b}, c=${c}, z=${z})`)
}

export interface MinimizeResult { x: number[], fx: number, iterations: number, converged: boolean }

const NM_MAX_ITER = 20_000
const NM_XATOL = 1e-10
const NM_FATOL = 1e-13

/**
 * Nelder–Mead with scipy's coefficients and starting simplex (5% step per non-zero coordinate).
 * lifetimes minimises with BFGS on autograd gradients; on the same objective both land on the same
 * optimum (checked against the fixture: parameters agree to ~4e-7). NaN counts as +Infinity, so a
 * step into an invalid region is rejected instead of poisoning the simplex.
 */
export function nelderMead(f: (x: number[]) => number, x0: number[]): MinimizeResult {
  const n = x0.length
  const fx = (x: number[]) => { const v = f(x); return Number.isFinite(v) ? v : Infinity }
  let pts: number[][] = [x0.slice()]
  for (let i = 0; i < n; i++) {
    const p = x0.slice()
    p[i] = p[i] !== 0 ? p[i] * 1.05 : 0.00025
    pts.push(p)
  }
  let vals = pts.map(fx)
  for (let it = 0; it < NM_MAX_ITER; it++) {
    const order = vals.map((_, i) => i).sort((i, j) => vals[i] - vals[j])
    pts = order.map(i => pts[i])
    vals = order.map(i => vals[i])
    let xSpread = 0
    let fSpread = 0
    for (let i = 1; i <= n; i++) {
      fSpread = Math.max(fSpread, Math.abs(vals[i] - vals[0]))
      for (let k = 0; k < n; k++) xSpread = Math.max(xSpread, Math.abs(pts[i][k] - pts[0][k]))
    }
    if (xSpread <= NM_XATOL && fSpread <= NM_FATOL) return { x: pts[0], fx: vals[0], iterations: it, converged: true }

    const centroid = new Array(n).fill(0)
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) centroid[k] += pts[i][k] / n
    const worst = pts[n]
    const along = (t: number) => centroid.map((c, k) => c + t * (c - worst[k]))
    const xr = along(1)
    const fr = fx(xr)
    if (fr < vals[0]) {
      const xe = along(2)
      const fe = fx(xe)
      if (fe < fr) { pts[n] = xe; vals[n] = fe } else { pts[n] = xr; vals[n] = fr }
    } else if (fr < vals[n - 1]) {
      pts[n] = xr; vals[n] = fr
    } else {
      const outside = fr < vals[n]
      const xc = along(outside ? 0.5 : -0.5)
      const fc = fx(xc)
      if (fc < (outside ? fr : vals[n])) {
        pts[n] = xc; vals[n] = fc
      } else {
        for (let i = 1; i <= n; i++) {
          pts[i] = pts[i].map((c, k) => pts[0][k] + 0.5 * (c - pts[0][k]))
          vals[i] = fx(pts[i])
        }
      }
    }
  }
  let best = 0
  for (let i = 1; i <= n; i++) if (vals[i] < vals[best]) best = i
  return { x: pts[best], fx: vals[best], iterations: NM_MAX_ITER, converged: false }
}

/** Nelder–Mead restarted from its own best point until a restart stops improving f (max 4). */
export function minimize(f: (x: number[]) => number, x0: number[]): MinimizeResult {
  let best = nelderMead(f, x0)
  for (let i = 0; i < 4; i++) {
    const next = nelderMead(f, best.x)
    const improved = best.fx - next.fx > NM_FATOL
    if (next.fx <= best.fx) best = { ...next, iterations: best.iterations + next.iterations }
    if (!improved) break
  }
  return best
}
