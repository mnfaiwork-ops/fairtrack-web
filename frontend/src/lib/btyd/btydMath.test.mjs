// Run (from the repo root):
//   npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/btydMath.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { lnGamma, logAddExp0, hyp2f1, nelderMead, minimize } from './btydMath.ts'

const fixture = JSON.parse(readFileSync(new URL('./test-fixtures/btyd-fixture.json', import.meta.url), 'utf8'))
const relErr = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b))

test('lnGamma matches scipy.special.gammaln', () => {
  for (const [x, expected] of fixture.gammaln) assert.ok(relErr(lnGamma(x), expected) < 1e-12, `x=${x}`)
})

test('lnGamma is NaN outside x > 0', () => {
  assert.ok(Number.isNaN(lnGamma(0)))
  assert.ok(Number.isNaN(lnGamma(-1)))
})

test('logAddExp0 equals log(exp(x) + 1) without overflow', () => {
  assert.ok(Math.abs(logAddExp0(0) - Math.log(2)) < 1e-15)
  assert.ok(Math.abs(logAddExp0(-3) - Math.log(Math.exp(-3) + 1)) < 1e-15)
  assert.equal(logAddExp0(1000), 1000)
})

test('hyp2f1 matches scipy.special.hyp2f1 up to z = 0.95', () => {
  for (const [a, b, c, z, expected] of fixture.hyp2f1) {
    assert.ok(Math.abs(hyp2f1(a, b, c, z) - expected) / expected < 1e-12, `a=${a} b=${b} c=${c} z=${z}`)
  }
})

test('hyp2f1 rejects z outside [0, 1)', () => {
  assert.throws(() => hyp2f1(1, 1, 2, 1), RangeError)
  assert.throws(() => hyp2f1(1, 1, 2, -0.1), RangeError)
})

test('nelderMead finds the Rosenbrock minimum', () => {
  const rosen = ([x, y]) => 100 * (y - x * x) ** 2 + (1 - x) ** 2
  const res = minimize(rosen, [-1.2, 1])
  assert.ok(res.converged)
  assert.ok(Math.abs(res.x[0] - 1) < 1e-6 && Math.abs(res.x[1] - 1) < 1e-6, String(res.x))
})

test('nelderMead treats NaN as +Infinity instead of stopping on it', () => {
  const f = ([x]) => (x < 0 ? NaN : (x - 2) ** 2)
  const res = nelderMead(f, [0.5])
  assert.ok(Math.abs(res.x[0] - 2) < 1e-6)
})
